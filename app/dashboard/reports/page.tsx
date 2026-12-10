"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, peso, fmtDate } from "@/lib/fetch-all";
import { downloadExcel, type Col } from "@/lib/excel-export";
import { Notice } from "@/components/ui";
import { FileSpreadsheet, Printer } from "lucide-react";

type Report = "summary" | "schedule" | "detail";
const REPORTS: { key: Report; label: string; sub: string }[] = [
  { key: "summary", label: "AR Aging Summary", sub: "One line per customer, grand total at the bottom" },
  { key: "schedule", label: "Monthly AR Schedule", sub: "Net balance per customer per month" },
  { key: "detail", label: "AR Aging Detail", sub: "Every open item, subtotal per customer" },
];
const BUCKETS: Col[] = [
  { header: "Current", key: "current_amt", money: true }, { header: "1–30", key: "d1_30", money: true },
  { header: "31–60", key: "d31_60", money: true }, { header: "61–90", key: "d61_90", money: true },
  { header: "91–120", key: "d91_120", money: true }, { header: "Over 120", key: "over_120", money: true },
  { header: "Credits", key: "credits", money: true }, { header: "Net Balance", key: "net_balance", money: true },
];
const NUM_KEYS = BUCKETS.map((b) => b.key);
const n = (v: any) => Number(v ?? 0);
const money = (v: any) => (n(v) === 0 ? "-" : peso(v));

