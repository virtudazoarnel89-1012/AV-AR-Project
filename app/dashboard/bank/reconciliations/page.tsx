"use client";

// AV Bank Reconciliation — month-end reconciliations with sign-off.
//   Draft → (preparer) Submit for approval → (admin) Approve  ·  admin can Return or, after approval, Reopen.
//   Approval is enforced in the database: only admins approve; approved months are locked; self-approval is flagged.
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, fmtDate, todayISO } from "@/lib/fetch-all";
import { acctLabel, money, type BankAccount } from "@/lib/bank";
import { computeRecon, loadReconData, monthEnd, type ReconResult } from "@/lib/bank-recon";
import BankReconStatement from "@/components/BankReconStatement";
import { Field, Notice, Badge } from "@/components/ui";
import { Plus, Send, CheckCircle2, RotateCcw, Printer, Unlock } from "lucide-react";

const STYLE: Record<string, string> = { Draft: "bg-slate-100 text-slate-600", "For approval": "bg-amber-50 text-amber-700", Approved: "bg-emerald-50 text-emerald-700", Reopened: "bg-sky-50 text-sky-700" };

export default function ReconciliationsPage() {
  const supabase = createClient();
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [acctId, setAcctId] = useState("");
  const [list, setList] = useState<any[]>([]);
  const [sel, setSel] = useState<any | null>(null);
  const [result, setResult] = useState<ReconResult | null>(null);
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [stmt, setStmt] = useState("");
  const [notes, setNotes] = useState("");
  const [me, setMe] = useState<{ id: string; role: string; name: string } | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      const [{ data: { user } }, { data: acc }, { data: profs }] = await Promise.all([
        supabase.auth.getUser(), supabase.from("bank_accounts").select("*").order("name"), supabase.from("profiles").select("id, full_name, email, role"),
      ]);
      setAccounts((acc ?? []) as BankAccount[]);
      const p = (profs ?? []).find((x: any) => x.id === user?.id);
      setMe(user ? { id: user.id, role: p?.role ?? "viewer", name: p?.full_name || p?.email || "" } : null);
      setNames(Object.fromEntries((profs ?? []).map((x: any) => [x.id, x.full_name || x.email])));
      const pre = new URLSearchParams(location.search).get("account");
      setAcctId(pre ?? acc?.[0]?.id ?? "");
    })();
  }, [supabase]);
  const acct = accounts.find((a) => a.id === acctId);
  const isAdmin = me?.role === "admin", isEditor = isAdmin || me?.role === "ar_specialist";

  const loadList = useCallback(async () => {
    if (!acctId) return;
    const { data } = await supabase.from("bank_reconciliations").select("*").eq("bank_account_id", acctId).order("period_end", { ascending: false });
    setList(data ?? []);
    setSel((s: any) => (s ? (data ?? []).find((x: any) => x.id === s.id) ?? null : null));
  }, [supabase, acctId]);
  useEffect(() => { loadList(); }, [loadList]);

  const compute = useCallback(async (rec: any, statement: number | null) => {
    if (!acct) return;
    const d = await loadReconData(supabase, fetchAll, acct.id, acct.opening_date, rec.period_end);
    setResult(computeRecon({ bankOpening: Number(acct.bank_opening_balance), bookOpening: Number(acct.book_opening_balance), openingDate: acct.opening_date,
      periodEnd: rec.period_end, statementBalance: statement, lines: d.lines, matches: d.matches }));
  }, [supabase, acct]);

  async function open(rec: any) {
    setSel(rec); setNotes(rec.notes ?? ""); setStmt(rec.statement_ending_balance === null ? "" : String(rec.statement_ending_balance)); setResult(null); setMessage(null);
    if (rec.status === "Approved" && rec.summary?.result) { setResult(rec.summary.result); return; }   // approved → show the frozen snapshot
    try { await compute(rec, rec.statement_ending_balance === null ? null : Number(rec.statement_ending_balance)); } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
  }

  async function create() {
    if (!acct) return;
    const end = monthEnd(month), start = `${month}-01`;
    // default statement balance: ending balance of the latest bank import that reaches this month end
    const { data: imp } = await supabase.from("bank_imports").select("closing_balance, period_to").eq("bank_account_id", acct.id).eq("source", "bank").eq("status", "Active")
      .lte("period_to", end).gte("period_to", start).not("closing_balance", "is", null).order("period_to", { ascending: false }).limit(1);
    const { data, error } = await supabase.from("bank_reconciliations").insert({
      bank_account_id: acct.id, period_start: start, period_end: end, statement_ending_balance: imp?.[0]?.closing_balance ?? null, status: "Draft", prepared_by: me?.id ?? null,
    }).select("*").single();
    if (error) { setMessage({ kind: "error", text: error.message.includes("uq_bank_recon_period") ? "This month already has a reconciliation for this account." : error.message.includes("row-level") ? "Only admins and AR specialists can prepare reconciliations." : error.message }); return; }
    await loadList(); open(data);
  }

  async function save(patch: Record<string, unknown>, okText: string) {
    setBusy(true);
    const { data, error } = await supabase.from("bank_reconciliations").update(patch).eq("id", sel.id).select("*").single();
    setBusy(false);
    if (error) { setMessage({ kind: "error", text: error.message }); return false; }
    setMessage({ kind: "ok", text: okText }); await loadList(); open(data); return true;
  }
  const stmtValue = () => (stmt.trim() === "" ? null : Number(stmt.replace(/[₱,\s]/g, "")));
  const snapshot = (r: ReconResult) => ({ result: r, computed_at: new Date().toISOString(), adjusted_bank: r.adjustedBank, adjusted_book: r.adjustedBook, unreconciled: r.unreconciled });

  async function recompute() {
    const v = stmtValue(); if (v !== null && !isFinite(v)) { setMessage({ kind: "error", text: "Statement balance must be a number." }); return; }
    await save({ statement_ending_balance: v, notes: notes.trim() || null }, "Saved and recalculated.");
  }
  async function submit() {
    if (!result) return;
    if (Math.abs(result.unreconciled) >= 0.005 && !notes.trim()) { setMessage({ kind: "error", text: `There's an unreconciled difference of ${money(result.unreconciled)}. Explain it in the notes before submitting.` }); return; }
    if (result.counts.suggested && !confirm(`${result.counts.suggested} line(s) still sit in unreviewed suggestions and are treated as unmatched. Submit anyway?`)) return;
    await save({ statement_ending_balance: stmtValue(), notes: notes.trim() || null, status: "For approval", prepared_by: me?.id, submitted_at: new Date().toISOString(),
      book_ending_balance: result.bookBalance, summary: snapshot(result) }, "Submitted for approval.");
  }
  async function approve() {
    if (!result || !confirm("Approve and lock this reconciliation?")) return;
    await save({ status: "Approved", summary: snapshot(result), book_ending_balance: result.bookBalance }, "Approved and locked.");
  }

  if (!accounts.length) return <div className="card p-6 text-sm">Add a bank account first under <a className="underline" href="/dashboard/bank/accounts?new=1">Bank Accounts</a>.</div>;
  const locked = sel?.status === "Approved" || sel?.status === "For approval";

  return (
    <div className="flex flex-col gap-4">
      <div className="card p-4 flex flex-wrap gap-2.5 items-end no-print">
        <div className="flex-1 min-w-[240px]"><Field label="Bank account"><select className="input" value={acctId} onChange={(e) => { setAcctId(e.target.value); setSel(null); }}>{accounts.map((a) => <option key={a.id} value={a.id}>{acctLabel(a)}</option>)}</select></Field></div>
        <Field label="Month"><input type="month" className="input" value={month} onChange={(e) => setMonth(e.target.value)} /></Field>
        {isEditor && <button onClick={create} className="btn-accent"><Plus size={14} /> New reconciliation</button>}
      </div>
      <Notice message={message} onClose={() => setMessage(null)} />

      <div className="card overflow-auto no-print">
        <table className="w-full min-w-[820px] text-sm">
          <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
            <th className="text-left p-3">Period</th><th className="text-right p-3">Statement balance</th><th className="text-right p-3">Book balance</th><th className="text-right p-3">Unreconciled</th>
            <th className="text-left p-3">Status</th><th className="text-left p-3">Prepared</th><th className="text-left p-3">Approved</th>
          </tr></thead>
          <tbody>
            {!list.length && <tr><td colSpan={7} className="p-5 text-center" style={{ color: "var(--faint)" }}>No reconciliations yet. Pick the month and tap New reconciliation.</td></tr>}
            {list.map((r) => (
              <tr key={r.id} onClick={() => open(r)} className="border-b last:border-0 cursor-pointer" style={{ borderColor: "var(--line)", background: sel?.id === r.id ? "var(--muted)" : undefined }}>
                <td className="p-3 font-semibold">{fmtDate(r.period_start)} – {fmtDate(r.period_end)}</td>
                <td className="p-3 text-right">{r.statement_ending_balance === null ? "—" : money(r.statement_ending_balance, acct?.currency)}</td>
                <td className="p-3 text-right">{r.book_ending_balance === null ? "—" : money(r.book_ending_balance, acct?.currency)}</td>
                <td className={`p-3 text-right ${r.summary && Math.abs(r.summary.unreconciled) >= 0.005 ? "text-red-600 font-semibold" : ""}`}>{r.summary ? money(r.summary.unreconciled, acct?.currency) : "—"}</td>
                <td className="p-3"><Badge className={STYLE[r.status]}>{r.status}</Badge>{r.self_approved && <span className="text-[11px] text-amber-700"> self-approved</span>}</td>
                <td className="p-3 text-xs">{names[r.prepared_by] ?? "—"}{r.submitted_at ? <div style={{ color: "var(--faint)" }}>{new Date(r.submitted_at).toLocaleDateString("en-PH")}</div> : null}</td>
                <td className="p-3 text-xs">{names[r.approved_by] ?? "—"}{r.approved_at ? <div style={{ color: "var(--faint)" }}>{new Date(r.approved_at).toLocaleDateString("en-PH")}</div> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {sel && (
        <>
          <div className="card p-4 flex flex-col gap-2.5 no-print">
            <div className="flex flex-wrap gap-2 items-center"><b className="text-sm flex-1">{fmtDate(sel.period_start)} – {fmtDate(sel.period_end)}</b><Badge className={STYLE[sel.status]}>{sel.status}</Badge></div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <Field label="Ending balance per bank statement" hint="From the statement; filled from the import when it has a running balance">
                <input className="input" inputMode="decimal" value={stmt} disabled={locked} onChange={(e) => setStmt(e.target.value)} placeholder={result ? String(result.computedBankBalance) : ""} /></Field>
              <div className="md:col-span-2"><Field label="Notes (required if there's an unreconciled difference)"><textarea className="input min-h-[42px]" value={notes} disabled={locked} onChange={(e) => setNotes(e.target.value)} /></Field></div>
            </div>
            {result && sel.status !== "Approved" && (
              <div className="text-xs flex flex-wrap gap-3" style={{ color: "var(--sub)" }}>
                <span>Completion <b>{result.completion}%</b></span><span>{result.counts.matched} matched · {result.counts.open} open lines</span>
                {result.counts.suggested > 0 && <span className="text-amber-700">{result.counts.suggested} line(s) in unreviewed suggestions — <a className="underline" href={`/dashboard/bank/matching?account=${acctId}`}>review</a></span>}
                <a className="underline" href={`/dashboard/bank/workspace?account=${acctId}`}>Open workspace</a>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {!locked && isEditor && <><button disabled={busy} onClick={recompute} className="btn-ghost">Save and recalculate</button>
                <button disabled={busy || !result} onClick={submit} className="btn-accent"><Send size={14} /> Submit for approval</button></>}
              {sel.status === "For approval" && isAdmin && <><button disabled={busy} onClick={approve} className="btn-accent"><CheckCircle2 size={14} /> Approve and lock</button>
                <button disabled={busy} onClick={() => save({ status: "Draft" }, "Returned to the preparer.")} className="btn-ghost"><RotateCcw size={14} /> Return to preparer</button></>}
              {sel.status === "For approval" && !isAdmin && <span className="text-xs text-amber-700">Waiting for an admin to approve.</span>}
              {sel.status === "Approved" && isAdmin && <button disabled={busy} onClick={() => confirm("Reopen this approved reconciliation? It will need approval again.") && save({ status: "Reopened" }, "Reopened — edit and submit again.")} className="btn-ghost"><Unlock size={14} /> Reopen</button>}
              <button onClick={() => window.print()} disabled={!result} className="btn-ghost"><Printer size={14} /> Print / Save as PDF</button>
            </div>
            {sel.status === "Approved" && <div className="text-xs" style={{ color: "var(--sub)" }}>Showing the figures frozen at approval{sel.summary?.computed_at ? ` (${new Date(sel.summary.computed_at).toLocaleString("en-PH")})` : ""}.</div>}
          </div>
          {result ? (
            <BankReconStatement r={result} title={acct ? acctLabel(acct) : ""} subtitle={`${fmtDate(sel.period_start)} – ${fmtDate(sel.period_end)}${acct?.gl_account ? ` · GL ${acct.gl_account}` : ""}`} currency={acct?.currency}
              signoff={{ prepared: names[sel.prepared_by], preparedAt: sel.submitted_at ? new Date(sel.submitted_at).toLocaleString("en-PH") : "", approved: names[sel.approved_by],
                approvedAt: sel.approved_at ? new Date(sel.approved_at).toLocaleString("en-PH") : "", self: sel.self_approved }} />
          ) : <div className="card p-5 text-sm" style={{ color: "var(--faint)" }}>Calculating…</div>}
          {sel.notes && <div className="card p-4 text-sm print-area"><b>Notes:</b> {sel.notes}</div>}
        </>
      )}
    </div>
  );
}
