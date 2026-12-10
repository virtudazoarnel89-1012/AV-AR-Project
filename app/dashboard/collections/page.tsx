"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, peso, fmtDate, todayISO } from "@/lib/fetch-all";
import {
  COLLECTION_STATUSES, CONTACT_MODES, STATUS_STYLE, isBroken, isOverdueFollowUp, isDueToday, isAwaiting,
  needsEscalation, isClosed, isPromise, displayStatus, dueDate,
} from "@/lib/collections";
import { Modal, Field, Notice, Badge, Stat } from "@/components/ui";
import { Plus, Search, Pencil, Wallet, Trash2, MessageSquareReply } from "lucide-react";
import { useUnit } from "@/lib/use-unit";
import { unitLabel } from "@/lib/business-unit";

type Collection = any;
type Option = { id: string; label: string };
type InvoiceOption = { id: string; customer_id: string; invoice_number: string; balance: number; days_outstanding: number; business_unit: string };

type Filter = "open" | "today" | "overdue" | "promises" | "broken" | "awaiting" | "escalation" | "paid" | "all";
const in7 = () => { const d = new Date(); d.setDate(d.getDate() + 7); return d.toLocaleDateString("en-CA"); };
const FILTERS: { key: Filter; label: string; test: (c: Collection) => boolean }[] = [
  { key: "open", label: "All open", test: (c) => !isClosed(c) },
  { key: "today", label: "Due today", test: isDueToday },
  { key: "overdue", label: "Overdue follow-ups", test: isOverdueFollowUp },
  { key: "promises", label: "Promises due (7 days)", test: (c) => isPromise(c) && !isBroken(c) && !!c.promise_to_pay && c.promise_to_pay <= in7() },
  { key: "broken", label: "Broken promises", test: isBroken },
  { key: "awaiting", label: "No response yet", test: isAwaiting },
  { key: "escalation", label: "Escalation", test: needsEscalation },
  { key: "paid", label: "Fully paid", test: isClosed },
  { key: "all", label: "Everything", test: () => true },
];

const EMPTY_FORM = {
  customer_id: "", invoice_id: "", collector_id: "", contact_mode: "Call", contact_person: "", contact_email: "",
  follow_up_date: todayISO(), status: "For Follow-up", promise_to_pay: "", promised_amount: "",
  remarks: "", customer_response: "", next_follow_up_date: "", business_unit: "Parts",
};

