"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { ChevronDown, LogOut, UserCheck, Palette, Check } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { THEMES, applyTheme } from "@/lib/themes";
import { UNITS } from "@/lib/business-unit";
import { useUnit, useSetUnit } from "@/lib/use-unit";
import { Layers } from "lucide-react";
import NotificationBell from "@/components/NotificationBell";
import { LIVE_SCENES, readLive, saveLive, type LiveSetting } from "@/lib/live-backgrounds";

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
  ["/dashboard/bank/workspace", "Workspace & Exceptions", "Manual matching, exceptions, investigation remarks"],
  ["/dashboard/bank/reconciliations", "Month-end Sign-off", "Bank reconciliation statement · prepare → submit → admin approval"],
  ["/dashboard/bank/reports", "Bank Rec Reports", "Reconciliation statement, matched, unmatched, discrepancies, duplicates, monthly summary, audit trail"],
  ["/dashboard/bank/matching", "Matching", "Suggested matches with confidence scores — you approve or reject each"],
  ["/dashboard/bank/import", "Import Files", "Bank statements and book records — Excel or CSV"],
  ["/dashboard/bank/transactions", "Bank & Book Lines", "Every imported line — search, remarks and Excel"],
  ["/dashboard/bank/accounts", "Bank Accounts", "AV Bank Reconciliation — accounts and opening balances"],
  ["/dashboard/bank", "AV Bank Reconciliation", "Bank statement vs books — balances, matching and exceptions"],
  ["/dashboard/payments", "Payments", "NetSuite payment applications — the collections ledger"],
  ["/dashboard/deposits", "Customer Deposits", "Advances received and how much is still unapplied"],
  ["/dashboard/cwt", "CWT Monitoring", "Creditable withholding tax and BIR Form 2307 tracking"],
  ["/dashboard/offsets", "AP Offsets", "Netting what we owe a customer against what they owe us"],
  ["/dashboard/reconciliation", "Reconciliation", "Our books vs the customer's statement, line by line"],
  ["/dashboard/documents", "Documents", "2307s, signed SOAs, deposit slips and other customer files"],
  ["/dashboard", "Dashboard", "AR Parts — overview of your accounts receivable"],
];

