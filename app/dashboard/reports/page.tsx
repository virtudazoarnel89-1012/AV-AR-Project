"use client";

import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/fetch-all";
import { BarChart3, Download } from "lucide-react";

const REPORTS = ["Monthly AR Summary", "Customer Ledger", "Outstanding Balance", "Overdue Report", "Collection Efficiency", "Aging Report"];

export default function ReportsPage() {
  const supabase = createClient();

  async function exportCSV(name: string) {
    // Fetched page by page: the aging has more than 1,000 rows.
    const data = await fetchAll((f, t) => supabase
      .from("invoice_aging_current")
      .select("invoice_number, invoice_date, due_date, amount, balance, days_outstanding, aging_bucket, customers(name, customer_code)")
      .order("days_outstanding", { ascending: false }).order("id").range(f, t));
    if (!data) return;
    // Quote every value so names like "Acme, Inc." don't break the columns.
    const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header = ["Customer Code", "Customer", "Invoice No", "Invoice Date", "Due Date", "Amount", "Balance", "Days Past Due", "Aging Bucket"].map(q).join(",") + "\n";
    const body = data.map((r: any) => [r.customers?.customer_code, r.customers?.name, r.invoice_number, r.invoice_date, r.due_date, r.amount, r.balance, r.days_outstanding, r.aging_bucket].map(q).join(",")).join("\n");
    const blob = new Blob([header + body], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${name.replace(/\s+/g, "_")}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
      {REPORTS.map((r) => (
        <div key={r} className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center gap-2 mb-2.5">
            <BarChart3 size={16} className="text-emerald-600" />
            <div className="font-bold text-sm">{r}</div>
          </div>
          <div className="flex gap-2">
            <button onClick={() => exportCSV(r)} className="flex items-center gap-1 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold">
              <Download size={12} /> CSV
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
