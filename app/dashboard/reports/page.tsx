"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, fmtDate, todayISO } from "@/lib/fetch-all";
import { downloadWorkbook } from "@/lib/excel-export";
import * as R from "@/lib/reports";
import ReportView from "@/components/ReportView";
import { Notice } from "@/components/ui";
import { FileSpreadsheet, Printer, Lock } from "lucide-react";
import { useUnit } from "@/lib/use-unit";
import { monthGroups, combineTotals, unitTitle } from "@/lib/business-unit";

type Key = "summary" | "detail" | "schedule" | "outstanding" | "unapplied" | "short" | "long" | "movement" | "collection" | "performance" | "soa";
type Source = "aging" | "months" | "collections" | "soa";

const REPORTS: { key: Key; group: string; label: string; source: Source }[] = [
  { key: "summary", group: "Aging", label: "AR Aging Summary", source: "aging" },
  { key: "detail", group: "Aging", label: "AR Aging Detail", source: "aging" },
  { key: "outstanding", group: "Aging", label: "Customer Outstanding Balance", source: "aging" },
  { key: "long", group: "Aging", label: "Long Outstanding Receivables", source: "aging" },
  { key: "unapplied", group: "Aging", label: "Unapplied Payments & Credits", source: "aging" },
  { key: "short", group: "Aging", label: "Short Payments", source: "aging" },
  { key: "schedule", group: "Trends", label: "Monthly AR Schedule", source: "months" },
  { key: "movement", group: "Trends", label: "Historical AR Movement", source: "months" },
  { key: "collection", group: "Collections", label: "Monthly Collection Report", source: "collections" },
  { key: "performance", group: "Collections", label: "Collection Performance", source: "collections" },
  { key: "soa", group: "Collections", label: "SOA Sending History", source: "soa" },
];
// From the blueprint's 15 reports — these need data the app doesn't hold yet.
const LATER = [
  { label: "Monthly Billing Report", why: "needs all invoices issued (Phase 2 ledger)" },
  { label: "Customer Deposit Report", why: "Phase 5 — deposits" },
  { label: "CWT Monitoring Report", why: "Phase 5 — BIR 2307 tracking" },
  { label: "AP Offset Report", why: "Phase 5 — AP offsets" },
  { label: "Customer Reconciliation Report", why: "Phase 6 — reconciliation center" },
];

