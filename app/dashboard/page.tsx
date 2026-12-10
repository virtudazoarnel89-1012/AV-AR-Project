import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/fetch-all";
import { buildDashboard, type MonthPoint } from "@/lib/ar-dashboard";
import ArDashboard from "@/components/ArDashboard";
import { FileSpreadsheet, ArrowRight } from "lucide-react";

export const dynamic = "force-dynamic";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Accounts Receivable Dashboard — mirrors the DASHBOARD PARTS sheet. ?asof=<upload id> picks the report date.
export default async function DashboardPage({ searchParams }: { searchParams: { asof?: string } }) {
  const supabase = await createClient();

  const { data: uploads } = await supabase
    .from("ar_upload_totals")
    .select("upload_id, reporting_month, reporting_year, as_of_date, net_balance, invoices, source_total, file_name")
    .eq("status", "Active").gt("invoices", 0)
    .order("as_of_date", { ascending: false });

  if (!uploads?.length) {
    return (
      <div className="card p-8 text-center">
        <FileSpreadsheet className="mx-auto mb-3" style={{ color: "var(--accent)" }} />
        <div className="font-display text-xl font-bold mb-1">No AR data yet</div>
        <p className="text-sm mb-4" style={{ color: "var(--sub)" }}>Import your NetSuite A/R Aging Detail (one month or the whole year's workbook).</p>
        <Link href="/dashboard/uploads" className="btn-accent inline-flex">Go to Uploads <ArrowRight size={14} /></Link>
      </div>
    );
  }

  const selected = uploads.find((u: any) => u.upload_id === searchParams.asof) ?? uploads[0];

  const rows = await fetchAll((f, t) => supabase.from("invoice_aging")
    .select("balance, days_outstanding, transaction_type, remarks, memo, customer_id, customers(customer_code, name)")
    .eq("upload_id", selected.upload_id).neq("balance", 0).order("id").range(f, t));

  const months: MonthPoint[] = uploads.map((u: any) => ({
    upload_id: u.upload_id, as_of_date: u.as_of_date, net: Number(u.net_balance),
    label: `${MONTHS[Number(String(u.as_of_date).slice(5, 7)) - 1]} ${String(u.as_of_date).slice(2, 4)}`,
  }));
  // One point per month-end: if a month was uploaded twice, the newest upload wins.
  const perMonth = new Map<string, MonthPoint>();
  for (const m of [...months].reverse()) perMonth.set(m.as_of_date.slice(0, 7), m);
  if (perMonth.get(selected.as_of_date.slice(0, 7))?.upload_id !== selected.upload_id) {
    perMonth.set(selected.as_of_date.slice(0, 7), months.find((m) => m.upload_id === selected.upload_id)!);
  }

  const model = buildDashboard(
    rows.map((r: any) => ({
      balance: Number(r.balance), days: r.days_outstanding, type: r.transaction_type, remarks: r.remarks, memo: r.memo,
      customer_id: r.customer_id, code: r.customers?.customer_code ?? "", name: r.customers?.name ?? "(no customer)",
    })),
    {
      asOf: selected.as_of_date,
      sourceLabel: `${String(selected.reporting_month).toUpperCase()} ${selected.reporting_year}`,
      sourceTotal: selected.source_total === null ? null : Number(selected.source_total),
      months: [...perMonth.values()],
      selectedUploadId: selected.upload_id,
    }
  );

  const options = uploads.map((u: any) => ({ id: u.upload_id, asOf: u.as_of_date, label: `${u.reporting_month} ${u.reporting_year}` }));
  return <ArDashboard model={model} options={options} selectedId={selected.upload_id} />;
}
