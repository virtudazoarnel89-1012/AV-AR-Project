"use client";

// AV Bank Reconciliation — Phase 3: run the matching engine and review its suggestions.
// The engine only SUGGESTS. Every match is approved or rejected by a person; approved matches can be undone.
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, fmtDate, todayISO } from "@/lib/fetch-all";
import { runMatching, analyzeUnmatched, DEFAULT_OPTIONS, type MLine } from "@/lib/bank-match";
import { acctLabel, money, type BankAccount } from "@/lib/bank";
import { Notice, Badge, Stat, Field } from "@/components/ui";
import { Play, Check, X, Undo2 } from "lucide-react";

const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const confStyle = (c: number) => c >= 95 ? "bg-emerald-50 text-emerald-700" : c >= 80 ? "bg-sky-50 text-sky-700" : c >= 65 ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700";

export default function BankMatchingPage() {
  const supabase = createClient();
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [acctId, setAcctId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(todayISO());
  const [tol, setTol] = useState(DEFAULT_OPTIONS.toleranceDays);
  const [matches, setMatches] = useState<any[]>([]);
  const [counts, setCounts] = useState({ unmatched: 0 });
  const [status, setStatus] = useState<"Suggested" | "Approved" | "Rejected">("Suggested");
  const [type, setType] = useState("All");
  const [minConf, setMinConf] = useState(0);
  const [bulkConf, setBulkConf] = useState(100);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    supabase.from("bank_accounts").select("*").eq("status", "Active").order("name").then(({ data }) => {
      const acc = (data ?? []) as BankAccount[]; setAccounts(acc);
      const pre = new URLSearchParams(location.search).get("account");
      const a = acc.find((x) => x.id === pre) ?? acc[0];
      if (a) { setAcctId(a.id); setFrom(a.opening_date); }
    });
  }, [supabase]);
  const acct = accounts.find((a) => a.id === acctId);

  const load = useCallback(async () => {
    if (!acctId) return;
    try {
      const [m, u] = await Promise.all([
        fetchAll((f, t) => supabase.from("bank_matches")
          .select("*, bank_match_items(bank_transactions(id, source, txn_date, reference, description, memo, amount))")
          .eq("bank_account_id", acctId).eq("status", status).order("confidence", { ascending: false }).order("created_at").range(f, t)),
        supabase.from("bank_transactions").select("id", { count: "exact", head: true }).eq("bank_account_id", acctId).eq("status", "Unmatched"),
      ]);
      setMatches(m); setCounts({ unmatched: u.count ?? 0 });
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
  }, [supabase, acctId, status]);
  useEffect(() => { load(); }, [load]);

  async function run() {
    if (!acct) return;
    setMessage(null);
    try {
      setBusy("Clearing old suggestions…");
      const { error: de } = await supabase.from("bank_matches").delete().eq("bank_account_id", acct.id).eq("status", "Suggested");
      if (de) throw new Error(de.message.includes("row-level") ? "Only admins and AR specialists can run matching." : de.message);
      await supabase.from("bank_transactions").update({ status: "Unmatched" }).eq("bank_account_id", acct.id).eq("status", "Suggested");
      // clear the engine's previous notes and auto-categories (your own categories and remarks are kept)
      await supabase.from("bank_transactions").update({ auto_note: null }).eq("bank_account_id", acct.id).eq("status", "Unmatched").not("auto_note", "is", null);
      await supabase.from("bank_transactions").update({ category: null, category_auto: false }).eq("bank_account_id", acct.id).eq("status", "Unmatched").eq("category_auto", true).eq("resolution", "Open");

      setBusy("Reading unmatched lines…");
      const lines = await fetchAll((f, t) => supabase.from("bank_transactions").select("id, source, txn_date, amount, reference, description, memo, category")
        .eq("bank_account_id", acct.id).eq("status", "Unmatched").gte("txn_date", from).lte("txn_date", to).order("txn_date").order("id").range(f, t)) as MLine[];
      const bank = lines.filter((l) => l.source === "bank"), book = lines.filter((l) => l.source === "book");
      if (!bank.length || !book.length) { setMessage({ kind: "error", text: `Nothing to match: ${bank.length} unmatched bank line(s) and ${book.length} unmatched book line(s) in these dates. Import both sides first.` }); setBusy(null); load(); return; }

      setBusy(`Matching ${bank.length.toLocaleString()} bank lines against ${book.length.toLocaleString()} book lines…`);
      await new Promise((r) => setTimeout(r, 30));
      // pairings a person already rejected are not suggested again
      const rejected = await fetchAll((f, t) => supabase.from("bank_matches").select("bank_match_items(transaction_id)").eq("bank_account_id", acct.id).eq("status", "Rejected").order("id").range(f, t));
      const rejectedKeys = new Set(rejected.map((m: any) => (m.bank_match_items ?? []).map((i: any) => i.transaction_id).sort().join("|")));
      const sugg = runMatching(bank, book, { ...DEFAULT_OPTIONS, toleranceDays: tol }).filter((s) => !rejectedKeys.has([...s.bankIds, ...s.bookIds].sort().join("|")));
      const { data: { user } } = await supabase.auth.getUser();

      let saved = 0;
      for (const part of chunk(sugg, 200)) {
        setBusy(`Saving suggestions ${saved + part.length} of ${sugg.length}…`);
        const { data: ins, error } = await supabase.from("bank_matches").insert(part.map((s) => ({
          bank_account_id: acct.id, match_type: s.match_type, confidence: s.confidence, bank_total: s.bank_total, book_total: s.book_total,
          difference: s.difference, reason: s.reason, auto_note: s.auto_note, status: "Suggested", created_by: user?.id ?? null,
        }))).select("id");
        if (error) throw new Error(error.message);
        const items = part.flatMap((s, i) => [...s.bankIds, ...s.bookIds].map((tid) => ({ match_id: ins![i].id, transaction_id: tid })));
        for (const ic of chunk(items, 500)) { const { error: e2 } = await supabase.from("bank_match_items").insert(ic); if (e2) throw new Error(e2.message); }
        for (const ids of chunk(part.flatMap((s) => [...s.bankIds, ...s.bookIds]), 150)) await supabase.from("bank_transactions").update({ status: "Suggested" }).in("id", ids);
        saved += part.length;
      }
      const used = new Set(sugg.flatMap((s) => [...s.bankIds, ...s.bookIds]));
      // notes + suggested categories for lines with no match
      const left = lines.filter((l) => !used.has(l.id));
      const notes = analyzeUnmatched(left, to, tol);
      const hasCat = new Set((left as any[]).filter((l) => l.category).map((l) => l.id));
      for (let i = 0; i < notes.length; i += 20) {
        setBusy(`Writing notes for unmatched lines ${Math.min(i + 20, notes.length)} of ${notes.length}…`);
        await Promise.all(notes.slice(i, i + 20).map((n) => supabase.from("bank_transactions")
          .update(hasCat.has(n.id) ? { auto_note: n.note } : { auto_note: n.note, category: n.category, category_auto: !!n.category }).eq("id", n.id)));
      }
      setMessage({ kind: "ok", text: `${sugg.length} suggested match(es). ${bank.filter((b) => !used.has(b.id)).length} bank and ${book.filter((b) => !used.has(b.id)).length} book line(s) had no match — they go to Exceptions. Nothing is confirmed until you approve it.` });
      setStatus("Suggested"); load();
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
    setBusy(null);
  }

  async function decide(ids: string[], to: "Approved" | "Rejected", label: string) {
    setBusy(label); setMessage(null);
    let done = 0; const errors: string[] = [];
    for (const part of chunk(ids, 100)) {
      const { error } = await supabase.from("bank_matches").update({ status: to }).in("id", part);
      if (error) {
        // fall back one by one so one conflict doesn't stop the rest
        for (const id of part) {
          const { error: e1 } = await supabase.from("bank_matches").update({ status: to }).eq("id", id);
          if (e1) errors.push(e1.message.includes("uq_bmatch_item_approved") ? "a line is already in another approved match" : e1.message); else done++;
        }
      } else done += part.length;
    }
    setBusy(null);
    setMessage(errors.length ? { kind: "error", text: `${done} updated; ${errors.length} not updated (${[...new Set(errors)].join("; ")}).` } : { kind: "ok", text: `${done} match(es) ${to === "Approved" ? "approved" : status === "Approved" ? "undone — lines are unmatched again" : "rejected"}.` });
    load();
  }

  const shown = useMemo(() => matches.filter((m) => (type === "All" || m.match_type === type) && Number(m.confidence) >= minConf), [matches, type, minConf]);
  const bulkIds = shown.filter((m) => Number(m.confidence) >= bulkConf && Math.abs(Number(m.difference)) < 0.005).map((m) => m.id);
  const band = (lo: number, hi: number) => matches.filter((m) => m.confidence >= lo && m.confidence <= hi).length;

  if (!accounts.length) return <div className="card p-6 text-sm">Add a bank account first under <a className="underline" href="/dashboard/bank/accounts?new=1">Bank Accounts</a>.</div>;

  return (
    <div className="flex flex-col gap-4">
      <div className="card p-4 grid grid-cols-2 md:grid-cols-6 gap-2.5 items-end">
        <div className="col-span-2"><Field label="Bank account"><select className="input" value={acctId} onChange={(e) => { setAcctId(e.target.value); const a = accounts.find((x) => x.id === e.target.value); if (a) setFrom(a.opening_date); }}>
          {accounts.map((a) => <option key={a.id} value={a.id}>{acctLabel(a)}</option>)}</select></Field></div>
        <Field label="From"><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Date tolerance" hint="days apart allowed"><select className="input" value={tol} onChange={(e) => setTol(+e.target.value)}>{[0, 1, 2, 3, 5, 7, 10, 15].map((d) => <option key={d} value={d}>{d} day{d === 1 ? "" : "s"}</option>)}</select></Field>
        <button onClick={run} disabled={!!busy} className="btn-accent h-[38px]"><Play size={14} /> {busy ? "Working…" : "Run matching"}</button>
      </div>
      {busy && <div className="text-sm" style={{ color: "var(--sub)" }}>{busy}</div>}
      <Notice message={message} onClose={() => setMessage(null)} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label={`${status} matches`} value={matches.length.toLocaleString()} tone="accent" />
        <Stat label="High confidence (95–100%)" value={band(95, 100).toLocaleString()} />
        <Stat label="Check carefully (below 80%)" value={band(0, 79).toLocaleString()} tone={band(0, 79) ? "danger" : undefined} />
        <Stat label="Lines still unmatched" value={counts.unmatched.toLocaleString()} sub="go to Exceptions" />
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        {(["Suggested", "Approved", "Rejected"] as const).map((s) => (
          <button key={s} onClick={() => setStatus(s)} className="text-xs font-semibold rounded-full border px-3 py-1.5"
            style={status === s ? { background: "var(--accent)", color: "var(--accent-ink)", borderColor: "var(--accent)" } : { borderColor: "var(--line)" }}>{s}</button>
        ))}
        <select className="input w-auto" value={type} onChange={(e) => setType(e.target.value)}>
          <option>All</option>{["Exact", "Reference", "Date tolerance", "Fuzzy description", "One bank to many book", "Many bank to one book", "Partial", "Manual"].map((t) => <option key={t}>{t}</option>)}</select>
        <select className="input w-auto" value={minConf} onChange={(e) => setMinConf(+e.target.value)}>
          {[0, 50, 65, 80, 90, 95, 100].map((c) => <option key={c} value={c}>{c ? `${c}% and up` : "Any confidence"}</option>)}</select>
        {status === "Suggested" && shown.length > 0 && (
          <div className="flex items-center gap-1.5 ml-auto">
            <select className="input w-auto" value={bulkConf} onChange={(e) => setBulkConf(+e.target.value)}>{[100, 95, 90].map((c) => <option key={c} value={c}>{c === 100 ? "100% only" : `${c}% and up`}</option>)}</select>
            <button disabled={!bulkIds.length || !!busy} onClick={() => confirm(`Approve ${bulkIds.length} suggestion(s) with ${bulkConf}%+ confidence and no amount difference? You can undo any of them later.`) && decide(bulkIds, "Approved", "Approving…")}
              className="btn-ghost"><Check size={14} /> Approve {bulkIds.length}</button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2.5">
        {!shown.length && <div className="card p-6 text-center text-sm" style={{ color: "var(--faint)" }}>{status === "Suggested" ? "No suggestions. Import bank and book lines, then tap Run matching." : `No ${status.toLowerCase()} matches.`}</div>}
        {shown.slice(0, 300).map((m) => {
          const lines = (m.bank_match_items ?? []).map((i: any) => i.bank_transactions).filter(Boolean);
          const side = (s: string) => lines.filter((l: any) => l.source === s);
          return (
            <div key={m.id} className="card p-3.5">
              <div className="flex flex-wrap items-center gap-2 mb-2.5">
                <Badge className={confStyle(Number(m.confidence))}>{Number(m.confidence)}%</Badge>
                <b className="text-sm">{m.match_type}</b>
                <span className="text-xs flex-1 min-w-[200px]" style={{ color: "var(--sub)" }}>{m.reason}</span>
                {Math.abs(Number(m.difference)) >= 0.005 && <Badge className="bg-red-50 text-red-700">Difference {money(m.difference, acct?.currency)}</Badge>}
                {status === "Suggested" && <>
                  <button disabled={!!busy} onClick={() => decide([m.id], "Approved", "Approving…")} className="btn-accent !py-1 !px-2.5 text-xs"><Check size={13} /> Approve</button>
                  <button disabled={!!busy} onClick={() => decide([m.id], "Rejected", "Rejecting…")} className="btn-ghost !py-1 !px-2.5 text-xs"><X size={13} /> Reject</button>
                </>}
                {status === "Approved" && <button disabled={!!busy} onClick={() => confirm("Undo this match? Its lines become unmatched again.") && decide([m.id], "Rejected", "Undoing…")} className="btn-ghost !py-1 !px-2.5 text-xs"><Undo2 size={13} /> Undo</button>}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {(["bank", "book"] as const).map((s) => (
                  <div key={s} className="rounded-lg border p-2" style={{ borderColor: "var(--line)" }}>
                    <div className="text-[11px] font-bold uppercase tracking-wider mb-1" style={{ color: "var(--sub)" }}>{s === "bank" ? "Bank statement" : "Books"} · {money(s === "bank" ? m.bank_total : m.book_total, acct?.currency)}</div>
                    {side(s).map((l: any) => (
                      <div key={l.id} className="flex justify-between gap-2 text-xs py-0.5">
                        <span className="min-w-0">{fmtDate(l.txn_date)} · {l.reference ?? "—"} · <span style={{ color: "var(--sub)" }}>{l.description}</span>
                          {l.memo && <span className="block text-[11px]" style={{ color: "var(--faint)" }}>Memo: {l.memo}</span>}</span>
                        <b className={`whitespace-nowrap ${l.amount < 0 ? "text-red-600" : "text-emerald-600"}`}>{money(l.amount, acct?.currency)}</b>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              {m.auto_note && <div className="text-xs mt-2 rounded-lg p-2" style={{ background: "var(--muted)" }}><b>Note:</b> {m.auto_note}</div>}
              {m.decided_at && <div className="text-[11px] mt-1.5" style={{ color: "var(--faint)" }}>{m.status} on {new Date(m.decided_at).toLocaleString("en-PH")}</div>}
            </div>
          );
        })}
        {shown.length > 300 && <div className="text-xs" style={{ color: "var(--faint)" }}>First 300 of {shown.length.toLocaleString()} shown — filter by type or confidence to see the rest.</div>}
      </div>
    </div>
  );
}
