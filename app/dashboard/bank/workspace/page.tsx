"use client";

// AV Bank Reconciliation — Phase 4: reconciliation workspace.
//   Manual match: tick bank and book lines, check the totals, match (a difference needs a remark).
//   Exceptions: every unmatched / flagged line by category, with resolution status and investigation remarks.
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, fmtDate, todayISO } from "@/lib/fetch-all";
import { acctLabel, money, type BankAccount } from "@/lib/bank";
import { Modal, Field, Notice, Badge } from "@/components/ui";
import { Link2, Search, MessageSquare, Ban } from "lucide-react";

const CATS = ["Duplicate", "Amount discrepancy", "Timing difference", "Bank charge", "Interest income", "Possible missing entry", "Other"];
const TABS = ["Unmatched bank", "Unmatched books", "Duplicate", "Amount discrepancy", "Timing difference", "Bank charge", "Interest income", "Possible missing entry", "Resolved"] as const;
type Tab = (typeof TABS)[number];

export default function WorkspacePage() {
  const supabase = createClient();
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [acctId, setAcctId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(todayISO());
  const [mode, setMode] = useState<"match" | "exceptions">("exceptions");
  const [lines, setLines] = useState<any[]>([]);
  const [diffMatches, setDiffMatches] = useState<any[]>([]);
  const [tab, setTab] = useState<Tab>("Unmatched bank");
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [qBank, setQBank] = useState(""); const [qBook, setQBook] = useState("");
  const [matchRemark, setMatchRemark] = useState("");
  const [edit, setEdit] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    supabase.from("bank_accounts").select("*").eq("status", "Active").order("name").then(({ data }) => {
      const acc = (data ?? []) as BankAccount[]; setAccounts(acc);
      const pre = new URLSearchParams(location.search).get("account");
      const a = acc.find((x) => x.id === pre) ?? acc[0]; if (a) { setAcctId(a.id); setFrom(a.opening_date); }
      if (new URLSearchParams(location.search).get("mode") === "match") setMode("match");
    });
  }, [supabase]);
  const acct = accounts.find((a) => a.id === acctId);

  const load = useCallback(async () => {
    if (!acctId || !from) return;
    try {
      const [l, m] = await Promise.all([
        fetchAll((f, t) => supabase.from("bank_transactions").select("*").eq("bank_account_id", acctId).gte("txn_date", from).lte("txn_date", to)
          .or("status.in.(Unmatched,Suggested),category.not.is.null").order("txn_date").order("id").range(f, t)),
        fetchAll((f, t) => supabase.from("bank_matches").select("*, bank_match_items(bank_transactions(id, source, txn_date, reference, description, memo, amount))")
          .eq("bank_account_id", acctId).eq("status", "Approved").neq("difference", 0).order("id").range(f, t)),
      ]);
      setLines(l); setDiffMatches(m); setPick(new Set());
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
  }, [supabase, acctId, from, to]);
  useEffect(() => { load(); }, [load]);

  // ---------- Manual match ----------
  const openLines = lines.filter((l) => l.status === "Unmatched" || l.status === "Suggested");
  const filt = (src: string, q: string) => openLines.filter((l) => l.source === src).filter((l) => { const s = q.trim().toLowerCase(); return !s || [l.reference, l.description, l.memo, String(Math.abs(l.amount)), l.txn_date].some((v) => String(v ?? "").toLowerCase().includes(s)); });
  const picked = openLines.filter((l) => pick.has(l.id));
  const pBank = picked.filter((l) => l.source === "bank").reduce((s, l) => s + Number(l.amount), 0);
  const pBook = picked.filter((l) => l.source === "book").reduce((s, l) => s + Number(l.amount), 0);
  const pDiff = Math.round((pBank - pBook) * 100) / 100;
  const toggle = (id: string) => setPick((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function manualMatch() {
    const bk = picked.filter((l) => l.source === "bank"), bo = picked.filter((l) => l.source === "book");
    if (!bk.length || !bo.length) { setMessage({ kind: "error", text: "Tick at least one bank line and one book line." }); return; }
    if (Math.abs(pDiff) >= 0.005 && !matchRemark.trim()) { setMessage({ kind: "error", text: `There's a difference of ${money(pDiff)}. Write a remark explaining it before matching.` }); return; }
    setBusy(true); setMessage(null);
    try {
      const ids = picked.map((l) => l.id);
      // pending suggestions that include these lines are rejected first, so they can't be approved twice
      const { data: sug } = await supabase.from("bank_match_items").select("match_id, bank_matches!inner(status)").in("transaction_id", ids).eq("bank_matches.status", "Suggested");
      const sugIds = [...new Set((sug ?? []).map((s: any) => s.match_id))];
      if (sugIds.length) await supabase.from("bank_matches").update({ status: "Rejected", remarks: "Replaced by a manual match" }).in("id", sugIds);
      const { data: { user } } = await supabase.auth.getUser();
      const { data: m, error } = await supabase.from("bank_matches").insert({
        bank_account_id: acctId, match_type: "Manual", confidence: 100, bank_total: Math.round(pBank * 100) / 100, book_total: Math.round(pBook * 100) / 100,
        difference: pDiff, reason: `Matched manually: ${bk.length} bank line(s) with ${bo.length} book line(s)`, remarks: matchRemark.trim() || null, created_by: user?.id ?? null,
      }).select("id").single();
      if (error) throw new Error(error.message.includes("row-level") ? "Only admins and AR specialists can match lines." : error.message);
      const { error: e2 } = await supabase.from("bank_match_items").insert(ids.map((id) => ({ match_id: m.id, transaction_id: id })));
      if (e2) throw new Error(e2.message);
      const { error: e3 } = await supabase.from("bank_matches").update({ status: "Approved" }).eq("id", m.id);
      if (e3) throw new Error(e3.message.includes("uq_bmatch_item_approved") ? "One of the lines is already in an approved match." : e3.message);
      setMessage({ kind: "ok", text: `Matched ${ids.length} line(s)${Math.abs(pDiff) >= 0.005 ? ` with a difference of ${money(pDiff)} (shown under Amount discrepancy)` : ""}.` });
      setMatchRemark(""); load();
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
    setBusy(false);
  }

  // ---------- Exceptions ----------
  const inTab = (t: Tab) => lines.filter((l) => {
    if (l.status === "Excluded" && t !== "Resolved") return false;
    if (t === "Resolved") return l.category && (l.resolution === "Resolved" || l.status === "Excluded");
    if (l.resolution === "Resolved") return false;
    if (t === "Unmatched bank") return l.source === "bank" && l.status !== "Matched";
    if (t === "Unmatched books") return l.source === "book" && l.status !== "Matched";
    return l.category === t;
  });
  const count = (t: Tab) => inTab(t).length + (t === "Amount discrepancy" ? diffMatches.filter((m) => !/^\[Resolved\]/.test(m.remarks ?? "")).length : 0);

  async function setField(l: any, patch: Record<string, unknown>) {
    const { error } = await supabase.from("bank_transactions").update(patch).eq("id", l.id);
    if (error) { setMessage({ kind: "error", text: error.message.includes("row-level") ? "Only admins and AR specialists can update exceptions." : error.message }); return; }
    setLines((ls) => ls.map((x) => (x.id === l.id ? { ...x, ...patch } : x)));
  }
  async function saveEdit() {
    if (edit.kind === "match") {
      const { error } = await supabase.from("bank_matches").update({ remarks: (edit.resolved ? "[Resolved] " : "") + (edit.remarks ?? "").replace(/^\[Resolved\]\s*/, "").trim() }).eq("id", edit.id);
      if (error) setMessage({ kind: "error", text: error.message }); else { setEdit(null); load(); }
      return;
    }
    await setField(edit, { category: edit.category || null, category_auto: false, resolution: edit.resolution, remarks: edit.remarks?.trim() || null });
    setEdit(null);
  }
  async function exclude(l: any) {
    const why = prompt("Exclude this line from the reconciliation (e.g. confirmed duplicate posting, reversed by the bank)? It is kept for audit. Reason:");
    if (!why?.trim()) return;
    await setField(l, { status: "Excluded", resolution: "Resolved", remarks: `Excluded: ${why.trim()}${l.remarks ? ` · ${l.remarks}` : ""}` });
  }

  if (!accounts.length) return <div className="card p-6 text-sm">Add a bank account first under <a className="underline" href="/dashboard/bank/accounts?new=1">Bank Accounts</a>.</div>;

  const LineRow = ({ l, check }: { l: any; check?: boolean }) => (
    <label className={`flex gap-2 py-1.5 px-1.5 border-b last:border-0 text-xs ${check ? "cursor-pointer" : ""}`} style={{ borderColor: "var(--line)", background: pick.has(l.id) ? "var(--muted)" : undefined }}>
      {check && <input type="checkbox" checked={pick.has(l.id)} onChange={() => toggle(l.id)} className="mt-0.5" />}
      <div className="flex-1 min-w-0">
        <div className="flex justify-between gap-2"><span>{fmtDate(l.txn_date)} · <b>{l.reference ?? "—"}</b>{l.status === "Suggested" && <span className="text-sky-700"> · in a suggestion</span>}</span>
          <b className={`whitespace-nowrap ${l.amount < 0 ? "text-red-600" : "text-emerald-600"}`}>{money(l.amount, acct?.currency)}</b></div>
        <div className="truncate" style={{ color: "var(--sub)" }}>{l.description}{l.memo ? ` · Memo: ${l.memo}` : ""}</div>
      </div>
    </label>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="card p-4 grid grid-cols-2 md:grid-cols-5 gap-2.5 items-end">
        <div className="col-span-2"><Field label="Bank account"><select className="input" value={acctId} onChange={(e) => { setAcctId(e.target.value); const a = accounts.find((x) => x.id === e.target.value); if (a) setFrom(a.opening_date); }}>
          {accounts.map((a) => <option key={a.id} value={a.id}>{acctLabel(a)}</option>)}</select></Field></div>
        <Field label="From"><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-1.5">
          {(["exceptions", "match"] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} className="text-xs font-semibold rounded-lg border py-2.5"
              style={mode === m ? { background: "var(--accent)", color: "var(--accent-ink)", borderColor: "var(--accent)" } : { borderColor: "var(--line)" }}>{m === "match" ? "Manual match" : "Exceptions"}</button>
          ))}
        </div>
      </div>
      <Notice message={message} onClose={() => setMessage(null)} />

      {mode === "match" ? (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {([["bank", "Bank statement", qBank, setQBank], ["book", "Books", qBook, setQBook]] as const).map(([src, title, q, setQ]) => (
              <div key={src} className="card p-3 flex flex-col">
                <div className="flex justify-between items-center mb-2"><b className="text-sm">{title} — unmatched</b><span className="text-xs" style={{ color: "var(--sub)" }}>{filt(src, "").length} lines</span></div>
                <div className="relative mb-2"><Search size={13} className="absolute left-2.5 top-2.5" style={{ color: "var(--faint)" }} />
                  <input className="input pl-8 !py-1.5" placeholder="Amount, reference, memo, date…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
                <div className="max-h-[420px] overflow-auto">{filt(src, q).slice(0, 400).map((l) => <LineRow key={l.id} l={l} check />)}
                  {!filt(src, q).length && <div className="text-xs p-3" style={{ color: "var(--faint)" }}>No unmatched lines.</div>}</div>
              </div>
            ))}
          </div>
          <div className="card p-3 flex flex-wrap gap-3 items-end sticky bottom-2">
            <div className="text-sm">Bank <b>{money(pBank)}</b> · Books <b>{money(pBook)}</b> · Difference <b className={Math.abs(pDiff) >= 0.005 ? "text-red-600" : "text-emerald-600"}>{money(pDiff)}</b>
              <div className="text-xs" style={{ color: "var(--sub)" }}>{picked.length} line(s) ticked</div></div>
            <div className="flex-1 min-w-[220px]"><input className="input" placeholder={Math.abs(pDiff) >= 0.005 ? "Remark required — explain the difference" : "Remark (optional)"} value={matchRemark} onChange={(e) => setMatchRemark(e.target.value)} /></div>
            <button onClick={manualMatch} disabled={busy || !picked.length} className="btn-accent"><Link2 size={14} /> Match selected</button>
            <button onClick={() => setPick(new Set())} className="btn-ghost">Clear</button>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {TABS.map((t) => (
              <button key={t} onClick={() => setTab(t)} className="text-xs font-semibold rounded-full border px-3 py-1.5"
                style={tab === t ? { background: "var(--accent)", color: "var(--accent-ink)", borderColor: "var(--accent)" } : { borderColor: "var(--line)" }}>{t} <span className="opacity-70">{count(t)}</span></button>
            ))}
          </div>
          <div className="card overflow-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
                <th className="text-left p-3">Side</th><th className="text-left p-3">Date</th><th className="text-left p-3">Reference / details</th><th className="text-right p-3">Amount</th>
                <th className="text-left p-3">Category</th><th className="text-left p-3">Resolution</th><th className="text-left p-3">Notes and remarks</th><th className="p-3"></th>
              </tr></thead>
              <tbody>
                {tab === "Amount discrepancy" && diffMatches.map((m) => {
                  const ls = (m.bank_match_items ?? []).map((i: any) => i.bank_transactions).filter(Boolean);
                  const resolved = /^\[Resolved\]/.test(m.remarks ?? "");
                  return (
                    <tr key={m.id} className="border-b align-top" style={{ borderColor: "var(--line)", opacity: resolved ? 0.55 : 1 }}>
                      <td className="p-3"><Badge>Match</Badge></td>
                      <td className="p-3 whitespace-nowrap">{ls.map((l: any) => <div key={l.id}>{fmtDate(l.txn_date)}</div>)}</td>
                      <td className="p-3 text-xs">{ls.map((l: any) => <div key={l.id}>{l.source === "bank" ? "Bank" : "Books"} · {l.reference ?? "—"} · {money(l.amount)}</div>)}</td>
                      <td className="p-3 text-right font-semibold text-red-600 whitespace-nowrap">{money(m.difference)}</td>
                      <td className="p-3 text-xs">Amount discrepancy</td><td className="p-3 text-xs">{resolved ? "Resolved" : "Open"}</td>
                      <td className="p-3 text-xs max-w-[320px]">{m.remarks && <div>{m.remarks}</div>}{m.auto_note && <div style={{ color: "var(--sub)" }}>Note: {m.auto_note}</div>}</td>
                      <td className="p-3"><button onClick={() => setEdit({ kind: "match", id: m.id, remarks: m.remarks ?? "", resolved })} className="p-1.5 border rounded-md" style={{ borderColor: "var(--line)" }}><MessageSquare size={14} /></button></td>
                    </tr>
                  );
                })}
                {inTab(tab).map((l) => (
                  <tr key={l.id} className="border-b last:border-0 align-top" style={{ borderColor: "var(--line)" }}>
                    <td className="p-3"><Badge className={l.source === "bank" ? "bg-sky-50 text-sky-700" : "bg-violet-50 text-violet-700"}>{l.source === "bank" ? "Bank" : "Books"}</Badge></td>
                    <td className="p-3 whitespace-nowrap">{fmtDate(l.txn_date)}</td>
                    <td className="p-3 text-xs max-w-[260px]"><b>{l.reference ?? "—"}</b><div style={{ color: "var(--sub)" }}>{l.description}{l.memo ? ` · Memo: ${l.memo}` : ""}</div></td>
                    <td className={`p-3 text-right font-semibold whitespace-nowrap ${l.amount < 0 ? "text-red-600" : "text-emerald-600"}`}>{money(l.amount, acct?.currency)}</td>
                    <td className="p-3"><select className="input !py-1 text-xs w-auto" value={l.category ?? ""} onChange={(e) => setField(l, { category: e.target.value || null, category_auto: false })}>
                      <option value="">—</option>{CATS.map((c) => <option key={c}>{c}</option>)}</select>{l.category_auto && <div className="text-[10px]" style={{ color: "var(--faint)" }}>suggested</div>}</td>
                    <td className="p-3"><select className="input !py-1 text-xs w-auto" value={l.resolution} onChange={(e) => setField(l, { resolution: e.target.value })}>
                      <option>Open</option><option>Investigating</option><option>Resolved</option></select></td>
                    <td className="p-3 text-xs max-w-[320px]">{l.remarks && <div>{l.remarks}</div>}{l.auto_note && <div style={{ color: "var(--sub)" }}>Note: {l.auto_note}</div>}</td>
                    <td className="p-3 whitespace-nowrap">
                      <button onClick={() => setEdit({ ...l, kind: "line" })} className="p-1.5 border rounded-md mr-1" style={{ borderColor: "var(--line)" }} title="Remarks"><MessageSquare size={14} /></button>
                      {l.status !== "Excluded" && l.status !== "Matched" && <button onClick={() => exclude(l)} className="p-1.5 border rounded-md" style={{ borderColor: "var(--line)" }} title="Exclude (e.g. confirmed duplicate)"><Ban size={14} /></button>}
                    </td>
                  </tr>
                ))}
                {!inTab(tab).length && !(tab === "Amount discrepancy" && diffMatches.length) && <tr><td colSpan={8} className="p-5 text-center" style={{ color: "var(--faint)" }}>Nothing here.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {edit && (
        <Modal title="Investigation remarks" onClose={() => setEdit(null)}>
          {edit.kind === "line" ? (<>
            <div className="text-xs" style={{ color: "var(--sub)" }}>{edit.source === "bank" ? "Bank" : "Books"} · {fmtDate(edit.txn_date)} · {edit.reference ?? ""} · <b>{money(edit.amount)}</b></div>
            {edit.auto_note && <div className="text-xs rounded-lg p-2" style={{ background: "var(--muted)" }}><b>System note:</b> {edit.auto_note}</div>}
            <Field label="Category"><select className="input" value={edit.category ?? ""} onChange={(e) => setEdit({ ...edit, category: e.target.value })}><option value="">—</option>{CATS.map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Resolution"><select className="input" value={edit.resolution} onChange={(e) => setEdit({ ...edit, resolution: e.target.value })}><option>Open</option><option>Investigating</option><option>Resolved</option></select></Field>
          </>) : (
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.resolved} onChange={(e) => setEdit({ ...edit, resolved: e.target.checked })} /> Difference resolved (e.g. CWT booked, charge recorded)</label>
          )}
          <Field label="Remarks"><textarea className="input min-h-[90px]" value={(edit.remarks ?? "").replace(/^\[Resolved\]\s*/, "")} onChange={(e) => setEdit({ ...edit, remarks: e.target.value })} /></Field>
          <div className="flex gap-2"><button onClick={saveEdit} className="btn-accent flex-1">Save</button><button onClick={() => setEdit(null)} className="btn-ghost">Cancel</button></div>
        </Modal>
      )}
    </div>
  );
}
