"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard, Upload, Users, FileText, PhoneCall, BarChart3,
  Search, Settings, Menu, X, ScrollText, Wallet, PiggyBank, Receipt, ArrowLeftRight, Scale, FolderOpen, Landmark, Building, ListChecks, FileUp, GitCompare, ClipboardList, BadgeCheck, FileBarChart,
} from "lucide-react";

// Grouped like the blueprint.
export const NAV_GROUPS = [
  {
    title: "Main",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/dashboard/customers", label: "Customers", icon: Users },
      { href: "/dashboard/ar", label: "Accounts Receivable", icon: FileText },
      { href: "/dashboard/uploads", label: "Uploads", icon: Upload },
    ],
  },
  {
    title: "Collections",
    items: [
      { href: "/dashboard/collections", label: "Collection Monitoring", icon: PhoneCall },
      { href: "/dashboard/soa", label: "Statement of Account", icon: ScrollText },
      { href: "/dashboard/payments", label: "Payments", icon: Wallet },
    ],
  },
  {
    title: "Bank Reconciliation",
    items: [
      { href: "/dashboard/bank", label: "Bank Rec Dashboard", icon: Landmark },
      { href: "/dashboard/bank/accounts", label: "Bank Accounts", icon: Building },
      { href: "/dashboard/bank/import", label: "Import Files", icon: FileUp },
      { href: "/dashboard/bank/transactions", label: "Bank & Book Lines", icon: ListChecks },
      { href: "/dashboard/bank/matching", label: "Matching", icon: GitCompare },
      { href: "/dashboard/bank/workspace", label: "Workspace & Exceptions", icon: ClipboardList },
      { href: "/dashboard/bank/reconciliations", label: "Month-end Sign-off", icon: BadgeCheck },
      { href: "/dashboard/bank/reports", label: "Bank Rec Reports", icon: FileBarChart },
    ],
  },
  {
    title: "Treasury",
    items: [
      { href: "/dashboard/deposits", label: "Customer Deposits", icon: PiggyBank },
      { href: "/dashboard/cwt", label: "CWT (BIR 2307)", icon: Receipt },
      { href: "/dashboard/offsets", label: "AP Offsets", icon: ArrowLeftRight },
      { href: "/dashboard/reconciliation", label: "Reconciliation", icon: Scale },
    ],
  },
  {
    title: "Workspace",
    items: [
      { href: "/dashboard/reports", label: "Reports", icon: BarChart3 },
      { href: "/dashboard/documents", label: "Documents", icon: FolderOpen },
      { href: "/dashboard/search", label: "Search", icon: Search },
      { href: "/dashboard/settings", label: "Settings", icon: Settings },
    ],
  },
];

function NavLinks({ pathname, role }: { pathname: string; role?: string }) {
  return (
    <>
      <div className="flex items-center gap-2.5 mb-6 px-2">
        <div className="w-9 h-9 rounded-lg flex items-center justify-center font-display text-lg font-bold" style={{ background: "linear-gradient(180deg, var(--accent), var(--accent2))", color: "var(--accent-ink)", boxShadow: "inset 0 1px 0 rgba(255,255,255,.4), 0 4px 10px -3px rgba(0,0,0,.5)" }}>
          AV
        </div>
        <div className="leading-tight">
          <div className="text-white font-display text-lg font-bold">AV-AR</div>
          <div className="text-[10px] uppercase tracking-wider text-white/50">Management System</div>
        </div>
      </div>
      {NAV_GROUPS.filter((g) => g.title !== "Bank Reconciliation" || role !== "collector").map((g) => (
        <div key={g.title} className="mb-4">
          <div className="text-[11px] font-semibold text-white/40 px-3 mb-1.5">{g.title}</div>
          {g.items.map(({ href, label, icon: Icon }) => {
            const active = href === "/dashboard" || href === "/dashboard/bank" ? pathname === href : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-2.5 px-3 py-2 mb-0.5 rounded-lg text-sm font-medium transition-colors ${
                  active ? "nav-active text-white" : "text-white/70 hover:bg-white/5 hover:text-white"
                }`}
                style={active ? { borderLeft: "3px solid var(--accent)" } : undefined}
              >
                <Icon size={16} /> {label}
              </Link>
            );
          })}
        </div>
      ))}
    </>
  );
}

// Bank Reconciliation is hidden from collectors (the database also blocks them from reading bank data).
export default function Sidebar({ role }: { role?: string }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  useEffect(() => { setOpen(false); }, [pathname]);

  return (
    <>
      <aside className="no-print sidebar-3d hidden md:flex md:flex-col fixed top-0 left-0 h-screen w-[230px] p-3.5 z-40 overflow-y-auto" style={{ background: "var(--sidebar)" }}>
        <NavLinks pathname={pathname} role={role} />
      </aside>

      <button
        onClick={() => setOpen(true)}
        aria-label="Open menu"
        className="no-print md:hidden fixed top-3 left-3 z-40 w-10 h-10 rounded-lg text-white flex items-center justify-center shadow"
        style={{ background: "var(--sidebar)" }}
      >
        <Menu size={18} />
      </button>
      {open && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <aside className="w-[250px] h-full p-3.5 flex flex-col overflow-y-auto" style={{ background: "var(--sidebar)" }}>
            <button onClick={() => setOpen(false)} aria-label="Close menu" className="self-end text-white/80 mb-1"><X size={20} /></button>
            <NavLinks pathname={pathname} role={role} />
          </aside>
          <div className="flex-1 bg-black/50" onClick={() => setOpen(false)} />
        </div>
      )}
    </>
  );
}
