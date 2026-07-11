"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard, Upload, Users, FileText, PhoneCall, BarChart3,
  Search, Settings, ShieldCheck,
} from "lucide-react";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/dashboard/uploads", label: "Monthly Uploads", icon: Upload },
  { href: "/dashboard/customers", label: "Customers", icon: Users },
  { href: "/dashboard/ar", label: "Accounts Receivable", icon: FileText },
  { href: "/dashboard/collections", label: "Collection Monitoring", icon: PhoneCall },
  { href: "/dashboard/reports", label: "Reports", icon: BarChart3 },
  { href: "/dashboard/search", label: "Search", icon: Search },
  { href: "/dashboard/settings", label: "Settings", icon: Settings },
];

export default function Sidebar() {
  const pathname = usePathname();
  return (
    <aside className="hidden md:flex md:flex-col fixed top-0 left-0 h-screen w-[230px] bg-navy-900 p-3.5 z-40">
      <div className="flex items-center gap-2 mb-7 px-2">
        <div className="w-8 h-8 rounded-lg bg-emerald-600 flex items-center justify-center">
          <ShieldCheck size={17} className="text-white" />
        </div>
        <span className="text-white font-extrabold text-sm leading-tight">AV AR<br />Portal</span>
      </div>
      {NAV.map(({ href, label, icon: Icon }) => {
        const active = pathname === href;
        return (
          <Link
            key={href}
            href={href}
            className={`flex items-center gap-2.5 px-3 py-2.5 mb-0.5 rounded-lg text-sm font-semibold ${
              active ? "bg-emerald-600 text-white" : "text-white/75 hover:bg-white/5"
            }`}
          >
            <Icon size={16} /> {label}
          </Link>
        );
      })}
    </aside>
  );
}
