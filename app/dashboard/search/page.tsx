"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Search } from "lucide-react";

export default function SearchPage() {
  const supabase = createClient();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<any[]>([]);

  async function runSearch(value: string) {
    setQ(value);
    if (!value.trim()) { setResults([]); return; }

    const [{ data: customers }, { data: invoices }] = await Promise.all([
      supabase.from("customers").select("id, name, customer_code").ilike("name", `%${value}%`).limit(10),
      supabase.from("invoices").select("id, invoice_number, balance, customer_id").ilike("invoice_number", `%${value}%`).limit(10),
    ]);

    setResults([
      ...(customers ?? []).map((c) => ({ type: "Customer", label: c.name, sub: c.customer_code })),
      ...(invoices ?? []).map((i) => ({ type: "Invoice", label: i.invoice_number, sub: `Balance: ₱${Number(i.balance).toLocaleString()}` })),
    ]);
  }

  return (
    <div>
      <div className="relative max-w-md mb-4">
        <Search size={15} className="absolute left-3 top-3.5 text-slate-400" />
        <input
          className="w-full border border-slate-200 rounded-lg pl-9 pr-3 py-2.5 text-sm"
          placeholder="Search customer, invoice #…" value={q} onChange={(e) => runSearch(e.target.value)}
        />
      </div>
      {q.trim() && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {results.length === 0 ? (
            <div className="p-5 text-sm text-slate-400">No matches found.</div>
          ) : results.map((r, i) => (
            <div key={i} className="flex justify-between p-3.5 border-b border-slate-100 last:border-0">
              <div>
                <div className="font-semibold text-sm">{r.label}</div>
                <div className="text-xs text-slate-400">{r.sub}</div>
              </div>
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 h-fit">{r.type}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
