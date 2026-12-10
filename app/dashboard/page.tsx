import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fetchAll, peso, pesoShort, fmtDate, todayISO } from "@/lib/fetch-all";
import { isBroken, isOverdueFollowUp, isDueToday } from "@/lib/collections";
import DashboardCharts from "@/components/DashboardCharts";
import {
  Wallet, Scale, AlertTriangle, CalendarCheck, HandCoins, Undo2, Hourglass, Users,
  TriangleAlert, Clock, FileSpreadsheet, PhoneCall, ArrowRight,
} from "lucide-react";

export const dynamic = "force-dynamic";

// Server Component: every figure comes from the database (latest active NetSuite upload + collection records).
export default async function DashboardPage() {
  const supabase = await createClient();

  const [summary, uploadTotals, collections, oldest, recentUploads] = await Promise.all([
    fetchAll((f, t) => supabase.from("ar_customer_summary").select("*").order("customer_id").range(f, t)),
    supabase.from("ar_upload_totals").select("*").eq("status", "Active").gt("invoices", 0).order("as_of_date"),
    fetchAll((f, t) => supabase.from("collections")
      .select("id, customer_id, status, follow_up_date, next_follow_up_date, promise_to_pay, promised_amount, amount_paid, actual_payment_date, payment_reference, updated_at, created_at, customers(name)")
      .order("id").range(f, t)),
    supabase.from("invoice_aging_current").select("id, invoice_number, balance, days_outstanding, customer_id, customers(name)")
      .gt("balance", 0).order("days_outstanding", { ascending: false }).limit(4),
    supabase.from("uploads").select("id, file_name, reporting_month, reporting_year, upload_date").order("upload_date", { ascending: false }).limit(5),
  ]);

  const sum = (k: string) => summary.reduce((s: number, r: any) => s + Number(r[k] ?? 0), 0);
  const monthStart = todayISO().slice(0, 8) + "01";
  const collectedThisMonth = collections
    .filter((c: any) => c.actual_payment_date && c.actual_payment_date >= monthStart)
    .reduce((s: number, c: any) => s + Number(c.amount_paid ?? 0), 0);
  const activeCustomers = summary.filter((r: any) => r.status === "Active").length;
  const withBalance = summary.filter((r: any) => Number(r.receivable) > 0).length;
  const overdueCustomers = summary.filter((r: any) => Number(r.overdue) > 0).length;
  const receivable = sum("receivable");
  const overdue = sum("overdue");
  const latest = uploadTotals.data?.[uploadTotals.data.length - 1];

  const kpis = [
    { label: "Total Accounts Receivable", value: pesoShort(receivable), sub: `Open invoices · ${withBalance} customers`, icon: Wallet },
    { label: "Total Outstanding Balance", value: pesoShort(sum("net_balance")), sub: "Net of unapplied credits", icon: Scale },
    { label: "Total Overdue", value: pesoShort(overdue), sub: `${receivable ? ((overdue / receivable) * 100).toFixed(1) : 0}% of AR · ${overdueCustomers} customers`, icon: AlertTriangle, tone: "danger" },
    { label: "Total Current", value: pesoShort(sum("current_amt")), sub: "Not yet due", icon: CalendarCheck, tone: "accent" },
    { label: "Collections This Month", value: pesoShort(collectedThisMonth), sub: "Recorded in Collection Monitoring", icon: HandCoins, tone: "accent" },
    { label: "Unapplied Credits", value: pesoShort(sum("unapplied_credits")), sub: "Credit memos / payments not applied", icon: Undo2 },
    { label: "Outstanding Over 90 Days", value: pesoShort(sum("over_90")), sub: `${receivable ? ((sum("over_90") / receivable) * 100).toFixed(1) : 0}% of AR · ${pesoShort(sum("over_120"))} over 120`, icon: Hourglass, tone: "danger" },
    { label: "Active Customers", value: String(activeCustomers), sub: `${summary.length} in customer master`, icon: Users },
  ];

  // Urgent actions: broken promises, overdue follow-ups, oldest receivables.
  const broken = collections.filter(isBroken);
  const overdueFU = collections.filter((c: any) => isOverdueFollowUp(c) && !isBroken(c));
  const urgent = [
    ...broken.slice(0, 3).map((c: any) => ({
      key: "b" + c.id, href: `/dashboard/customers/${c.customer_id}`, title: `${c.customers?.name ?? "Customer"} — broken promise`,
      sub: `${peso(c.promised_amount)} promised ${fmtDate(c.promise_to_pay)}`,
    })),
    ...overdueFU.slice(0, 2).map((c: any) => ({
      key: "f" + c.id, href: `/dashboard/customers/${c.customer_id}`, title: `${c.customers?.name ?? "Customer"} — follow-up overdue`,
      sub: `Was due ${fmtDate(c.next_follow_up_date || c.follow_up_date)} · ${c.status}`,
    })),
    ...(oldest.data ?? []).map((i: any) => ({
      key: "i" + i.id, href: `/dashboard/customers/${i.customer_id}`, title: `${i.customers?.name ?? "Customer"} — ${i.invoice_number}`,
      sub: `${peso(i.balance)} · ${i.days_outstanding} days overdue`,
    })),
  ].slice(0, 6);

  // Recent activity: uploads + collection updates.
  const activity = [
    ...(recentUploads.data ?? []).map((u: any) => ({
      key: "u" + u.id, at: u.upload_date, icon: "upload" as const,
      text: `AR aging uploaded for ${u.reporting_month} ${u.reporting_year}`, sub: u.file_name,
    })),
    ...[...collections].sort((a: any, b: any) => (b.updated_at ?? "").localeCompare(a.updated_at ?? "")).slice(0, 8).map((c: any) => ({
      key: "c" + c.id, at: c.updated_at, icon: "collection" as const,
      text: `${c.customers?.name ?? "Customer"} — ${c.status}`,
      sub: c.amount_paid ? `${peso(c.amount_paid)} paid${c.payment_reference ? ` · ${c.payment_reference}` : ""}` : c.promise_to_pay ? `Promise ${fmtDate(c.promise_to_pay)} · ${peso(c.promised_amount)}` : "Follow-up logged",
    })),
  ].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "")).slice(0, 8);

  const followToday = collections.filter(isDueToday).length;

  if (summary.every((r: any) => Number(r.open_items) === 0)) {
    return (
      <div className="card p-8 text-center">
        <FileSpreadsheet className="mx-auto mb-3" style={{ color: "var(--accent)" }} />
        <div className="font-display text-xl font-bold mb-1">No AR data yet</div>
        <p className="text-sm mb-4" style={{ color: "var(--sub)" }}>Import your NetSuite A/R Aging Detail to fill the dashboard.</p>
        <Link href="/dashboard/uploads" className="btn-accent inline-flex">Go to Uploads <ArrowRight size={14} /></Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {latest && (
        <div className="text-xs" style={{ color: "var(--sub)" }}>
          Showing the NetSuite aging <b style={{ color: "var(--text)" }}>as of {fmtDate(latest.as_of_date)}</b> ({latest.invoices.toLocaleString()} open items). Days past due are counted as of that date.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpis.map(({ label, value, sub, icon: Icon, tone }) => (
          <div key={label} className="card p-4 flex flex-col gap-1.5">
            <div className="flex justify-between items-start gap-2">
              <span className="text-xs font-semibold" style={{ color: "var(--sub)" }}>{label}</span>
              <Icon size={16} style={{ color: tone === "danger" ? "var(--danger)" : "var(--accent)" }} />
            </div>
            <div className="font-display text-2xl font-bold" style={{ color: tone === "danger" ? "var(--danger)" : tone === "accent" ? "var(--accent)" : "var(--text)" }}>{value}</div>
            <div className="text-[11px]" style={{ color: "var(--faint)" }}>{sub}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Urgent actions */}
        <div className="card p-4">
          <div className="flex items-center gap-2 mb-1"><TriangleAlert size={18} style={{ color: "var(--warn)" }} /><h2 className="font-display text-lg font-bold">Urgent Actions</h2></div>
          <p className="text-xs mb-3" style={{ color: "var(--sub)" }}>
            {broken.length} broken promise{broken.length === 1 ? "" : "s"} · {overdueFU.length} overdue follow-up{overdueFU.length === 1 ? "" : "s"} · {followToday} due today
          </p>
          <div className="flex flex-col gap-2">
            {urgent.length === 0 && <div className="text-sm" style={{ color: "var(--sub)" }}>Nothing urgent right now.</div>}
            {urgent.map((u) => (
              <Link key={u.key} href={u.href} className="flex items-center gap-3 rounded-lg border px-3 py-2.5 hover:bg-slate-50" style={{ borderColor: "rgba(248,113,113,0.35)" }}>
                <TriangleAlert size={14} style={{ color: "var(--danger)" }} className="shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold truncate">{u.title}</div>
                  <div className="text-xs" style={{ color: "var(--sub)" }}>{u.sub}</div>
                </div>
                <ArrowRight size={14} style={{ color: "var(--faint)" }} />
              </Link>
            ))}
          </div>
          <Link href="/dashboard/collections" className="btn-accent w-full mt-3">Open Collection Monitoring <ArrowRight size={14} /></Link>
        </div>

        {/* Recent activity */}
        <div className="card p-4">
          <div className="flex items-center gap-2 mb-1"><Clock size={18} /><h2 className="font-display text-lg font-bold">Recent Activity</h2></div>
          <p className="text-xs mb-3" style={{ color: "var(--sub)" }}>Latest uploads and collection updates</p>
          <div className="flex flex-col">
            {activity.length === 0 && <div className="text-sm" style={{ color: "var(--sub)" }}>No activity yet.</div>}
            {activity.map((a) => (
              <div key={a.key} className="flex items-start gap-3 py-2.5 border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                {a.icon === "upload"
                  ? <FileSpreadsheet size={15} className="mt-0.5 shrink-0" style={{ color: "var(--info)" }} />
                  : <PhoneCall size={15} className="mt-0.5 shrink-0" style={{ color: "var(--warn)" }} />}
                <div className="min-w-0 flex-1">
                  <div className="text-sm truncate">{a.text}</div>
                  <div className="text-xs truncate" style={{ color: "var(--faint)" }}>{timeAgo(a.at)} · {a.sub}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <DashboardCharts summary={summary} uploadTotals={uploadTotals.data ?? []} collections={collections} />
    </div>
  );
}

function timeAgo(iso: string | null) {
  if (!iso) return "";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d}d ago` : fmtDate(iso);
}
