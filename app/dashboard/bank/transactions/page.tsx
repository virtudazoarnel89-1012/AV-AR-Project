"use client";

// AV Bank Reconciliation — imported bank and book lines: search, filter, export, add remarks.
// Figures are read-only (protected in the database); only category, status of investigation and remarks change.
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, fmtDate, todayISO } from "@/lib/fetch-all";
import { downloadWorkbook } from "@/lib/excel-export";
import { acctLabel, money, type BankAccount } from "@/lib/bank";
import { Modal, Field, Notice, Badge, Stat } from "@/components/ui";
import { Search, FileSpreadsheet, MessageSquare } from "lucide-react";

const CATEGORIES = ["Duplicate", "Amount discrepancy", "Timing difference", "Bank charge", "Interest income", "Possible missing entry", "Other"];
const STATUS_STYLE: Record<string, string> = { Unmatched: "bg-amber-50 text-amber-700", Suggested: "bg-sky-50 text-sky-700", Matched: "bg-emerald-50 text-emerald-700", Excluded: "bg-slate-100 text-slate-500" };

export default function BankTransactionsPage() {
  const supabase = createClient();
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [acctId, setAcctId] = useState("");
  const [side, setSide] = useState<"all" | "bank" | "book">("all");
  const [status, setStatus] = useState("Active");
  const [from, setFrom] = useState(`${todayISO().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(todayISO());
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [edit, setEdit] = useState<any | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    supabase.from("bank_accounts").select("*").order("name").then(({ data }) => {
      setAccounts((data ?? []) as BankAccount[]);
      const pre = new URLSearchParams(location.search).get("account");
      setAcctId(pre ?? data?.[0]?.id ?? "");
    });
  }, [supabase]);

  const load = useCallback(async () => {
    if (!acctId) return;
    setLoading(true);
    try {
      const data = await fetchAll((f, t) => {
        let b = supabase.from("bank_transactions").select("*").eq("bank_account_id", acctId).gte("txn_date", from).lte("txn_date", to);
        if (side !== "all") b = b.eq("source", side);
        if (status === "Active") b = b.neq("status", "Excluded"); else if (status === "Exceptions") b = b.not("category", "is", null); else if (status !== "All") b = b.eq("status", status);
        return b.order("txn_date").order("source").order("row_no").range(f, t);
      });
      setRows(data);
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
    setLoading(false);
  }, [supabase, acctId, side, status, from, to]);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => { const s = q.trim().toLowerCase(); return s ? rows.filter((r) => [r.reference, r.description, r.memo, r.remarks, r.auto_note, String(Math.abs(r.amount))].some((v) => String(v ?? "").toLowerCase().includes(s))) : rows; }, [rows, q]);
  const sum = (src: string, sign: number) => shown.filter((r) => r.source === src && Math.sign(r.amount) === sign).reduce((s, r) => s + Number(r.amount), 0);
  const acct = accounts.find((a) => a.id === acctId);

  async function saveEdit() {
    const { error } = await supabase.from("bank_transactions").update({ category: edit.category || null, category_auto: false, resolution: edit.resolution, remarks: edit.remarks?.trim() || null }).eq("id", edit.id);
    if (error) { setMessage({ kind: "error", text: error.message.includes("row-level") ? "Only admins and AR specialists can add remarks." : error.message }); return; }
    setEdit(null); setMessage({ kind: "ok", text: "Saved." }); load();
  }

  function exportExcel() {
    const cols = [{ header: "Side", key: "side" }, { header: "Date", key: "date" }, { header: "Reference", key: "reference", width: 22 }, { header: "Description", key: "description", width: 40 }, { header: "Memo", key: "memo", width: 40 },
      { header: "Debit", key: "debit", money: true }, { header: "Credit", key: "credit", money: true }, { header: "Cash effect", key: "amount", money: true },
      { header: "Running balance", key: "running_balance", money: true }, { header: "Status", key: "status" }, { header: "Category", key: "category" }, { header: "Resolution", key: "resolution" }, { header: "Remarks", key: "remarks", width: 40 }, { header: "System note", key: "auto_note", width: 60 }];
    downloadWorkbook(`Bank transactions ${acct?.name ?? ""} ${from} to ${to}.xlsx`, [{ sheetName: "Transactions",
      titleLines: ["AV Bank Reconciliation — transactions", acct ? acctLabel(acct) : "", `${fmtDate(from)} – ${fmtDate(to)}`],
      columns: cols, rows: shown.map((r) => ({ ...r, side: r.source === "bank" ? "Bank" : "Books", date: fmtDate(r.txn_date), debit: Number(r.debit), credit: Number(r.credit), amount: Number(r.amount), running_balance: r.running_balance === null ? "" : Number(r.running_balance) })) }]);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2 items-center">
        <select className="input w-auto min-w-[240px]" value={acctId} onChange={(e) => setAcctId(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{acctLabel(a)}</option>)}</select>
        <select className="input w-auto" value={side} onChange={(e) => setSide(e.target.value as any)}><option value="all">Bank and books</option><option value="bank">Bank only</option><option value="book">Books only</option></select>
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="Active">All except excluded</option><option>Unmatched</option><option>Suggested</option><option>Matched</option><option value="Exceptions">With a category</option><option>Excluded</option><option>All</option></select>
        <input type="date" className="input w-auto" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" className="input w-auto" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Bank · money in" value={money(sum("bank", 1), acct?.currency)} />
        <Stat label="Bank · money out" value={money(sum("bank", -1), acct?.currency)} />
        <Stat label="Books · receipts" value={money(sum("book", 1), acct?.currency)} />
        <Stat label="Books · disbursements" value={money(sum("book", -1), acct?.currency)} />
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[220px]"><Search size={14} className="absolute left-2.5 top-3" style={{ color: "var(--faint)" }} />
          <input className="input pl-8" placeholder="Reference, description, amount, remarks…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <button onClick={exportExcel} disabled={!shown.length} className="btn-ghost"><FileSpreadsheet size={14} /> Excel</button>
        <a href={`/dashboard/bank/import?account=${acctId}`} className="btn-accent">Import file</a>
      </div>
      <Notice message={message} onClose={() => setMessage(null)} />
      <div className="card overflow-auto">
        <table className="w-full min-w-[1000px] text-sm">
          <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
            <th className="text-left p-3">Side</th><th className="text-left p-3">Date</th><th className="text-left p-3">Reference</th><th className="text-left p-3">Description</th>
            <th className="text-right p-3">Cash effect</th><th className="text-right p-3">Balance</th><th className="text-left p-3">Status</th><th className="text-left p-3">Category / remarks</th><th className="p-3"></th>
          </tr></thead>
          <tbody>
            {loading && <tr><td colSpan={9} className="p-5 text-center" style={{ color: "var(--faint)" }}>Loading…</td></tr>}
            {!loading && !shown.length && <tr><td colSpan={9} className="p-5 text-center" style={{ color: "var(--faint)" }}>No lines for these filters.</td></tr>}
            {shown.slice(0, 1000).map((r) => (
              <tr key={r.id} className="border-b last:border-0 align-top" style={{ borderColor: "var(--line)" }}>
                <td className="p-3"><Badge className={r.source === "bank" ? "bg-sky-50 text-sky-700" : "bg-violet-50 text-violet-700"}>{r.source === "bank" ? "Bank" : "Books"}</Badge></td>
                <td className="p-3 whitespace-nowrap">{fmtDate(r.txn_date)}</td>
                <td className="p-3">{r.reference ?? "—"}</td>
                <td className="p-3 max-w-[280px]">{r.description ?? "—"}{r.memo && <div className="text-xs" style={{ color: "var(--faint)" }}>Memo: {r.memo}</div>}</td>
                <td className={`p-3 text-right font-semibold whitespace-nowrap ${r.amount < 0 ? "text-red-600" : "text-emerald-600"}`}>{money(r.amount, acct?.currency)}</td>
                <td className="p-3 text-right whitespace-nowrap">{r.running_balance === null ? "" : money(r.running_balance, acct?.currency)}</td>
                <td className="p-3"><Badge className={STATUS_STYLE[r.status]}>{r.status}</Badge></td>
                <td className="p-3 text-xs max-w-[320px]">{r.category && <b className="text-amber-700">{r.category}{r.category_auto ? " (suggested)" : ""}</b>}{r.category && r.resolution !== "Open" ? ` · ${r.resolution}` : ""}
                  {r.remarks && <div style={{ color: "var(--text)" }}>{r.remarks}</div>}{r.auto_note && <div style={{ color: "var(--sub)" }}>Note: {r.auto_note}</div>}</td>
                <td className="p-3"><button onClick={() => setEdit({ ...r })} className="p-1.5 border rounded-md" style={{ borderColor: "var(--line)" }} title="Category / remarks"><MessageSquare size={14} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length > 1000 && <div className="text-xs" style={{ color: "var(--faint)" }}>First 1,000 of {shown.length.toLocaleString()} lines shown — narrow the dates or use Excel for all.</div>}

      {edit && (
        <Modal title="Category and remarks" onClose={() => setEdit(null)}>
          <div className="text-xs" style={{ color: "var(--sub)" }}>{edit.source === "bank" ? "Bank" : "Books"} · {fmtDate(edit.txn_date)} · {edit.reference ?? ""} · <b>{money(edit.amount)}</b><div>{edit.description}</div>{edit.memo && <div>Memo: {edit.memo}</div>}</div>
          {edit.auto_note && <div className="text-xs rounded-lg p-2" style={{ background: "var(--muted)" }}><b>System note:</b> {edit.auto_note}</div>}
          <Field label="Category"><select className="input" value={edit.category ?? ""} onChange={(e) => setEdit({ ...edit, category: e.target.value })}><option value="">— none —</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Resolution"><select className="input" value={edit.resolution} onChange={(e) => setEdit({ ...edit, resolution: e.target.value })}><option>Open</option><option>Investigating</option><option>Resolved</option></select></Field>
          <Field label="Investigation remarks"><textarea className="input min-h-[80px]" value={edit.remarks ?? ""} onChange={(e) => setEdit({ ...edit, remarks: e.target.value })} /></Field>
          <div className="text-[11px]" style={{ color: "var(--faint)" }}>Date, amount, reference and description come from the imported file and can't be edited.</div>
          <div className="flex gap-2"><button onClick={saveEdit} className="btn-accent flex-1">Save</button><button onClick={() => setEdit(null)} className="btn-ghost">Cancel</button></div>
        </Modal>
      )}
    </div>
  );
}
