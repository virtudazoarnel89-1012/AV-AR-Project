"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import Link from "next/link";
import { Search, PhoneCall } from "lucide-react";

const AGE_COLORS: Record<string, string> = {
  Current: "#0FA968", "1-30": "#E8B93A", "31-60": "#E8931A", "61-90": "#E8641A", "91-120": "#D8432E", "120+": "#B01E2E",
};

export default function ARPage() {
  const supabase = createClient();
  const [rows, setRows] = useState<any[]>([]);
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("invoice_aging_current")
      .select("*, customers(name)")
      .order("days_outstanding", { ascending: false });
    setRows(data ?? []);
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  const filtered = rows.filter((r) =>
    r.invoice_number.toLowerCase().includes(query.toLowerCase()) ||
    r.customers?.name?.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div>
      <div className="relative max-w-xs mb-3">
        <Search size={14} className="absolute left-2.5 top-3 text-slate-400" />
        <input className="w-full border border-slate-200 rounded-lg pl-8 pr-3 py-2 text-sm" placeholder="Search invoices…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="bg-white border border-slate-200 rounded-xl overflow-auto">
        <table className="w-full min-w-[1000px] text-sm">
          <thead><tr className="text-xs text-slate-500 border-b border-slate-200">
            <th className="text-left p-3">Invoice #</th><th className="text-left p-3">Due Date</th><th className="text-left p-3">Customer</th>
            <th className="text-left p-3">Amount</th><th className="text-left p-3">Balance</th><th className="text-left p-3">Days O/S</th>
            <th className="text-left p-3">Aging</th><th className="text-left p-3">Status</th><th className="p-3"></th>
          </tr></thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.id} className="border-b border-slate-100">
                <td className="p-3 font-semibold">{r.invoice_number}</td>
                <td className="p-3">{r.due_date}</td>
                <td className="p-3">{r.customers?.name}</td>
                <td className="p-3">₱{Number(r.amount).toLocaleString()}</td>
                <td className="p-3 font-semibold">₱{Number(r.balance).toLocaleString()}</td>
                <td className="p-3">{r.days_outstanding}</td>
                <td className="p-3">
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ color: AGE_COLORS[r.aging_bucket], background: AGE_COLORS[r.aging_bucket] + "22" }}>
                    {r.aging_bucket}
                  </span>
                </td>
                <td className="p-3">{r.collection_status}</td>
                <td className="p-3">
                  {Number(r.balance) > 0 && (
                    <Link
                      href={`/dashboard/collections?new=1&customer=${r.customer_id ?? ""}&invoice=${r.id}`}
                      className="flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-emerald-700 border border-emerald-200 bg-emerald-50 rounded-md px-2 py-1 w-fit"
                    >
                      <PhoneCall size={12} /> Log follow-up
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
