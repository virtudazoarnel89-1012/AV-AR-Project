"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { peso } from "@/lib/fetch-all";
import { Search, Users, FileText, ArrowRight } from "lucide-react";
import { useUnit } from "@/lib/use-unit";
import { unitLabel } from "@/lib/business-unit";

type Result = { key: string; type: "Customer" | "Invoice"; label: string; sub: string; href: string };

export default function SearchPage() {
  const supabase = createClient();
  const unit = useUnit();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const seq = useRef(0);

  async function runSearch(value: string) {
    setQ(value);
    const term = value.trim();
    if (term.length < 2) { setResults([]); return; }
    const mine = ++seq.current; // ignore answers to older keystrokes
    const like = `%${term.replace(/[%_]/g, "")}%`;

    const [{ data: customers }, { data: invoices }] = await Promise.all([
      supabase.from("customers").select("id, name, customer_code, branch, tin")
        .or(`name.ilike.${like},customer_code.ilike.${like},branch.ilike.${like},tin.ilike.${like}`).limit(10),
      (() => { const iq = supabase.from("invoice_aging_current").select("id, invoice_number, balance, days_outstanding, customer_id, business_unit, customers(name)").ilike("invoice_number", like);
        return (unit === "All" ? iq : iq.eq("business_unit", unit)).limit(15); })(),
    ]);
    if (mine !== seq.current) return;

    setResults([
      ...(customers ?? []).map((c: any) => ({
        key: "c" + c.id, type: "Customer" as const, label: c.name,
        sub: [c.customer_code, c.branch, c.tin].filter(Boolean).join(" · "), href: `/dashboard/customers/${c.id}`,
      })),
      ...(invoices ?? []).map((i: any) => ({
        key: "i" + i.id, type: "Invoice" as const, label: i.invoice_number,
        sub: `${i.business_unit === "Vehicle" ? "CBU" : "Parts"} · ${i.customers?.name ?? ""} · balance ${peso(i.balance)}${i.days_outstanding > 0 ? ` · ${i.days_outstanding}d past due` : ""}`,
        href: `/dashboard/customers/${i.customer_id}`,
      })),
    ]);
  }

  // re-run when the unit switch changes
  useEffect(() => { if (q.trim().length >= 2) runSearch(q); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [unit]);

  return (
    <div className="flex flex-col gap-4 max-w-2xl">
      <div className="relative">
        <Search size={15} className="absolute left-3 top-3" style={{ color: "var(--faint)" }} />
        <input autoFocus className="input pl-9 !py-2.5" placeholder="Customer name, code, branch, TIN or document no.…" value={q} onChange={(e) => runSearch(e.target.value)} />
      </div>
      {q.trim().length >= 2 && (
        <div className="card overflow-hidden">
          {results.length === 0 ? (
            <div className="p-5 text-sm" style={{ color: "var(--faint)" }}>No matches found.</div>
          ) : results.map((r) => (
            <Link key={r.key} href={r.href} className="flex items-center gap-3 p-3.5 border-b last:border-0 hover:bg-slate-50" style={{ borderColor: "var(--line)" }}>
              {r.type === "Customer" ? <Users size={16} style={{ color: "var(--accent)" }} /> : <FileText size={16} style={{ color: "var(--info)" }} />}
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-sm truncate">{r.label}</div>
                <div className="text-xs truncate" style={{ color: "var(--faint)" }}>{r.sub}</div>
              </div>
              <ArrowRight size={14} style={{ color: "var(--faint)" }} />
            </Link>
          ))}
        </div>
      )}
      <div className="text-xs" style={{ color: "var(--faint)" }}>Invoices are searched in the latest NetSuite aging upload of <b>{unitLabel(unit)}</b>. Tap a result to open the customer profile.</div>
    </div>
  );
}
