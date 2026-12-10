"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Modal, Field } from "@/components/ui";

export type CustomerRecord = {
  id?: string; customer_code: string; name: string; registered_name?: string | null; branch?: string | null;
  address?: string | null; tin?: string | null; contact_person?: string | null; accounting_contact?: string | null;
  email?: string | null; cc_emails?: string | null; phone?: string | null; payment_terms?: string | null;
  credit_limit?: number | null; assigned_ar?: string | null; status?: string; notes?: string | null; created_at?: string;
  vehicle_payment_terms?: string | null; vehicle_credit_limit?: number | null; assigned_ar_vehicle?: string | null;
};

const EMPTY: CustomerRecord = {
  customer_code: "", name: "", registered_name: "", branch: "", address: "", tin: "", contact_person: "",
  accounting_contact: "", email: "", cc_emails: "", phone: "", payment_terms: "Net 30", credit_limit: 0,
  assigned_ar: "", status: "Active", notes: "",
  vehicle_payment_terms: "", vehicle_credit_limit: 0, assigned_ar_vehicle: "",
};

const TERMS = ["COD", "Net 7", "Net 15", "Net 30", "Net 45", "Net 60", "Net 90"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Add / edit a customer with every Customer Master field from the blueprint.
export default function CustomerForm({
  initial, collectors, onClose, onSaved,
}: {
  initial?: CustomerRecord | null;
  collectors: { id: string; label: string }[];
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const supabase = createClient();
  const [f, setF] = useState<any>({ ...EMPTY, ...(initial ?? {}), credit_limit: initial?.credit_limit ?? 0, vehicle_credit_limit: initial?.vehicle_credit_limit ?? 0 });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  async function save() {
    setError(null);
    if (!f.customer_code.trim() || !f.name.trim()) { setError("Customer code and name are required."); return; }
    if (f.email && !EMAIL_RE.test(f.email.trim())) { setError("Email address doesn't look right."); return; }
    const cc = (f.cc_emails ?? "").split(/[,;\s]+/).map((s: string) => s.trim()).filter(Boolean);
    const badCc = cc.find((e: string) => !EMAIL_RE.test(e));
    if (badCc) { setError(`"${badCc}" in additional recipients isn't a valid email.`); return; }
    const limit = Number(String(f.credit_limit ?? 0).replace(/,/g, ""));
    if (!isFinite(limit) || limit < 0) { setError("Parts credit limit must be a positive number."); return; }
    const vLimit = Number(String(f.vehicle_credit_limit ?? 0).replace(/,/g, ""));
    if (!isFinite(vLimit) || vLimit < 0) { setError("CBU credit limit must be a positive number."); return; }

    const row = {
      customer_code: f.customer_code.trim(), name: f.name.trim(),
      registered_name: f.registered_name?.trim() || null, branch: f.branch?.trim() || null,
      address: f.address?.trim() || null, tin: f.tin?.trim() || null,
      contact_person: f.contact_person?.trim() || null, accounting_contact: f.accounting_contact?.trim() || null,
      email: f.email?.trim() || null, cc_emails: cc.length ? cc.join(", ") : null, phone: f.phone?.trim() || null,
      payment_terms: f.payment_terms || null, credit_limit: limit, assigned_ar: f.assigned_ar || null,
      vehicle_payment_terms: f.vehicle_payment_terms || null, vehicle_credit_limit: vLimit, assigned_ar_vehicle: f.assigned_ar_vehicle || null,
      status: f.status || "Active", notes: f.notes?.trim() || null,
    };
    setSaving(true);
    const res = f.id
      ? await supabase.from("customers").update(row).eq("id", f.id).select("id").single()
      : await supabase.from("customers").insert(row).select("id").single();
    setSaving(false);
    if (res.error) {
      setError(res.error.code === "23505" ? `Customer code "${row.customer_code}" is already used.`
        : res.error.message.includes("row-level security") ? "Only admins and AR specialists can add or edit customers."
        : res.error.message);
      return;
    }
    onSaved(res.data.id);
  }

  return (
    <Modal title={f.id ? `Edit ${initial?.name}` : "New customer"} onClose={onClose} wide>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <Field label="Customer code *" hint={f.customer_code && f.name ? `NetSuite customer: ${f.customer_code} ${f.name}` : "e.g. CHP-CBB"}>
          <input className="input" value={f.customer_code} onChange={set("customer_code")} />
        </Field>
        <Field label="Company / branch name *" hint="e.g. CHEVROLET BAGUIO"><input className="input" value={f.name} onChange={set("name")} /></Field>
        <div className="md:col-span-2">
          <Field label="Corporate name (billing — shown as “Bill to” on the SOA)" hint="Registered company, e.g. NORTH LUZON AUTOCITY INC.">
            <input className="input" value={f.registered_name ?? ""} onChange={set("registered_name")} />
          </Field>
        </div>
        <Field label="Area / region (optional)"><input className="input" value={f.branch ?? ""} onChange={set("branch")} /></Field>
        <div className="md:col-span-2"><Field label="Business address"><input className="input" value={f.address ?? ""} onChange={set("address")} /></Field></div>
        <Field label="TIN"><input className="input" placeholder="000-000-000-000" value={f.tin ?? ""} onChange={set("tin")} /></Field>
        <Field label="Contact number"><input className="input" value={f.phone ?? ""} onChange={set("phone")} /></Field>
        <Field label="Contact person"><input className="input" value={f.contact_person ?? ""} onChange={set("contact_person")} /></Field>
        <Field label="Accounting contact"><input className="input" value={f.accounting_contact ?? ""} onChange={set("accounting_contact")} /></Field>
        <Field label="Email address (SOA recipient)"><input type="email" className="input" value={f.email ?? ""} onChange={set("email")} /></Field>
        <Field label="Additional email recipients" hint="Separate with commas"><input className="input" value={f.cc_emails ?? ""} onChange={set("cc_emails")} /></Field>
        {([["Parts", "payment_terms", "credit_limit", "assigned_ar"], ["Vehicles (CBU)", "vehicle_payment_terms", "vehicle_credit_limit", "assigned_ar_vehicle"]] as const).map(([title, terms, limitKey, ar]) => (
          <div key={title} className="md:col-span-2 rounded-lg border p-2.5 grid grid-cols-1 md:grid-cols-3 gap-2.5" style={{ borderColor: "var(--line)" }}>
            <div className="md:col-span-3 text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--sub)" }}>{title}</div>
            <Field label="Credit terms">
              <select className="input" value={f[terms] ?? ""} onChange={set(terms)}>
                <option value="">—</option>
                {[...new Set([...TERMS, f[terms]].filter(Boolean))].map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Credit limit (₱)"><input inputMode="decimal" className="input" value={f[limitKey] ?? ""} onChange={set(limitKey)} /></Field>
            <Field label="Assigned AR personnel">
              <select className="input" value={f[ar] ?? ""} onChange={set(ar)}>
                <option value="">Unassigned</option>
                {collectors.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </Field>
          </div>
        ))}
        <Field label="Account status" hint="Inactive customers are hidden from pick lists">
          <select className="input" value={f.status} onChange={set("status")}>
            <option>Active</option><option>Inactive</option>
          </select>
        </Field>
        <div className="md:col-span-2"><Field label="Remarks"><textarea className="input min-h-[70px]" value={f.notes ?? ""} onChange={set("notes")} /></Field></div>
      </div>
      {error && <div className="text-sm text-red-600">{error}</div>}
      <div className="flex gap-2">
        <button onClick={save} disabled={saving} className="btn-accent flex-1">{saving ? "Saving…" : "Save customer"}</button>
        <button onClick={onClose} className="btn-ghost">Cancel</button>
      </div>
    </Modal>
  );
}