export default function ReportsPage() {
  const supabase = createClient();
  const unit = useUnit();
  const year = todayISO().slice(0, 4);
  const [key, setKey] = useState<Key>("summary");
  const [rawUploads, setRawUploads] = useState<any[]>([]);
  const [uploadId, setUploadId] = useState("");
  const [compareId, setCompareId] = useState("");
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(todayISO());
  const [byBrand, setByBrand] = useState(false);
  const [hideZero, setHideZero] = useState(true);
  const [minDays, setMinDays] = useState(120);
  const [maxShort, setMaxShort] = useState<number | null>(null);
  const [company, setCompany] = useState("Accounts Receivable");
  const [customers, setCustomers] = useState<Record<string, any>>({});

  const [aging, setAging] = useState<{ id: string; rows: R.AgingRow[] } | null>(null);
  const [rawPeriods, setPeriods] = useState<R.PeriodRow[] | null>(null);
  const [rawCollections, setCollections] = useState<(R.CollectionRow & { unit: string })[] | null>(null);
  const [rawSoa, setSoa] = useState<(R.SoaRow & { unit: string })[] | null>(null);

  // Month-ends of the chosen unit. "All units" adds Parts + Vehicles of the same month.
  const groups = useMemo(() => monthGroups(rawUploads, unit), [rawUploads, unit]);
  const uploads = useMemo(() => groups.map(combineTotals), [groups]);
  useEffect(() => {
    setUploadId((cur) => groups.some((g) => g.key === cur) ? cur : groups[0]?.key ?? "");
    setCompareId((cur) => groups.some((g) => g.key === cur) ? cur : groups[1]?.key ?? groups[0]?.key ?? "");
  }, [groups]);
  const group = groups.find((g) => g.key === uploadId);
  const agingKey = `${unit}|${uploadId}|${group?.ids.join(",") ?? ""}`;
  // customer balances per month group (sums both units for "All")
  const periods = useMemo(() => {
    if (!rawPeriods) return null;
    const toGroup = new Map<string, string>();
    for (const g of groups) for (const id of g.ids) toGroup.set(id, g.key);
    const sum = new Map<string, R.PeriodRow>();
    for (const p of rawPeriods) {
      const gk = toGroup.get(p.upload_id); if (!gk) continue;
      const k = `${gk}|${p.customer_id}`;
      const cur = sum.get(k) ?? { upload_id: gk, customer_id: p.customer_id, net_balance: 0 };
      cur.net_balance = Math.round((Number(cur.net_balance) + Number(p.net_balance)) * 100) / 100;
      sum.set(k, cur);
    }
    return [...sum.values()];
  }, [rawPeriods, groups]);
  const collections = useMemo(() => rawCollections && rawCollections.filter((c) => unit === "All" || c.unit === unit), [rawCollections, unit]);
  const soa = useMemo(() => rawSoa && rawSoa.filter((c) => unit === "All" || c.unit === unit || c.unit === "All"), [rawSoa, unit]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const meta = REPORTS.find((r) => r.key === key)!;

  // Month-ends, customers, company name
  useEffect(() => {
    (async () => {
      try {
        const [{ data: ups }, cust, { data: co }] = await Promise.all([
          supabase.from("ar_upload_totals").select("*").eq("status", "Active").gt("invoices", 0).order("as_of_date", { ascending: false }),
          fetchAll((f, t) => supabase.from("customers").select("id, customer_code, name, brand").order("id").range(f, t)),
          supabase.from("company_settings").select("company_name").maybeSingle(),
        ]);
        setRawUploads(ups ?? []);
        setCustomers(Object.fromEntries(cust.map((c: any) => [c.id, { code: c.customer_code, name: c.name, brand: c.brand ?? "Other" }])));
        if (co?.company_name && co.company_name !== "Your Company") setCompany(co.company_name);
      } catch (e: any) { setError(e.message); }
      setLoading(false);
    })();
  }, [supabase]);

  // Load only what the chosen report needs (cached once loaded)
  useEffect(() => {
    (async () => {
      if (!Object.keys(customers).length) return; // wait for customer names
      try {
        if (meta.source === "aging" && group && aging?.id !== agingKey) {
          setLoading(true);
          const rows = await fetchAll((f, t) => supabase.from("invoice_aging")
            .select("id, customer_id, transaction_type, invoice_date, invoice_number, due_date, days_outstanding, amount, balance, remarks, memo")
            .in("upload_id", group.ids).neq("balance", 0).order("id").range(f, t));
          setAging({ id: agingKey, rows: rows.map((r: any) => ({
            id: r.id, customer_id: r.customer_id, code: customers[r.customer_id]?.code ?? "", name: customers[r.customer_id]?.name ?? "(no customer)",
            brand: customers[r.customer_id]?.brand ?? "Other", transaction_type: r.transaction_type, invoice_date: r.invoice_date, invoice_number: r.invoice_number,
            due_date: r.due_date, days: r.days_outstanding, amount: Number(r.amount), balance: Number(r.balance), remarks: r.remarks, memo: r.memo,
          })) });
        }
        if (meta.source === "months" && !rawPeriods) {
          setLoading(true);
          setPeriods(await fetchAll((f, t) => supabase.from("ar_customer_period").select("upload_id, customer_id, net_balance").order("upload_id").order("customer_id").range(f, t)));
        }
        if (meta.source === "collections" && !rawCollections) {
          setLoading(true);
          const rows = await fetchAll((f, t) => supabase.from("collections")
            .select("id, business_unit, customer_id, status, follow_up_date, created_at, promise_to_pay, promised_amount, amount_paid, actual_payment_date, payment_reference, customers(customer_code, name), invoices(invoice_number), profiles!collections_collector_id_fkey(full_name)")
            .order("id").range(f, t));
          setCollections(rows.map((r: any) => ({
            id: r.id, unit: r.business_unit ?? "Parts", customer_id: r.customer_id, customer: r.customers?.name ?? "", code: r.customers?.customer_code ?? "", invoice: r.invoices?.invoice_number ?? null,
            collector: r.profiles?.full_name ?? "Unassigned", status: r.status, follow_up_date: r.follow_up_date, created_at: r.created_at,
            promise_to_pay: r.promise_to_pay, promised_amount: r.promised_amount, amount_paid: r.amount_paid, actual_payment_date: r.actual_payment_date, payment_reference: r.payment_reference,
          })));
        }
        if (meta.source === "soa" && !rawSoa) {
          setLoading(true);
          const rows = await fetchAll((f, t) => supabase.from("soa_statements").select("*, customers(customer_code, name), profiles(full_name)").order("id").range(f, t));
          setSoa(rows.map((r: any) => ({ unit: r.business_unit ?? "Parts", created_at: r.created_at, customer: r.customers?.name ?? "", code: r.customers?.customer_code ?? "", as_of_date: r.as_of_date, net_balance: r.net_balance, action: r.action, email_to: r.email_to, template: r.template, by: r.profiles?.full_name ?? "" })));
        }
      } catch (e: any) { setError(e.message); }
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, agingKey, customers]);

  const upload = uploads.find((u) => u.upload_id === uploadId);
  const report: R.ReportOut | null = useMemo(() => {
    const ag = aging?.id === agingKey ? aging.rows : null;
    switch (key) {
      case "summary": return ag && R.agingSummary(ag, { byBrand, hideZero });
      case "detail": return ag && R.agingDetail(ag);
      case "outstanding": return ag && R.customerOutstanding(ag);
      case "unapplied": return ag && R.unappliedCredits(ag);
      case "short": return ag && R.shortPayments(ag, maxShort);
      case "long": return ag && R.longOutstanding(ag, minDays);
      case "schedule": return periods && R.monthlySchedule(uploads, periods, customers, hideZero);
      case "movement": return periods && R.arMovement(uploads, periods, customers, uploadId, compareId);
      case "collection": return collections && R.monthlyCollection(collections, from, to);
      case "performance": return collections && R.collectionPerformance(collections, from, to, todayISO());
      case "soa": return soa && R.soaHistory(soa, from, to);
    }
  }, [key, aging, agingKey, uploadId, periods, collections, soa, uploads, customers, byBrand, hideZero, maxShort, minDays, compareId, from, to]) ?? null;

  const period = `${unitTitle(unit)} · ` + (meta.source === "aging" ? (upload ? `As of ${fmtDate(upload.as_of_date)}` : "")
    : meta.source === "months" ? (key === "movement" ? "Month-end comparison" : `${uploads.length} month-ends`)
    : `${fmtDate(from)} – ${fmtDate(to)}`);

  function exportExcel() {
    if (!report) return;
    const plain = (l: R.Line) => Object.fromEntries(Object.entries(l).filter(([k]) => !k.startsWith("_")));
    downloadWorkbook(`${meta.label} ${period.replace(/[^\w\- ]+/g, "")}.xlsx`, report.sections.map((s) => ({
      sheetName: s.title ?? meta.label,
      titleLines: [company, meta.label, period, ...(s.title ? [s.title] : [])],
      columns: s.columns,
      rows: s.lines.map(plain),
    })));
  }

  const reportGroups = [...new Set(REPORTS.map((r) => r.group))];

  return (
    <div className="flex flex-col gap-4">
      {/* Report picker */}
      <div className="no-print grid grid-cols-1 md:grid-cols-3 gap-3">
        {reportGroups.map((g) => (
          <div key={g} className="card p-3">
            <div className="text-[11px] font-bold uppercase tracking-wider mb-1.5 px-1" style={{ color: "var(--sub)" }}>{g}</div>
            <div className="flex flex-col gap-1">
              {REPORTS.filter((r) => r.group === g).map((r) => (
                <button key={r.key} onClick={() => setKey(r.key)} className="text-left text-sm font-medium px-2.5 py-1.5 rounded-lg"
                  style={key === r.key ? { background: "linear-gradient(180deg, var(--accent), var(--accent2))", color: "var(--accent-ink)", boxShadow: "inset 0 1px 0 rgba(255,255,255,.3)" } : undefined}>
                  {r.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="no-print card p-3 flex flex-wrap gap-2.5 items-center">
        {(meta.source === "aging" || key === "movement") && (
          <label className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--sub)" }}>{key === "movement" ? "To" : "As of"}
            <select className="input w-auto" value={uploadId} onChange={(e) => setUploadId(e.target.value)}>
              {uploads.map((u) => <option key={u.upload_id} value={u.upload_id}>{fmtDate(u.as_of_date)}</option>)}
            </select>
          </label>
        )}
        {key === "movement" && (
          <label className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--sub)" }}>Compare with
            <select className="input w-auto" value={compareId} onChange={(e) => setCompareId(e.target.value)}>
              {uploads.map((u) => <option key={u.upload_id} value={u.upload_id}>{fmtDate(u.as_of_date)}</option>)}
            </select>
          </label>
        )}
        {(meta.source === "collections" || meta.source === "soa") && (
          <>
            <label className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--sub)" }}>From <input type="date" className="input w-auto" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--sub)" }}>To <input type="date" className="input w-auto" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            {[["This month", `${todayISO().slice(0, 8)}01`], ["This year", `${year}-01-01`]].map(([l, f]) => (
              <button key={l} onClick={() => { setFrom(f); setTo(todayISO()); }} className="btn-ghost !py-1.5 text-xs">{l}</button>
            ))}
          </>
        )}
        {key === "summary" && <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={byBrand} onChange={(e) => setByBrand(e.target.checked)} /> Subtotal by brand</label>}
        {(key === "summary" || key === "schedule") && <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={hideZero} onChange={(e) => setHideZero(e.target.checked)} /> Hide zero balances</label>}
        {key === "long" && (
          <label className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--sub)" }}>Past due more than
            <select className="input w-auto" value={minDays} onChange={(e) => setMinDays(+e.target.value)}>
              {[60, 90, 120, 180, 365].map((d) => <option key={d} value={d}>{d} days</option>)}
            </select>
          </label>
        )}
        {key === "short" && (
          <label className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--sub)" }}>Remaining balance
            <select className="input w-auto" value={maxShort ?? ""} onChange={(e) => setMaxShort(e.target.value === "" ? null : +e.target.value)}>
              <option value="">Any amount</option>
              {[1, 100, 1000, 10000].map((v) => <option key={v} value={v}>₱{v.toLocaleString()} or less</option>)}
            </select>
          </label>
        )}
        <div className="flex gap-2 ml-auto">
          <button onClick={exportExcel} disabled={loading || !report} className="btn-accent"><FileSpreadsheet size={14} /> Excel</button>
          <button onClick={() => window.print()} disabled={loading || !report} className="btn-ghost"><Printer size={14} /> Print / PDF</button>
        </div>
      </div>

      <Notice message={error ? { kind: "error", text: error } : null} onClose={() => setError(null)} />

      {!loading && !uploads.length && meta.source !== "collections" && meta.source !== "soa" ? (
        <div className="card p-8 text-center text-sm" style={{ color: "var(--sub)" }}>No uploads yet. <Link href="/dashboard/uploads" className="underline">Import your NetSuite aging</Link> first.</div>
      ) : loading || !report ? (
        <div className="card p-8 text-sm" style={{ color: "var(--sub)" }}>Loading…</div>
      ) : (
        <ReportView title={meta.label} company={company} period={period} report={report} />
      )}

      <div className="no-print card p-3">
        <div className="text-[11px] font-bold uppercase tracking-wider mb-1.5" style={{ color: "var(--sub)" }}>Coming with later phases</div>
        <div className="flex flex-wrap gap-2">
          {LATER.map((l) => (
            <span key={l.label} className="text-xs rounded-full px-2.5 py-1 flex items-center gap-1" style={{ background: "var(--muted)", color: "var(--sub)" }} title={l.why}>
              <Lock size={11} /> {l.label} <span style={{ color: "var(--faint)" }}>· {l.why}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
