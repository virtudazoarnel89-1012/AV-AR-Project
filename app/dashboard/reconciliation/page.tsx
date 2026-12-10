"use client";

// Phase 6 — reconciliation center: compare our open items (NetSuite aging) with the customer's
// own statement / AP ledger, line by line, and keep a history of each reconciliation.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, peso, fmtDate, todayISO } from "@/lib/fetch-all";
import { readTables, guessMapping, cellText, cellDate, cellNum, isTotalRow, docKey, type FieldSpec, type SheetTable } from "@/lib/table-import";
import { downloadWorkbook } from "@/lib/excel-export";
import { useUnit } from "@/lib/use-unit";
import { monthGroups, unitLabel, unitTitle, type MonthGroup } from "@/lib/business-unit";
import { Field, Notice, Stat, Badge } from "@/components/ui";
import { Upload, FileSpreadsheet, Save, CheckCircle2 } from "lucide-react";

const FIELDS: FieldSpec[] = [
  { key: "doc", label: "Document No.", aliases: ["document number", "invoice no", "invoice number", "invoice", "reference", "ref no", "doc no", "si no", "si number", "dr no", "number", "particulars"], required: true },
  { key: "date", label: "Date", aliases: ["invoice date", "transaction date", "doc date", "posting date"] },
  { key: "amount", label: "Balance", aliases: ["amount", "open balance", "amount due", "outstanding", "balance due", "net amount"] },
  { key: "debit", label: "Debit", aliases: ["dr", "debit amount"] },
  { key: "credit", label: "Credit", aliases: ["cr", "credit amount"] },
];

type Status = "Matched" | "Amount differs" | "Only in our books" | "Only in customer's books";
type RLine = { key: string; doc: string; date: string | null; ours: number | null; theirs: number | null; diff: number; status: Status };
const STATUS_STYLE: Record<Status, string> = {
  Matched: "bg-emerald-50 text-emerald-700", "Amount differs": "bg-amber-50 text-amber-700",
  "Only in our books": "bg-sky-50 text-sky-700", "Only in customer's books": "bg-red-50 text-red-700",
};
const HINT: Record<Status, string> = {
  Matched: "Same document and amount on both sides.",
  "Amount differs": "Usually a short payment, CWT, discount or a partial application.",
  "Only in our books": "Customer hasn't booked it yet — invoice not received / in transit, or disputed.",
  "Only in customer's books": "A payment we haven't applied, a credit memo they expect, or an invoice already cleared on our side.",
};
const r2 = (n: number) => Math.round(n * 100) / 100;

