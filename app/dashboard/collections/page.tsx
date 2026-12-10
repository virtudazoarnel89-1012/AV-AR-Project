"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { createClient } from "@/lib/supabase/client";
import { Plus, Search, Pencil, Wallet, Trash2, X, CheckCircle2, AlertTriangle, CalendarClock, HandCoins, Ban } from "lucide-react";

// ---------- types ----------
type Collection = {
  id: string; customer_id: string | null; invoice_id: string | null; collector_id: string | null;
  follow_up_date: string | null; promise_to_pay: string | null; promised_amount: number | null;
  actual_payment_date: string | null; amount_paid: number | null; payment_reference: string | null;
  contact_mode: string | null; status: string; remarks: string | null; updated_at: string;
  customers?: { name: string; customer_code: string } | null;
  invoices?: { invoice_number: string; balance: number } | null;
  profiles?: { full_name: string } | null;
};
type Option = { id: string; label: string };
type InvoiceOption = { id: string; customer_id: string; invoice_number: string; balance: number; days_outstanding: number };

const STATUSES = ["Pending", "Promised", "Partial", "Paid", "Escalated"];
const MODES = ["Call", "Email", "SMS / Viber", "Visit", "Letter", "Other"];
const STATUS_STYLE: Record<string, string> = {
  Pending: "bg-slate-100 text-slate-600", Promised: "bg-blue-50 text-blue-700", Partial: "bg-amber-50 text-amber-700",
  Paid: "bg-emerald-50 text-emerald-700", Escalated: "bg-red-50 text-red-700", Broken: "bg-red-100 text-red-700",
};

