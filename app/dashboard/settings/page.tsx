"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { DEFAULT_SOA_NOTE } from "@/lib/soa-templates";
import { Field, Notice } from "@/components/ui";
import { UNITS, UNIT_COOKIE } from "@/lib/business-unit";

const TABS = [
  { key: "profile", label: "My profile" },
  { key: "company", label: "Company & SOA" },
  { key: "users", label: "Users & roles" },
  { key: "backup", label: "Backup" },
] as const;
const ROLES = [
  { key: "admin", label: "Admin", sub: "Everything, including users and company settings" },
  { key: "ar_specialist", label: "AR Specialist", sub: "Imports, customers, invoices, all collections" },
  { key: "collector", label: "Collector", sub: "Views everything; edits own follow-ups" },
  { key: "viewer", label: "Viewer", sub: "Read only" },
];

export default function SettingsPage() {
  const supabase = createClient();
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("profile");
  const [users, setUsers] = useState<any[]>([]);
  const [me, setMe] = useState<any>(null);
  const [company, setCompany] = useState<any>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser();
    const [{ data: profs }, { data: co }] = await Promise.all([
      supabase.from("profiles").select("*").order("full_name"),
      supabase.from("company_settings").select("*").maybeSingle(),
    ]);
    setUsers(profs ?? []);
    setMe((profs ?? []).find((p: any) => p.id === user?.id) ?? null);
    setCompany(co ?? { id: 1 });
  }, [supabase]);

  useEffect(() => { load(); }, [load]);
  const isAdmin = me?.role === "admin";

  async function saveProfile() {
    const name = (me?.full_name ?? "").trim();
    if (!name) { setMessage({ kind: "error", text: "Enter your name." }); return; }
    const { error } = await supabase.from("profiles").update({ full_name: name, default_unit: me.default_unit || null }).eq("id", me.id);
    setMessage(error ? { kind: "error", text: error.message } : { kind: "ok", text: "Profile saved. Your name appears as \"Prepared by\" on SOAs and in emails." });
    load();
  }

  async function saveCompany() {
    const { id, ...rest } = company;
    const { error } = await supabase.from("company_settings").update({
      company_name: rest.company_name?.trim() || null, address: rest.address?.trim() || null, contact_email: rest.contact_email?.trim() || null,
      phone: rest.phone?.trim() || null, tin: rest.tin?.trim() || null, soa_note: rest.soa_note?.trim() || null, currency: rest.currency || "PHP",
    }).eq("id", id ?? 1);
    setMessage(error
      ? { kind: "error", text: error.message.includes("row-level security") ? "Only admins can change company settings." : error.message }
      : { kind: "ok", text: "Company details saved. They appear on every SOA and report." });
  }

  async function setDefaultUnit(id: string, default_unit: string) {
    const { error } = await supabase.from("profiles").update({ default_unit: default_unit || null }).eq("id", id);
    setMessage(error ? { kind: "error", text: error.message.includes("row-level security") ? "Only admins can change other users." : error.message } : { kind: "ok", text: "Default unit saved — used the next time they sign in on a new device." });
    load();
  }

  async function setRole(id: string, role: string) {
    if (id === me?.id && role !== "admin" && !confirm("Remove your own admin access? You won't be able to change it back.")) return;
    const { error } = await supabase.from("profiles").update({ role }).eq("id", id);
    setMessage(error ? { kind: "error", text: error.message.includes("row-level security") ? "Only admins can change roles." : error.message } : { kind: "ok", text: "Role updated." });
    load();
  }

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setCompany({ ...company, [k]: e.target.value });

  return (
    <div className="flex flex-col gap-4 max-w-3xl">
      <div className="flex gap-1.5 flex-wrap">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} className="px-3.5 py-2 rounded-lg text-xs font-semibold border"
            style={tab === t.key ? { background: "var(--accent)", color: "var(--accent-ink)", borderColor: "var(--accent)" } : { borderColor: "var(--line)", color: "var(--sub)" }}>
            {t.label}
          </button>
        ))}
      </div>

      <Notice message={message} onClose={() => setMessage(null)} />

      {tab === "profile" && me && (
        <div className="card p-4 flex flex-col gap-3">
          <Field label="Your name" hint="Shown as “Prepared by” on SOAs and as the sender name in email drafts">
            <input className="input" value={me.full_name ?? ""} onChange={(e) => setMe({ ...me, full_name: e.target.value })} />
          </Field>
          <Field label="Email"><input className="input" value={me.email} disabled /></Field>
          <Field label="Role"><input className="input capitalize" value={me.role.replace("_", " ")} disabled /></Field>
          <Field label="Default business unit" hint="What the app opens to on a new device. The switch at the top still changes it any time.">
            <select className="input" value={me.default_unit ?? ""} onChange={(e) => setMe({ ...me, default_unit: e.target.value })}>
              <option value="">Parts (standard)</option>
              {UNITS.map((u) => <option key={u.key} value={u.key}>{u.label}</option>)}
            </select>
          </Field>
          <div className="flex gap-2 flex-wrap">
            <button onClick={saveProfile} className="btn-accent w-fit">Save profile</button>
            <button onClick={() => { document.cookie = `${UNIT_COOKIE}=; path=/; max-age=0`; window.location.reload(); }} className="btn-ghost w-fit">Use my default on this device</button>
          </div>
        </div>
      )}

      {tab === "company" && company && (
        <div className="card p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="md:col-span-2"><Field label="Company name (SOA and report header)"><input className="input" value={company.company_name === "Your Company" ? "" : company.company_name ?? ""} placeholder="e.g. HARIPHIL ASIA RESOURCES, INC." onChange={set("company_name")} disabled={!isAdmin} /></Field></div>
          <div className="md:col-span-2"><Field label="Address"><input className="input" value={company.address ?? ""} onChange={set("address")} disabled={!isAdmin} /></Field></div>
          <Field label="Phone"><input className="input" value={company.phone ?? ""} onChange={set("phone")} disabled={!isAdmin} /></Field>
          <Field label="AR contact email"><input className="input" value={company.contact_email ?? ""} onChange={set("contact_email")} disabled={!isAdmin} /></Field>
          <Field label="TIN"><input className="input" value={company.tin ?? ""} onChange={set("tin")} disabled={!isAdmin} /></Field>
          <Field label="Currency">
            <select className="input" value={company.currency ?? "PHP"} onChange={set("currency")} disabled={!isAdmin}>
              <option value="PHP">PHP — Philippine Peso</option><option value="USD">USD — US Dollar</option>
            </select>
          </Field>
          <div className="md:col-span-2">
            <Field label="Note printed at the bottom of every SOA" hint="Leave blank to use the standard note">
              <textarea className="input min-h-[90px]" placeholder={DEFAULT_SOA_NOTE} value={company.soa_note ?? ""} onChange={set("soa_note")} disabled={!isAdmin} />
            </Field>
          </div>
          {isAdmin ? <button onClick={saveCompany} className="btn-accent w-fit">Save company details</button>
            : <div className="text-xs" style={{ color: "var(--faint)" }}>Only admins can change company details.</div>}
        </div>
      )}

      {tab === "users" && (
        <div className="card p-4">
          {users.map((u) => (
            <div key={u.id} className="flex flex-wrap justify-between gap-2 py-2.5 border-b last:border-0" style={{ borderColor: "var(--line)" }}>
              <div>
                <div className="font-semibold text-sm">{u.full_name}{u.id === me?.id ? " (you)" : ""}</div>
                <div className="text-xs" style={{ color: "var(--faint)" }}>{u.email}</div>
              </div>
              {isAdmin ? (
                <div className="flex gap-1.5">
                  <select className="input w-auto" value={u.default_unit ?? ""} onChange={(e) => setDefaultUnit(u.id, e.target.value)} title="Default business unit">
                    <option value="">Parts (standard)</option>
                    {UNITS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                  </select>
                  <select className="input w-auto" value={u.role} onChange={(e) => setRole(u.id, e.target.value)}>
                    {ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                  </select>
                </div>
              ) : <span className="text-xs font-semibold capitalize">{u.role.replace("_", " ")} · {u.default_unit === "Vehicle" ? "CBU" : u.default_unit === "All" ? "All units" : "Parts"}</span>}
            </div>
          ))}
          <div className="text-xs mt-3 space-y-1" style={{ color: "var(--faint)" }}>
            {ROLES.map((r) => <div key={r.key}><b>{r.label}:</b> {r.sub}</div>)}
            <div className="pt-1">To add a user: Supabase → Authentication → Users → Add user. They start as Collector; change their role here.</div>
          </div>
        </div>
      )}

      {tab === "backup" && (
        <div className="card p-4 text-sm" style={{ color: "var(--sub)" }}>
          Your original NetSuite files are kept in storage — download any of them from Uploads. The Excel buttons on Reports export the aging summary, monthly schedule and detail at any time.
          Supabase's free plan doesn't include automatic database backups; the Pro plan adds daily backups.
        </div>
      )}
    </div>
  );
}
