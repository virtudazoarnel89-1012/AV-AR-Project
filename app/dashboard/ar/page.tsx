"use client";

import { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, peso, pesoShort, fmtDate } from "@/lib/fetch-all";
import { Notice, Stat } from "@/components/ui";
import { Search, PhoneCall, Download } from "lucide-react";
import { useUnit } from "@/lib/use-unit";
import { unitLabel } from "@/lib/business-unit";

const BUCKETS = [
  { key: "all", label: "All" },
  { key: "Current", label: "Current" },
  { key: "1-30", label: "1–30" },
  { key: "31-60", label: "31–60" },
  { key: "61-90", label: "61–90" },
  { key: "over90", label: "Over 90" },
  { key: "credits", label: "Credits" },
] as const;
type BucketKey = (typeof BUCKETS)[number]["key"];

const AGE_STYLE: Record<string, string> = {
  Current: "bg-emerald-50 text-emerald-700", "1-30": "bg-blue-50 text-blue-700", "31-60": "bg-amber-50 text-amber-700",
  "61-90": "bg-amber-50 text-amber-700", "91-120": "bg-red-50 text-red-700", "120+": "bg-red-100 text-red-700",
};

const inBucket = (r: any, b: BucketKey) =>
  b === "all" ? true
  : b === "credits" ? Number(r.balance) < 0
  : b === "over90" ? Number(r.balance) > 0 && r.days_outstanding > 90
  : Number(r.balance) > 0 && r.aging_bucket === b;