export default function Topbar({ userEmail, userName, role }: { userEmail: string; userName?: string; role?: string }) {
  const [menu, setMenu] = useState<"none" | "user" | "theme" | "bell">("none");
  const [theme, setTheme] = useState("midnight");
  const router = useRouter();
  const pathname = usePathname();
  const supabase = createClient();
  const ref = useRef<HTMLDivElement>(null);
  const unit = useUnit();
  const setUnit = useSetUnit();

  const [live, setLive] = useState<LiveSetting>({ scene: "off", level: "subtle" });
  useEffect(() => { setTheme(document.documentElement.dataset.theme || "midnight"); setLive(readLive()); }, []);
  const changeLive = (s: LiveSetting) => { setLive(s); saveLive(s); };
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setMenu("none"); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  function pick(key: string) {
    applyTheme(key);
    setTheme(key);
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
    <div className="no-print flex items-center gap-3 pl-16 pr-4 md:px-6 py-3.5 sticky top-0 z-30 border-b backdrop-blur"
      style={{ background: "color-mix(in srgb, var(--bg) 82%, transparent)", borderColor: "var(--line)" }}>
      <div className="min-w-0">
        <h1 className="font-display text-lg md:text-2xl font-bold leading-tight truncate">{title}</h1>
        <p className="text-xs truncate" style={{ color: "var(--sub)" }}>{subtitle}</p>
      </div>
      <div className="ml-auto flex items-center gap-2" ref={ref}>
        {/* Business unit: every page follows this choice */}
        <div className="flex items-center rounded-xl p-1 gap-0.5" title="Business unit" style={{ background: "var(--muted)", boxShadow: "inset 0 2px 4px rgba(0,0,0,.15)" }}>
          <Layers size={14} className="mx-1 hidden sm:block" style={{ color: "var(--sub)" }} />
          {UNITS.map((u) => (
            <button key={u.key} onClick={() => unit !== u.key && setUnit(u.key)}
              className="px-2 sm:px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-all"
              style={unit === u.key
                ? { background: "linear-gradient(180deg, var(--accent), var(--accent2))", color: "var(--accent-ink)", boxShadow: "inset 0 1px 0 rgba(255,255,255,.35), 0 3px 8px -3px var(--shadow)" }
                : { color: "var(--sub)" }}>
              <span className="hidden sm:inline">{u.label}</span><span className="sm:hidden">{u.short}</span>
            </button>
          ))}
        </div>
        <NotificationBell open={menu === "bell"} onToggle={() => setMenu(menu === "bell" ? "none" : "bell")} />
        <div className="relative">
          <button onClick={() => setMenu(menu === "theme" ? "none" : "theme")} title="Theme" className="btn-ghost !px-2.5 !py-1.5">
            <Palette size={15} /> <span className="hidden lg:inline text-xs">{THEMES.find((t) => t.key === theme)?.name}</span>
          </button>
          {menu === "theme" && (
            <div className="absolute right-0 top-11 card w-[300px] p-2.5 z-50 max-h-[80vh] overflow-y-auto">
              <div className="text-xs font-semibold px-1 pb-2" style={{ color: "var(--sub)" }}>Choose a theme</div>
              <div className="grid grid-cols-2 gap-2">
                {THEMES.map((t) => (
                  <button key={t.key} onClick={() => pick(t.key)}
                    className="rounded-lg border p-2 text-left transition-transform hover:-translate-y-0.5"
                    style={{ borderColor: theme === t.key ? "var(--accent)" : "var(--line)", boxShadow: theme === t.key ? "0 0 0 1px var(--accent)" : undefined }}>
                    <div className="h-10 rounded-md mb-1.5 relative overflow-hidden"
                      style={{ background: `linear-gradient(135deg, ${t.swatch[0]} 0%, ${t.swatch[0]} 55%, ${t.swatch[1]} 55%)`, boxShadow: "inset 0 1px 0 rgba(255,255,255,.25), 0 3px 8px -3px rgba(0,0,0,.4)" }}>
                      <span className="absolute right-1.5 bottom-1.5 w-4 h-4 rounded-full" style={{ background: t.swatch[2], boxShadow: "0 2px 4px rgba(0,0,0,.35)" }} />
                    </div>
                    <div className="text-xs font-semibold flex items-center justify-between">{t.name}{theme === t.key && <Check size={12} />}</div>
                  </button>
                ))}
              </div>
              <div className="text-xs font-semibold px-1 pt-3 pb-2" style={{ color: "var(--sub)" }}>Live background</div>
              <div className="grid grid-cols-3 gap-2">
                {LIVE_SCENES.map((l) => (
                  <button key={l.key} onClick={() => changeLive({ ...live, scene: l.key })}
                    className="rounded-lg border p-1.5 text-left"
                    style={{ borderColor: live.scene === l.key ? "var(--accent)" : "var(--line)", boxShadow: live.scene === l.key ? "0 0 0 1px var(--accent)" : undefined }}>
                    <div className="h-8 rounded-md mb-1 relative overflow-hidden" style={{ background: `linear-gradient(160deg, ${l.swatch[0]} 35%, ${l.swatch[1]} 70%, ${l.swatch[2]})` }} />
                    <div className="text-[11px] font-semibold leading-tight">{l.key === "milky" ? "Milky Way" : l.name}</div>
                  </button>
                ))}
              </div>
              {live.scene !== "off" && (
                <div className="flex gap-1.5 mt-2">
                  {(["subtle", "lively"] as const).map((lv) => (
                    <button key={lv} onClick={() => changeLive({ ...live, level: lv })} className="flex-1 text-xs font-semibold rounded-lg border py-1.5 capitalize"
                      style={live.level === lv ? { background: "var(--accent)", color: "var(--accent-ink)", borderColor: "var(--accent)" } : { borderColor: "var(--line)", color: "var(--sub)" }}>{lv}</button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="relative">
          <button onClick={() => setMenu(menu === "user" ? "none" : "user")} className="flex items-center gap-1.5">
            <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold"
              style={{ background: "linear-gradient(180deg, var(--accent), var(--accent2))", color: "var(--accent-ink)", boxShadow: "inset 0 1px 0 rgba(255,255,255,.4), 0 3px 8px -3px var(--shadow)" }}>
              {initials}
            </div>
            <ChevronDown size={14} />
          </button>
          {menu === "user" && (
            <div className="absolute right-0 top-10 card w-56 overflow-hidden z-50">
              <div className="p-3 border-b" style={{ borderColor: "var(--line)" }}>
                <div className="text-sm font-semibold truncate">{display}</div>
                <div className="text-xs truncate" style={{ color: "var(--sub)" }}>{userEmail}{role ? ` · ${role.replace("_", " ")}` : ""}</div>
              </div>
              <a href="/dashboard/settings" className="flex items-center gap-2 px-3 py-2.5 text-xs hover:bg-slate-50"><UserCheck size={13} /> Settings</a>
              <button onClick={logout} className="w-full flex items-center gap-2 px-3 py-2.5 text-xs text-red-600 hover:bg-slate-50"><LogOut size={13} /> Logout</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
