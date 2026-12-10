"use client";

// Phase 2 — payments ledger. Import NetSuite payment / credit application exports (any saved
// search layout: the columns are matched by heading and can be corrected), or add a payment by hand.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, peso, fmtDate, todayISO } from "@/lib/fetch-all";
import { splitCustomer, brandForCode, makeCustomerCode } from "@/lib/ar-import";
import { readTables, guessMapping, cellText, cellDate, cellNum, isTotalRow, docKey, type FieldSpec, type SheetTable } from "@/lib/table-import";
import { downloadWorkbook } from "@/lib/excel-export";
import { useUnit } from "@/lib/use-unit";
import { detectUnit, unitLabel } from "@/lib/business-unit";
import { Modal, Field, Notice, Stat } from "@/components/ui";
import { Upload, Plus, Search, FileSpreadsheet, Trash2 } from "lucide-react";

const FIELDS: FieldSpec[] = [
  { key: "payment_date", label: "Date", aliases: ["payment date", "trandate", "transaction date", "date applied", "deposit date"], required: true },
  { key: "customer", label: "Customer", aliases: ["name", "customer name", "entity", "customer job", "customer project", "payer"], required: true },
  { key: "amount", label: "Amount Applied", aliases: ["applied amount", "amount paid", "payment amount", "payment", "amount", "amount foreign currency"], required: true },
  { key: "reference", label: "Document Number", aliases: ["number", "doc no", "document no", "reference", "ref no", "or number", "or no", "check number", "check no", "transaction number"] },
  { key: "applied_to", label: "Applied To", aliases: ["applied to transaction", "applied to number", "applying transaction", "invoice", "invoice number", "invoice no", "apply to"] },
  { key: "transaction_type", label: "Type", aliases: ["transaction type"] },
  { key: "payment_method", label: "Payment Method", aliases: ["method", "payment option"] },
  { key: "memo", label: "Memo", aliases: ["remarks", "description", "memo main"] },
];

type Line = { payment_date: string; customer: string; code: string | null; name: string; amount: number; reference: string | null;
  applied_to: string | null; transaction_type: string | null; payment_method: string | null; memo: string | null; dup: boolean };

