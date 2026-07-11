"use client";

import { createClient } from "@/lib/supabase/client";
import { BarChart3, Download } from "lucide-react";

const REPORTS = ["Monthly AR Summary", "Customer Ledger", "Outstanding Balance", "Overdue Report", "Collection Efficiency", "Aging Report"];

export default function ReportsPage() {
  const supabase = createClient();

  async function exportCSV(name: string) {
    const { data } = await supabase.from("invoice_aging").select("invoice_number, customer_id, amount, balance, days_outstanding, aging_bucket");
    if (!data) return;
    const header = "Invoice No,Customer ID,Amount,Balance,Days Outstanding,Aging Bucket\n";
    const body = data.map((r) => `${r.invoice_number},${r.customer_id},${r.amount},${r.balance},${r.days_outstanding},${r.aging_bucket}`).join("\n");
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