export default function ReconciliationPage() {
  const supabase = createClient();
  const unit = useUnit();
  const [customers, setCustomers] = useState<any[]>([]);
  const [groups, setGroups] = useState<MonthGroup[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [cutoffKey, setCutoffKey] = useState("");
  const [ours, setOurs] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [tables, setTables] = useState<SheetTable[]>([]);
  const [sheet, setSheet] = useState(0);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [flip, setFlip] = useState(false);
  const [statedBalance, setStatedBalance] = useState("");
  const [filter, setFilter] = useState<"All" | Status>("All");
  const [notes, setNotes] = useState("");
  const [me, setMe] = useState("");
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      const [{ data: { user } }, cust, { data: ups }] = await Promise.all([
        supabase.auth.getUser(),
        fetchAll((f, t) => supabase.from("customers").select("id, customer_code, name, registered_name").order("customer_code").range(f, t)),
        supabase.from("ar_upload_totals").select("*").eq("status", "Active").order("as_of_date", { ascending: false }),
      ]);
      setMe(user?.id ?? ""); setCustomers(cust);
      const g = monthGroups(ups ?? [], unit);
      setGroups(g); setCutoffKey((c) => g.some((x) => x.key === c) ? c : g[0]?.key ?? "");
      const pre = new URLSearchParams(window.location.search).get("customer");
      if (pre) setCustomerId(pre);
    })();
  }, [supabase, unit]);

  const group = groups.find((g) => g.key === cutoffKey);
  const idsKey = group?.ids.join(",") ?? "";
  useEffect(() => {
    if (!customerId || !idsKey) { setOurs([]); return; }
    fetchAll((f, t) => supabase.from("invoice_aging").select("invoice_number, invoice_date, balance, transaction_type")
      .in("upload_id", idsKey.split(",")).eq("customer_id", customerId).neq("balance", 0).order("id").range(f, t))
      .then(setOurs).catch((e) => setMessage({ kind: "error", text: e.message }));
    supabase.from("reconciliations").select("*, profiles(full_name)").eq("customer_id", customerId).order("created_at", { ascending: false }).limit(10)
      .then(({ data }) => setHistory(data ?? []));
  }, [supabase, customerId, idsKey]);

  async function handleFile(f: File | undefined) {
    if (!f) return;
    setMessage(null);
    try {
      const t = readTables(await f.arrayBuffer(), FIELDS);
      if (!t.length) throw new Error("Couldn't find a table with a document number and an amount. Ask the customer for their statement or AP ledger in Excel / CSV.");
      setFile(f); setTables(t); setSheet(0); setMapping(guessMapping(t[0].headers, FIELDS));
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
  }

  // Customer's lines, signed the same way as ours (positive = they owe us)
  const theirs = useMemo(() => {
    const t = tables[sheet];
    if (!t || (mapping.doc ?? -1) < 0) return [];
    const out: { doc: string; date: string | null; amount: number }[] = [];
    for (const row of t.rows) {
      if (isTotalRow(row)) continue;
      const doc = cellText(row, mapping.doc);
      if (!doc) continue;
      let amt = (mapping.amount ?? -1) >= 0 ? cellNum(row, mapping.amount)
        : (cellNum(row, mapping.debit) ?? 0) - (cellNum(row, mapping.credit) ?? 0);
      if (amt === null || amt === 0) continue;
      out.push({ doc, date: cellDate(row, mapping.date), amount: r2(flip ? -amt : amt) });
    }
    return out;
  }, [tables, sheet, mapping, flip]);

  // A customer's AP ledger shows our invoices as credits: suggest flipping when the signs disagree
  const oursTotal = r2(ours.reduce((s, i) => s + Number(i.balance), 0));
  useEffect(() => {
    if (!tables.length) return;
    const t = tables[sheet]; if (!t) return;
    let sum = 0;
    for (const row of t.rows) { if (isTotalRow(row)) continue; const a = (mapping.amount ?? -1) >= 0 ? cellNum(row, mapping.amount) : (cellNum(row, mapping.debit) ?? 0) - (cellNum(row, mapping.credit) ?? 0); sum += a ?? 0; }
    setFlip(oursTotal !== 0 && sum !== 0 && Math.sign(sum) !== Math.sign(oursTotal));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tables, sheet, mapping.amount, mapping.debit, mapping.credit]);

  const lines: RLine[] = useMemo(() => {
    if (!theirs.length) return [];
    const map = new Map<string, RLine>();
    for (const i of ours) {
      const k = docKey(i.invoice_number);
      const cur = map.get(k) ?? { key: k, doc: i.invoice_number, date: i.invoice_date, ours: 0, theirs: null, diff: 0, status: "Matched" as Status };
      cur.ours = r2((cur.ours ?? 0) + Number(i.balance)); map.set(k, cur);
    }
    for (const l of theirs) {
      const k = docKey(l.doc);
      const cur = map.get(k) ?? { key: k, doc: l.doc, date: l.date, ours: null, theirs: 0, diff: 0, status: "Matched" as Status };
      cur.theirs = r2((cur.theirs ?? 0) + l.amount); map.set(k, cur);
    }
    for (const l of map.values()) {
      l.diff = r2((l.ours ?? 0) - (l.theirs ?? 0));
      l.status = l.theirs === null ? "Only in our books" : l.ours === null ? "Only in customer's books" : Math.abs(l.diff) < 0.01 ? "Matched" : "Amount differs";
    }
    return [...map.values()].sort((a, b) => (a.status === "Matched" ? 1 : 0) - (b.status === "Matched" ? 1 : 0) || Math.abs(b.diff) - Math.abs(a.diff));
  }, [ours, theirs]);

  const theirsTotal = theirs.length ? r2(theirs.reduce((s, l) => s + l.amount, 0)) : statedBalance ? Number(statedBalance.replace(/[₱,\s]/g, "")) : null;
  const difference = theirsTotal === null || !isFinite(theirsTotal) ? null : r2(oursTotal - theirsTotal);
  const count = (s: Status) => lines.filter((l) => l.status === s).length;
  const sumDiff = (s: Status) => r2(lines.filter((l) => l.status === s).reduce((a, l) => a + l.diff, 0));
  const customer = customers.find((c) => c.id === customerId);

  async function save() {
    if (!customer || difference === null || !group) return;
    const { error } = await supabase.from("reconciliations").insert({
      business_unit: unit, customer_id: customerId, as_of_date: group.asOf, file_name: file?.name ?? null,
      our_balance: oursTotal, customer_balance: theirsTotal, difference,
      matched: count("Matched"), differences: count("Amount differs"), ours_only: count("Only in our books"), theirs_only: count("Only in customer's books"),
      lines: lines.filter((l) => l.status !== "Matched"), status: Math.abs(difference) < 0.01 ? "Resolved" : "Open", notes: notes.trim() || null, created_by: me || null,
    });
    if (error) { setMessage({ kind: "error", text: error.message.includes("row-level security") ? "Only admins and AR specialists can save reconciliations." : error.message }); return; }
    setMessage({ kind: "ok", text: "Reconciliation saved to the customer's history." });
    const { data } = await supabase.from("reconciliations").select("*, profiles(full_name)").eq("customer_id", customerId).order("created_at", { ascending: false }).limit(10);
    setHistory(data ?? []);
  }
  async function resolve(h: any) {
    await supabase.from("reconciliations").update({ status: h.status === "Open" ? "Resolved" : "Open" }).eq("id", h.id);
    setHistory(history.map((x) => x.id === h.id ? { ...x, status: h.status === "Open" ? "Resolved" : "Open" } : x));
  }

  function exportExcel() {
    if (!customer) return;
    const cols = [{ header: "Document No.", key: "doc" }, { header: "Date", key: "date" }, { header: "Our books", key: "ours", money: true },
      { header: "Customer's books", key: "theirs", money: true }, { header: "Difference", key: "diff", money: true }, { header: "Status", key: "status", width: 24 }, { header: "Likely reason", key: "hint", width: 60 }];
    downloadWorkbook(`Reconciliation ${customer.customer_code} ${group?.asOf ?? todayISO()}.xlsx`, [{
      sheetName: "Reconciliation",
      titleLines: [`Customer reconciliation — ${customer.registered_name || customer.name} (${customer.customer_code})`, unitTitle(unit), `As of ${fmtDate(group?.asOf)}`,
        `Our balance ${peso(oursTotal)} · Customer's balance ${peso(theirsTotal ?? 0)} · Difference ${peso(difference ?? 0)}`],
      columns: cols,
      rows: [...lines.map((l) => ({ ...l, hint: HINT[l.status] })), { doc: "TOTAL", ours: oursTotal, theirs: theirsTotal, diff: difference }],
    }]);
  }

  const t = tables[sheet];
  const shown = lines.filter((l) => filter === "All" || l.status === filter);

  return (
    <div className="flex flex-col gap-4">
      <div className="card p-4 grid grid-cols-1 md:grid-cols-3 gap-2.5 items-end">
        <div className="md:col-span-2">
          <Field label="Customer">
            <select className="input" value={customerId} onChange={(e) => { setCustomerId(e.target.value); setFile(null); setTables([]); setStatedBalance(""); }}>
              <option value="">Choose a customer…</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.customer_code} · {c.name}</option>)}
            </select>
          </Field>
        </div>
        <Field label={`Our books — ${unitLabel(unit)} as of`}>
          <select className="input" value={cutoffKey} onChange={(e) => setCutoffKey(e.target.value)}>
            {groups.map((g) => <option key={g.key} value={g.key}>{fmtDate(g.asOf)} — {g.label}</option>)}
          </select>
        </Field>
      </div>

      <Notice message={message} onClose={() => setMessage(null)} />

      {customerId && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Our balance (NetSuite)" value={peso(oursTotal)} sub={`${ours.length} open items`} />
            <Stat label="Customer's balance" value={theirsTotal === null ? "—" : peso(theirsTotal)} sub={theirs.length ? `${theirs.length} lines from their file` : "upload their statement or type it"} />
            <Stat label="Difference" value={difference === null ? "—" : peso(difference)} tone={difference !== null && Math.abs(difference) >= 0.01 ? "danger" : "accent"} />
            <Stat label="Items to explain" value={lines.length ? String(lines.length - count("Matched")) : "—"} sub={lines.length ? `${count("Matched")} matched` : ""} />
          </div>

          {!file ? (
            <div className="card p-4 flex flex-wrap gap-3 items-end">
              <div className="flex-1 min-w-[240px] text-sm">
                <b>Customer's statement / AP ledger</b>
                <div className="text-xs" style={{ color: "var(--sub)" }}>Excel or CSV from the customer with their open items for us. Documents are matched by number (INV-000123 = 123).</div>
              </div>
              <label className="btn-accent cursor-pointer"><Upload size={14} /> Upload their file
                <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { handleFile(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              <Field label="…or just their stated balance (₱)"><input className="input w-48" inputMode="decimal" value={statedBalance} onChange={(e) => setStatedBalance(e.target.value)} /></Field>
            </div>
          ) : t && (
            <div className="card p-4 flex flex-col gap-3">
              <div className="flex justify-between gap-2"><b className="text-sm">{file.name}</b><button onClick={() => { setFile(null); setTables([]); }} className="text-xs underline">Remove</button></div>
              <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                {tables.length > 1 && <Field label="Sheet"><select className="input" value={sheet} onChange={(e) => { setSheet(+e.target.value); setMapping(guessMapping(tables[+e.target.value].headers, FIELDS)); }}>{tables.map((x, i) => <option key={i} value={i}>{x.sheetName}</option>)}</select></Field>}
                {FIELDS.map((f) => (
                  <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`}>
                    <select className="input" value={mapping[f.key] ?? -1} onChange={(e) => setMapping({ ...mapping, [f.key]: +e.target.value })}>
                      <option value={-1}>—</option>{t.headers.map((h, i) => <option key={i} value={i}>{h || `(column ${i + 1})`}</option>)}
                    </select>
                  </Field>
                ))}
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={flip} onChange={(e) => setFlip(e.target.checked)} />
                Flip signs (their AP ledger shows our invoices as credits){flip ? " — on, suggested from the totals" : ""}</label>
              <div className="text-xs" style={{ color: "var(--faint)" }}>Use <b>Balance</b> if the file has one amount column, or <b>Debit</b> and <b>Credit</b> if it has two.</div>
            </div>
          )}

          {lines.length > 0 && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
                {(["Amount differs", "Only in our books", "Only in customer's books", "Matched"] as Status[]).map((s) => (
                  <button key={s} onClick={() => setFilter(filter === s ? "All" : s)} className="card p-3 text-left" style={filter === s ? { outline: "2px solid var(--accent)" } : undefined}>
                    <div className="flex justify-between"><Badge className={STATUS_STYLE[s]}>{s}</Badge><b>{count(s)}</b></div>
                    <div className="text-sm font-semibold mt-1">{peso(sumDiff(s))}</div>
                    <div className="text-[11px]" style={{ color: "var(--faint)" }}>{HINT[s]}</div>
                  </button>
                ))}
              </div>
              <div className="card overflow-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
                    <th className="text-left p-3">Document</th><th className="text-left p-3">Date</th><th className="text-right p-3">Our books</th>
                    <th className="text-right p-3">Customer's books</th><th className="text-right p-3">Difference</th><th className="text-left p-3">Status</th>
                  </tr></thead>
                  <tbody>{shown.map((l) => (
                    <tr key={l.key} className="border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                      <td className="p-3 font-semibold">{l.doc}</td><td className="p-3">{fmtDate(l.date)}</td>
                      <td className="p-3 text-right">{l.ours === null ? "—" : peso(l.ours)}</td><td className="p-3 text-right">{l.theirs === null ? "—" : peso(l.theirs)}</td>
                      <td className={`p-3 text-right font-semibold ${Math.abs(l.diff) >= 0.01 ? "text-red-600" : ""}`}>{peso(l.diff)}</td>
                      <td className="p-3"><Badge className={STATUS_STYLE[l.status]}>{l.status}</Badge></td>
                    </tr>))}</tbody>
                  <tfoot><tr className="font-bold border-t" style={{ borderColor: "var(--line)" }}><td className="p-3" colSpan={2}>Total</td><td className="p-3 text-right">{peso(oursTotal)}</td><td className="p-3 text-right">{peso(theirsTotal ?? 0)}</td><td className="p-3 text-right">{peso(difference ?? 0)}</td><td></td></tr></tfoot>
                </table>
              </div>
            </>
          )}

          {difference !== null && (
            <div className="card p-4 flex flex-col gap-2.5">
              <Field label="Notes (what was agreed, next steps)"><textarea className="input min-h-[60px]" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
              <div className="flex gap-2 flex-wrap">
                <button onClick={save} className="btn-accent"><Save size={14} /> Save reconciliation</button>
                {lines.length > 0 && <button onClick={exportExcel} className="btn-ghost"><FileSpreadsheet size={14} /> Excel (to send the customer)</button>}
                <Link href={`/dashboard/soa?customer=${customerId}`} className="btn-ghost">Open SOA</Link>
              </div>
            </div>
          )}

          <div className="card p-4">
            <div className="font-semibold text-sm mb-2">Reconciliation history</div>
            {!history.length && <div className="text-xs" style={{ color: "var(--faint)" }}>None saved yet for this customer.</div>}
            {history.map((h) => (
              <div key={h.id} className="flex flex-wrap justify-between gap-2 text-xs py-1.5 border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                <div><b>As of {fmtDate(h.as_of_date)}</b> · {h.business_unit === "Vehicle" ? "CBU" : h.business_unit === "All" ? "All units" : "Parts"} · ours {peso(h.our_balance)} · theirs {peso(h.customer_balance)} · <span className={Math.abs(h.difference) >= 0.01 ? "text-red-600 font-semibold" : ""}>diff {peso(h.difference)}</span>
                  {h.notes && <div style={{ color: "var(--sub)" }}>{h.notes}</div>}</div>
                <div className="flex items-center gap-2" style={{ color: "var(--faint)" }}>{new Date(h.created_at).toLocaleDateString("en-PH")} · {h.profiles?.full_name ?? ""}
                  <button onClick={() => resolve(h)} className="flex items-center gap-1 px-2 py-0.5 border rounded-full" style={{ borderColor: "var(--line)" }}>
                    <CheckCircle2 size={12} className={h.status === "Resolved" ? "text-emerald-600" : ""} /> {h.status}</button></div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
