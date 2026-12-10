import AiSummary from "@/components/AiSummary";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/fetch-all";
import { buildDashboard, type MonthPoint } from "@/lib/ar-dashboard";
import { monthGroups, unitLabel, unitTitle } from "@/lib/business-unit";
import { getUnit } from "@/lib/unit-server";
import ArDashboard from "@/components/ArDashboard";
import { FileSpreadsheet, ArrowRight } from "lucide-react";

export const dynamic = "force-dynamic";

// Accounts Receivable Dashboard — mirrors the DASHBOARD PARTS sheet, for the business unit chosen
// in the top bar. ?asof=YYYY-MM picks the month-end; "All units" adds Parts and Vehicles together.
export default async function DashboardPage({ searchParams }: { searchParams: { asof?: string } }) {
  const supabase = await createClient();
  const unit = await getUnit();

  const { data: uploads } = await supabase
    .from("ar_upload_totals")
    .select("upload_id, business_unit, reporting_month, reporting_year, as_of_date, upload_date, status, net_balance, invoices, source_total")
    .eq("status", "Active").gt("invoices", 0);

  const groups = monthGroups(uploads ?? [], unit);

  if (!groups.length) {
    return (
      <div className="card p-8 text-center">
        <FileSpreadsheet className="mx-auto mb-3" style={{ color: "var(--accent)" }} />
        <div className="font-display text-xl font-bold mb-1">No {unitLabel(unit)} AR data yet</div>
        <p className="text-sm mb-4" style={{ color: "var(--sub)" }}>Import the NetSuite A/R Aging Detail for {unit === "All" ? "Parts or Vehicles" : unitLabel(unit)}, or switch the business unit at the top.</p>
        <Link href="/dashboard/uploads" className="btn-accent inline-flex">Go to Uploads <ArrowRight size={14} /></Link>
      </div>
    );
  }

  const selected = groups.find((g) => g.key === searchParams.asof) ?? groups[0];

  const rows = await fetchAll((f, t) => supabase.from("invoice_aging")
    .select("balance, days_outstanding, transaction_type, remarks, memo, customer_id, customers(customer_code, name)")
    .in("upload_id", selected.ids).neq("balance", 0).order("id").range(f, t));

  const months: MonthPoint[] = groups.map((g) => ({ upload_id: g.key, as_of_date: g.asOf, net: g.net, label: g.label.replace(/ (\d{2})(\d{2})$/, " $2") }));

  const model = buildDashboard(
    rows.map((r: any) => ({
      balance: Number(r.balance), days: r.days_outstanding, type: r.transaction_type, remarks: r.remarks, memo: r.memo,
      customer_id: r.customer_id, code: r.customers?.customer_code ?? "", name: r.customers?.name ?? "(no customer)",
    })),
    {
      asOf: selected.asOf,
      sourceLabel: `${selected.label.toUpperCase()} · ${unitTitle(unit)}${unit === "All" ? ` (${selected.units.join(" + ")})` : ""}`,
      sourceTotal: selected.sourceTotal,
      months,
      selectedUploadId: selected.key,
    }
  );

  const options = groups.map((g) => ({ id: g.key, asOf: g.asOf, label: g.label, note: unit === "All" && g.units.length < 2 ? `${g.units[0]} only` : "" }));
  return (
    <>
      <ArDashboard model={model} options={options} selectedId={selected.key} unitTitle={unitTitle(unit)} />
      <AiSummary uploadIds={selected.ids} label={`${selected.label} · ${unitTitle(unit)}`} />
    </>
  );
}
