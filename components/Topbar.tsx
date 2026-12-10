"use client";

import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { ChevronDown, LogOut, UserCheck, Sun, Moon } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

const TITLES: [string, string, string][] = [
  ["/dashboard/customers/", "Customer Profile", "Customer 360 — balances, aging and collection history"],
  ["/dashboard/customers", "Customers", "Customer master and outstanding balances"],
  ["/dashboard/ar", "Accounts Receivable", "Open items from the latest NetSuite aging upload"],
  ["/dashboard/uploads", "Uploads", "Import NetSuite A/R aging files"],
  ["/dashboard/collections", "Collection Monitoring", "Follow-ups, promises and payments"],
  ["/dashboard/soa", "Statement of Account", "Prepare, print and email customer SOAs"],
  ["/dashboard/reports", "Reports", "AR aging summary, monthly schedule and detail"],
  ["/dashboard/search", "Search", "Find customers and invoices"],
  ["/dashboard/settings", "Settings", "Users, company and preferences"],
  ["/dashboard", "Dashboard", "Overview of your accounts receivable"],
];

export default function Topbar({ userEmail, userName, role }: { userEmail: string; userName?: string; role?: string }) {
  const [open, setOpen] = useState(false);
  const [dark, setDark] = useState(true);
  const router = useRouter();
  const pathname = usePathname();
  const supabase = createClient();

  useEffect(() => { setDark(document.documentElement.classList.contains("dark")); }, []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem("av-theme", next ? "dark" : "light"); } catch {}
  }

  async function logout() {
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const [, title, subtitle] = TITLES.find(([p]) => pathname.startsWith(p)) ?? TITLES[TITLES.length - 1];
  const display = userName || userEmail;
  const initials = display ? display.replace(/@.*/, "").split(/[\s._]+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase() : "??";

  return (
    <div className="no-print flex items-center gap-3 pl-16 pr-4 md:px-6 py-3.5 sticky top-0 z-20 border-b" style={{ background: "var(--bg)", borderColor: "var(--line)" }}>
      <div className="min-w-0">
        <h1 className="font-display text-xl md:text-2xl font-bold leading-tight truncate">{title}</h1>
        <p className="text-xs truncate" style={{ color: "var(--sub)" }}>{subtitle}</p>
      </div>
      <div className="ml-auto flex items-center gap-2">
        <button onClick={toggleTheme} title={dark ? "Light mode" : "Dark mode"} className="w-8 h-8 rounded-lg border flex items-center justify-center" style={{ borderColor: "var(--line)" }}>
          {dark ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <div className="relative">
          <button onClick={() => setOpen(!open)} className="flex items-center gap-1.5">
            <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold" style={{ background: "var(--accent)", color: "var(--accent-ink)" }}>
              {initials}
            </div>
            <ChevronDown size={14} />
          </button>
          {open && (
            <div className="absolute right-0 top-10 card w-56 shadow-xl overflow-hidden">
              <div className="p-3 border-b" style={{ borderColor: "var(--line)" }}>
                <div className="text-sm font-semibold truncate">{display}</div>
                <div className="text-xs truncate" style={{ color: "var(--sub)" }}>{userEmail}{role ? ` · ${role.replace("_", " ")}` : ""}</div>
              </div>
              <a href="/dashboard/settings" className="flex items-center gap-2 px-3 py-2.5 text-xs hover:bg-slate-50">
                <UserCheck size={13} /> Settings
              </a>
              <button onClick={logout} className="w-full flex items-center gap-2 px-3 py-2.5 text-xs text-red-600 hover:bg-slate-50">
                <LogOut size={13} /> Logout
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