const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD in local time
const peso = (n: number | null | undefined) =>
  n == null ? "—" : `₱${Number(n).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d: string | null) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" }) : "—");

const isBroken = (c: Collection) => !!c.promise_to_pay && c.promise_to_pay < today() && (c.status === "Promised" || c.status === "Partial");
const isOverdueFollowUp = (c: Collection) => !!c.follow_up_date && c.follow_up_date < today() && c.status !== "Paid";
const displayStatus = (c: Collection) => (isBroken(c) ? "Broken" : c.status);

type Filter = "all" | "today" | "overdue" | "promises" | "broken" | "paid";
const FILTERS: { key: Filter; label: string; test: (c: Collection) => boolean }[] = [
  { key: "all", label: "All open", test: (c) => c.status !== "Paid" },
  { key: "today", label: "Follow up today", test: (c) => c.follow_up_date === today() && c.status !== "Paid" },
  { key: "overdue", label: "Overdue follow-ups", test: isOverdueFollowUp },
  { key: "promises", label: "Promises this week", test: (c) => {
      if (!c.promise_to_pay || isBroken(c) || c.status === "Paid") return false;
      const in7 = new Date(); in7.setDate(in7.getDate() + 7);
      return c.promise_to_pay <= in7.toLocaleDateString("en-CA");
    } },
  { key: "broken", label: "Broken promises", test: isBroken },
  { key: "paid", label: "Paid", test: (c) => c.status === "Paid" },
];

const EMPTY_FORM = {
  customer_id: "", invoice_id: "", collector_id: "", contact_mode: "Call", follow_up_date: today(),
  status: "Pending", promise_to_pay: "", promised_amount: "", remarks: "",
};

export default function CollectionsPage() {
  const supabase = createClient();
  const [rows, setRows] = useState<Collection[]>([]);
  const [customers, setCustomers] = useState<Option[]>([]);
  const [collectors, setCollectors] = useState<Option[]>([]);
  const [invoices, setInvoices] = useState<InvoiceOption[]>([]);
  const [me, setMe] = useState<string>("");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // follow-up form
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  // payment form
  const [paying, setPaying] = useState<Collection | null>(null);
  const [pay, setPay] = useState({ date: today(), amount: "", reference: "", fully: true });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("collections")
      .select("*, customers(name, customer_code), invoices(invoice_number, balance), profiles!collections_collector_id_fkey(full_name)")
      .order("follow_up_date", { ascending: true, nullsFirst: false });
    if (error) setMessage({ kind: "error", text: error.message });
    setRows(data ?? []);
    setLoading(false);
  }, [supabase]);

  // Lookups: customers, people who can be collectors, open invoices (latest upload).
  useEffect(() => {
    (async () => {
      const [{ data: { user } }, { data: cust }, { data: profs }, { data: inv }] = await Promise.all([
        supabase.auth.getUser(),
        supabase.from("customers").select("id, name, customer_code").eq("status", "Active").order("name"),
        supabase.from("profiles").select("id, full_name, role").neq("role", "viewer").order("full_name"),
        supabase.from("invoice_aging_current").select("id, customer_id, invoice_number, balance, days_outstanding").gt("balance", 0).order("days_outstanding", { ascending: false }),
      ]);
      setMe(user?.id ?? "");
      setCustomers((cust ?? []).map((c: any) => ({ id: c.id, label: `${c.name} (${c.customer_code})` })));
      setCollectors((profs ?? []).map((p: any) => ({ id: p.id, label: p.full_name })));
      setInvoices(inv ?? []);

      // Opened from the AR page: /dashboard/collections?new=1&customer=…&invoice=…
      const params = new URLSearchParams(window.location.search);
      if (params.get("new")) {
        openNew({ customer_id: params.get("customer") ?? "", invoice_id: params.get("invoice") ?? "" }, user?.id ?? "");
        window.history.replaceState(null, "", "/dashboard/collections");
      }
    })();
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openNew(prefill: Partial<typeof EMPTY_FORM> = {}, userId = me) {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, collector_id: userId, follow_up_date: today(), ...prefill });
    setFormOpen(true);
    setMessage(null);
  }

  function openEdit(c: Collection) {
    setEditingId(c.id);
    setForm({
      customer_id: c.customer_id ?? "", invoice_id: c.invoice_id ?? "", collector_id: c.collector_id ?? "",
      contact_mode: c.contact_mode ?? "Call", follow_up_date: c.follow_up_date ?? "", status: c.status,
      promise_to_pay: c.promise_to_pay ?? "", promised_amount: c.promised_amount?.toString() ?? "", remarks: c.remarks ?? "",
    });
    setFormOpen(true);
    setMessage(null);
  }

  async function saveFollowUp() {
    if (!form.customer_id) { setMessage({ kind: "error", text: "Choose a customer." }); return; }
    const promised = form.promised_amount ? Number(form.promised_amount.replace(/,/g, "")) : null;
    if (promised !== null && (!isFinite(promised) || promised < 0)) { setMessage({ kind: "error", text: "Promised amount must be a positive number." }); return; }
    let status = form.status;
    if (status === "Pending" && form.promise_to_pay) status = "Promised"; // a promise date means it's a promise

    const record = {
      customer_id: form.customer_id,
      invoice_id: form.invoice_id || null,
      collector_id: form.collector_id || me || null,
      contact_mode: form.contact_mode || null,
      follow_up_date: form.follow_up_date || null,
      status,
      promise_to_pay: form.promise_to_pay || null,
      promised_amount: promised,
      remarks: form.remarks.trim() || null,
    };
    setSaving(true);
    const { error } = editingId
      ? await supabase.from("collections").update(record).eq("id", editingId)
      : await supabase.from("collections").insert(record);
    setSaving(false);
    if (error) {
      setMessage({ kind: "error", text: error.message.includes("row-level security")
        ? "You can only save follow-ups assigned to yourself. Ask an admin or AR specialist to assign others."
        : error.message });
      return;
    }
    setFormOpen(false);
    setMessage({ kind: "ok", text: editingId ? "Follow-up updated." : "Follow-up added." });
    load();
  }

  function openPayment(c: Collection) {
    const remaining = c.promised_amount != null ? Math.max(c.promised_amount - (c.amount_paid ?? 0), 0) : c.invoices?.balance ?? 0;
    setPaying(c);
    setPay({ date: today(), amount: remaining ? String(remaining) : "", reference: c.payment_reference ?? "", fully: true });
    setMessage(null);
  }

  async function savePayment() {
    if (!paying) return;
    const amount = Number(pay.amount.replace(/,/g, ""));
    if (!isFinite(amount) || amount <= 0) { setMessage({ kind: "error", text: "Enter the amount received." }); return; }
    const totalPaid = Math.round(((paying.amount_paid ?? 0) + amount) * 100) / 100;
    setSaving(true);
    const { error } = await supabase.from("collections").update({
      amount_paid: totalPaid,
      actual_payment_date: pay.date,
      payment_reference: pay.reference.trim() || null,
      status: pay.fully ? "Paid" : "Partial",
    }).eq("id", paying.id);
    setSaving(false);
    if (error) { setMessage({ kind: "error", text: error.message }); return; }
    setPaying(null);
    setMessage({ kind: "ok", text: `Payment of ${peso(amount)} recorded.` });
    load();
  }

  async function remove(c: Collection) {
    if (!confirm(`Delete this follow-up for ${c.customers?.name ?? "this customer"}?`)) return;
    const { error } = await supabase.from("collections").delete().eq("id", c.id);
    if (error) { setMessage({ kind: "error", text: error.message }); return; }
    load();
  }

  // ---------- derived ----------
  const monthStart = today().slice(0, 8) + "01";
  const kpis = useMemo(() => ({
    collected: rows.filter((r) => r.actual_payment_date && r.actual_payment_date >= monthStart).reduce((s, r) => s + Number(r.amount_paid ?? 0), 0),
    promisedOpen: rows.filter((r) => (r.status === "Promised" || r.status === "Partial") && !isBroken(r))
      .reduce((s, r) => s + Math.max(Number(r.promised_amount ?? 0) - Number(r.amount_paid ?? 0), 0), 0),
    dueToday: rows.filter(FILTERS[1].test).length,
    broken: rows.filter(isBroken).length,
  }), [rows, monthStart]);

  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.key, rows.filter(f.test).length])), [rows]);
  const visible = rows
    .filter(FILTERS.find((f) => f.key === filter)!.test)
    .filter((r) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return [r.customers?.name, r.customers?.customer_code, r.invoices?.invoice_number, r.remarks, r.payment_reference]
        .some((v) => v?.toLowerCase().includes(q));
    });

  const formInvoices = invoices.filter((i) => i.customer_id === form.customer_id);
  const selectedInvoice = invoices.find((i) => i.id === form.invoice_id);

  return (
    <div className="flex flex-col gap-4">
      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi icon={<HandCoins size={16} />} label="Collected this month" value={peso(kpis.collected)} />
        <Kpi icon={<Wallet size={16} />} label="Open promises" value={peso(kpis.promisedOpen)} />
        <Kpi icon={<CalendarClock size={16} />} label="Follow-ups due today" value={String(kpis.dueToday)} />
        <Kpi icon={<Ban size={16} />} label="Broken promises" value={String(kpis.broken)} danger={kpis.broken > 0} />
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap gap-2.5 items-center">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-2.5 top-3 text-slate-400" />
          <input className="w-full border border-slate-200 rounded-lg pl-8 pr-3 py-2 text-sm bg-white" placeholder="Search customer, invoice, OR no., remarks…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <button onClick={() => openNew()} className="flex items-center gap-1.5 bg-emerald-600 text-white text-sm font-semibold rounded-lg px-3.5 py-2">
          <Plus size={14} /> New follow-up
        </button>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1 -mt-1">
        {FILTERS.map((f) => (
          <button key={f.key} onClick={() => setFilter(f.key)}
            className={`whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-semibold border ${filter === f.key ? "bg-navy-900 text-white border-navy-900" : "bg-white border-slate-200 text-slate-600"}`}>
            {f.label} <span className="opacity-70">({counts[f.key] ?? 0})</span>
          </button>
        ))}
      </div>

      {message && (
        <div className={`flex items-start gap-2 rounded-xl p-3 text-sm ${message.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
          {message.kind === "ok" ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
          <div className="flex-1">{message.text}</div>
          <button onClick={() => setMessage(null)}><X size={14} /></button>
        </div>
      )}

      {/* Empty state */}
      {!loading && visible.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          {rows.length === 0
            ? <>No follow-ups yet. Tap <b>New follow-up</b>, or use <b>Log follow-up</b> on an invoice in Accounts Receivable.</>
            : "Nothing matches this filter."}
        </div>
      )}

      {/* Desktop table */}
      {visible.length > 0 && (
        <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-auto">
          <table className="w-full min-w-[1000px] text-sm">
            <thead><tr className="text-xs text-slate-500 border-b border-slate-200">
              <th className="text-left p-3">Customer / Invoice</th><th className="text-left p-3">Follow-up</th>
              <th className="text-left p-3">Collector</th><th className="text-left p-3">Promise</th>
              <th className="text-left p-3">Paid</th><th className="text-left p-3">Status</th>
              <th className="text-left p-3">Remarks</th><th className="p-3"></th>
            </tr></thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id} className="border-b border-slate-100 align-top">
                  <td className="p-3">
                    <div className="font-semibold">{r.customers?.name ?? "—"}</div>
                    <div className="text-xs text-slate-400">{r.invoices ? `${r.invoices.invoice_number} · bal ${peso(r.invoices.balance)}` : "All invoices"}</div>
                  </td>
                  <td className={`p-3 ${isOverdueFollowUp(r) ? "text-red-600 font-semibold" : ""}`}>
                    {fmtDate(r.follow_up_date)}
                    {r.contact_mode && <div className="text-xs text-slate-400 font-normal">{r.contact_mode}</div>}
                  </td>
                  <td className="p-3">{r.profiles?.full_name ?? "—"}</td>
                  <td className="p-3">{r.promise_to_pay ? <>{fmtDate(r.promise_to_pay)}<div className="text-xs text-slate-400">{peso(r.promised_amount)}</div></> : "—"}</td>
                  <td className="p-3">{r.amount_paid ? <>{peso(r.amount_paid)}<div className="text-xs text-slate-400">{fmtDate(r.actual_payment_date)}{r.payment_reference ? ` · ${r.payment_reference}` : ""}</div></> : "—"}</td>
                  <td className="p-3"><Badge status={displayStatus(r)} /></td>
                  <td className="p-3 text-slate-500 max-w-[220px]">{r.remarks}</td>
                  <td className="p-3"><RowActions r={r} onEdit={openEdit} onPay={openPayment} onDelete={remove} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Mobile cards */}
      <div className="md:hidden flex flex-col gap-2.5">
        {visible.map((r) => (
          <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-3.5">
            <div className="flex justify-between gap-2 mb-1">
              <div className="font-semibold text-sm">{r.customers?.name ?? "—"}</div>
              <Badge status={displayStatus(r)} />
            </div>
            <div className="text-xs text-slate-400 mb-2">{r.invoices ? `${r.invoices.invoice_number} · bal ${peso(r.invoices.balance)}` : "All invoices"}</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs mb-2">
              <span className="text-slate-500">Follow-up</span>
              <span className={isOverdueFollowUp(r) ? "text-red-600 font-semibold" : ""}>{fmtDate(r.follow_up_date)}{r.contact_mode ? ` · ${r.contact_mode}` : ""}</span>
              <span className="text-slate-500">Promise</span><span>{r.promise_to_pay ? `${fmtDate(r.promise_to_pay)} · ${peso(r.promised_amount)}` : "—"}</span>
              <span className="text-slate-500">Paid</span><span>{r.amount_paid ? `${peso(r.amount_paid)}${r.payment_reference ? ` · ${r.payment_reference}` : ""}` : "—"}</span>
              <span className="text-slate-500">Collector</span><span>{r.profiles?.full_name ?? "—"}</span>
            </div>
            {r.remarks && <div className="text-xs text-slate-600 bg-slate-50 rounded-lg p-2 mb-2">{r.remarks}</div>}
            <RowActions r={r} onEdit={openEdit} onPay={openPayment} onDelete={remove} />
          </div>
        ))}
      </div>

      {/* Follow-up form */}
      {formOpen && (
        <Modal title={editingId ? "Edit follow-up" : "New follow-up"} onClose={() => setFormOpen(false)}>
          <Field label="Customer *">
            <select className="input" value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value, invoice_id: "" })}>
              <option value="">Choose a customer…</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </Field>
          <Field label="Invoice">
            <select className="input" value={form.invoice_id} onChange={(e) => setForm({ ...form, invoice_id: e.target.value })} disabled={!form.customer_id}>
              <option value="">All open invoices of this customer</option>
              {formInvoices.map((i) => <option key={i.id} value={i.id}>{i.invoice_number} — {peso(i.balance)} ({i.days_outstanding > 0 ? `${i.days_outstanding}d past due` : "current"})</option>)}
              {form.invoice_id && !selectedInvoice && <option value={form.invoice_id}>(invoice from an older upload)</option>}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2.5">
            <Field label="Follow-up date">
              <input type="date" className="input" value={form.follow_up_date} onChange={(e) => setForm({ ...form, follow_up_date: e.target.value })} />
            </Field>
            <Field label="Contact by">
              <select className="input" value={form.contact_mode} onChange={(e) => setForm({ ...form, contact_mode: e.target.value })}>
                {MODES.map((m) => <option key={m}>{m}</option>)}
              </select>
            </Field>
            <Field label="Promise to pay">
              <input type="date" className="input" value={form.promise_to_pay} onChange={(e) => setForm({ ...form, promise_to_pay: e.target.value })} />
            </Field>
            <Field label="Promised amount">
              <input inputMode="decimal" className="input" placeholder={selectedInvoice ? String(selectedInvoice.balance) : "0.00"} value={form.promised_amount} onChange={(e) => setForm({ ...form, promised_amount: e.target.value })} />
            </Field>
            <Field label="Collector">
              <select className="input" value={form.collector_id} onChange={(e) => setForm({ ...form, collector_id: e.target.value })}>
                {collectors.map((c) => <option key={c.id} value={c.id}>{c.label}{c.id === me ? " (me)" : ""}</option>)}
              </select>
            </Field>
            <Field label="Status">
              <select className="input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {STATUSES.map((s) => <option key={s}>{s}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Remarks">
            <textarea className="input min-h-[80px]" placeholder="What the customer said, next step…" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
          </Field>
          <div className="flex gap-2 pt-1">
            <button onClick={saveFollowUp} disabled={saving} className="flex-1 bg-emerald-600 text-white text-sm font-semibold rounded-lg py-2.5 disabled:opacity-60">{saving ? "Saving…" : "Save follow-up"}</button>
            <button onClick={() => setFormOpen(false)} className="border border-slate-200 text-sm font-semibold rounded-lg px-4">Cancel</button>
          </div>
        </Modal>
      )}

      {/* Payment form */}
      {paying && (
        <Modal title={`Record payment — ${paying.customers?.name ?? ""}`} onClose={() => setPaying(null)}>
          {paying.amount_paid ? <div className="text-xs text-slate-500">Already recorded: {peso(paying.amount_paid)}. This payment will be added to it.</div> : null}
          <div className="grid grid-cols-2 gap-2.5">
            <Field label="Payment date">
              <input type="date" className="input" value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} />
            </Field>
            <Field label="Amount received *">
              <input inputMode="decimal" className="input" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />
            </Field>
          </div>
          <Field label="OR / check / reference no.">
            <input className="input" placeholder="e.g. OR-12345 or BDO check 000123" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={pay.fully} onChange={(e) => setPay({ ...pay, fully: e.target.checked })} />
            Fully settled (uncheck for a partial payment)
          </label>
          <div className="text-[11px] text-slate-400">Invoice balances update from your next NetSuite aging upload. This record feeds the collection reports.</div>
          <div className="flex gap-2 pt-1">
            <button onClick={savePayment} disabled={saving} className="flex-1 bg-emerald-600 text-white text-sm font-semibold rounded-lg py-2.5 disabled:opacity-60">{saving ? "Saving…" : "Save payment"}</button>
            <button onClick={() => setPaying(null)} className="border border-slate-200 text-sm font-semibold rounded-lg px-4">Cancel</button>
          </div>
        </Modal>
      )}

    </div>
  );
}