export default function ReportsPage() {
  const supabase = createClient();
  const [report, setReport] = useState<Report>("summary");
  const [uploads, setUploads] = useState<any[]>([]);
  const [uploadId, setUploadId] = useState("");
  const [customers, setCustomers] = useState<Record<string, any>>({});
  const [periodRows, setPeriodRows] = useState<any[]>([]);
  const [allPeriods, setAllPeriods] = useState<any[]>([]);
  const [detail, setDetail] = useState<any[]>([]);
  const [company, setCompany] = useState<any>(null);
  const [byBrand, setByBrand] = useState(false);
  const [hideZero, setHideZero] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Periods, customers and company header
  useEffect(() => {
    (async () => {
      try {
        const [{ data: ups }, cust, { data: co }] = await Promise.all([
          supabase.from("ar_upload_totals").select("*").eq("status", "Active").order("as_of_date", { ascending: false }),
          fetchAll((f, t) => supabase.from("customers").select("id, customer_code, name, brand").order("id").range(f, t)),
          supabase.from("company_settings").select("*").maybeSingle(),
        ]);
        setUploads(ups ?? []);
        setUploadId(ups?.[0]?.upload_id ?? "");
        setCustomers(Object.fromEntries(cust.map((c: any) => [c.id, c])));
        setCompany(co);
        if (!ups?.length) setLoading(false);
      } catch (e: any) { setError(e.message); setLoading(false); }
    })();
  }, [supabase]);

  // Data for the chosen report
  useEffect(() => {
    if (!uploadId && report !== "schedule") return;
    setLoading(true);
    (async () => {
      try {
        if (report === "summary") {
          setPeriodRows(await fetchAll((f, t) => supabase.from("ar_customer_period").select("*").eq("upload_id", uploadId).order("customer_id").range(f, t)));
        } else if (report === "schedule") {
          setAllPeriods(await fetchAll((f, t) => supabase.from("ar_customer_period").select("upload_id, customer_id, net_balance").order("upload_id").order("customer_id").range(f, t)));
        } else {
          setDetail(await fetchAll((f, t) => supabase.from("invoice_aging")
            .select("id, customer_id, transaction_type, invoice_date, invoice_number, due_date, days_outstanding, aging_bucket, amount, balance, remarks, memo")
            .eq("upload_id", uploadId).neq("balance", 0).order("customer_id").order("invoice_date").order("id").range(f, t)));
        }
      } catch (e: any) { setError(e.message); }
      setLoading(false);
    })();
  }, [supabase, report, uploadId]);

  const upload = uploads.find((u) => u.upload_id === uploadId);
  const asOfText = upload ? `As of ${fmtDate(upload.as_of_date)}` : "";
  const companyName = company?.company_name && company.company_name !== "Your Company" ? company.company_name : "Accounts Receivable";

  // ---------- AR Aging Summary ----------
  const summary = useMemo(() => {
    const rows = periodRows
      .map((p) => ({ ...p, code: customers[p.customer_id]?.customer_code ?? "", name: customers[p.customer_id]?.name ?? "(no customer)", brand: customers[p.customer_id]?.brand ?? "Other" }))
      .filter((r) => !hideZero || Math.abs(n(r.net_balance)) >= 0.005 || n(r.receivable) !== 0)
      .sort((a, b) => (byBrand ? a.brand.localeCompare(b.brand) : 0) || a.code.localeCompare(b.code) || a.name.localeCompare(b.name));
    const total = (list: any[]) => Object.fromEntries(NUM_KEYS.map((k) => [k, list.reduce((s, r) => s + n(r[k]), 0)]));
    const lines: any[] = [];
    if (byBrand) {
      for (const brand of [...new Set(rows.map((r) => r.brand))]) {
        const group = rows.filter((r) => r.brand === brand);
        lines.push({ _header: true, name: brand });
        lines.push(...group);
        lines.push({ _bold: true, code: "", name: `Total ${brand}`, ...total(group) });
      }
    } else lines.push(...rows);
    const grand: Record<string, any> = { _bold: true, _grand: true, code: "", name: "GRAND TOTAL", ...total(rows) };
    return { lines, grand, count: rows.length };
  }, [periodRows, customers, byBrand, hideZero]);

  // ---------- Monthly AR Schedule ----------
  const schedule = useMemo(() => {
    const months = [...uploads].sort((a, b) => String(a.as_of_date).localeCompare(String(b.as_of_date)));
    const ids = new Set(months.map((m) => m.upload_id));
    const map = new Map<string, Record<string, number>>();
    for (const p of allPeriods) {
      if (!ids.has(p.upload_id)) continue;
      const row = map.get(p.customer_id) ?? {};
      row[p.upload_id] = n(p.net_balance);
      map.set(p.customer_id, row);
    }
    const rows = [...map.entries()]
      .map(([cid, vals]) => ({ cid, code: customers[cid]?.customer_code ?? "", name: customers[cid]?.name ?? "(no customer)", vals }))
      .filter((r) => !hideZero || months.some((m) => Math.abs(r.vals[m.upload_id] ?? 0) >= 0.005))
      .sort((a, b) => a.code.localeCompare(b.code));
    const totals = Object.fromEntries(months.map((m) => [m.upload_id, rows.reduce((s, r) => s + (r.vals[m.upload_id] ?? 0), 0)]));
    return { months, rows, totals };
  }, [allPeriods, uploads, customers, hideZero]);

  // ---------- AR Aging Detail ----------
  const detailGroups = useMemo(() => {
    const groups = new Map<string, any[]>();
    for (const d of detail) { const k = d.customer_id ?? "none"; groups.set(k, [...(groups.get(k) ?? []), d]); }
    return [...groups.entries()]
      .map(([cid, items]) => ({ cid, code: customers[cid]?.customer_code ?? "", name: customers[cid]?.name ?? "(no customer)", items, total: items.reduce((s, i) => s + n(i.balance), 0) }))
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [detail, customers]);
  const detailTotal = detailGroups.reduce((s, g) => s + g.total, 0);

  function exportExcel() {
    const title = [companyName, REPORTS.find((r) => r.key === report)!.label, report === "schedule" ? "Monthly net open balance" : asOfText];
    if (report === "summary") {
      downloadExcel({
        fileName: `AR Aging Summary ${upload?.as_of_date ?? ""}.xlsx`, sheetName: "AR Aging Summary", titleLines: title,
        columns: [{ header: "Code", key: "code", width: 14 }, { header: "Customer", key: "name", width: 40 }, ...BUCKETS],
        rows: [...summary.lines.map((l) => (l._header ? { code: l.name } : l)), summary.grand],
      });
    } else if (report === "schedule") {
      const cols: Col[] = [{ header: "Code", key: "code", width: 14 }, { header: "Customer", key: "name", width: 40 },
        ...schedule.months.map((m) => ({ header: `${String(m.reporting_month).slice(0, 3)} ${m.reporting_year}`, key: m.upload_id, money: true }))];
      downloadExcel({
        fileName: "Monthly AR Schedule.xlsx", sheetName: "Monthly AR Schedule", titleLines: title, columns: cols,
        rows: [...schedule.rows.map((r) => ({ code: r.code, name: r.name, ...r.vals })), { code: "", name: "GRAND TOTAL", ...schedule.totals }],
      });
    } else {
      const rows: any[] = [];
      for (const g of detailGroups) {
        rows.push({ type: `${g.code} ${g.name}` });
        g.items.forEach((i) => rows.push({ type: i.transaction_type, date: i.invoice_date, doc: i.invoice_number, due: i.due_date, age: i.days_outstanding, amount: n(i.amount), balance: n(i.balance), remarks: [i.remarks, i.memo].filter(Boolean).join(" | ") }));
        rows.push({ type: `Total - ${g.code} ${g.name}`, balance: g.total });
      }
      rows.push({ type: "GRAND TOTAL", balance: detailTotal });
      downloadExcel({
        fileName: `AR Aging Detail ${upload?.as_of_date ?? ""}.xlsx`, sheetName: "AR Aging Detail", titleLines: title,
        columns: [{ header: "Transaction Type", key: "type", width: 36 }, { header: "Date", key: "date", width: 12 }, { header: "Document Number", key: "doc", width: 18 },
          { header: "Due Date", key: "due", width: 12 }, { header: "Age", key: "age", width: 7 }, { header: "Amount (Gross)", key: "amount", money: true },
          { header: "Open Balance", key: "balance", money: true }, { header: "Remarks / Memo", key: "remarks", width: 40 }],
        rows,
      });
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="no-print grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {REPORTS.map((r) => (
          <button key={r.key} onClick={() => setReport(r.key)} className="card p-3.5 text-left"
            style={report === r.key ? { borderColor: "var(--accent)", boxShadow: "0 0 0 1px var(--accent)" } : undefined}>
            <div className="font-semibold text-sm">{r.label}</div>
            <div className="text-xs" style={{ color: "var(--sub)" }}>{r.sub}</div>
          </button>
        ))}
      </div>

      <div className="no-print flex flex-wrap gap-2.5 items-center">
        {report !== "schedule" && (
          <select className="input w-auto" value={uploadId} onChange={(e) => setUploadId(e.target.value)}>
            {uploads.map((u) => <option key={u.upload_id} value={u.upload_id}>{u.reporting_month} {u.reporting_year} — as of {fmtDate(u.as_of_date)}</option>)}
          </select>
        )}
        {report === "summary" && <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={byBrand} onChange={(e) => setByBrand(e.target.checked)} /> Subtotal by brand</label>}
        {report !== "detail" && <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={hideZero} onChange={(e) => setHideZero(e.target.checked)} /> Hide zero balances</label>}
        <div className="flex gap-2 ml-auto">
          <button onClick={exportExcel} disabled={loading || !uploads.length} className="btn-accent"><FileSpreadsheet size={14} /> Excel</button>
          <button onClick={() => window.print()} disabled={loading || !uploads.length} className="btn-ghost"><Printer size={14} /> Print / PDF</button>
        </div>
      </div>

      <Notice message={error ? { kind: "error", text: error } : null} onClose={() => setError(null)} />

      {!uploads.length && !loading && (
        <div className="card p-8 text-center text-sm" style={{ color: "var(--sub)" }}>No uploads yet. <Link href="/dashboard/uploads" className="underline">Import your NetSuite aging</Link> first.</div>
      )}

      {uploads.length > 0 && (
        <div className="card p-4 print-sheet">
          <div className="mb-3">
            <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--sub)" }}>{companyName}</div>
            <div className="font-display text-xl font-bold">{REPORTS.find((r) => r.key === report)!.label}</div>
            <div className="text-sm" style={{ color: "var(--sub)" }}>{report === "schedule" ? `Net open balance per month · ${schedule.months.length} months` : asOfText}</div>
          </div>
          {loading ? <div className="text-sm py-6" style={{ color: "var(--sub)" }}>Loading…</div> : (
            <div className="overflow-auto">
              {report === "summary" && (
                <table className="w-full min-w-[1000px] text-sm report-table">
                  <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
                    <th className="text-left p-2">Code</th><th className="text-left p-2">Customer</th>
                    {BUCKETS.map((b) => <th key={b.key} className="text-right p-2 whitespace-nowrap">{b.header}</th>)}
                  </tr></thead>
                  <tbody>
                    {summary.lines.map((l, i) => l._header ? (
                      <tr key={i}><td colSpan={10} className="p-2 pt-4 font-bold text-xs uppercase tracking-wide" style={{ color: "var(--accent)" }}>{l.name}</td></tr>
                    ) : (
                      <tr key={i} className={`border-b ${l._bold ? "font-bold" : ""}`} style={{ borderColor: "var(--line)", background: l._bold ? "var(--muted)" : undefined }}>
                        <td className="p-2 whitespace-nowrap">{l.code}</td>
                        <td className="p-2">{l._bold ? l.name : <Link href={`/dashboard/customers/${l.customer_id}`} className="hover:underline">{l.name}</Link>}</td>
                        {BUCKETS.map((b) => <td key={b.key} className={`p-2 text-right whitespace-nowrap ${b.key === "net_balance" ? "font-semibold" : ""} ${b.key === "over_120" && n(l[b.key]) > 0 ? "text-red-600" : ""}`}>{money(l[b.key])}</td>)}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr className="font-bold border-t-2" style={{ borderColor: "var(--text)" }}>
                    <td className="p-2"></td><td className="p-2">GRAND TOTAL ({summary.count} customers)</td>
                    {BUCKETS.map((b) => <td key={b.key} className="p-2 text-right whitespace-nowrap">{money(summary.grand[b.key])}</td>)}
                  </tr></tfoot>
                </table>
              )}

              {report === "schedule" && (
                schedule.months.length === 0 ? <div className="text-sm py-6" style={{ color: "var(--sub)" }}>No monthly uploads.</div> :
                <table className="w-full text-sm report-table" style={{ minWidth: 360 + schedule.months.length * 120 }}>
                  <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
                    <th className="text-left p-2">Code</th><th className="text-left p-2">Customer</th>
                    {schedule.months.map((m) => <th key={m.upload_id} className="text-right p-2 whitespace-nowrap">{String(m.reporting_month).slice(0, 3)} {m.reporting_year}</th>)}
                  </tr></thead>
                  <tbody>
                    {schedule.rows.map((r) => (
                      <tr key={r.cid} className="border-b" style={{ borderColor: "var(--line)" }}>
                        <td className="p-2 whitespace-nowrap">{r.code}</td>
                        <td className="p-2"><Link href={`/dashboard/customers/${r.cid}`} className="hover:underline">{r.name}</Link></td>
                        {schedule.months.map((m) => <td key={m.upload_id} className="p-2 text-right whitespace-nowrap">{r.vals[m.upload_id] === undefined ? "-" : money(r.vals[m.upload_id])}</td>)}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr className="font-bold border-t-2" style={{ borderColor: "var(--text)" }}>
                    <td className="p-2"></td><td className="p-2">GRAND TOTAL</td>
                    {schedule.months.map((m) => <td key={m.upload_id} className="p-2 text-right whitespace-nowrap">{money(schedule.totals[m.upload_id])}</td>)}
                  </tr></tfoot>
                </table>
              )}

              {report === "detail" && (
                <table className="w-full min-w-[1000px] text-sm report-table">
                  <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
                    <th className="text-left p-2">Type</th><th className="text-left p-2">Date</th><th className="text-left p-2">Document</th>
                    <th className="text-left p-2">Due date</th><th className="text-right p-2">Age</th><th className="text-right p-2">Amount (Gross)</th>
                    <th className="text-right p-2">Open Balance</th><th className="text-left p-2">Remarks / Memo</th>
                  </tr></thead>
                  <tbody>
                    {detailGroups.map((g) => (
                      <Fragment key={g.cid}>
                        <tr><td colSpan={8} className="p-2 pt-4 font-bold">
                          <Link href={`/dashboard/customers/${g.cid}`} className="hover:underline">{g.code} {g.name}</Link>
                        </td></tr>
                        {g.items.map((i) => (
                          <tr key={i.id} className="border-b" style={{ borderColor: "var(--line)" }}>
                            <td className="p-2">{i.transaction_type ?? "—"}</td><td className="p-2 whitespace-nowrap">{fmtDate(i.invoice_date)}</td>
                            <td className="p-2">{i.invoice_number}</td><td className="p-2 whitespace-nowrap">{fmtDate(i.due_date)}</td>
                            <td className={`p-2 text-right ${i.days_outstanding > 120 && n(i.balance) > 0 ? "text-red-600" : ""}`}>{i.days_outstanding}</td>
                            <td className="p-2 text-right whitespace-nowrap">{money(i.amount)}</td>
                            <td className="p-2 text-right whitespace-nowrap font-semibold">{money(i.balance)}</td>
                            <td className="p-2 text-xs max-w-[260px]" style={{ color: "var(--sub)" }}>{[i.remarks, i.memo].filter(Boolean).join(" · ")}</td>
                          </tr>
                        ))}
                        <tr className="font-bold" style={{ background: "var(--muted)" }}>
                          <td className="p-2" colSpan={6}>Total - {g.code} {g.name}</td><td className="p-2 text-right whitespace-nowrap">{money(g.total)}</td><td></td>
                        </tr>
                      </Fragment>
                    ))}
                  </tbody>
                  <tfoot><tr className="font-bold border-t-2" style={{ borderColor: "var(--text)" }}>
                    <td className="p-2" colSpan={6}>GRAND TOTAL ({detail.length.toLocaleString()} open items)</td>
                    <td className="p-2 text-right whitespace-nowrap">{money(detailTotal)}</td><td></td>
                  </tr></tfoot>
                </table>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
