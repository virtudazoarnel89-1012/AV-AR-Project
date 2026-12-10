"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, peso, pesoShort } from "@/lib/fetch-all";
import CustomerForm from "@/components/CustomerForm";
import { Notice, Badge, Stat, Modal } from "@/components/ui";
import { downloadMaster, parseMaster, FIELD_LABEL, type MasterChange } from "@/lib/customer-master";
import { brandForCode } from "@/lib/ar-import";
import { useUnit } from "@/lib/use-unit";
import { unitLabel } from "@/lib/business-unit";
import { Search, Plus, Pencil, ArrowUpDown, Download, Upload, AlertTriangle } from "lucide-react";

type Row = any;
type SortKey = "name" | "receivable" | "overdue" | "over_90" | "max_days_overdue";

export default function CustomersPage() {
  const supabase = createClient();
  const unit = useUnit();
  const [rows, setRows] = useState<Row[]>([]);
  const [customers, setCustomers] = useState<Record<string, any>>({});
  const [collectors, setCollectors] = useState<{ id: string; label: string }[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"Active" | "Inactive" | "All">("Active");
  const [onlyBalance, setOnlyBalance] = useState(false);
  useEffect(() => { setOnlyBalance(unit === "Vehicle"); }, [unit]);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "receivable", desc: true });
  const [editing, setEditing] = useState<any | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [bulk, setBulk] = useState<{ changes: MasterChange[]; unchanged: number; skipped: string[] } | null>(null);
  const [applying, setApplying] = useState<string | null>(null);

  async function readMaster(file: File | undefined) {
    if (!file) return;
    setMessage(null);
    try {
      setBulk(parseMaster(await file.arrayBuffer(), Object.values(customers)));
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
  }

  async function applyMaster() {
    if (!bulk) return;
    let updated = 0, added = 0;
    const failed: string[] = [];
    const todo = bulk.changes.filter((c) => c.fields.length > 0);
    for (const [i, c] of todo.entries()) {
      setApplying(`Saving ${i + 1} of ${todo.length}…`);
      const { error } = c.isNew
        ? await supabase.from("customers").insert({ ...c.set, brand: brandForCode(c.code) })
        : await supabase.from("customers").update(c.set).eq("id", c.id!);
      if (error) failed.push(`${c.code}: ${error.message.includes("row-level security") ? "only admins and AR specialists can edit customers" : error.message}`);
      else c.isNew ? added++ : updated++;
    }
    setApplying(null);
    setBulk(null);
    setMessage(failed.length
      ? { kind: "error", text: `Updated ${updated}, added ${added}. Not saved — ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? "…" : ""}` }
      : { kind: "ok", text: `Customer master saved: ${updated} updated, ${added} added.` });
    load();
  }

  const load = useCallback(async () => {
    try {
      const [summary, full, profs] = await Promise.all([
        fetchAll((f, t) => (unit === "All" ? supabase.from("ar_customer_summary").select("*") : supabase.from("ar_customer_unit_summary").select("*").eq("business_unit", unit)).order("customer_id").range(f, t)),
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
  }, [supabase, unit]);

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
        <Stat label={`Receivable · ${unitLabel(unit)}`} value={pesoShort(totals.receivable)} />
        <Stat label="Overdue" value={pesoShort(totals.overdue)} tone="danger" />
        <Stat label="Over credit limit" value={String(totals.over)} tone={totals.over ? "danger" : undefined} sub="Receivable above limit" />
      </div>

      <div className="flex flex-wrap gap-2.5 items-center">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-2.5 top-3" style={{ color: "var(--faint)" }} />
          <input className="input pl-8" placeholder="Search code, company, corporate name, TIN…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value as any)}>
          <option value="Active">Active</option><option value="Inactive">Inactive</option><option value="All">All statuses</option>
        </select>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={onlyBalance} onChange={(e) => setOnlyBalance(e.target.checked)} /> With balance</label>
        <button onClick={() => setEditing({})} className="btn-accent"><Plus size={14} /> Add customer</button>
        <button onClick={() => downloadMaster(Object.values(customers))} className="btn-ghost" title="Download all customers to Excel"><Download size={14} /> Master</button>
        <label className="btn-ghost cursor-pointer" title="Upload the edited Excel to update customers in bulk">
          <Upload size={14} /> Upload
          <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { readMaster(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
      </div>

      <Notice message={message} onClose={() => setMessage(null)} />

      {!loading && visible.length === 0 && <div className="card p-8 text-center text-sm" style={{ color: "var(--sub)" }}>No customers match.</div>}

      {visible.length > 0 && (
        <>
          <div className="hidden md:block card overflow-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
                <Th k="name" label="Code / Company" /><th className="text-left p-3">Corporate name</th><th className="text-left p-3">Terms</th>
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
                      <td className="p-3 text-xs max-w-[220px]">{customers[r.customer_id]?.registered_name ?? <span style={{ color: "var(--faint)" }}>—</span>}</td>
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
                  <span>{r.customer_code}{customers[r.customer_id]?.registered_name ? ` · ${customers[r.customer_id].registered_name}` : ""}</span>
                  {Number(r.overdue) > 0 && <span className="text-red-600">{pesoShort(r.overdue)} overdue · {r.max_days_overdue}d</span>}
                </div>
              </Link>
            ))}
          </div>
        </>
      )}

      {bulk && (
        <Modal title="Update customer master" onClose={() => !applying && setBulk(null)} wide>
          <div className="text-sm">
            <b>{bulk.changes.filter((c) => !c.isNew && c.fields.length).length}</b> customers to update ·{" "}
            <b>{bulk.changes.filter((c) => c.isNew).length}</b> new · {bulk.unchanged} unchanged
          </div>
          {bulk.skipped.length > 0 && (
            <div className="text-xs rounded-lg p-2.5 bg-amber-50 text-amber-700">Skipped: {bulk.skipped.join("; ")}</div>
          )}
          <div className="border rounded-lg max-h-[50vh] overflow-auto" style={{ borderColor: "var(--line)" }}>
            {bulk.changes.length === 0 && <div className="p-4 text-sm" style={{ color: "var(--sub)" }}>No changes found in the file.</div>}
            {bulk.changes.map((c) => (
              <div key={c.code} className="p-2.5 border-b last:border-0 text-xs" style={{ borderColor: "var(--line)" }}>
                <div className="flex justify-between gap-2">
                  <b>{c.code} {c.isNew ? <span className="text-emerald-700">(new)</span> : customers[c.id!]?.name}</b>
                  <span style={{ color: "var(--faint)" }}>{c.fields.map((f) => FIELD_LABEL[f]).join(", ")}</span>
                </div>
                {c.fields.includes("registered_name") && <div style={{ color: "var(--sub)" }}>Corporate name → {c.set.registered_name ?? "(cleared)"}</div>}
                {c.fields.includes("status") && <div style={{ color: "var(--sub)" }}>Status → {c.set.status}</div>}
                {c.errors.map((e) => <div key={e} className="text-amber-700 flex gap-1"><AlertTriangle size={11} className="mt-0.5" />{e} — not changed</div>)}
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <button onClick={applyMaster} disabled={!!applying || !bulk.changes.some((c) => c.fields.length)} className="btn-accent flex-1">{applying ?? "Save changes"}</button>
            <button onClick={() => setBulk(null)} disabled={!!applying} className="btn-ghost">Cancel</button>
          </div>
        </Modal>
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
