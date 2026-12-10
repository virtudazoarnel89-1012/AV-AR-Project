import { createClient } from "@/lib/supabase/server";
import KPICard from "@/components/KPICard";
import DashboardCharts from "@/components/DashboardCharts";
import { Users, DollarSign, TrendingUp, AlertTriangle, FileStack, Calendar } from "lucide-react";

// Server Component: fetches live data from Supabase on every request.
export default async function DashboardPage() {
  const supabase = await createClient();

  const [{ count: customerCount }, { data: invoices }, { data: uploads }] = await Promise.all([
    supabase.from("customers").select("*", { count: "exact", head: true }),
    supabase.from("invoice_aging_current").select("*"),
    supabase.from("uploads").select("*").order("upload_date", { ascending: false }),
  ]);

  const outstanding = (invoices ?? []).reduce((s, i) => s + Number(i.balance), 0);
  const overdueCount = (invoices ?? []).filter((i) => i.aging_bucket !== "Current" && Number(i.balance) > 0).length;
  const lastUpload = uploads?.[0]?.upload_date
    ? new Date(uploads[0].upload_date).toLocaleDateString()
    : "—";

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <KPICard icon={<Users size={16} />} label="Total Customers" value={String(customerCount ?? 0)} />
        <KPICard icon={<DollarSign size={16} />} label="Total Outstanding AR" value={`₱${outstanding.toLocaleString()}`} />
        <KPICard icon={<TrendingUp size={16} />} label="This Month Collection" value="—" sub="Wire to collections table" />
        <KPICard icon={<AlertTriangle size={16} />} label="Overdue Accounts" value={String(overdueCount)} />
        <KPICard icon={<FileStack size={16} />} label="Uploaded Files" value={String(uploads?.length ?? 0)} />
        <KPICard icon={<Calendar size={16} />} label="Last Upload" value={lastUpload} />
      </div>

      <DashboardCharts invoices={invoices ?? []} uploads={uploads ?? []} />
    </div>
  );
}
