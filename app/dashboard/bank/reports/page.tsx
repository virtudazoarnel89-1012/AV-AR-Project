"use client";

// AV Bank Reconciliation — Phase 5: reports (Excel + Print / Save as PDF).
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, fmtDate, todayISO } from "@/lib/fetch-all";
import { downloadWorkbook } from "@/lib/excel-export";
import { acctLabel, money, type BankAccount } from "@/lib/bank";
import { computeRecon, loadReconData, monthEnd, type ReconResult } from "@/lib/bank-recon";
import BankReconStatement from "@/components/BankReconStatement";
import { Field, Notice } from "@/components/ui";
import { FileSpreadsheet, Printer } from "lucide-react";

const REPORTS = [
  { key: "statement", label: "Bank reconciliation statement" },
  { key: "matched", label: "Matched transactions" },
  { key: "unmatched", label: "Unmatched transactions" },
  { key: "discrepancy", label: "Discrepancy report" },
  { key: "duplicate", label: "Duplicate transactions" },
  { key: "monthly", label: "Monthly reconciliation summary" },
  { key: "audit", label: "Audit trail" },
] as const;
type Key = (typeof REPORTS)[number]["key"];
type Col = { header: string; key: string; money?: boolean; width?: number };

export default function BankReportsPage() {
  const supabase = createClient();
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [acctId, setAcctId] = useState("");
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [key, setKey] = useState<Key>("statement");
  const [data, setData] = useState<{ lines: any[]; matches: any[]; recons: any[]; audit: any[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    supabase.from("bank_accounts").select("*").order("name").then(({ data }) => {
      setAccounts((data ?? []) as BankAccount[]);
      setAcctId(new URLSearchParams(location.search).get("account") ?? data?.[0]?.id ?? "");
    });
  }, [supabase]);
  const acct = accounts.find((a) => a.id === acctId);
  const start = `${month}-01`, end = monthEnd(month);
  const year = month.slice(0, 4);

  useEffect(() => {
    if (!acct) return;
    setLoading(true); setMessage(null);
    (async () => {
      try {
        const loadTo = key === "monthly" ? `${year}-12-31` : end;
        const [d, recons, audit] = await Promise.all([
          loadReconData(supabase, fetchAll, acct.id, acct.opening_date, loadTo),
          supabase.from("bank_reconciliations").select("*").eq("bank_account_id", acct.id).order("period_end"),
          key === "audit" ? supabase.from("bank_audit_log").select("at, action, entity, entity_id, details, profiles:user_id(full_name)").gte("at", `${start}T00:00:00`).lte("at", `${end}T23:59:59`).order("at", { ascending: false }).limit(2000) : Promise.resolve({ data: [] }),
        ]);
        // categories also on excluded lines (for the duplicate report)
        const excluded = key === "duplicate" ? await fetchAll((f, t) => supabase.from("bank_transactions").select("*").eq("bank_account_id", acct.id).eq("status", "Excluded").gte("txn_date", start).lte("txn_date", end).order("id").range(f, t)) : [];
        setData({ lines: [...d.lines, ...excluded], matches: d.matches, recons: recons.data ?? [], audit: (audit as any).data ?? [] });
      } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
      setLoading(false);
    })();
  }, [supabase, acct, key, start, end, year]);

  const recon: ReconResult | null = useMemo(() => {
    if (!data || !acct) return null;
    const rec = data.recons.find((r: any) => r.period_end === end);
    if (rec?.status === "Approved" && rec.summary?.result) return rec.summary.result;
    return computeRecon({ bankOpening: Number(acct.bank_opening_balance), bookOpening: Number(acct.book_opening_balance), openingDate: acct.opening_date, periodEnd: end,
      statementBalance: rec?.statement_ending_balance ?? null, lines: data.lines, matches: data.matches });
  }, [data, acct, end]);

  // rows + columns for the table reports
  const table = useMemo((): { cols: Col[]; rows: any[]; note?: string } | null => {
    if (!data || !acct) return null;
    const inPeriod = (d: string) => d >= start && d <= end;
    const lineCols: Col[] = [{ header: "Side", key: "side" }, { header: "Date", key: "date" }, { header: "Reference", key: "reference", width: 20 }, { header: "Description", key: "description", width: 36 },
      { header: "Memo", key: "memo", width: 30 }, { header: "Amount", key: "amount", money: true }, { header: "Category", key: "category" }, { header: "Remarks / note", key: "note", width: 50 }];
    const lineRow = (l: any) => ({ side: l.source === "bank" ? "Bank" : "Books", date: fmtDate(l.txn_date), reference: l.reference ?? "", description: l.description ?? "", memo: l.memo ?? "",
      amount: Number(l.amount), category: l.category ?? "", note: [l.remarks, l.auto_note].filter(Boolean).join(" · ") });
    if (key === "matched") {
      const rows = data.matches.filter((m: any) => m.items.some((i: any) => inPeriod(i.txn_date))).flatMap((m: any) => {
        const ls = (m.raw.bank_match_items ?? []).map((i: any) => i.bank_transactions).filter(Boolean);
        return ls.map((l: any, j: number) => ({ match: j === 0 ? `${m.match_type} (${Number(m.raw.confidence)}%)` : "", side: l.source === "bank" ? "Bank" : "Books", date: fmtDate(l.txn_date),
          reference: l.reference ?? "", description: [l.description, l.memo].filter(Boolean).join(" · "), amount: Number(l.amount), difference: j === 0 ? Number(m.difference) : "",
          approved: j === 0 && m.raw.decided_at ? new Date(m.raw.decided_at).toLocaleDateString("en-PH") : "" }));
      });
      return { cols: [{ header: "Match", key: "match", width: 22 }, { header: "Side", key: "side" }, { header: "Date", key: "date" }, { header: "Reference", key: "reference", width: 20 },
        { header: "Description / memo", key: "description", width: 44 }, { header: "Amount", key: "amount", money: true }, { header: "Difference", key: "difference", money: true }, { header: "Approved", key: "approved" }], rows };
    }
    if (key === "unmatched") {
      const open = [...recon!.depositsInTransit, ...recon!.outstandingChecks, ...recon!.bankCreditsNotInBooks, ...recon!.bankDebitsNotInBooks];
      return { cols: lineCols, rows: open.sort((a, b) => a.source.localeCompare(b.source) || a.txn_date.localeCompare(b.txn_date)).map(lineRow), note: `Open items as of ${fmtDate(end)} (includes earlier months still unmatched).` };
    }
    if (key === "discrepancy") {
      const ms = data.matches.filter((m: any) => Math.abs(m.difference) >= 0.005 && m.items.some((i: any) => inPeriod(i.txn_date))).map((m: any) => ({
        side: "Match", date: m.items.map((i: any) => fmtDate(i.txn_date)).join(", "), reference: (m.raw.bank_match_items ?? []).map((i: any) => i.bank_transactions?.reference).filter(Boolean).join(" / "),
        description: `Bank ${money(m.raw.bank_total)} vs books ${money(m.raw.book_total)}`, memo: "", amount: Number(m.difference), category: "Amount discrepancy", note: [m.remarks, m.auto_note].filter(Boolean).join(" · ") }));
      const ls = data.lines.filter((l) => l.category === "Amount discrepancy" && inPeriod(l.txn_date)).map(lineRow);
      return { cols: lineCols, rows: [...ms, ...ls] };
    }
    if (key === "duplicate") return { cols: [...lineCols, { header: "Status", key: "status" }], rows: data.lines.filter((l) => l.category === "Duplicate" && inPeriod(l.txn_date)).map((l) => ({ ...lineRow(l), status: l.status })) };
    if (key === "monthly") {
      const rows = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`).filter((ym) => monthEnd(ym) >= acct.opening_date).map((ym) => {
        const pe = monthEnd(ym), rec = data.recons.find((r: any) => r.period_end === pe);
        const r: ReconResult = rec?.status === "Approved" && rec.summary?.result ? rec.summary.result : computeRecon({ bankOpening: Number(acct.bank_opening_balance), bookOpening: Number(acct.book_opening_balance),
          openingDate: acct.opening_date, periodEnd: pe, statementBalance: rec?.statement_ending_balance ?? null, lines: data.lines, matches: data.matches });
        return { month: new Date(pe + "T00:00:00").toLocaleDateString("en-PH", { month: "long", year: "numeric" }), bank: r.statementBalance, book: r.bookBalance, dit: r.totals.dit, oc: r.totals.oc,
          bankItems: r.totals.bankCredits + r.totals.bankDebits, diff: r.diffTotal, unrec: r.unreconciled, completion: `${r.completion}%`, status: rec?.status ?? "Not started" };
      });
      return { cols: [{ header: "Month", key: "month", width: 18 }, { header: "Bank balance", key: "bank", money: true }, { header: "Book balance", key: "book", money: true }, { header: "Deposits in transit", key: "dit", money: true },
        { header: "Outstanding checks", key: "oc", money: true }, { header: "Bank items not in books", key: "bankItems", money: true }, { header: "Matched differences", key: "diff", money: true },
        { header: "Unreconciled", key: "unrec", money: true }, { header: "Completion", key: "completion" }, { header: "Status", key: "status" }], rows };
    }
    if (key === "audit") return { cols: [{ header: "When", key: "when", width: 20 }, { header: "User", key: "user", width: 20 }, { header: "Action", key: "action" }, { header: "Record", key: "entity", width: 18 }, { header: "Details", key: "details", width: 70 }],
      rows: data.audit.map((a: any) => ({ when: new Date(a.at).toLocaleString("en-PH"), user: a.profiles?.full_name ?? "system", action: a.action === "INSERT" ? "Added" : a.action === "UPDATE" ? "Changed" : "Removed",
        entity: a.entity.replace("bank_", "").replace(/_/g, " "), details: describe(a) })), note: "Latest 2,000 changes in the month." };
    return null;
  }, [data, acct, key, start, end, year, recon]);

  const titleOf = REPORTS.find((r) => r.key === key)!.label;
  function exportExcel() {
    if (!acct) return;
    const sub = [acctLabel(acct), key === "monthly" ? `Year ${year}` : `${fmtDate(start)} – ${fmtDate(end)}`];
    if (key === "statement" && recon) {
      const rows: any[] = [
        { label: "Balance per bank statement", amount: recon.statementBalance },
        { label: "Add: Deposits in transit", amount: recon.totals.dit }, ...recon.depositsInTransit.map((l) => ({ label: `     ${fmtDate(l.txn_date)} ${l.reference ?? ""} ${l.description ?? ""}`, detail: Number(l.amount) })),
        { label: "Less: Outstanding checks / disbursements", amount: recon.totals.oc }, ...recon.outstandingChecks.map((l) => ({ label: `     ${fmtDate(l.txn_date)} ${l.reference ?? ""} ${l.description ?? ""}`, detail: Number(l.amount) })),
        { label: "ADJUSTED BANK BALANCE", amount: recon.adjustedBank }, {},
        { label: "Balance per books", amount: recon.bookBalance },
        { label: "Add: Bank credits not in books", amount: recon.totals.bankCredits }, ...recon.bankCreditsNotInBooks.map((l) => ({ label: `     ${fmtDate(l.txn_date)} ${l.reference ?? ""} ${l.description ?? ""}`, detail: Number(l.amount) })),
        { label: "Less: Bank debits not in books", amount: recon.totals.bankDebits }, ...recon.bankDebitsNotInBooks.map((l) => ({ label: `     ${fmtDate(l.txn_date)} ${l.reference ?? ""} ${l.description ?? ""}`, detail: Number(l.amount) })),
        { label: "± Differences on matched items", amount: recon.diffTotal },
        { label: "ADJUSTED BOOK BALANCE", amount: recon.adjustedBook }, {}, { label: "UNRECONCILED DIFFERENCE", amount: recon.unreconciled },
      ];
      downloadWorkbook(`Bank reconciliation ${acct.name} ${end}.xlsx`, [{ sheetName: "Reconciliation", titleLines: ["BANK RECONCILIATION STATEMENT", ...sub, `As of ${fmtDate(end)}`],
        columns: [{ header: "", key: "label", width: 70 }, { header: "Detail", key: "detail", money: true }, { header: "Amount", key: "amount", money: true }], rows }]);
      return;
    }
    if (!table) return;
    downloadWorkbook(`${titleOf} ${acct.name} ${key === "monthly" ? year : month}.xlsx`, [{ sheetName: titleOf.slice(0, 30), titleLines: [titleOf.toUpperCase(), ...sub], columns: table.cols, rows: table.rows }]);
  }

  if (!accounts.length) return <div className="card p-6 text-sm">Add a bank account first under <a className="underline" href="/dashboard/bank/accounts?new=1">Bank Accounts</a>.</div>;
  const rec = data?.recons.find((r: any) => r.period_end === end);

  return (
    <div className="flex flex-col gap-4">
      <div className="card p-4 grid grid-cols-1 md:grid-cols-4 gap-2.5 items-end no-print">
        <div className="md:col-span-2"><Field label="Bank account"><select className="input" value={acctId} onChange={(e) => setAcctId(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{acctLabel(a)}</option>)}</select></Field></div>
        <Field label={key === "monthly" ? "Year (pick any month)" : "Month"}><input type="month" className="input" value={month} onChange={(e) => setMonth(e.target.value)} /></Field>
        <div className="flex gap-2">
          <button onClick={exportExcel} disabled={loading || !data} className="btn-ghost flex-1"><FileSpreadsheet size={14} /> Excel</button>
          <button onClick={() => window.print()} disabled={loading || !data} className="btn-ghost flex-1"><Printer size={14} /> PDF</button>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5 no-print">
        {REPORTS.map((r) => (
          <button key={r.key} onClick={() => setKey(r.key)} className="text-xs font-semibold rounded-full border px-3 py-1.5"
            style={key === r.key ? { background: "var(--accent)", color: "var(--accent-ink)", borderColor: "var(--accent)" } : { borderColor: "var(--line)" }}>{r.label}</button>
        ))}
      </div>
      <Notice message={message} onClose={() => setMessage(null)} />
      {loading && <div className="card p-5 text-sm" style={{ color: "var(--faint)" }}>Preparing the report…</div>}
      {!loading && key === "statement" && recon && acct && (
        <>
          {rec?.status !== "Approved" && <div className="text-xs text-amber-700 no-print">{rec ? `This month's reconciliation is ${rec.status} — figures are live, not final.` : "No reconciliation has been started for this month — figures are live, not final."}</div>}
          <BankReconStatement r={recon} title={acctLabel(acct)} subtitle={`${fmtDate(start)} – ${fmtDate(end)}`} currency={acct.currency} />
        </>
      )}
      {!loading && key !== "statement" && table && acct && (
        <div className="card overflow-auto print-area">
          <div className="p-3 print:p-0">
            <div className="font-display font-bold">{titleOf}</div>
            <div className="text-xs" style={{ color: "var(--sub)" }}>{acctLabel(acct)} · {key === "monthly" ? `Year ${year}` : `${fmtDate(start)} – ${fmtDate(end)}`}{table.note ? ` · ${table.note}` : ""}</div>
          </div>
          <table className="w-full min-w-[900px] text-sm report-table">
            <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>{table.cols.map((c) => <th key={c.key} className={`p-2.5 ${c.money ? "text-right" : "text-left"}`}>{c.header}</th>)}</tr></thead>
            <tbody>
              {!table.rows.length && <tr><td colSpan={table.cols.length} className="p-5 text-center" style={{ color: "var(--faint)" }}>Nothing to report for this period.</td></tr>}
              {table.rows.map((r, i) => (
                <tr key={i} className="border-b last:border-0 align-top" style={{ borderColor: "var(--line)" }}>
                  {table.cols.map((c) => <td key={c.key} className={`p-2.5 ${c.money ? "text-right whitespace-nowrap" : ""} ${c.key === "note" || c.key === "details" ? "text-xs max-w-[420px]" : ""}`}>
                    {c.money ? (r[c.key] === "" || r[c.key] === undefined ? "" : money(r[c.key], acct.currency)) : String(r[c.key] ?? "")}</td>)}
                </tr>
              ))}
            </tbody>
            {table.rows.length > 0 && table.cols.some((c) => c.key === "amount" && c.money) && key !== "matched" && (
              <tfoot><tr className="font-bold border-t" style={{ borderColor: "var(--line)" }}>
                {table.cols.map((c, i) => <td key={c.key} className={`p-2.5 ${c.money ? "text-right" : ""}`}>{i === 0 ? `Total (${table.rows.length})` : c.key === "amount" ? money(table.rows.reduce((s, r) => s + Number(r.amount || 0), 0), acct.currency) : ""}</td>)}
              </tr></tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  );
}

function describe(a: any) {
  const n = a.details?.new, o = a.details?.old;
  if (a.entity === "bank_imports") return `${n?.file_name ?? o?.file_name ?? ""} · ${n?.source ?? ""} · ${n?.rows ?? ""} lines${n?.status === "Voided" ? ` · VOIDED: ${n.void_reason ?? ""}` : ""}`;
  if (a.entity === "bank_matches") return `${n?.match_type ?? ""} ${n?.confidence ?? ""}% · ${o?.status && o.status !== n?.status ? `${o.status} → ` : ""}${n?.status ?? o?.status ?? ""}${n?.difference && Number(n.difference) !== 0 ? ` · difference ${n.difference}` : ""}`;
  if (a.entity === "bank_reconciliations") return `${n?.period_end ?? o?.period_end ?? ""} · ${o?.status && o.status !== n?.status ? `${o.status} → ` : ""}${n?.status ?? ""}${n?.self_approved ? " (self-approved)" : ""}`;
  if (a.entity === "bank_transactions") {
    const ch = ["status", "category", "resolution", "remarks"].filter((k) => o?.[k] !== n?.[k]).map((k) => `${k}: ${o?.[k] ?? "—"} → ${n?.[k] ?? "—"}`);
    return `${n?.txn_date ?? ""} ${n?.reference ?? ""} ${n?.amount ?? ""} · ${ch.join("; ")}`;
  }
  if (a.entity === "bank_accounts") return `${n?.name ?? o?.name ?? ""}${o && n ? " · details changed" : ""}`;
  return "";
}
