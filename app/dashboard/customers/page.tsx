"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { Search, Plus } from "lucide-react";

type Customer = {
  id: string; customer_code: string; name: string; credit_limit: number;
  payment_terms: string; contact_person: string; email: string; phone: string; status: string;
};

export default function CustomersPage() {
  const supabase = createClient();
  const [rows, setRows] = useState<Customer[]>([]);
  const [query, setQuery] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ customer_code: "", name: "", credit_limit: "", payment_terms: "Net 30", contact_person: "", email: "", phone: "" });

  const load = useCallback(async () => {
    const { data } = await supabase.from("customers").select("*").order("name");
    setRows(data ?? []);
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  async function addCustomer() {
    if (!form.name.trim() || !form.customer_code.trim()) return;
    const { error } = await supabase.from("customers").insert({
      ...form, credit_limit: parseFloat(form.credit_limit) || 0, status: "Active",
    });
    if (error) { alert(error.message); return; }
    setForm({ customer_code: "", name: "", credit_limit: "", payment_terms: "Net 30", contact_person: "", email: "", phone: "" });
    setShowForm(false);
    load();
  }

  const filtered = rows.filter((c) => c.name.toLowerCase().includes(query.toLowerCase()) || c.customer_code.toLowerCase().includes(query.toLowerCase()));

  return (
    <div>
      <div className="flex justify-between gap-2.5 mb-3 flex-wrap">
        <div className="relative flex-1 min-w-[220px]">
          <Search size={14} className="absolute left-2.5 top-3 text-slate-400" />
          <input className="w-full border border-slate-200 rounded-lg pl-8 pr-3 py-2 text-sm" placeholder="Search customers…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <button onClick={() => setShowForm(!showForm)} className="flex items-center gap-1.5 bg-emerald-600 text-white text-sm font-semibold rounded-lg px-3.5 py-2">
          <Plus size={14} /> Add Customer
        </button>
      </div>

      {showForm && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 mb-4 grid grid-cols-2 md:grid-cols-4 gap-2.5">
          <input className="border rounded-lg px-2.5 py-2 text-sm" placeholder="Code" value={form.customer_code} onChange={(e) => setForm({ ...form, customer_code: e.target.value })} />
          <input className="border rounded-lg px-2.5 py-2 text-sm" placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="border rounded-lg px-2.5 py-2 text-sm" placeholder="Credit limit" value={form.credit_limit} onChange={(e) => setForm({ ...form, credit_limit: e.target.value })} />
          <input className="border rounded-lg px-2.5 py-2 text-sm" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <button onClick={addCustomer} className="col-span-2 md:col-span-4 bg-navy-900 text-white text-sm font-semibold rounded-lg py-2">Save Customer</button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead><tr className="text-xs text-slate-500 border-b border-slate-200">
            <th className="text-left p-3">Name</th><th className="text-left p-3">Code</th><th className="text-left p-3">Credit Limit</th>
            <th className="text-left p-3">Terms</th><th className="text-left p-3">Email</th><th className="text-left p-3">Status</th>
          </tr></thead>
          <tbody>
            {filtered.map((c) => (
              <tr key={c.id} className="border-b border-slate-100">
                <td className="p-3 font-semibold">{c.name}</td><td className="p-3">{c.customer_code}</td>
                <td className="p-3">₱{Number(c.credit_limit).toLocaleString()}</td><td className="p-3">{c.payment_terms}</td>
                <td className="p-3 text-slate-500">{c.email}</td>
                <td className="p-3"><span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${c.status === "Active" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600"}`}>{c.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