export default function ARPage() {
  const supabase = createClient();
  const unit = useUnit();
  const [rows, setRows] = useState<any[]>([]);
  const [query, setQuery] = useState("");
  const [bucket, setBucket] = useState<BucketKey>("all");
  const [limit, setLimit] = useState(200);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // All open items (more than 1,000 rows, so fetched page by page).
    setLoading(true);
    fetchAll((f, t) => { const q = supabase.from("invoice_aging_current").select("*, customers(name, customer_code)").neq("balance", 0);
      return (unit === "All" ? q : q.eq("business_unit", unit)).order("days_outstanding", { ascending: false }).order("id").range(f, t); })
      .then(setRows).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, [supabase, unit]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => inBucket(r, bucket)).filter((r) =>
      !q || r.invoice_number.toLowerCase().includes(q) || r.customers?.name?.toLowerCase().includes(q) || r.customers?.customer_code?.toLowerCase().includes(q));
  }, [rows, query, bucket]);

  const totals = useMemo(() => ({
    balance: filtered.reduce((s, r) => s + Number(r.balance), 0),
    receivable: filtered.filter((r) => Number(r.balance) > 0).reduce((s, r) => s + Number(r.balance), 0),
    customers: new Set(filtered.map((r) => r.customer_id)).size,
  }), [filtered]);
  const counts = useMemo(() => Object.fromEntries(BUCKETS.map((b) => [b.key, rows.filter((r) => inBucket(r, b.key)).length])), [rows]);

  function exportCSV() {
    const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["Customer Code", "Customer", "Document No", "Invoice Date", "Due Date", "Amount", "Balance", "Days Past Due", "Aging"].map(q).join(",");
    const body = filtered.map((r) => [r.customers?.customer_code, r.customers?.name, r.invoice_number, r.invoice_date, r.due_date, r.amount, r.balance, r.days_outstanding, r.aging_bucket].map(q).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([head + "\n" + body], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = `AR_open_items_${unit}_${bucket}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Items shown" value={filtered.length.toLocaleString()} sub={`${rows.length.toLocaleString()} open items · ${unitLabel(unit)}`} />
        <Stat label="Customers" value={String(totals.customers)} />
        <Stat label="Receivable (positive balances)" value={pesoShort(totals.receivable)} />
        <Stat label="Net balance" value={pesoShort(totals.balance)} sub="After credits" />
      </div>

      <div className="flex flex-wrap gap-2.5 items-center">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-2.5 top-3" style={{ color: "var(--faint)" }} />
          <input className="input pl-8" placeholder="Search document no., customer name or code…" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(200); }} />
        </div>
        <button onClick={exportCSV} disabled={!filtered.length} className="btn-ghost"><Download size={14} /> CSV</button>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1 -mt-1">
        {BUCKETS.map((b) => (
          <button key={b.key} onClick={() => { setBucket(b.key); setLimit(200); }} className="whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-semibold border"
            style={bucket === b.key ? { background: "var(--accent)", color: "var(--accent-ink)", borderColor: "var(--accent)" } : { borderColor: "var(--line)", color: "var(--sub)" }}>
            {b.label} <span className="opacity-70">({counts[b.key] ?? 0})</span>
          </button>
        ))}
      </div>

      <Notice message={error ? { kind: "error", text: error } : null} onClose={() => setError(null)} />
      {loading && <div className="text-sm" style={{ color: "var(--sub)" }}>Loading open items…</div>}

      {!loading && (
        <div className="card overflow-auto">
          <table className="w-full min-w-[1000px] text-sm">
            <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
              <th className="text-left p-3">Document</th><th className="text-left p-3">Customer</th>{unit === "All" && <th className="text-left p-3">Unit</th>}<th className="text-left p-3">Invoice date</th>
              <th className="text-left p-3">Due date</th><th className="text-right p-3">Amount</th><th className="text-right p-3">Balance</th>
              <th className="text-right p-3">Days</th><th className="text-left p-3">Aging</th><th className="p-3"></th>
            </tr></thead>
            <tbody>
              {filtered.length === 0 && <tr><td colSpan={10} className="p-5 text-center" style={{ color: "var(--faint)" }}>No items match.</td></tr>}
              {filtered.slice(0, limit).map((r) => (
                <tr key={r.id} className="border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                  <td className="p-3 font-semibold">{r.invoice_number}</td>
                  <td className="p-3"><Link href={`/dashboard/customers/${r.customer_id}`} className="hover:underline">{r.customers?.name}</Link></td>
                  {unit === "All" && <td className="p-3 text-xs">{r.business_unit === "Vehicle" ? "CBU" : "Parts"}</td>}
                  <td className="p-3">{fmtDate(r.invoice_date)}</td>
                  <td className="p-3">{fmtDate(r.due_date)}</td>
                  <td className="p-3 text-right">{peso(r.amount)}</td>
                  <td className={`p-3 text-right font-semibold ${Number(r.balance) < 0 ? "text-emerald-700" : ""}`}>{peso(r.balance)}</td>
                  <td className="p-3 text-right">{r.days_outstanding > 0 ? r.days_outstanding : "—"}</td>
                  <td className="p-3">
                    {Number(r.balance) > 0
                      ? <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${AGE_STYLE[r.aging_bucket]}`}>{r.aging_bucket}</span>
                      : <span className="text-xs" style={{ color: "var(--faint)" }}>Credit</span>}
                  </td>
                  <td className="p-3">
                    {Number(r.balance) > 0 && (
                      <Link href={`/dashboard/collections?new=1&customer=${r.customer_id ?? ""}&invoice=${r.id}`}
                        className="flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-emerald-700 border border-emerald-200 bg-emerald-50 rounded-md px-2 py-1 w-fit">
                        <PhoneCall size={12} /> Log follow-up
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            {filtered.length > 0 && (
              <tfoot><tr className="font-bold border-t" style={{ borderColor: "var(--line)" }}>
                <td className="p-3" colSpan={unit === "All" ? 6 : 5}>Total ({filtered.length.toLocaleString()} items)</td>
                <td className="p-3 text-right">{peso(totals.balance)}</td><td colSpan={3}></td>
              </tr></tfoot>
            )}
          </table>
          {filtered.length > limit && (
            <button onClick={() => setLimit(limit + 500)} className="w-full p-3 text-sm font-semibold border-t" style={{ borderColor: "var(--line)", color: "var(--accent)" }}>
              Show more ({(filtered.length - limit).toLocaleString()} remaining)
            </button>
          )}
        </div>
      )}
    </div>
  );
}