export default function CollectionsPage() {
  const supabase = createClient();
  const unit = useUnit();
  const [rows, setRows] = useState<Collection[]>([]);
  const [customers, setCustomers] = useState<(Option & { contact?: string; email?: string; arParts?: string; arVehicle?: string })[]>([]);
  const [collectors, setCollectors] = useState<Option[]>([]);
  const [invoices, setInvoices] = useState<InvoiceOption[]>([]);
  const [me, setMe] = useState("");
  const [filter, setFilter] = useState<Filter>("open");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [paying, setPaying] = useState<Collection | null>(null);
  const [pay, setPay] = useState({ date: todayISO(), amount: "", reference: "", fully: true });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await fetchAll((f, t) => {
        const q = supabase.from("collections")
          .select("*, customers(name, customer_code), invoices(invoice_number, balance), profiles!collections_collector_id_fkey(full_name)");
        return (unit === "All" ? q : q.eq("business_unit", unit)).order("created_at", { ascending: false }).range(f, t);
      });
      setRows(data);
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
    setLoading(false);
  }, [supabase, unit]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    (async () => {
      const [{ data: { user } }, cust, profs, inv] = await Promise.all([
        supabase.auth.getUser(),
        fetchAll((f, t) => supabase.from("customers").select("id, name, customer_code, contact_person, accounting_contact, email, assigned_ar, assigned_ar_vehicle").eq("status", "Active").order("name").range(f, t)),
        supabase.from("profiles").select("id, full_name, role").neq("role", "viewer").order("full_name"),
        fetchAll((f, t) => supabase.from("invoice_aging_current").select("id, customer_id, invoice_number, balance, days_outstanding, business_unit").gt("balance", 0).order("days_outstanding", { ascending: false }).range(f, t)),
      ]);
      setMe(user?.id ?? "");
      setCustomers(cust.map((c: any) => ({ id: c.id, label: `${c.name} (${c.customer_code})`, contact: c.accounting_contact || c.contact_person, email: c.email, arParts: c.assigned_ar ?? undefined, arVehicle: c.assigned_ar_vehicle ?? undefined })));
      setCollectors((profs.data ?? []).map((p: any) => ({ id: p.id, label: p.full_name })));
      setInvoices(inv);

      const params = new URLSearchParams(window.location.search);
      if (params.get("new")) {
        const cid = params.get("customer") ?? "";
        const c = cust.find((x: any) => x.id === cid);
        openNew({ customer_id: cid, invoice_id: params.get("invoice") ?? "", contact_person: c?.accounting_contact || c?.contact_person || "", contact_email: c?.email || "" }, user?.id ?? "");
        window.history.replaceState(null, "", "/dashboard/collections");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openNew(prefill: Partial<typeof EMPTY_FORM> = {}, userId = me) {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, collector_id: userId, follow_up_date: todayISO(), business_unit: unit === "All" ? "Parts" : unit, ...prefill });
    setFormOpen(true);
    setMessage(null);
  }

  // Every follow-up is its own history record: "Next follow-up" starts a new one from the previous.
  function openNext(c: Collection) {
    openNew({
      customer_id: c.customer_id ?? "", invoice_id: c.invoice_id ?? "", business_unit: c.business_unit ?? "Parts", contact_mode: c.contact_mode ?? "Call",
      contact_person: c.contact_person ?? "", contact_email: c.contact_email ?? "",
      follow_up_date: c.next_follow_up_date && c.next_follow_up_date >= todayISO() ? c.next_follow_up_date : todayISO(),
      status: isBroken(c) ? "For Follow-up" : c.status === "Fully Paid" ? "For Follow-up" : c.status,
      promise_to_pay: isBroken(c) ? "" : c.promise_to_pay ?? "", promised_amount: isBroken(c) ? "" : c.promised_amount?.toString() ?? "",
    });
  }

  function openEdit(c: Collection) {
    setEditingId(c.id);
    setForm({
      customer_id: c.customer_id ?? "", invoice_id: c.invoice_id ?? "", collector_id: c.collector_id ?? "",
      contact_mode: c.contact_mode ?? "Call", contact_person: c.contact_person ?? "", contact_email: c.contact_email ?? "",
      follow_up_date: c.follow_up_date ?? "", status: c.status, promise_to_pay: c.promise_to_pay ?? "",
      promised_amount: c.promised_amount?.toString() ?? "", remarks: c.remarks ?? "",
      customer_response: c.customer_response ?? "", next_follow_up_date: c.next_follow_up_date ?? "",
      business_unit: c.business_unit ?? "Parts",
    });
    setFormOpen(true);
    setMessage(null);
  }

  function chooseCustomer(id: string) {
    const c = customers.find((x) => x.id === id);
    setForm((f) => ({ ...f, customer_id: id, invoice_id: "", contact_person: f.contact_person || c?.contact || "", contact_email: f.contact_email || c?.email || "",
      collector_id: (f.business_unit === "Vehicle" ? c?.arVehicle : c?.arParts) || f.collector_id }));
  }

  async function saveFollowUp() {
    if (!form.customer_id) { setMessage({ kind: "error", text: "Choose a customer." }); return; }
    const promised = form.promised_amount ? Number(form.promised_amount.replace(/,/g, "")) : null;
    if (promised !== null && (!isFinite(promised) || promised < 0)) { setMessage({ kind: "error", text: "Promised amount must be a positive number." }); return; }
    if (form.next_follow_up_date && form.follow_up_date && form.next_follow_up_date < form.follow_up_date) {
      setMessage({ kind: "error", text: "Next follow-up date can't be before this follow-up." }); return;
    }
    let status = form.status;
    if ((status === "For Follow-up" || status === "Not Yet Contacted") && form.promise_to_pay) status = "Payment Promised";

    const inv = invoices.find((i) => i.id === form.invoice_id);
    const record = {
      business_unit: inv?.business_unit ?? form.business_unit,
      customer_id: form.customer_id, invoice_id: form.invoice_id || null, collector_id: form.collector_id || me || null,
      contact_mode: form.contact_mode || null, contact_person: form.contact_person.trim() || null, contact_email: form.contact_email.trim() || null,
      follow_up_date: form.follow_up_date || null, status, promise_to_pay: form.promise_to_pay || null, promised_amount: promised,
      remarks: form.remarks.trim() || null, customer_response: form.customer_response.trim() || null,
      next_follow_up_date: form.next_follow_up_date || null,
    };
    setSaving(true);
    const { error } = editingId
      ? await supabase.from("collections").update(record).eq("id", editingId)
      : await supabase.from("collections").insert(record);
    setSaving(false);
    if (error) {
      setMessage({ kind: "error", text: error.message.includes("row-level security")
        ? "You can only save follow-ups assigned to yourself. Ask an admin or AR specialist to assign others." : error.message });
      return;
    }
    setFormOpen(false);
    setMessage({ kind: "ok", text: editingId ? "Follow-up updated." : "Follow-up logged." });
    load();
  }

  function openPayment(c: Collection) {
    const remaining = c.promised_amount != null ? Math.max(c.promised_amount - (c.amount_paid ?? 0), 0) : c.invoices?.balance ?? 0;
    setPaying(c);
    setPay({ date: todayISO(), amount: remaining ? String(remaining) : "", reference: c.payment_reference ?? "", fully: true });
    setMessage(null);
  }

  async function savePayment() {
    if (!paying) return;
    const amount = Number(pay.amount.replace(/,/g, ""));
    if (!isFinite(amount) || amount <= 0) { setMessage({ kind: "error", text: "Enter the amount received." }); return; }
    if (pay.date > todayISO()) { setMessage({ kind: "error", text: "Payment date can't be in the future." }); return; }
    setSaving(true);
    const { error } = await supabase.from("collections").update({
      amount_paid: Math.round(((paying.amount_paid ?? 0) + amount) * 100) / 100,
      actual_payment_date: pay.date, payment_reference: pay.reference.trim() || null,
      status: pay.fully ? "Fully Paid" : "Partially Paid",
    }).eq("id", paying.id);
    setSaving(false);
    if (error) { setMessage({ kind: "error", text: error.message }); return; }
    setPaying(null);
    setMessage({ kind: "ok", text: `Payment of ${peso(amount)} recorded.` });
    load();
  }

  async function remove(c: Collection) {
    if (Number(c.amount_paid) > 0) { setMessage({ kind: "error", text: "This record has a payment on it. Edit it instead of deleting, so the payment history is kept." }); return; }
    if (!confirm(`Delete this follow-up for ${c.customers?.name ?? "this customer"}?`)) return;
    const { error } = await supabase.from("collections").delete().eq("id", c.id);
    if (error) { setMessage({ kind: "error", text: error.message }); return; }
    load();
  }

  const monthStart = todayISO().slice(0, 8) + "01";
  const kpis = useMemo(() => ({
    collected: rows.filter((r) => r.actual_payment_date && r.actual_payment_date >= monthStart).reduce((s, r) => s + Number(r.amount_paid ?? 0), 0),
    promisedOpen: rows.filter((r) => isPromise(r) && !isBroken(r)).reduce((s, r) => s + Math.max(Number(r.promised_amount ?? 0) - Number(r.amount_paid ?? 0), 0), 0),
    dueToday: rows.filter(isDueToday).length,
    overdue: rows.filter(isOverdueFollowUp).length,
    broken: rows.filter(isBroken).length,
  }), [rows, monthStart]);

  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.key, rows.filter(f.test).length])), [rows]);
  const visible = rows
    .filter(FILTERS.find((f) => f.key === filter)!.test)
    .filter((r) => {
      const q = query.trim().toLowerCase();
      return !q || [r.customers?.name, r.customers?.customer_code, r.invoices?.invoice_number, r.remarks, r.customer_response, r.payment_reference, r.contact_person]
        .some((v) => v?.toLowerCase().includes(q));
    })
    .sort((a, b) => (dueDate(a) ?? "9999").localeCompare(dueDate(b) ?? "9999"));

  const formInvoices = invoices.filter((i) => i.customer_id === form.customer_id && i.business_unit === form.business_unit);
  const selectedInvoice = invoices.find((i) => i.id === form.invoice_id);
  const set = (k: keyof typeof EMPTY_FORM) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Stat label={`Collected this month · ${unitLabel(unit)}`} value={peso(kpis.collected)} tone="accent" />
        <Stat label="Open promises" value={peso(kpis.promisedOpen)} />
        <Stat label="Follow-ups due today" value={String(kpis.dueToday)} />
        <Stat label="Overdue follow-ups" value={String(kpis.overdue)} tone={kpis.overdue ? "danger" : undefined} />
        <Stat label="Broken promises" value={String(kpis.broken)} tone={kpis.broken ? "danger" : undefined} />
      </div>

      <div className="flex flex-wrap gap-2.5 items-center">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-2.5 top-3" style={{ color: "var(--faint)" }} />
          <input className="input pl-8" placeholder="Search customer, invoice, OR no., remarks…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <button onClick={() => openNew()} className="btn-accent"><Plus size={14} /> New follow-up</button>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1 -mt-1">
        {FILTERS.map((f) => (
          <button key={f.key} onClick={() => setFilter(f.key)} className="whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-semibold border"
            style={filter === f.key ? { background: "var(--accent)", color: "var(--accent-ink)", borderColor: "var(--accent)" } : { borderColor: "var(--line)", color: "var(--sub)" }}>
            {f.label} <span className="opacity-70">({counts[f.key] ?? 0})</span>
          </button>
        ))}
      </div>

      <Notice message={message} onClose={() => setMessage(null)} />

      {!loading && visible.length === 0 && (
        <div className="card p-8 text-center text-sm" style={{ color: "var(--sub)" }}>
          {rows.length === 0
            ? <>No follow-ups yet. Tap <b>New follow-up</b>, or use <b>Log follow-up</b> on an invoice in Accounts Receivable.</>
            : "Nothing matches this filter."}
        </div>
      )}

      {visible.length > 0 && (
        <div className="hidden md:block card overflow-auto">
          <table className="w-full min-w-[1100px] text-sm">
            <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
              <th className="text-left p-3">Customer / Invoice</th><th className="text-left p-3">Follow-up</th><th className="text-left p-3">Next</th>
              <th className="text-left p-3">Collector</th><th className="text-left p-3">Promise</th><th className="text-left p-3">Paid</th>
              <th className="text-left p-3">Status</th><th className="text-left p-3">Remarks / response</th><th className="p-3"></th>
            </tr></thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id} className="border-b last:border-0 align-top" style={{ borderColor: "var(--line)" }}>
                  <td className="p-3">
                    <Link href={`/dashboard/customers/${r.customer_id}`} className="font-semibold hover:underline">{r.customers?.name ?? "—"}</Link>
                    <div className="text-xs" style={{ color: "var(--faint)" }}>{unit === "All" && <b>{r.business_unit === "Vehicle" ? "CBU · " : "Parts · "}</b>}{r.invoices ? `${r.invoices.invoice_number} · bal ${peso(r.invoices.balance)}` : "All invoices"}</div>
                  </td>
                  <td className="p-3">{fmtDate(r.follow_up_date)}<div className="text-xs" style={{ color: "var(--faint)" }}>{[r.contact_mode, r.contact_person].filter(Boolean).join(" · ")}</div></td>
                  <td className={`p-3 ${isOverdueFollowUp(r) ? "text-red-600 font-semibold" : ""}`}>{fmtDate(r.next_follow_up_date)}</td>
                  <td className="p-3">{r.profiles?.full_name ?? "—"}</td>
                  <td className="p-3">{r.promise_to_pay ? <>{fmtDate(r.promise_to_pay)}<div className="text-xs" style={{ color: "var(--faint)" }}>{peso(r.promised_amount)}</div></> : "—"}</td>
                  <td className="p-3">{r.amount_paid ? <>{peso(r.amount_paid)}<div className="text-xs" style={{ color: "var(--faint)" }}>{fmtDate(r.actual_payment_date)}{r.payment_reference ? ` · ${r.payment_reference}` : ""}</div></> : "—"}</td>
                  <td className="p-3"><Badge className={STATUS_STYLE[displayStatus(r)]}>{displayStatus(r)}</Badge></td>
                  <td className="p-3 max-w-[240px]" style={{ color: "var(--sub)" }}>
                    {r.remarks}{r.customer_response && <div className="text-xs mt-1"><b>Response:</b> {r.customer_response}</div>}
                  </td>
                  <td className="p-3"><RowActions r={r} onEdit={openEdit} onPay={openPayment} onNext={openNext} onDelete={remove} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="md:hidden flex flex-col gap-2.5">
        {visible.map((r) => (
          <div key={r.id} className="card p-3.5">
            <div className="flex justify-between gap-2 mb-1">
              <Link href={`/dashboard/customers/${r.customer_id}`} className="font-semibold text-sm">{r.customers?.name ?? "—"}</Link>
              <Badge className={STATUS_STYLE[displayStatus(r)]}>{displayStatus(r)}</Badge>
            </div>
            <div className="text-xs mb-2" style={{ color: "var(--faint)" }}>{r.invoices ? `${r.invoices.invoice_number} · bal ${peso(r.invoices.balance)}` : "All invoices"}</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs mb-2">
              <span style={{ color: "var(--sub)" }}>Follow-up</span><span>{fmtDate(r.follow_up_date)}{r.contact_mode ? ` · ${r.contact_mode}` : ""}</span>
              <span style={{ color: "var(--sub)" }}>Next</span><span className={isOverdueFollowUp(r) ? "text-red-600 font-semibold" : ""}>{fmtDate(r.next_follow_up_date)}</span>
              <span style={{ color: "var(--sub)" }}>Promise</span><span>{r.promise_to_pay ? `${fmtDate(r.promise_to_pay)} · ${peso(r.promised_amount)}` : "—"}</span>
              <span style={{ color: "var(--sub)" }}>Paid</span><span>{r.amount_paid ? `${peso(r.amount_paid)}${r.payment_reference ? ` · ${r.payment_reference}` : ""}` : "—"}</span>
            </div>
            {(r.remarks || r.customer_response) && (
              <div className="text-xs rounded-lg p-2 mb-2" style={{ background: "var(--muted)" }}>
                {r.remarks}{r.customer_response && <div className="mt-1"><b>Response:</b> {r.customer_response}</div>}
              </div>
            )}
            <RowActions r={r} onEdit={openEdit} onPay={openPayment} onNext={openNext} onDelete={remove} />
          </div>
        ))}
      </div>

      {formOpen && (
        <Modal title={editingId ? "Edit follow-up" : "Log follow-up"} onClose={() => setFormOpen(false)} wide>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div className="md:col-span-2">
              <Field label="Customer *">
                <select className="input" value={form.customer_id} onChange={(e) => chooseCustomer(e.target.value)}>
                  <option value="">Choose a customer…</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Business unit">
              <select className="input" value={form.business_unit} onChange={(e) => { const c = customers.find((x) => x.id === form.customer_id); setForm({ ...form, business_unit: e.target.value, invoice_id: "", collector_id: (e.target.value === "Vehicle" ? c?.arVehicle : c?.arParts) || form.collector_id }); }}>
                <option value="Parts">Parts</option><option value="Vehicle">Vehicles (CBU)</option>
              </select>
            </Field>
            <div className="md:col-span-2">
              <Field label="Invoice">
                <select className="input" value={form.invoice_id} onChange={set("invoice_id")} disabled={!form.customer_id}>
                  <option value="">All open {form.business_unit === "Vehicle" ? "CBU" : "Parts"} invoices of this customer</option>
                  {formInvoices.map((i) => <option key={i.id} value={i.id}>{i.invoice_number} — {peso(i.balance)} ({i.days_outstanding > 0 ? `${i.days_outstanding}d past due` : "current"})</option>)}
                  {form.invoice_id && !selectedInvoice && <option value={form.invoice_id}>(invoice from an older upload)</option>}
                </select>
              </Field>
            </div>
            <Field label="Follow-up date"><input type="date" className="input" value={form.follow_up_date} onChange={set("follow_up_date")} /></Field>
            <Field label="Communication method">
              <select className="input" value={form.contact_mode} onChange={set("contact_mode")}>{CONTACT_MODES.map((m) => <option key={m}>{m}</option>)}</select>
            </Field>
            <Field label="Contact person"><input className="input" value={form.contact_person} onChange={set("contact_person")} /></Field>
            <Field label="Email address"><input type="email" className="input" value={form.contact_email} onChange={set("contact_email")} /></Field>
            <Field label="Collection status">
              <select className="input" value={form.status} onChange={set("status")}>{COLLECTION_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
            </Field>
            <Field label="Assigned collector">
              <select className="input" value={form.collector_id} onChange={set("collector_id")}>
                {collectors.map((c) => <option key={c.id} value={c.id}>{c.label}{c.id === me ? " (me)" : ""}</option>)}
              </select>
            </Field>
            <Field label="Promised payment date"><input type="date" className="input" value={form.promise_to_pay} onChange={set("promise_to_pay")} /></Field>
            <Field label="Promised amount">
              <input inputMode="decimal" className="input" placeholder={selectedInvoice ? String(selectedInvoice.balance) : "0.00"} value={form.promised_amount} onChange={set("promised_amount")} />
            </Field>
            <div className="md:col-span-2"><Field label="Collection remarks"><textarea className="input min-h-[64px]" placeholder="What was done, what was asked…" value={form.remarks} onChange={set("remarks")} /></Field></div>
            <div className="md:col-span-2"><Field label="Customer response"><textarea className="input min-h-[52px]" placeholder="What the customer said" value={form.customer_response} onChange={set("customer_response")} /></Field></div>
            <Field label="Next follow-up date"><input type="date" className="input" value={form.next_follow_up_date} onChange={set("next_follow_up_date")} /></Field>
          </div>
          <div className="flex gap-2 pt-1">
            <button onClick={saveFollowUp} disabled={saving} className="btn-accent flex-1">{saving ? "Saving…" : "Save follow-up"}</button>
            <button onClick={() => setFormOpen(false)} className="btn-ghost">Cancel</button>
          </div>
        </Modal>
      )}

      {paying && (
        <Modal title={`Record payment — ${paying.customers?.name ?? ""}`} onClose={() => setPaying(null)}>
          {paying.amount_paid ? <div className="text-xs" style={{ color: "var(--sub)" }}>Already recorded: {peso(paying.amount_paid)}. This payment will be added to it.</div> : null}
          <div className="grid grid-cols-2 gap-2.5">
            <Field label="Payment date"><input type="date" className="input" max={todayISO()} value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></Field>
            <Field label="Amount received *"><input inputMode="decimal" className="input" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
          </div>
          <Field label="OR / CR / check / deposit reference"><input className="input" placeholder="e.g. OR-12345 or BDO check 000123" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={pay.fully} onChange={(e) => setPay({ ...pay, fully: e.target.checked })} />
            Fully paid (uncheck for a partial payment)
          </label>
          <div className="text-[11px]" style={{ color: "var(--faint)" }}>Invoice balances update from your next NetSuite aging upload. This record feeds collection reports and the dashboard.</div>
          <div className="flex gap-2 pt-1">
            <button onClick={savePayment} disabled={saving} className="btn-accent flex-1">{saving ? "Saving…" : "Save payment"}</button>
            <button onClick={() => setPaying(null)} className="btn-ghost">Cancel</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function RowActions({ r, onEdit, onPay, onNext, onDelete }: { r: Collection; onEdit: (c: Collection) => void; onPay: (c: Collection) => void; onNext: (c: Collection) => void; onDelete: (c: Collection) => void }) {
  return (
    <div className="flex gap-1.5 flex-wrap">
      {!isClosed(r) && (
        <button onClick={() => onPay(r)} className="flex items-center gap-1 text-xs font-semibold text-emerald-700 border border-emerald-200 bg-emerald-50 rounded-md px-2 py-1">
          <Wallet size={12} /> Payment
        </button>
      )}
      {!isClosed(r) && (
        <button onClick={() => onNext(r)} title="Log the next follow-up as a new history record" className="flex items-center gap-1 text-xs font-semibold border rounded-md px-2 py-1" style={{ borderColor: "var(--line)" }}>
          <MessageSquareReply size={12} /> Next
        </button>
      )}
      <button onClick={() => onEdit(r)} className="flex items-center gap-1 text-xs font-semibold border rounded-md px-2 py-1" style={{ borderColor: "var(--line)" }}><Pencil size={12} /> Edit</button>
      <button onClick={() => onDelete(r)} title="Delete" className="p-1.5 border rounded-md" style={{ borderColor: "var(--line)", color: "var(--faint)" }}><Trash2 size={12} /></button>
    </div>
  );
}
