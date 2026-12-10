"use client";

// One screen for simple AR registers (deposits, CWT certificates, AP offsets):
// unit-aware list, search, status filter, KPIs, add / edit / delete and Excel export.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, peso, fmtDate, todayISO } from "@/lib/fetch-all";
import { downloadWorkbook } from "@/lib/excel-export";
import { useUnit } from "@/lib/use-unit";
import { unitLabel } from "@/lib/business-unit";
import { Modal, Field, Notice, Badge, Stat } from "@/components/ui";
import { Plus, Search, Pencil, Trash2, FileSpreadsheet } from "lucide-react";

export type RBField = {
  key: string; label: string; type: "text" | "date" | "money" | "number" | "select" | "textarea";
  options?: string[]; required?: boolean; hint?: string; wide?: boolean; default?: string | number;
};
export type RBColumn = { key: string; label: string; money?: boolean; date?: boolean; render?: (r: any) => React.ReactNode };
export type RBKpi = { label: string; value: (rows: any[]) => string; tone?: "danger" | "accent" };

export default function RecordBook({
  table, noun, fields, columns, statuses, statusStyle, kpis, compute, validate, exportName, help,
}: {
  table: string; noun: string; fields: RBField[]; columns: RBColumn[];
  statuses: string[]; statusStyle: Record<string, string>; kpis: RBKpi[];
  compute?: (rec: Record<string, any>) => Record<string, any>;   // derive values before saving
  validate?: (rec: Record<string, any>) => string | null;
  exportName: string; help?: React.ReactNode;
}) {
  const supabase = createClient();
  const unit = useUnit();
  const [rows, setRows] = useState<any[]>([]);
  const [customers, setCustomers] = useState<{ id: string; label: string }[]>([]);
  const [status, setStatus] = useState("All");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [form, setForm] = useState<Record<string, any> | null>(null);
  const [saving, setSaving] = useState(false);
  const [me, setMe] = useState("");

  const blank = useCallback(() => {
    const f: Record<string, any> = { customer_id: "", business_unit: unit === "All" ? "Parts" : unit, status: statuses[0] };
    for (const x of fields) f[x.key] = x.default ?? (x.type === "date" ? todayISO() : "");
    return f;
  }, [fields, statuses, unit]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAll((f, t) => {
        const base = supabase.from(table).select("*, customers(name, customer_code)");
        return (unit === "All" ? base : base.eq("business_unit", unit)).order("created_at", { ascending: false }).range(f, t);
      });
      setRows(data);
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
    setLoading(false);
  }, [supabase, table, unit]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    (async () => {
      const [{ data: { user } }, cust] = await Promise.all([
        supabase.auth.getUser(),
        fetchAll((f, t) => supabase.from("customers").select("id, name, customer_code").order("customer_code").range(f, t)),
      ]);
      setMe(user?.id ?? "");
      setCustomers(cust.map((c: any) => ({ id: c.id, label: `${c.customer_code} · ${c.name}` })));
      const pre = new URLSearchParams(window.location.search).get("customer");
      if (pre) setQ(cust.find((c: any) => c.id === pre)?.customer_code ?? "");
    })();
  }, [supabase]);

  const visible = useMemo(() => rows
    .filter((r) => status === "All" || r.status === status)
    .filter((r) => {
      const s = q.trim().toLowerCase();
      return !s || [r.customers?.name, r.customers?.customer_code, ...fields.map((f) => r[f.key])].some((v) => String(v ?? "").toLowerCase().includes(s));
    }), [rows, status, q, fields]);

  async function save() {
    if (!form) return;
    if (!form.customer_id) { setMessage({ kind: "error", text: "Choose a customer." }); return; }
    const rec: Record<string, any> = { customer_id: form.customer_id, business_unit: form.business_unit, status: form.status };
    for (const f of fields) {
      let v = form[f.key];
      if (f.type === "money" || f.type === "number") {
        const n = v === "" || v === null || v === undefined ? null : Number(String(v).replace(/[₱,\s]/g, ""));
        if (n !== null && !isFinite(n)) { setMessage({ kind: "error", text: `${f.label} must be a number.` }); return; }
        v = n;
      } else v = typeof v === "string" ? v.trim() || null : v ?? null;
      if (f.required && (v === null || v === "")) { setMessage({ kind: "error", text: `${f.label} is required.` }); return; }
      rec[f.key] = v;
    }
    const final = compute ? { ...rec, ...compute(rec) } : rec;
    const err = validate?.(final);
    if (err) { setMessage({ kind: "error", text: err }); return; }
    setSaving(true);
    const res = form.id
      ? await supabase.from(table).update({ ...final, updated_at: new Date().toISOString() }).eq("id", form.id)
      : await supabase.from(table).insert({ ...final, created_by: me || null });
    setSaving(false);
    if (res.error) {
      setMessage({ kind: "error", text: res.error.message.includes("row-level security") ? "Only admins and AR specialists can change this register." : res.error.message });
      return;
    }
    setForm(null);
    setMessage({ kind: "ok", text: `${noun} saved.` });
    load();
  }

  async function remove(r: any) {
    if (!confirm(`Delete this ${noun.toLowerCase()} for ${r.customers?.name ?? "this customer"}?`)) return;
    const { error } = await supabase.from(table).delete().eq("id", r.id);
    if (error) { setMessage({ kind: "error", text: error.message }); return; }
    load();
  }

  function exportExcel() {
    const cols = columns.map((c) => ({ header: c.label, key: c.key, money: c.money }));
    downloadWorkbook(`${exportName} ${unit} ${todayISO()}.xlsx`, [{
      sheetName: exportName,
      titleLines: [exportName, unitLabel(unit), `Exported ${fmtDate(todayISO())}`],
      columns: [{ header: "Unit", key: "_unit" }, { header: "Customer Code", key: "_code" }, { header: "Customer", key: "_name", width: 34 }, ...cols, { header: "Status", key: "status" }],
      rows: visible.map((r) => ({
        ...Object.fromEntries(columns.map((c) => [c.key, c.money ? Number(r[c.key] ?? 0) : c.date ? fmtDate(r[c.key]) : r[c.key] ?? ""])),
        _unit: r.business_unit === "Vehicle" ? "CBU" : "Parts", _code: r.customers?.customer_code ?? "", _name: r.customers?.name ?? "", status: r.status,
      })),
    }]);
  }

  const cell = (r: any, c: RBColumn) => c.render ? c.render(r) : c.money ? peso(r[c.key]) : c.date ? fmtDate(r[c.key]) : r[c.key] ?? "—";
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f!, [k]: e.target.value }));

  return (
    <div className="flex flex-col gap-4">
      <div className={`grid grid-cols-2 ${kpis.length > 3 ? "lg:grid-cols-4" : "lg:grid-cols-3"} gap-3`}>
        {kpis.map((k) => <Stat key={k.label} label={k.label} value={k.value(rows)} tone={k.tone} sub={unitLabel(unit)} />)}
      </div>

      {help && <div className="text-xs" style={{ color: "var(--sub)" }}>{help}</div>}

      <div className="flex flex-wrap gap-2.5 items-center">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-2.5 top-3" style={{ color: "var(--faint)" }} />
          <input className="input pl-8" placeholder="Search customer, reference, remarks…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option>All</option>{statuses.map((s) => <option key={s}>{s}</option>)}
        </select>
        <button onClick={exportExcel} disabled={!visible.length} className="btn-ghost"><FileSpreadsheet size={14} /> Excel</button>
        <button onClick={() => { setForm(blank()); setMessage(null); }} className="btn-accent"><Plus size={14} /> New {noun.toLowerCase()}</button>
      </div>

      <Notice message={message} onClose={() => setMessage(null)} />

      <div className="card overflow-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
            <th className="text-left p-3">Customer</th>
            {unit === "All" && <th className="text-left p-3">Unit</th>}
            {columns.map((c) => <th key={c.key} className={`p-3 ${c.money ? "text-right" : "text-left"}`}>{c.label}</th>)}
            <th className="text-left p-3">Status</th><th className="p-3"></th>
          </tr></thead>
          <tbody>
            {loading && <tr><td colSpan={columns.length + 4} className="p-5 text-center" style={{ color: "var(--faint)" }}>Loading…</td></tr>}
            {!loading && !visible.length && <tr><td colSpan={columns.length + 4} className="p-5 text-center" style={{ color: "var(--faint)" }}>Nothing recorded yet. Tap <b>New {noun.toLowerCase()}</b>.</td></tr>}
            {visible.map((r) => (
              <tr key={r.id} className="border-b last:border-0 align-top" style={{ borderColor: "var(--line)" }}>
                <td className="p-3"><Link href={`/dashboard/customers/${r.customer_id}`} className="font-semibold hover:underline">{r.customers?.name ?? "—"}</Link>
                  <div className="text-xs" style={{ color: "var(--faint)" }}>{r.customers?.customer_code}</div></td>
                {unit === "All" && <td className="p-3 text-xs">{r.business_unit === "Vehicle" ? "CBU" : "Parts"}</td>}
                {columns.map((c) => <td key={c.key} className={`p-3 ${c.money ? "text-right whitespace-nowrap" : ""}`}>{cell(r, c)}</td>)}
                <td className="p-3"><Badge className={statusStyle[r.status]}>{r.status}</Badge></td>
                <td className="p-3 whitespace-nowrap">
                  <button onClick={() => { setForm({ ...r }); setMessage(null); }} className="p-1.5 border rounded-md mr-1" style={{ borderColor: "var(--line)" }} title="Edit"><Pencil size={14} /></button>
                  <button onClick={() => remove(r)} className="p-1.5 border rounded-md" style={{ borderColor: "var(--line)" }} title="Delete"><Trash2 size={14} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {form && (
        <Modal title={form.id ? `Edit ${noun.toLowerCase()}` : `New ${noun.toLowerCase()}`} onClose={() => setForm(null)} wide>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div className="md:col-span-2">
              <Field label="Customer *">
                <select className="input" value={form.customer_id} onChange={set("customer_id")}>
                  <option value="">Choose a customer…</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Business unit">
              <select className="input" value={form.business_unit} onChange={set("business_unit")}>
                <option value="Parts">Parts</option><option value="Vehicle">Vehicles (CBU)</option>
              </select>
            </Field>
            <Field label="Status">
              <select className="input" value={form.status} onChange={set("status")}>{statuses.map((s) => <option key={s}>{s}</option>)}</select>
            </Field>
            {fields.map((f) => (
              <div key={f.key} className={f.wide || f.type === "textarea" ? "md:col-span-2" : ""}>
                <Field label={`${f.label}${f.required ? " *" : ""}`} hint={f.hint}>
                  {f.type === "select" ? (
                    <select className="input" value={form[f.key] ?? ""} onChange={set(f.key)}>
                      <option value="">—</option>{f.options!.map((o) => <option key={o}>{o}</option>)}
                    </select>
                  ) : f.type === "textarea" ? (
                    <textarea className="input min-h-[70px]" value={form[f.key] ?? ""} onChange={set(f.key)} />
                  ) : (
                    <input className="input" type={f.type === "date" ? "date" : "text"} inputMode={f.type === "money" || f.type === "number" ? "decimal" : undefined}
                      value={form[f.key] ?? ""} onChange={set(f.key)} />
                  )}
                </Field>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <button onClick={save} disabled={saving} className="btn-accent flex-1">{saving ? "Saving…" : `Save ${noun.toLowerCase()}`}</button>
            <button onClick={() => setForm(null)} className="btn-ghost">Cancel</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
