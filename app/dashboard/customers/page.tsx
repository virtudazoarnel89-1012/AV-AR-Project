"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, peso, pesoShort } from "@/lib/fetch-all";
import CustomerForm from "@/components/CustomerForm";
import { Notice, Badge, Stat } from "@/components/ui";
import { Search, Plus, Pencil, ArrowUpDown } from "lucide-react";

type Row = any;
type SortKey = "name" | "receivable" | "overdue" | "over_90" | "max_days_overdue";

export default function CustomersPage() {
  const supabase = createClient();
  const [rows, setRows] = useState<Row[]>([]);
  const [customers, setCustomers] = useState<Record<string, any>>({});
  const [collectors, setCollectors] = useState<{ id: string; label: string }[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"Active" | "Inactive" | "All">("Active");
  const [onlyBalance, setOnlyBalance] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "receivable", desc: true });
  const [editing, setEditing] = useState<any | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [summary, full, profs] = await Promise.all([
        fetchAll((f, t) => supabase.from("ar_customer_summary").select("*").order("customer_id").range(f, t)),
        fetchAll((f, t) => supabase.from("customers").select("*").order("id").range(f, t)),
        supabase.from("profiles").select("id, full_name, role").neq("role", "viewer").order("full_name"),
      ]);
      setRows(summary);
      setCustomers(Object.fromEntries(full.map((c: any) => [c.id, c])));
      setCollectors((profs.data ?? []).map((p: any) => ({ id: p.id, label: p.full_name })));
    } catch (e: any) {
      setMessage({ kind: "error", text: e.message });
    }
    setLoading(false);
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  const collectorName = (id: string | null) => collectors.find((c) => c.id === id)?.label ?? "—";

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => status === "All" || r.status === status)
      .filter((r) => !onlyBalance || Number(r.receivable) > 0)
      .filter((r) => !q || [r.name, r.customer_code, r.branch, customers[r.customer_id]?.tin, customers[r.customer_id]?.registered_name].some((v) => v?.toLowerCase().includes(q)))
      .sort((a, b) => {
        const k = sort.key;
        const d = k === "name" ? String(a.name).localeCompare(String(b.name)) : Number(a[k]) - Number(b[k]);
        return sort.desc ? -d : d;
      });
  }, [rows, customers, query, status, onlyBalance, sort]);

  const totals = useMemo(() => ({
    receivable: visible.reduce((s, r) => s + Number(r.receivable), 0),
    overdue: visible.reduce((s, r) => s + Number(r.overdue), 0),
    over90: visible.reduce((s, r) => s + Number(r.over_90), 0),
    over: visible.filter((r) => Number(r.credit_limit) > 0 && Number(r.receivable) > Number(r.credit_limit)).length,
  }), [visible]);

  const Th = ({ k, label, right }: { k: SortKey; label: string; right?: boolean }) => (
    <th className={`p-3 ${right ? "text-right" : "text-left"}`}>
      <button onClick={() => setSort({ key: k, desc: sort.key === k ? !sort.desc : k !== "name" })} className="inline-flex items-center gap-1">
        {label} <ArrowUpDown size={11} className={sort.key === k ? "" : "opacity-40"} />
      </button>
    </th>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Customers shown" value={String(visible.length)} sub={`${rows.length} in master`} />
        <Stat label="Receivable" value={pesoShort(totals.receivable)} />
        <Stat label="Overdue" value={pesoShort(totals.overdue)} tone="danger" />
        <Stat label="Over credit limit" value={String(totals.over)} tone={totals.over ? "danger" : undefined} sub="Receivable above limit" />
      </div>

      <div className="flex flex-wrap gap-2.5 items-center">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-2.5 top-3" style={{ color: "var(--faint)" }} />
          <input className="input pl-8" placeholder="Search name, code, branch, TIN…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value as any)}>
          <option value="Active">Active</option><option value="Inactive">Inactive</option><option value="All">All statuses</option>
        </select>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={onlyBalance} onChange={(e) => setOnlyBalance(e.target.checked)} /> With balance</label>
        <button onClick={() => setEditing({})} className="btn-accent"><Plus size={14} /> Add customer</button>
      </div>

      <Notice message={message} onClose={() => setMessage(null)} />

      {!loading && visible.length === 0 && <div className="card p-8 text-center text-sm" style={{ color: "var(--sub)" }}>No customers match.</div>}

      {visible.length > 0 && (
        <>
          <div className="hidden md:block card overflow-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
                <Th k="name" label="Customer" /><th className="text-left p-3">Branch</th><th className="text-left p-3">Terms</th>
                <Th k="receivable" label="Receivable" right /><Th k="overdue" label="Overdue" right /><Th k="over_90" label="Over 90" right />
                <Th k="max_days_overdue" label="Oldest" right /><th className="text-left p-3">Assigned AR</th><th className="text-left p-3">Status</th><th className="p-3"></th>
              </tr></thead>
              <tbody>
                {visible.map((r) => {
                  const overLimit = Number(r.credit_limit) > 0 && Number(r.receivable) > Number(r.credit_limit);
                  return (
                    <tr key={r.customer_id} className="border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                      <td className="p-3">
                        <Link href={`/dashboard/customers/${r.customer_id}`} className="font-semibold hover:underline">{r.name}</Link>
                        <div className="text-xs" style={{ color: "var(--faint)" }}>{r.customer_code}</div>
                      </td>
                      <td className="p-3">{r.branch ?? "—"}</td>
                      <td className="p-3">{r.payment_terms ?? "—"}</td>
                      <td className="p-3 text-right font-semibold">{peso(r.receivable)}{overLimit && <div className="text-[11px] text-red-600 font-normal">over limit {peso(r.credit_limit, 0)}</div>}</td>
                      <td className="p-3 text-right">{Number(r.overdue) ? <span className="text-red-600">{peso(r.overdue)}</span> : "—"}</td>
                      <td className="p-3 text-right">{Number(r.over_90) ? peso(r.over_90) : "—"}</td>
                      <td className="p-3 text-right">{r.max_days_overdue ? `${r.max_days_overdue}d` : "—"}</td>
                      <td className="p-3">{collectorName(r.assigned_ar)}</td>
                      <td className="p-3"><Badge className={r.status === "Active" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600"}>{r.status}</Badge></td>
                      <td className="p-3"><button onClick={() => setEditing(customers[r.customer_id])} className="btn-ghost !px-2 !py-1 text-xs"><Pencil size={12} /> Edit</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="md:hidden flex flex-col gap-2.5">
            {visible.map((r) => (
              <Link key={r.customer_id} href={`/dashboard/customers/${r.customer_id}`} className="card p-3.5 block">
                <div className="flex justify-between gap-2">
                  <div className="font-semibold text-sm">{r.name}</div>
                  <div className="font-semibold text-sm whitespace-nowrap">{peso(r.receivable, 0)}</div>
                </div>
                <div className="flex justify-between text-xs mt-1" style={{ color: "var(--faint)" }}>
                  <span>{r.customer_code}{r.branch ? ` · ${r.branch}` : ""}</span>
                  {Number(r.overdue) > 0 && <span className="text-red-600">{pesoShort(r.overdue)} overdue · {r.max_days_overdue}d</span>}
                </div>
              </Link>
            ))}
          </div>
        </>
      )}

      {editing && (
        <CustomerForm
          initial={editing.id ? editing : null}
          collectors={collectors}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); setMessage({ kind: "ok", text: "Customer saved." }); load(); }}
        />
      )}
    </div>
  );
}