export default function PaymentsPage() {
  const supabase = createClient();
  const unit = useUnit();
  const year = todayISO().slice(0, 4);
  const [rows, setRows] = useState<any[]>([]);
  const [imports, setImports] = useState<any[]>([]);
  const [openInv, setOpenInv] = useState<Map<string, number>>(new Map());
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(todayISO());
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [me, setMe] = useState("");

  // import state
  const [file, setFile] = useState<File | null>(null);
  const [tables, setTables] = useState<SheetTable[]>([]);
  const [sheet, setSheet] = useState(0);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [importUnit, setImportUnit] = useState<"Parts" | "Vehicle">("Parts");
  const [existingKeys, setExistingKeys] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);

  // manual entry
  const [manual, setManual] = useState<any | null>(null);
  const [customers, setCustomers] = useState<any[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [data, imp, open] = await Promise.all([
        fetchAll((f, t) => {
          const b = supabase.from("payments").select("*, customers(name, customer_code)").gte("payment_date", from).lte("payment_date", to);
          return (unit === "All" ? b : b.eq("business_unit", unit)).order("payment_date", { ascending: false }).order("id").range(f, t);
        }),
        (unit === "All" ? supabase.from("payment_imports").select("*, profiles(full_name)") : supabase.from("payment_imports").select("*, profiles(full_name)").eq("business_unit", unit)).order("created_at", { ascending: false }).limit(20),
        fetchAll((f, t) => { const b = supabase.from("invoice_aging_current").select("invoice_number, balance, business_unit").gt("balance", 0); return (unit === "All" ? b : b.eq("business_unit", unit)).order("id").range(f, t); }),
      ]);
      setRows(data);
      setImports(imp.data ?? []);
      setOpenInv(new Map(open.map((i: any) => [docKey(i.invoice_number), Number(i.balance)])));
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
    setLoading(false);
  }, [supabase, unit, from, to]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    (async () => {
      const [{ data: { user } }, cust] = await Promise.all([
        supabase.auth.getUser(),
        fetchAll((f, t) => supabase.from("customers").select("id, customer_code, name").order("customer_code").range(f, t)),
      ]);
      setMe(user?.id ?? ""); setCustomers(cust);
    })();
  }, [supabase]);

  // ---------- Import ----------
  async function handleFile(f: File | undefined) {
    if (!f) return;
    setMessage(null);
    try {
      const t = readTables(await f.arrayBuffer(), FIELDS);
      if (!t.length) throw new Error("Couldn't find a table with Date, Customer and Amount headings. Export the NetSuite payment search to Excel or CSV and try again.");
      setFile(f); setTables(t); setSheet(0); setMapping(guessMapping(t[0].headers, FIELDS));
      setImportUnit(detectUnit(f.name, t[0].sheetName) ?? (unit === "Vehicle" ? "Vehicle" : "Parts"));
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
  }
  function chooseSheet(i: number) { setSheet(i); setMapping(guessMapping(tables[i].headers, FIELDS)); }

  const lines: Line[] = useMemo(() => {
    const t = tables[sheet];
    if (!t) return [];
    const out: Line[] = [];
    for (const row of t.rows) {
      if (isTotalRow(row)) continue;
      const date = cellDate(row, mapping.payment_date);
      const customer = cellText(row, mapping.customer);
      const amount = cellNum(row, mapping.amount);
      if (!date || !customer || amount === null || amount === 0) continue;
      const { code, name } = splitCustomer(customer);
      const line = {
        payment_date: date, customer, code, name, amount: Math.round(amount * 100) / 100,
        reference: cellText(row, mapping.reference) || null, applied_to: cellText(row, mapping.applied_to) || null,
        transaction_type: cellText(row, mapping.transaction_type) || null, payment_method: cellText(row, mapping.payment_method) || null,
        memo: cellText(row, mapping.memo) || null, dup: false,
      };
      line.dup = existingKeys.has(lineKey(importUnit, line));
      out.push(line);
    }
    return out;
  }, [tables, sheet, mapping, existingKeys, importUnit]);

  // Look up what's already in the ledger for the file's dates so re-importing the same export is safe
  const span = useMemo(() => lines.reduce((a, l) => ({ min: !a.min || l.payment_date < a.min ? l.payment_date : a.min, max: !a.max || l.payment_date > a.max ? l.payment_date : a.max }), { min: "", max: "" }), [lines]);
  useEffect(() => {
    if (!span.min) { setExistingKeys(new Set()); return; }
    fetchAll((f, t) => supabase.from("payments").select("business_unit, payment_date, reference, applied_to, amount, customer_id")
      .gte("payment_date", span.min).lte("payment_date", span.max).order("id").range(f, t))
      .then((ex) => setExistingKeys(new Set(ex.map((p: any) => `${p.business_unit}|${p.payment_date}|${docKey(p.reference)}|${docKey(p.applied_to)}|${Number(p.amount).toFixed(2)}`))))
      .catch(() => setExistingKeys(new Set()));
  }, [supabase, span.min, span.max]);

  const fresh = lines.filter((l) => !l.dup);
  const missingRequired = FIELDS.filter((f) => f.required && (mapping[f.key] ?? -1) < 0);

  async function confirmImport() {
    if (!file || !fresh.length) return;
    setBusy("Matching customers…"); setMessage(null);
    try {
      const existing = await fetchAll((f, t) => supabase.from("customers").select("id, customer_code, name").order("id").range(f, t));
      const byCode = new Map(existing.map((c: any) => [c.customer_code.toLowerCase(), c.id]));
      const byName = new Map(existing.map((c: any) => [c.name.trim().toLowerCase(), c.id]));
      const idOf = (l: Line) => (l.code && byCode.get(l.code.toLowerCase())) || byName.get(l.name.toLowerCase()) || byCode.get(makeCustomerCode(l.name).toLowerCase());
      const create = new Map<string, any>();
      for (const l of fresh) if (!idOf(l)) {
        const code = l.code || makeCustomerCode(l.name);
        if (!create.has(code.toLowerCase())) create.set(code.toLowerCase(), { customer_code: code, name: l.name, brand: brandForCode(l.code) });
      }
      if (create.size) {
        const { data, error } = await supabase.from("customers").insert([...create.values()]).select("id, customer_code, name");
        if (error) throw new Error(`Couldn't add customers: ${error.message}`);
        (data ?? []).forEach((c: any) => { byCode.set(c.customer_code.toLowerCase(), c.id); byName.set(c.name.toLowerCase(), c.id); });
      }
      const total = Math.round(fresh.reduce((s, l) => s + l.amount, 0) * 100) / 100;
      const { data: imp, error: ie } = await supabase.from("payment_imports").insert({
        business_unit: importUnit, file_name: file.name, rows: fresh.length, total, date_from: span.min || null, date_to: span.max || null, imported_by: me || null,
      }).select("id").single();
      if (ie) throw new Error(ie.message.includes("row-level security") ? "Only admins and AR specialists can import payments." : ie.message);
      const recs = fresh.map((l) => ({
        business_unit: importUnit, import_id: imp.id, customer_id: idOf(l) ?? null, payment_date: l.payment_date, transaction_type: l.transaction_type,
        reference: l.reference, applied_to: l.applied_to, amount: l.amount, payment_method: l.payment_method, memo: l.memo,
        source: "NetSuite import", created_by: me || null,
      }));
      for (let i = 0; i < recs.length; i += 500) {
        setBusy(`Saving ${Math.min(i + 500, recs.length).toLocaleString()} of ${recs.length.toLocaleString()} lines…`);
        const { error } = await supabase.from("payments").insert(recs.slice(i, i + 500));
        if (error) { await supabase.from("payment_imports").delete().eq("id", imp.id); throw new Error(error.message); }
      }
      setMessage({ kind: "ok", text: `Imported ${recs.length.toLocaleString()} payment lines (${peso(total)}) to ${unitLabel(importUnit)}.${lines.length - fresh.length ? ` ${lines.length - fresh.length} line(s) already in the ledger were skipped.` : ""}${create.size ? ` ${create.size} new customer(s) added.` : ""}` });
      setFile(null); setTables([]);
      load();
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
    setBusy(null);
  }

  async function removeImport(imp: any) {
    if (!confirm(`Delete the import "${imp.file_name}" and its ${imp.rows} payment lines?`)) return;
    const { error } = await supabase.from("payment_imports").delete().eq("id", imp.id);
    if (error) { setMessage({ kind: "error", text: error.message }); return; }
    load();
  }

  // ---------- Manual payment ----------
  async function saveManual() {
    const amount = Number(String(manual.amount).replace(/[₱,\s]/g, ""));
    if (!manual.customer_id) { setMessage({ kind: "error", text: "Choose a customer." }); return; }
    if (!isFinite(amount) || amount === 0) { setMessage({ kind: "error", text: "Enter the amount." }); return; }
    const { error } = await supabase.from("payments").insert({
      business_unit: manual.business_unit, customer_id: manual.customer_id, payment_date: manual.payment_date, transaction_type: "Payment",
      reference: manual.reference || null, applied_to: manual.applied_to || null, amount, payment_method: manual.payment_method || null,
      memo: manual.memo || null, source: "Manual", created_by: me || null,
    });
    if (error) { setMessage({ kind: "error", text: error.message.includes("row-level security") ? "Only admins and AR specialists can add payments." : error.message }); return; }
    setManual(null); setMessage({ kind: "ok", text: "Payment added." }); load();
  }
  async function removeManual(p: any) {
    if (!confirm("Delete this manual payment?")) return;
    await supabase.from("payments").delete().eq("id", p.id); load();
  }

  // ---------- Ledger ----------
  const visible = rows.filter((r) => {
    const s = q.trim().toLowerCase();
    return !s || [r.customers?.name, r.customers?.customer_code, r.reference, r.applied_to, r.memo, r.payment_method].some((v) => String(v ?? "").toLowerCase().includes(s));
  });
  const total = visible.reduce((s, r) => s + Number(r.amount), 0);
  const byMonth = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of visible) m.set(String(r.payment_date).slice(0, 7), (m.get(String(r.payment_date).slice(0, 7)) ?? 0) + Number(r.amount));
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [visible]);

  function exportExcel() {
    const cols = [
      { header: "Date", key: "date" }, { header: "Unit", key: "unit" }, { header: "Customer Code", key: "code" }, { header: "Customer", key: "name", width: 34 },
      { header: "Type", key: "type" }, { header: "Reference", key: "ref" }, { header: "Applied To", key: "applied" }, { header: "Method", key: "method" },
      { header: "Amount", key: "amount", money: true }, { header: "Memo", key: "memo", width: 30 }, { header: "Source", key: "source" },
    ];
    downloadWorkbook(`Payments ${unit} ${from} to ${to}.xlsx`, [
      { sheetName: "Payments", titleLines: ["Payments Received", unitLabel(unit), `${fmtDate(from)} – ${fmtDate(to)}`], columns: cols,
        rows: [...visible.map((r) => ({ date: r.payment_date, unit: r.business_unit === "Vehicle" ? "CBU" : "Parts", code: r.customers?.customer_code ?? "", name: r.customers?.name ?? "",
          type: r.transaction_type, ref: r.reference, applied: r.applied_to, method: r.payment_method, amount: Number(r.amount), memo: r.memo, source: r.source })), { name: "GRAND TOTAL", amount: total }] },
      { sheetName: "By month", titleLines: ["Payments by month", unitLabel(unit)], columns: [{ header: "Month", key: "m" }, { header: "Amount", key: "a", money: true }],
        rows: byMonth.map(([m, a]) => ({ m, a })) },
    ]);
  }

  const t = tables[sheet];
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label={`Collected · ${unitLabel(unit)}`} value={peso(total)} tone="accent" sub={`${fmtDate(from)} – ${fmtDate(to)}`} />
        <Stat label="Payment lines" value={visible.length.toLocaleString()} />
        <Stat label="Payments (distinct references)" value={new Set(visible.map((r) => r.reference ?? r.id)).size.toLocaleString()} />
        <Stat label="Customers who paid" value={new Set(visible.map((r) => r.customer_id)).size.toLocaleString()} />
      </div>

      {!file && (
        <div className="card p-4 flex flex-wrap gap-3 items-center">
          <Upload size={20} style={{ color: "var(--accent)" }} />
          <div className="flex-1 min-w-[220px] text-sm">
            <b>Import NetSuite payments</b>
            <div className="text-xs" style={{ color: "var(--sub)" }}>Export a payment / applied-transactions saved search (Date, Customer, Document Number, Applied To, Amount Applied) to Excel or CSV. Re-importing the same lines is skipped automatically.</div>
          </div>
          <label className="btn-accent cursor-pointer"><Upload size={14} /> Choose file
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { handleFile(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          <button onClick={() => setManual({ business_unit: unit === "All" ? "Parts" : unit, payment_date: todayISO(), customer_id: "", amount: "", reference: "", applied_to: "", payment_method: "", memo: "" })} className="btn-ghost"><Plus size={14} /> Add payment</button>
        </div>
      )}

      <Notice message={message} onClose={() => setMessage(null)} />

      {file && t && (
        <div className="card p-4 flex flex-col gap-3">
          <div className="font-bold text-sm">{file.name}</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {tables.length > 1 && (
              <Field label="Sheet"><select className="input" value={sheet} onChange={(e) => chooseSheet(+e.target.value)}>{tables.map((x, i) => <option key={i} value={i}>{x.sheetName}</option>)}</select></Field>
            )}
            <Field label="Business unit" hint={detectUnit(file.name, t.sheetName) ? "Detected from the file name" : "Not in the file name — please check"}>
              <select className="input" value={importUnit} onChange={(e) => setImportUnit(e.target.value as any)}><option value="Parts">Parts</option><option value="Vehicle">Vehicles (CBU)</option></select>
            </Field>
          </div>
          <div>
            <div className="text-xs font-semibold mb-1.5" style={{ color: "var(--sub)" }}>Columns found in the file — correct any wrong guess</div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {FIELDS.map((f) => (
                <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`}>
                  <select className="input" value={mapping[f.key] ?? -1} onChange={(e) => setMapping({ ...mapping, [f.key]: +e.target.value })}>
                    <option value={-1}>— not in file —</option>
                    {t.headers.map((h, i) => <option key={i} value={i}>{h || `(column ${i + 1})`}</option>)}
                  </select>
                </Field>
              ))}
            </div>
          </div>
          {missingRequired.length > 0 ? (
            <div className="text-sm text-red-600">Choose the column for: {missingRequired.map((f) => f.label).join(", ")}.</div>
          ) : (
            <>
              <div className="text-sm">
                <b>{lines.length.toLocaleString()}</b> lines · {peso(lines.reduce((s, l) => s + l.amount, 0))} · {fmtDate(span.min)} – {fmtDate(span.max)}
                {lines.length - fresh.length > 0 && <span className="text-amber-700"> · {lines.length - fresh.length} already imported (will be skipped)</span>}
              </div>
              <div className="overflow-auto border rounded-lg" style={{ borderColor: "var(--line)" }}>
                <table className="w-full min-w-[760px] text-xs">
                  <thead><tr style={{ color: "var(--sub)" }}><th className="p-2 text-left">Date</th><th className="p-2 text-left">Customer</th><th className="p-2 text-left">Reference</th><th className="p-2 text-left">Applied to</th><th className="p-2 text-left">Type</th><th className="p-2 text-right">Amount</th></tr></thead>
                  <tbody>{lines.slice(0, 8).map((l, i) => (
                    <tr key={i} className={`border-t ${l.dup ? "opacity-50" : ""}`} style={{ borderColor: "var(--line)" }}>
                      <td className="p-2">{fmtDate(l.payment_date)}</td><td className="p-2">{l.code ? `${l.code} · ` : ""}{l.name}</td><td className="p-2">{l.reference}</td>
                      <td className="p-2">{l.applied_to}</td><td className="p-2">{l.transaction_type}</td><td className="p-2 text-right">{peso(l.amount)}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            </>
          )}
          <div className="flex gap-2">
            <button onClick={confirmImport} disabled={!!busy || !fresh.length || missingRequired.length > 0} className="btn-accent">{busy ?? `Import ${fresh.length.toLocaleString()} lines`}</button>
            <button onClick={() => { setFile(null); setTables([]); }} disabled={!!busy} className="btn-ghost">Cancel</button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2.5 items-center">
        <label className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--sub)" }}>From <input type="date" className="input w-auto" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--sub)" }}>To <input type="date" className="input w-auto" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-2.5 top-3" style={{ color: "var(--faint)" }} />
          <input className="input pl-8" placeholder="Customer, reference, invoice, memo…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button onClick={exportExcel} disabled={!visible.length} className="btn-ghost"><FileSpreadsheet size={14} /> Excel</button>
      </div>

      <div className="card overflow-auto">
        <table className="w-full min-w-[980px] text-sm">
          <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
            <th className="text-left p-3">Date</th><th className="text-left p-3">Customer</th>{unit === "All" && <th className="text-left p-3">Unit</th>}
            <th className="text-left p-3">Type</th><th className="text-left p-3">Reference</th><th className="text-left p-3">Applied to</th>
            <th className="text-left p-3">Invoice now</th><th className="text-right p-3">Amount</th><th className="text-left p-3">Memo</th><th className="p-3"></th>
          </tr></thead>
          <tbody>
            {loading && <tr><td colSpan={10} className="p-5 text-center" style={{ color: "var(--faint)" }}>Loading…</td></tr>}
            {!loading && !visible.length && <tr><td colSpan={10} className="p-5 text-center" style={{ color: "var(--faint)" }}>No payments in this period. Import a NetSuite payment export above.</td></tr>}
            {visible.slice(0, 500).map((r) => {
              const still = r.applied_to ? openInv.get(docKey(r.applied_to)) : undefined;
              return (
                <tr key={r.id} className="border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                  <td className="p-3 whitespace-nowrap">{fmtDate(r.payment_date)}</td>
                  <td className="p-3"><Link href={`/dashboard/customers/${r.customer_id}`} className="hover:underline font-semibold">{r.customers?.name ?? "—"}</Link><div className="text-xs" style={{ color: "var(--faint)" }}>{r.customers?.customer_code}</div></td>
                  {unit === "All" && <td className="p-3 text-xs">{r.business_unit === "Vehicle" ? "CBU" : "Parts"}</td>}
                  <td className="p-3 text-xs">{r.transaction_type ?? "—"}{r.payment_method ? ` · ${r.payment_method}` : ""}</td>
                  <td className="p-3">{r.reference ?? "—"}</td>
                  <td className="p-3">{r.applied_to ?? "—"}</td>
                  <td className="p-3 text-xs">{!r.applied_to ? "—" : still !== undefined ? <span className="text-amber-700">open {peso(still)}</span> : <span className="text-emerald-700">cleared</span>}</td>
                  <td className="p-3 text-right font-semibold whitespace-nowrap">{peso(r.amount)}</td>
                  <td className="p-3 text-xs max-w-[200px] truncate" title={r.memo ?? ""} style={{ color: "var(--sub)" }}>{r.memo}</td>
                  <td className="p-3">{r.source === "Manual" && <button onClick={() => removeManual(r)} className="p-1.5 border rounded-md" style={{ borderColor: "var(--line)" }} title="Delete"><Trash2 size={13} /></button>}</td>
                </tr>
              );
            })}
          </tbody>
          {visible.length > 0 && <tfoot><tr className="font-bold border-t" style={{ borderColor: "var(--line)" }}><td className="p-3" colSpan={unit === "All" ? 7 : 6}>Total ({visible.length.toLocaleString()} lines{visible.length > 500 ? " — first 500 shown, Excel has all" : ""})</td><td className="p-3 text-right">{peso(total)}</td><td colSpan={2}></td></tr></tfoot>}
        </table>
      </div>

      {imports.length > 0 && (
        <div className="card p-4">
          <div className="font-semibold text-sm mb-2">Import history</div>
          {imports.map((i) => (
            <div key={i.id} className="flex flex-wrap justify-between gap-2 text-xs py-1.5 border-b last:border-0" style={{ borderColor: "var(--line)" }}>
              <div><b>{i.file_name}</b> · {i.business_unit === "Vehicle" ? "CBU" : "Parts"} · {i.rows} lines · {peso(i.total)} · {fmtDate(i.date_from)} – {fmtDate(i.date_to)}</div>
              <div className="flex items-center gap-2" style={{ color: "var(--faint)" }}>{new Date(i.created_at).toLocaleDateString("en-PH")} · {i.profiles?.full_name ?? ""}
                <button onClick={() => removeImport(i)} className="p-1 border rounded-md" style={{ borderColor: "var(--line)" }} title="Delete import"><Trash2 size={12} /></button></div>
            </div>
          ))}
        </div>
      )}

      {manual && (
        <Modal title="Add payment" onClose={() => setManual(null)}>
          <Field label="Customer *"><select className="input" value={manual.customer_id} onChange={(e) => setManual({ ...manual, customer_id: e.target.value })}>
            <option value="">Choose…</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.customer_code} · {c.name}</option>)}</select></Field>
          <div className="grid grid-cols-2 gap-2.5">
            <Field label="Business unit"><select className="input" value={manual.business_unit} onChange={(e) => setManual({ ...manual, business_unit: e.target.value })}><option value="Parts">Parts</option><option value="Vehicle">Vehicles (CBU)</option></select></Field>
            <Field label="Date"><input type="date" className="input" value={manual.payment_date} onChange={(e) => setManual({ ...manual, payment_date: e.target.value })} /></Field>
            <Field label="Amount (₱) *"><input inputMode="decimal" className="input" value={manual.amount} onChange={(e) => setManual({ ...manual, amount: e.target.value })} /></Field>
            <Field label="Reference / OR no."><input className="input" value={manual.reference} onChange={(e) => setManual({ ...manual, reference: e.target.value })} /></Field>
            <Field label="Applied to invoice"><input className="input" value={manual.applied_to} onChange={(e) => setManual({ ...manual, applied_to: e.target.value })} /></Field>
            <Field label="Method"><input className="input" placeholder="Check, bank transfer…" value={manual.payment_method} onChange={(e) => setManual({ ...manual, payment_method: e.target.value })} /></Field>
          </div>
          <Field label="Memo"><input className="input" value={manual.memo} onChange={(e) => setManual({ ...manual, memo: e.target.value })} /></Field>
          <div className="flex gap-2"><button onClick={saveManual} className="btn-accent flex-1">Save payment</button><button onClick={() => setManual(null)} className="btn-ghost">Cancel</button></div>
        </Modal>
      )}
    </div>
  );
}

function lineKey(unit: string, l: { payment_date: string; reference: string | null; applied_to: string | null; amount: number }) {
  return `${unit}|${l.payment_date}|${docKey(l.reference)}|${docKey(l.applied_to)}|${l.amount.toFixed(2)}`;
}
