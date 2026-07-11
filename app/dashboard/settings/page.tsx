"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function SettingsPage() {
  const supabase = createClient();
  const [tab, setTab] = useState("users");
  const [users, setUsers] = useState<any[]>([]);
  const [company, setCompany] = useState<any>(null);

  useEffect(() => {
    supabase.from("profiles").select("*").then(({ data }) => setUsers(data ?? []));
    supabase.from("company_settings").select("*").single().then(({ data }) => setCompany(data));
  }, []);

  async function saveCompany() {
    await supabase.from("company_settings").update(company).eq("id", 1);
    alert("Saved.");
  }

  return (
    <div>
      <div className="flex gap-1.5 mb-4 flex-wrap">
        {["users", "company", "currency", "backup"].map((k) => (
          <button key={k} onClick={() => setTab(k)} className={`px-3.5 py-2 rounded-lg text-xs font-semibold border capitalize ${tab === k ? "bg-navy-900 text-white" : "bg-white border-slate-200"}`}>{k}</button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4">
        {tab === "users" && (
          <div>
            <div className="font-bold mb-3">Manage Users</div>
            {users.map((u) => (
              <div key={u.id} className="flex justify-between py-2.5 border-b border-slate-100 last:border-0">
                <div>
                  <div className="font-semibold text-sm">{u.full_name}</div>
                  <div className="text-xs text-slate-400">{u.email}</div>
                </div>
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 h-fit capitalize">{u.role}</span>
              </div>
            ))}
            <div className="text-xs text-slate-400 mt-3">
              To invite new users, add them via Supabase Auth (email invite) — they'll get a `profiles` row automatically if you add a
              `handle_new_user` trigger on `auth.users` (see README).
            </div>
          </div>
        )}
        {tab === "company" && company && (
          <div className="flex flex-col gap-2.5 max-w-sm">
            <div className="font-bold mb-1">Company Information</div>
            <input className="border rounded-lg px-3 py-2 text-sm" value={company.company_name ?? ""} onChange={(e) => setCompany({ ...company, company_name: e.target.value })} />
            <input className="border rounded-lg px-3 py-2 text-sm" value={company.address ?? ""} onChange={(e) => setCompany({ ...company, address: e.target.value })} />
            <input className="border rounded-lg px-3 py-2 text-sm" value={company.contact_email ?? ""} onChange={(e) => setCompany({ ...company, contact_email: e.target.value })} />
            <button onClick={saveCompany} className="bg-emerald-600 text-white text-sm font-semibold rounded-lg py-2 mt-1">Save</button>
          </div>
        )}
        {tab === "currency" && company && (
          <div className="max-w-xs">
            <div className="font-bold mb-2.5">Currency</div>
            <select className="border rounded-lg px-3 py-2 text-sm w-full" value={company.currency} onChange={(e) => setCompany({ ...company, currency: e.target.value })}>
              <option value="PHP">PHP — Philippine Peso</option>
              <option value="USD">USD — US Dollar</option>
              <option value="SGD">SGD — Singapore Dollar</option>
            </select>
            <button onClick={saveCompany} className="bg-emerald-600 text-white text-sm font-semibold rounded-lg py-2 mt-2.5 w-full">Save</button>
          </div>
        )}
        {tab === "backup" && (
          <div>
            <div className="font-bold mb-2.5">Backup & Restore</div>
            <div className="text-xs text-slate-400 mb-3">
              Supabase Postgres is backed up automatically (daily on paid tiers, point-in-time recovery on Pro+).
              For manual exports, use `pg_dump` via the Supabase CLI — see README.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