// ---------- small components ----------
function Kpi({ icon, label, value, danger }: { icon: React.ReactNode; label: string; value: string; danger?: boolean }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3.5">
      <div className="flex justify-between items-start text-xs font-semibold text-slate-500">{label}<span className={danger ? "text-red-600" : "text-emerald-600"}>{icon}</span></div>
      <div className={`text-lg font-bold mt-1 ${danger ? "text-red-600" : "text-navy-900"}`}>{value}</div>
    </div>
  );
}

function Badge({ status }: { status: string }) {
  return <span className={`text-xs font-semibold px-2 py-0.5 rounded-full whitespace-nowrap h-fit ${STATUS_STYLE[status] ?? "bg-slate-100"}`}>{status === "Broken" ? "Broken promise" : status}</span>;
}

function RowActions({ r, onEdit, onPay, onDelete }: { r: Collection; onEdit: (c: Collection) => void; onPay: (c: Collection) => void; onDelete: (c: Collection) => void }) {
  return (
    <div className="flex gap-1.5">
      {r.status !== "Paid" && (
        <button onClick={() => onPay(r)} className="flex items-center gap-1 text-xs font-semibold text-emerald-700 border border-emerald-200 bg-emerald-50 rounded-md px-2 py-1">
          <Wallet size={12} /> Payment
        </button>
      )}
      <button onClick={() => onEdit(r)} title="Edit" className="flex items-center gap-1 text-xs font-semibold border border-slate-200 rounded-md px-2 py-1"><Pencil size={12} /> Edit</button>
      <button onClick={() => onDelete(r)} title="Delete" className="p-1.5 border border-slate-200 rounded-md text-slate-400"><Trash2 size={12} /></button>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-xs font-semibold text-slate-500 block mb-1">{label}</label>
      {children}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end md:items-center justify-center" onClick={onClose}>
      <div className="bg-white w-full md:max-w-lg rounded-t-2xl md:rounded-2xl p-4 flex flex-col gap-3 max-h-[92vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div className="font-bold">{title}</div>
          <button onClick={onClose}><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
