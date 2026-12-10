"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, peso, pesoShort, fmtDate } from "@/lib/fetch-all";
import { STATUS_STYLE, displayStatus } from "@/lib/collections";
import CustomerForm from "@/components/CustomerForm";
import { useUnit } from "@/lib/use-unit";
import { unitLabel } from "@/lib/business-unit";
import { Badge, Stat, Notice } from "@/components/ui";
import { ArrowLeft, Pencil, PhoneCall, Download, Mail, Phone, MapPin, User, Building2, ScrollText } from "lucide-react";

const TABS = ["Overview", "Open Items", "AR Aging", "Collection History", "Payments", "Treasury & Docs"] as const;
type Tab = (typeof TABS)[number];

const BUCKETS = [
  { key: "current_amt", label: "Current" }, { key: "d1_30", label: "1–30 days" }, { key: "d31_60", label: "31–60 days" },
  { key: "d61_90", label: "61–90 days" }, { key: "over_90", label: "Over 90 days" },
];

export default function Customer360() {
  const { id } = useParams<{ id: string }>();
  const supabase = createClient();
  const unit = useUnit();
  const [unitTotals, setUnitTotals] = useState<any[]>([]);
  const [tab, setTab] = useState<Tab>("Overview");
  const [customer, setCustomer] = useState<any>(null);
  const [summary, setSummary] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [collectors, setCollectors] = useState<{ id: string; label: string }[]>([]);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [ledger, setLedger] = useState<any[]>([]);
  const [treasury, setTreasury] = useState<{ deposits: any[]; cwt: any[]; offsets: any[]; recons: any[]; docs: any[] }>({ deposits: [], cwt: [], offsets: [], recons: [], docs: [] });

  const load = useCallback(async () => {
    const [c, s, inv, col, profs] = await Promise.all([
      supabase.from("customers").select("*").eq("id", id).maybeSingle(),
      (unit === "All" ? supabase.from("ar_customer_summary").select("*") : supabase.from("ar_customer_unit_summary").select("*").eq("business_unit", unit)).eq("customer_id", id).maybeSingle(),
      fetchAll((f, t) => { const q = supabase.from("invoice_aging_current").select("*").eq("customer_id", id).neq("balance", 0); return (unit === "All" ? q : q.eq("business_unit", unit)).order("days_outstanding", { ascending: false }).range(f, t); }),
      (() => { const q = supabase.from("collections").select("*, invoices(invoice_number), profiles!collections_collector_id_fkey(full_name)").eq("customer_id", id); return (unit === "All" ? q : q.eq("business_unit", unit)).order("created_at", { ascending: false }); })(),
      supabase.from("profiles").select("id, full_name, role").neq("role", "viewer").order("full_name"),
    ]);
    if (!c.data) { setNotFound(true); return; }
    supabase.from("ar_customer_unit_summary").select("business_unit, net_balance, overdue, open_items").eq("customer_id", id).then(({ data }) => setUnitTotals(data ?? []));
    const byU = (q: any): any => (unit === "All" ? q : q.eq("business_unit", unit));
    byU(supabase.from("payments").select("*").eq("customer_id", id)).order("payment_date", { ascending: false }).limit(300).then(({ data }: any) => setLedger(data ?? []));
    Promise.all([
      byU(supabase.from("customer_deposits").select("*").eq("customer_id", id)).order("deposit_date", { ascending: false }),
      byU(supabase.from("cwt_certificates").select("*").eq("customer_id", id)).order("created_at", { ascending: false }),
      byU(supabase.from("ap_offsets").select("*").eq("customer_id", id)).order("offset_date", { ascending: false }),
      supabase.from("reconciliations").select("id, as_of_date, difference, status, business_unit, created_at").eq("customer_id", id).order("created_at", { ascending: false }).limit(5),
      supabase.from("customer_documents").select("id, title, doc_type, created_at").eq("customer_id", id).order("created_at", { ascending: false }).limit(10),
    ]).then(([d, c, o, rc, dc]: any[]) => setTreasury({ deposits: d.data ?? [], cwt: c.data ?? [], offsets: o.data ?? [], recons: rc.data ?? [], docs: dc.data ?? [] }));
    setCustomer(c.data);
    setSummary(s.data);
    setItems(inv);
    setHistory(col.data ?? []);
    setCollectors((profs.data ?? []).map((p: any) => ({ id: p.id, label: p.full_name })));
  }, [supabase, id, unit]);

  useEffect(() => { load(); }, [load]);

  const payments = useMemo(() => history.filter((h) => Number(h.amount_paid) > 0), [history]);
  const lastPayment = payments.map((p) => p.actual_payment_date).filter(Boolean).sort().pop();
  const totalPaid = payments.reduce((s, p) => s + Number(p.amount_paid), 0);
  const latestStatus = history[0] ? displayStatus(history[0]) : "Not Yet Contacted";
  const oldest = items.filter((i) => Number(i.balance) > 0)[0];

  function exportItems() {
    const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["Invoice No", "Invoice Date", "Due Date", "Amount", "Balance", "Days Past Due", "Aging"].map(q).join(",");
    const body = items.map((i) => [i.invoice_number, i.invoice_date, i.due_date, i.amount, i.balance, i.days_outstanding, i.aging_bucket].map(q).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([head + "\n" + body], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = `${customer.customer_code}_open_items.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  if (notFound) return <div className="card p-8 text-center text-sm">Customer not found. <Link href="/dashboard/customers" className="underline">Back to customers</Link></div>;
  if (!customer) return <div className="text-sm" style={{ color: "var(--sub)" }}>Loading…</div>;

  const assigned = collectors.find((c) => c.id === customer.assigned_ar)?.label;
  const assignedV = collectors.find((c) => c.id === customer.assigned_ar_vehicle)?.label;

  return (
    <div className="flex flex-col gap-4">
      <Link href="/dashboard/customers" className="text-xs inline-flex items-center gap-1 w-fit" style={{ color: "var(--sub)" }}><ArrowLeft size={12} /> All customers</Link>

      {/* Header */}
      <div className="card p-4 flex flex-wrap gap-4 items-start">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="font-display text-2xl font-bold">{customer.name}</h2>
            <Badge className={customer.status === "Active" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600"}>{customer.status}</Badge>
            <Badge className={STATUS_STYLE[latestStatus]}>{latestStatus}</Badge>
          </div>
          <div className="text-sm mt-0.5" style={{ color: "var(--sub)" }}>
            Customer code <b>{customer.customer_code}</b> · NetSuite: {customer.customer_code} {customer.name}
          </div>
          <div className="text-sm" style={{ color: customer.registered_name ? "var(--text)" : "var(--faint)" }}>
            Corporate name: <b>{customer.registered_name || "not set — add it with Edit"}</b>{customer.branch ? ` · ${customer.branch}` : ""}
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Link href={`/dashboard/collections?new=1&customer=${customer.id}`} className="btn-accent"><PhoneCall size={14} /> Log follow-up</Link>
          <Link href={`/dashboard/soa?customer=${customer.id}`} className="btn-ghost"><ScrollText size={14} /> SOA</Link>
          <Link href={`/dashboard/reconciliation?customer=${customer.id}`} className="btn-ghost">Reconcile</Link>
          <button onClick={() => setEditing(true)} className="btn-ghost"><Pencil size={14} /> Edit</button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        {unitTotals.map((u) => (
          <span key={u.business_unit} className="rounded-full px-3 py-1" style={{ background: u.business_unit === unit ? "var(--accent-soft)" : "var(--muted)" }}>
            <b>{unitLabel(u.business_unit)}</b>: {peso(u.net_balance)}{Number(u.overdue) > 0 ? ` · overdue ${peso(u.overdue)}` : ""}
          </span>
        ))}
        <span className="rounded-full px-3 py-1" style={{ color: "var(--sub)" }}>Showing: <b>{unitLabel(unit)}</b> (switch at the top)</span>
      </div>

      <Notice message={message} onClose={() => setMessage(null)} />

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b" style={{ borderColor: "var(--line)" }}>
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className="px-3.5 py-2 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px"
            style={{ borderColor: tab === t ? "var(--accent)" : "transparent", color: tab === t ? "var(--text)" : "var(--sub)" }}>
            {t}{t === "Open Items" ? ` (${items.length})` : t === "Collection History" ? ` (${history.length})` : ""}
          </button>
        ))}
      </div>

      {tab === "Overview" && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Total outstanding" value={peso(summary?.net_balance)} sub="Net of credits" />
            <Stat label="Overdue" value={peso(summary?.overdue)} tone={Number(summary?.overdue) > 0 ? "danger" : undefined} sub={summary?.max_days_overdue ? `Oldest ${summary.max_days_overdue} days` : undefined} />
            <Stat label="Current (not yet due)" value={peso(summary?.current_amt)} tone="accent" />
            <Stat label="Unapplied credits" value={peso(summary?.unapplied_credits)} sub="Credit memos / unapplied payments" />
            <Stat label="Open items" value={String(summary?.open_items ?? 0)} />
            <Stat label="Oldest outstanding invoice" value={oldest?.invoice_number ?? "—"} sub={oldest ? `Due ${fmtDate(oldest.due_date)} · ${peso(oldest.balance)}` : undefined} />
            <Stat label="Payments recorded" value={peso(totalPaid)} sub={`${payments.length} payment${payments.length === 1 ? "" : "s"} in Collection Monitoring`} />
            <Stat label="Last payment" value={fmtDate(lastPayment)} />
          </div>

          <div className="card p-4 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <Info icon={<Building2 size={14} />} label="Corporate name (Bill to)" value={customer.registered_name} />
            <Info icon={<MapPin size={14} />} label="Business address" value={customer.address} />
            <Info label="TIN" value={customer.tin} />
            <Info label="Parts terms / limit" value={`${customer.payment_terms ?? "—"} · ${peso(customer.credit_limit, 0)}`} />
            <Info label="CBU terms / limit" value={`${customer.vehicle_payment_terms ?? "—"} · ${peso(customer.vehicle_credit_limit, 0)}`} />
            <Info label="CBU assigned AR" value={assignedV ?? "Unassigned"} />
            <Info icon={<User size={14} />} label="Contact person" value={customer.contact_person} />
            <Info icon={<User size={14} />} label="Accounting contact" value={customer.accounting_contact} />
            <Info icon={<Mail size={14} />} label="Email (SOA recipient)" value={customer.email} />
            <Info icon={<Mail size={14} />} label="Additional recipients" value={customer.cc_emails} />
            <Info icon={<Phone size={14} />} label="Contact number" value={customer.phone} />
            <Info label="Assigned AR personnel" value={assigned} />
            <Info label="Date created" value={fmtDate(customer.created_at)} />
            <Info label="Remarks" value={customer.notes} />
          </div>
          {(!customer.email || !customer.tin || !customer.address || !customer.registered_name) && (
            <div className="text-xs rounded-lg p-3 bg-amber-50 text-amber-700">
              Missing {[!customer.registered_name && "corporate name", !customer.email && "email", !customer.tin && "TIN", !customer.address && "address"].filter(Boolean).join(", ")} — these are needed on the Statement of Account. Tap <b>Edit</b> to add them.
            </div>
          )}
        </>
      )}

      {tab === "Open Items" && (
        <div className="flex flex-col gap-2">
          <div className="flex justify-between items-center text-xs" style={{ color: "var(--sub)" }}>
            <span>From the latest NetSuite aging upload</span>
            {items.length > 0 && <button onClick={exportItems} className="btn-ghost !py-1.5 text-xs"><Download size={12} /> CSV</button>}
          </div>
          <div className="card overflow-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
                <th className="text-left p-3">Document</th><th className="text-left p-3">Invoice date</th><th className="text-left p-3">Due date</th>
                <th className="text-right p-3">Amount</th><th className="text-right p-3">Balance</th><th className="text-right p-3">Days past due</th><th className="p-3"></th>
              </tr></thead>
              <tbody>
                {items.length === 0 && <tr><td colSpan={7} className="p-5 text-center" style={{ color: "var(--faint)" }}>No open items.</td></tr>}
                {items.map((i) => (
                  <tr key={i.id} className="border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                    <td className="p-3 font-semibold">{i.invoice_number}</td>
                    <td className="p-3">{fmtDate(i.invoice_date)}</td>
                    <td className="p-3">{fmtDate(i.due_date)}</td>
                    <td className="p-3 text-right">{peso(i.amount)}</td>
                    <td className={`p-3 text-right font-semibold ${Number(i.balance) < 0 ? "text-emerald-700" : ""}`}>{peso(i.balance)}</td>
                    <td className={`p-3 text-right ${i.days_outstanding > 90 ? "text-red-600 font-semibold" : ""}`}>{i.days_outstanding > 0 ? i.days_outstanding : "—"}</td>
                    <td className="p-3">
                      {Number(i.balance) > 0 && (
                        <Link href={`/dashboard/collections?new=1&customer=${customer.id}&invoice=${i.id}`} className="text-xs font-semibold text-emerald-700 whitespace-nowrap">Log follow-up</Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "AR Aging" && (
        <div className="card p-4">
          {BUCKETS.map((b) => {
            const v = Number(summary?.[b.key] ?? 0);
            const tot = Number(summary?.receivable ?? 0) || 1;
            return (
              <div key={b.key} className="mb-3">
                <div className="flex justify-between text-sm mb-1">
                  <span style={{ color: "var(--sub)" }}>{b.label}</span>
                  <span className="font-semibold">{peso(v)} <span className="text-xs font-normal" style={{ color: "var(--faint)" }}>{((v / tot) * 100).toFixed(1)}%</span></span>
                </div>
                <div className="h-2.5 rounded-full" style={{ background: "var(--muted)" }}>
                  <div className="h-2.5 rounded-full" style={{ width: `${(v / tot) * 100}%`, background: b.key === "over_90" ? "var(--danger)" : b.key === "current_amt" ? "var(--accent)" : "var(--warn)" }} />
                </div>
              </div>
            );
          })}
          <div className="flex justify-between text-sm font-bold border-t pt-3 mt-1" style={{ borderColor: "var(--line)" }}>
            <span>Total receivable</span><span>{peso(summary?.receivable)}</span>
          </div>
          <div className="flex justify-between text-sm mt-1" style={{ color: "var(--sub)" }}>
            <span>Less unapplied credits</span><span>{peso(summary?.unapplied_credits)}</span>
          </div>
          <div className="flex justify-between text-sm font-bold mt-1">
            <span>Net outstanding</span><span>{peso(summary?.net_balance)}</span>
          </div>
        </div>
      )}

      {tab === "Collection History" && (
        <div className="flex flex-col gap-2.5">
          {history.length === 0 && (
            <div className="card p-8 text-center text-sm" style={{ color: "var(--sub)" }}>
              No follow-ups yet. <Link href={`/dashboard/collections?new=1&customer=${customer.id}`} className="underline">Log the first one</Link>.
            </div>
          )}
          {history.map((h) => (
            <div key={h.id} className="card p-3.5">
              <div className="flex justify-between gap-2 flex-wrap">
                <div className="text-sm font-semibold">
                  {fmtDate(h.follow_up_date || h.created_at)}{h.contact_mode ? ` · ${h.contact_mode}` : ""}{h.invoices?.invoice_number ? ` · ${h.invoices.invoice_number}` : ""}
                </div>
                <Badge className={STATUS_STYLE[displayStatus(h)]}>{displayStatus(h)}</Badge>
              </div>
              <div className="text-xs mt-0.5" style={{ color: "var(--faint)" }}>
                {h.profiles?.full_name ?? "—"}{h.contact_person ? ` → ${h.contact_person}` : ""}
              </div>
              {h.remarks && <div className="text-sm mt-2">{h.remarks}</div>}
              {h.customer_response && <div className="text-sm mt-1" style={{ color: "var(--sub)" }}>Response: {h.customer_response}</div>}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs mt-2" style={{ color: "var(--sub)" }}>
                {h.promise_to_pay && <span>Promise: {fmtDate(h.promise_to_pay)} · {peso(h.promised_amount)}</span>}
                {Number(h.amount_paid) > 0 && <span className="text-emerald-700">Paid {peso(h.amount_paid)} on {fmtDate(h.actual_payment_date)}{h.payment_reference ? ` · ${h.payment_reference}` : ""}</span>}
                {h.next_follow_up_date && <span>Next follow-up: {fmtDate(h.next_follow_up_date)}</span>}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "Payments" && (
        <div className="card overflow-auto">
          <table className="w-full min-w-[700px] text-sm">
            <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
              <th className="text-left p-3">Date</th><th className="text-left p-3">Type</th><th className="text-left p-3">Reference</th><th className="text-left p-3">Applied to</th><th className="text-right p-3">Amount</th>{unit === "All" && <th className="text-left p-3">Unit</th>}
            </tr></thead>
            <tbody>
              {!ledger.length && <tr><td colSpan={6} className="p-6 text-center text-sm" style={{ color: "var(--faint)" }}>No payments in the ledger yet. <Link href="/dashboard/payments" className="underline">Import NetSuite payments</Link>.</td></tr>}
              {ledger.map((p) => (
                <tr key={p.id} className="border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                  <td className="p-3">{fmtDate(p.payment_date)}</td><td className="p-3 text-xs">{p.transaction_type ?? "—"}</td><td className="p-3">{p.reference ?? "—"}</td>
                  <td className="p-3">{p.applied_to ?? "—"}</td><td className="p-3 text-right font-semibold">{peso(p.amount)}</td>{unit === "All" && <td className="p-3 text-xs">{p.business_unit === "Vehicle" ? "CBU" : "Parts"}</td>}
                </tr>
              ))}
            </tbody>
            {ledger.length > 0 && <tfoot><tr className="font-bold border-t" style={{ borderColor: "var(--line)" }}><td className="p-3" colSpan={4}>Total ({ledger.length} lines{ledger.length >= 300 ? ", latest 300" : ""})</td><td className="p-3 text-right">{peso(ledger.reduce((s, p) => s + Number(p.amount), 0))}</td>{unit === "All" && <td />}</tr></tfoot>}
          </table>
        </div>
      )}

      {tab === "Treasury & Docs" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {([
            ["Customer deposits", "/dashboard/deposits", treasury.deposits.map((d) => `${fmtDate(d.deposit_date)} · ${d.reference ?? ""} · ${peso(d.amount)} (unapplied ${peso(Math.max(Number(d.amount) - Number(d.applied_amount), 0))}) · ${d.status}`)],
            ["CWT / BIR 2307", "/dashboard/cwt", treasury.cwt.map((c) => `${c.quarter ?? ""} · ${c.invoice_number ?? ""} · CWT ${peso(c.amount)} · ${c.status}`)],
            ["AP offsets", "/dashboard/offsets", treasury.offsets.map((o) => `${fmtDate(o.offset_date)} · AP ${o.ap_reference ?? ""} ↔ AR ${o.ar_reference ?? ""} · ${peso(o.amount)} · ${o.status}`)],
            ["Reconciliations", `/dashboard/reconciliation?customer=${customer.id}`, treasury.recons.map((r) => `As of ${fmtDate(r.as_of_date)} · difference ${peso(r.difference)} · ${r.status}`)],
            ["Documents", `/dashboard/documents?customer=${customer.id}`, treasury.docs.map((d) => `${d.doc_type} · ${d.title}`)],
          ] as [string, string, string[]][]).map(([title, href, lines]) => (
            <div key={title} className="card p-4">
              <div className="flex justify-between items-center mb-2"><div className="font-semibold text-sm">{title}</div><Link href={href} className="text-xs underline">Open</Link></div>
              {!lines.length ? <div className="text-xs" style={{ color: "var(--faint)" }}>None recorded.</div>
                : lines.map((l, i) => <div key={i} className="text-xs py-1 border-b last:border-0" style={{ borderColor: "var(--line)" }}>{l}</div>)}
            </div>
          ))}
        </div>
      )}

      {editing && (
        <CustomerForm initial={customer} collectors={collectors} onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); setMessage({ kind: "ok", text: "Customer saved." }); load(); }} />
      )}
    </div>
  );
}

function Info({ label, value, icon }: { label: string; value?: string | null; icon?: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs flex items-center gap-1" style={{ color: "var(--faint)" }}>{icon}{label}</div>
      <div className={value ? "" : "opacity-50"}>{value || "—"}</div>
    </div>
  );
}
