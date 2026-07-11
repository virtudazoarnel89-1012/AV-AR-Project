"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";

export default function CollectionsPage() {
  const supabase = createClient();
  const [rows, setRows] = useState<any[]>([]);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("collections")
      .select("*, customers(name), profiles(full_name)")
      .order("follow_up_date", { ascending: true });
    setRows(data ?? []);
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  async function markPaid(id: string) {
    await supabase.from("collections").update({ status: "Paid", actual_payment_date: new Date().toISOString().slice(0, 10) }).eq("id", id);
    load();
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-auto">
      <table className="w-full min-w-[900px] text-sm">
        <thead><tr className="text-xs text-slate-500 border-b border-slate-200">
          <th className="text-left p-3">Customer</th><th className="text-left p-3">Follow-up Date</th><th className="text-left p-3">Collector</th>
          <th className="text-left p-3">Promise to Pay</th><th className="text-left p-3">Payment Ref</th><th className="text-left p-3">Status</th><th className="text-left p-3">Remarks</th><th className="p-3"></th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-slate-100">
              <td className="p-3 font-semibold">{r.customers?.name}</td>
              <td className="p-3">{r.follow_up_date}</td>
              <td className="p-3">{r.profiles?.full_name}</td>
              <td className="p-3">{r.promise_to_pay ?? "—"}</td>
              <td className="p-3">{r.payment_reference ?? "—"}</td>
              <td className="p-3">
                <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${r.status === "Paid" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.status}</span>
              </td>
              <td className="p-3 text-slate-500">{r.remarks}</td>
              <td className="p-3">
                {r.status !== "Paid" && (
                  <button onClick={() => markPaid(r.id)} className="text-xs font-semibold text-emerald-700 underline">Mark Paid</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
