"use client";

// Bank accounts: the accounts you reconcile, with opening balances per bank and per books.
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fmtDate, todayISO } from "@/lib/fetch-all";
import { money, type BankAccount } from "@/lib/bank";
import { Modal, Field, Notice, Badge } from "@/components/ui";
import { Plus, Pencil, Trash2 } from "lucide-react";

const BLANK = { name: "", bank_name: "", account_last4: "", currency: "PHP", gl_account: "", opening_date: `${todayISO().slice(0, 4)}-01-01`,
  bank_opening_balance: "0", book_opening_balance: "0", status: "Active", notes: "" };
const BANKS = ["BDO", "BPI", "Metrobank", "Security Bank", "UnionBank", "RCBC", "PNB", "Landbank", "China Bank", "EastWest", "Other"];

export default function BankAccountsPage() {
  const supabase = createClient();
  const [rows, setRows] = useState<BankAccount[]>([]);
  const [form, setForm] = useState<any | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [me, setMe] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("bank_accounts").select("*").order("status").order("name");
    if (error) setMessage({ kind: "error", text: error.message });
    setRows((data ?? []) as BankAccount[]);
  }, [supabase]);
  useEffect(() => {
    load();
    supabase.auth.getUser().then(({ data }) => setMe(data.user?.id ?? ""));
    if (new URLSearchParams(location.search).get("new")) setForm({ ...BLANK });
  }, [load, supabase]);

  async function save() {
    const f = form;
    if (!f.name.trim() || !f.bank_name.trim()) { setMessage({ kind: "error", text: "Enter the account name and the bank." }); return; }
    if (f.account_last4 && !/^\d{4}$/.test(f.account_last4)) { setMessage({ kind: "error", text: "Enter only the last 4 digits of the account number." }); return; }
    const num = (v: string) => Number(String(v).replace(/[₱,\s]/g, ""));
    if (!isFinite(num(f.bank_opening_balance)) || !isFinite(num(f.book_opening_balance))) { setMessage({ kind: "error", text: "Opening balances must be numbers." }); return; }
    const rec = {
      name: f.name.trim(), bank_name: f.bank_name.trim(), account_last4: f.account_last4 || null, currency: f.currency || "PHP",
      gl_account: f.gl_account.trim() || null, opening_date: f.opening_date, bank_opening_balance: num(f.bank_opening_balance),
      book_opening_balance: num(f.book_opening_balance), status: f.status, notes: f.notes.trim() || null, updated_at: new Date().toISOString(),
    };
    const res = f.id ? await supabase.from("bank_accounts").update(rec).eq("id", f.id) : await supabase.from("bank_accounts").insert({ ...rec, created_by: me || null });
    if (res.error) { setMessage({ kind: "error", text: res.error.message.includes("row-level security") ? "Only admins and AR specialists can add or change bank accounts." : res.error.message }); return; }
    setForm(null); setMessage({ kind: "ok", text: "Bank account saved." }); load();
  }

  async function remove(a: BankAccount) {
    if (!confirm(`Delete ${a.name}? This is only possible while it has no imports.`)) return;
    const { error } = await supabase.from("bank_accounts").delete().eq("id", a.id);
    if (error) {
      setMessage({ kind: "error", text: error.message.includes("foreign key") ? "This account already has imports, so it can't be deleted. Set it to Inactive instead." : error.message.includes("row-level") ? "Only admins can delete bank accounts." : error.message });
      return;
    }
    load();
  }

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-between items-center gap-2 flex-wrap">
        <div className="text-xs max-w-xl" style={{ color: "var(--sub)" }}>Only the last 4 digits of each account number are stored. Opening balances are the balances <b>per bank statement</b> and <b>per books</b> on the opening date; imported transactions after that date build up the running balances.</div>
        <button onClick={() => { setForm({ ...BLANK }); setMessage(null); }} className="btn-accent"><Plus size={14} /> Add bank account</button>
      </div>
      <Notice message={message} onClose={() => setMessage(null)} />
      <div className="card overflow-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
            <th className="text-left p-3">Account</th><th className="text-left p-3">GL account</th><th className="text-left p-3">Opening date</th>
            <th className="text-right p-3">Opening per bank</th><th className="text-right p-3">Opening per books</th><th className="text-left p-3">Status</th><th className="p-3"></th>
          </tr></thead>
          <tbody>
            {!rows.length && <tr><td colSpan={7} className="p-5 text-center" style={{ color: "var(--faint)" }}>No bank accounts yet.</td></tr>}
            {rows.map((a) => (
              <tr key={a.id} className="border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                <td className="p-3"><div className="font-semibold">{a.name}</div><div className="text-xs" style={{ color: "var(--faint)" }}>{a.bank_name}{a.account_last4 ? ` ••${a.account_last4}` : ""} · {a.currency}</div></td>
                <td className="p-3">{a.gl_account ?? "—"}</td>
                <td className="p-3">{fmtDate(a.opening_date)}</td>
                <td className="p-3 text-right">{money(a.bank_opening_balance, a.currency)}</td>
                <td className="p-3 text-right">{money(a.book_opening_balance, a.currency)}</td>
                <td className="p-3"><Badge className={a.status === "Active" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}>{a.status}</Badge></td>
                <td className="p-3 whitespace-nowrap">
                  <button onClick={() => { setForm({ ...a, account_last4: a.account_last4 ?? "", gl_account: a.gl_account ?? "", notes: a.notes ?? "", bank_opening_balance: String(a.bank_opening_balance), book_opening_balance: String(a.book_opening_balance) }); setMessage(null); }} className="p-1.5 border rounded-md mr-1" style={{ borderColor: "var(--line)" }} title="Edit"><Pencil size={14} /></button>
                  <button onClick={() => remove(a)} className="p-1.5 border rounded-md" style={{ borderColor: "var(--line)" }} title="Delete"><Trash2 size={14} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {form && (
        <Modal title={form.id ? "Edit bank account" : "Add bank account"} onClose={() => setForm(null)} wide>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <Field label="Account name *" hint="How your team calls it, e.g. BDO Current – Collections"><input className="input" value={form.name} onChange={set("name")} /></Field>
            <Field label="Bank *"><input className="input" list="banks" value={form.bank_name} onChange={set("bank_name")} /><datalist id="banks">{BANKS.map((b) => <option key={b} value={b} />)}</datalist></Field>
            <Field label="Last 4 digits of account no."><input className="input" inputMode="numeric" maxLength={4} value={form.account_last4} onChange={set("account_last4")} /></Field>
            <Field label="Currency"><select className="input" value={form.currency} onChange={set("currency")}>{["PHP", "USD", "EUR", "JPY", "SGD"].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="GL cash account (books)" hint="e.g. 1010-02 Cash in Bank – BDO"><input className="input" value={form.gl_account} onChange={set("gl_account")} /></Field>
            <Field label="Opening date"><input type="date" className="input" value={form.opening_date} onChange={set("opening_date")} /></Field>
            <Field label="Opening balance per bank statement"><input className="input" inputMode="decimal" value={form.bank_opening_balance} onChange={set("bank_opening_balance")} /></Field>
            <Field label="Opening balance per books"><input className="input" inputMode="decimal" value={form.book_opening_balance} onChange={set("book_opening_balance")} /></Field>
            <Field label="Status"><select className="input" value={form.status} onChange={set("status")}><option>Active</option><option>Inactive</option></select></Field>
            <div className="md:col-span-2"><Field label="Notes"><textarea className="input min-h-[60px]" value={form.notes} onChange={set("notes")} /></Field></div>
          </div>
          <div className="flex gap-2"><button onClick={save} className="btn-accent flex-1">Save bank account</button><button onClick={() => setForm(null)} className="btn-ghost">Cancel</button></div>
        </Modal>
      )}
    </div>
  );
}
