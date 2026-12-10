"use client";

// Phase 8 — documents: keep 2307s, signed SOAs, deposit slips, contracts and other files per customer.
// Files go to the private "customer-docs" bucket; only signed-in users can open them.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, fmtDate } from "@/lib/fetch-all";
import { useUnit } from "@/lib/use-unit";
import { Field, Notice, Badge } from "@/components/ui";
import { Upload, Download, Trash2, Search, FileText } from "lucide-react";

const BUCKET = "customer-docs";
const TYPES = ["BIR 2307", "Signed SOA", "Confirmation of balance", "Deposit slip / OR", "Contract / credit application", "Customer statement", "Correspondence", "Other"];
const MAX_MB = 20;
const size = (b: number | null) => !b ? "" : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`;

export default function DocumentsPage() {
  const supabase = createClient();
  const unit = useUnit();
  const [docs, setDocs] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [customerFilter, setCustomerFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [q, setQ] = useState("");
  const [form, setForm] = useState({ customer_id: "", doc_type: TYPES[0], title: "", business_unit: "" });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [me, setMe] = useState("");
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    const data = await fetchAll((f, t) => {
      const b = supabase.from("customer_documents").select("*, customers(name, customer_code), profiles(full_name)");
      return (unit === "All" ? b : b.or(`business_unit.eq.${unit},business_unit.is.null`)).order("created_at", { ascending: false }).range(f, t);
    });
    setDocs(data);
  }, [supabase, unit]);
  useEffect(() => { load().catch((e) => setMessage({ kind: "error", text: e.message })); }, [load]);
  useEffect(() => {
    (async () => {
      const [{ data: { user } }, cust] = await Promise.all([
        supabase.auth.getUser(),
        fetchAll((f, t) => supabase.from("customers").select("id, customer_code, name").order("customer_code").range(f, t)),
      ]);
      setMe(user?.id ?? ""); setCustomers(cust);
      const pre = new URLSearchParams(window.location.search).get("customer");
      if (pre) { setCustomerFilter(pre); setForm((f) => ({ ...f, customer_id: pre })); }
    })();
  }, [supabase]);
  useEffect(() => { setForm((f) => ({ ...f, business_unit: unit === "All" ? "" : unit })); }, [unit]);

  async function upload() {
    if (!files.length) { setMessage({ kind: "error", text: "Choose a file." }); return; }
    const big = files.find((f) => f.size > MAX_MB * 1048576);
    if (big) { setMessage({ kind: "error", text: `${big.name} is over ${MAX_MB} MB.` }); return; }
    setMessage(null);
    let done = 0;
    for (const f of files) {
      setBusy(`Uploading ${f.name}…`);
      const path = `${form.customer_id || "general"}/${Date.now()}_${f.name.replace(/[^\w.\- ]+/g, "_")}`;
      const { error: se } = await supabase.storage.from(BUCKET).upload(path, f);
      if (se) { setMessage({ kind: "error", text: se.message.includes("row-level security") || se.message.includes("policy") ? "Only admins and AR specialists can upload documents." : se.message }); break; }
      const { error } = await supabase.from("customer_documents").insert({
        customer_id: form.customer_id || null, business_unit: form.business_unit || null, doc_type: form.doc_type,
        title: (files.length === 1 && form.title.trim()) || f.name.replace(/\.[^.]+$/, ""), file_name: f.name, storage_path: path, size_bytes: f.size, uploaded_by: me || null,
      });
      if (error) { await supabase.storage.from(BUCKET).remove([path]); setMessage({ kind: "error", text: error.message }); break; }
      done++;
    }
    setBusy(null);
    if (done) { setMessage({ kind: "ok", text: `${done} document${done > 1 ? "s" : ""} saved.` }); setFiles([]); setForm((x) => ({ ...x, title: "" })); load(); }
  }

  async function open(d: any) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(d.storage_path, 120);
    if (error || !data) { setMessage({ kind: "error", text: error?.message ?? "Couldn't open the file." }); return; }
    window.open(data.signedUrl, "_blank", "noopener");
  }
  async function remove(d: any) {
    if (!confirm(`Delete ${d.title}?`)) return;
    const { error } = await supabase.from("customer_documents").delete().eq("id", d.id);
    if (error) { setMessage({ kind: "error", text: error.message }); return; }
    await supabase.storage.from(BUCKET).remove([d.storage_path]);
    load();
  }

  const shown = docs.filter((d) => (!customerFilter || d.customer_id === customerFilter) && (!typeFilter || d.doc_type === typeFilter))
    .filter((d) => { const s = q.trim().toLowerCase(); return !s || [d.title, d.file_name, d.customers?.name, d.customers?.customer_code].some((v) => String(v ?? "").toLowerCase().includes(s)); });

  return (
    <div className="flex flex-col gap-4">
      <div className="card p-4 grid grid-cols-1 md:grid-cols-4 gap-2.5 items-end">
        <div className="md:col-span-2">
          <Field label="Customer (optional)">
            <select className="input" value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })}>
              <option value="">General / not for one customer</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.customer_code} · {c.name}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Document type"><select className="input" value={form.doc_type} onChange={(e) => setForm({ ...form, doc_type: e.target.value })}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Business unit"><select className="input" value={form.business_unit} onChange={(e) => setForm({ ...form, business_unit: e.target.value })}>
          <option value="">Both units</option><option value="Parts">Parts</option><option value="Vehicle">Vehicles (CBU)</option></select></Field>
        <div className="md:col-span-2"><Field label="Title (optional)" hint="Blank = file name"><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. 2307 Q3 2026" /></Field></div>
        <label className="btn-ghost cursor-pointer justify-center"><FileText size={14} /> {files.length ? `${files.length} file(s) chosen` : "Choose files"}
          <input type="file" multiple className="hidden" onChange={(e) => setFiles([...(e.target.files ?? [])])} /></label>
        <button onClick={upload} disabled={!!busy || !files.length} className="btn-accent"><Upload size={14} /> {busy ?? "Upload"}</button>
      </div>

      <Notice message={message} onClose={() => setMessage(null)} />

      <div className="flex flex-wrap gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-2.5 top-3" style={{ color: "var(--faint)" }} />
          <input className="input pl-8" placeholder="Search title, file, customer…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input w-auto" value={customerFilter} onChange={(e) => setCustomerFilter(e.target.value)}>
          <option value="">All customers</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.customer_code}</option>)}
        </select>
        <select className="input w-auto" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}><option value="">All types</option>{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
      </div>

      <div className="card overflow-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
            <th className="text-left p-3">Document</th><th className="text-left p-3">Type</th><th className="text-left p-3">Customer</th><th className="text-left p-3">Unit</th><th className="text-left p-3">Uploaded</th><th className="p-3"></th>
          </tr></thead>
          <tbody>
            {!shown.length && <tr><td colSpan={6} className="p-5 text-center" style={{ color: "var(--faint)" }}>No documents yet.</td></tr>}
            {shown.map((d) => (
              <tr key={d.id} className="border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                <td className="p-3"><button onClick={() => open(d)} className="font-semibold hover:underline text-left">{d.title}</button><div className="text-xs" style={{ color: "var(--faint)" }}>{d.file_name} · {size(d.size_bytes)}</div></td>
                <td className="p-3"><Badge>{d.doc_type}</Badge></td>
                <td className="p-3">{d.customer_id ? <Link href={`/dashboard/customers/${d.customer_id}`} className="hover:underline">{d.customers?.name}</Link> : "—"}</td>
                <td className="p-3 text-xs">{d.business_unit === "Vehicle" ? "CBU" : d.business_unit === "Parts" ? "Parts" : "Both"}</td>
                <td className="p-3 text-xs">{fmtDate(d.created_at?.slice(0, 10))}<div style={{ color: "var(--faint)" }}>{d.profiles?.full_name}</div></td>
                <td className="p-3 whitespace-nowrap">
                  <button onClick={() => open(d)} className="p-1.5 border rounded-md mr-1" style={{ borderColor: "var(--line)" }} title="Open"><Download size={14} /></button>
                  <button onClick={() => remove(d)} className="p-1.5 border rounded-md" style={{ borderColor: "var(--line)" }} title="Delete"><Trash2 size={14} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="text-xs" style={{ color: "var(--faint)" }}>Files are private: links open for 2 minutes and only for signed-in users. Max {MAX_MB} MB per file (Supabase free plan has 1 GB storage).</div>
    </div>
  );
}
