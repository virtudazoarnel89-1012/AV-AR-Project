"use client";

// Bell in the top bar: what needs attention today, for the selected business unit.
import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useUnit } from "@/lib/use-unit";
import { isBroken, isDueToday, isOverdueFollowUp } from "@/lib/collections";
import { todayISO } from "@/lib/fetch-all";

type Item = { key: string; label: string; count: number; href: string; tone: "danger" | "warn" | "info" };

export default function NotificationBell({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const supabase = createClient();
  const unit = useUnit();
  const [items, setItems] = useState<Item[]>([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const u = (q: any): any => (unit === "All" ? q : q.eq("business_unit", unit));
      const [col, cwt, dep, off, rec] = await Promise.all([
        u(supabase.from("collections").select("status, follow_up_date, next_follow_up_date, promise_to_pay").neq("status", "Fully Paid")).limit(2000),
        u(supabase.from("cwt_certificates").select("id", { count: "exact", head: true }).eq("status", "Pending")),
        u(supabase.from("customer_deposits").select("id", { count: "exact", head: true }).in("status", ["Open", "Partially Applied"])),
        u(supabase.from("ap_offsets").select("id", { count: "exact", head: true }).eq("status", "Proposed")),
        supabase.from("reconciliations").select("id", { count: "exact", head: true }).eq("status", "Open"),
      ]);
      if (!alive) return;
      const rows = col.data ?? [];
      const next7 = new Date(Date.now() + 7 * 864e5).toLocaleDateString("en-CA");
      setItems([
        { key: "broken", label: "Broken promises to pay", count: rows.filter(isBroken).length, href: "/dashboard/collections", tone: "danger" },
        { key: "overdue", label: "Overdue follow-ups", count: rows.filter(isOverdueFollowUp).length, href: "/dashboard/collections", tone: "danger" },
        { key: "today", label: "Follow-ups due today", count: rows.filter(isDueToday).length, href: "/dashboard/collections", tone: "warn" },
        { key: "promise", label: "Promises due in 7 days", count: rows.filter((r: any) => r.promise_to_pay && r.promise_to_pay >= todayISO() && r.promise_to_pay <= next7).length, href: "/dashboard/collections", tone: "info" },
        { key: "cwt", label: "BIR 2307 still to collect", count: cwt.count ?? 0, href: "/dashboard/cwt", tone: "warn" },
        { key: "offset", label: "AP offsets waiting for approval", count: off.count ?? 0, href: "/dashboard/offsets", tone: "info" },
        { key: "deposit", label: "Unapplied customer deposits", count: dep.count ?? 0, href: "/dashboard/deposits", tone: "info" },
        { key: "recon", label: "Open reconciliations", count: rec.count ?? 0, href: "/dashboard/reconciliation", tone: "info" },
      ]);
    })().catch(() => {});
    return () => { alive = false; };
  }, [supabase, unit]);

  const urgent = items.filter((i) => i.tone !== "info").reduce((s, i) => s + i.count, 0);
  const active = items.filter((i) => i.count > 0);
  const color = { danger: "#dc2626", warn: "#d97706", info: "var(--sub)" };

  return (
    <div className="relative">
      <button onClick={onToggle} title="Notifications" className="btn-ghost !px-2.5 !py-1.5 relative">
        <Bell size={15} />
        {urgent > 0 && <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center" style={{ background: "#dc2626" }}>{urgent > 99 ? "99+" : urgent}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-11 card w-[290px] p-2 z-50">
          <div className="text-xs font-semibold px-2 py-1.5" style={{ color: "var(--sub)" }}>Needs attention</div>
          {!active.length && <div className="text-sm px-2 py-3" style={{ color: "var(--faint)" }}>All clear — nothing due.</div>}
          {active.map((i) => (
            <Link key={i.key} href={i.href} onClick={onToggle} className="flex items-center justify-between px-2 py-2 rounded-lg text-sm hover:bg-black/5">
              <span>{i.label}</span><b style={{ color: color[i.tone] }}>{i.count}</b>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
