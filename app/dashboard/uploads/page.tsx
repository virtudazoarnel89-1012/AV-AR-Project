"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { parseWorkbookAll, periodOf, brandForCode, makeCustomerCode, type ParseResult, type CompanyInfo } from "@/lib/ar-import";
import { fetchAll, peso, pesoShort, fmtDate } from "@/lib/fetch-all";
import { Notice } from "@/components/ui";
import { Upload, Download, Archive, Trash2, FileSpreadsheet, AlertTriangle, Building2 } from "lucide-react";
import { useUnit } from "@/lib/use-unit";
import { detectUnit, unitLabel } from "@/lib/business-unit";

type UploadRow = {
  id: string; reporting_month: string; reporting_year: number; upload_date: string; as_of_date: string | null;
  file_name: string; storage_path: string; description: string; status: string; business_unit: string;
};
type Candidate = {
  key: string; result: ParseResult; month: string; year: number; asOf: string;
  selected: boolean; note: string | null; tone: "ok" | "warn"; unit: "Parts" | "Vehicle"; detected: boolean;
};

const BUCKET = "ar-uploads";
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const COMPANY_FIELDS: { key: keyof CompanyInfo; label: string }[] = [
  { key: "company_name", label: "Company name" }, { key: "address", label: "Address" }, { key: "tin", label: "TIN" },
  { key: "phone", label: "Phone" }, { key: "contact_email", label: "Email" },
];
// First value found for each field across all sheets of the file
function mergedCompany(list: { result: ParseResult }[]): CompanyInfo {
  const out: CompanyInfo = { company_name: null, address: null, tin: null, phone: null, contact_email: null };
  for (const c of list) for (const f of COMPANY_FIELDS) if (!out[f.key] && c.result.company?.[f.key]) out[f.key] = c.result.company[f.key];
  return out;
}
const lastDay = (y: number, m: string) => new Date(y, MONTHS.indexOf(m) + 1, 0).toLocaleDateString("en-CA");

export default function UploadsPage() {
  const supabase = createClient();
  const unit = useUnit();
  const now = new Date();
  const [pdfUnit, setPdfUnit] = useState<"Parts" | "Vehicle">("Parts");
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [totals, setTotals] = useState<Record<string, any>>({});
  const [desc, setDesc] = useState("");
  const [month, setMonth] = useState(MONTHS[now.getMonth()]);
  const [year, setYear] = useState(now.getFullYear());
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    const [{ data }, { data: t }] = await Promise.all([
      supabase.from("uploads").select("*").order("as_of_date", { ascending: false, nullsFirst: false }).order("upload_date", { ascending: false }),
      supabase.from("ar_upload_totals").select("upload_id, invoices, net_balance, customers_with_balance"),
    ]);
    setRows(data ?? []);
    setTotals(Object.fromEntries((t ?? []).map((x: any) => [x.upload_id, x])));
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  function reset() { setFile(null); setCandidates([]); setDesc(""); }

  // Step 1 — read the workbook in the browser; one candidate per monthly aging sheet.
  async function handleFiles(files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    setMessage(null); setCandidates([]); setFile(f);
    if (/\.pdf$/i.test(f.name)) return;
    try {
      setBusy("Reading workbook…");
      const results = parseWorkbookAll(await f.arrayBuffer());
      const fallbackUnit: "Parts" | "Vehicle" = unit === "Vehicle" ? "Vehicle" : "Parts";
      const existing = new Set(rows.filter((r) => r.status === "Active").map((r) => `${r.business_unit}|${r.as_of_date ?? lastDay(r.reporting_year, r.reporting_month)}`));
      const seenAsOf = new Map<string, string>();
      const list: Candidate[] = results.map((r, i) => {
        const p = periodOf(r) ?? { month, year };
        const asOf = r.asOf ?? lastDay(p.year, p.month);
        const found = detectUnit(f.name, r.sheetName);
        const u = found ?? fallbackUnit;
        let note: string | null = null, tone: "ok" | "warn" = "ok", selected = true;
        const sheetMonth = r.sheetName.toLowerCase().match(/(january|february|march|april|may|june|july|august|september|october|november|december)/)?.[1];
        if (seenAsOf.has(asOf)) {
          note = `Same "As of" date as sheet ${seenAsOf.get(asOf)} — looks like a copy; not selected.`; tone = "warn"; selected = false;
        } else if (sheetMonth && r.asOf && sheetMonth !== p.month.toLowerCase()) {
          note = `Sheet is named ${r.sheetName} but the report says As of ${fmtDate(r.asOf)}.`; tone = "warn";
        }
        if (existing.has(`${u}|${asOf}`)) {
          note = (note ? note + " " : "") + `${unitLabel(u)} ${p.month} ${p.year} is already uploaded — tick to import again.`; tone = "warn"; selected = false;
        }
        if (!seenAsOf.has(asOf)) seenAsOf.set(asOf, r.sheetName);
        return { key: `${i}`, result: r, month: p.month, year: p.year, asOf, selected, note, tone, unit: u, detected: !!found };
      });
      setCandidates(list);
    } catch (e: any) {
      setMessage({ kind: "error", text: e.message ?? "Couldn't read this file." });
      setFile(null);
    } finally {
      setBusy(null);
    }
  }

  // Step 2 — save the file once, then one upload per selected month with its customers and invoices.
  async function confirmImport() {
    if (!file) return;
    setMessage(null);
    const chosen = candidates.filter((c) => c.selected);
    const { data: { user } } = await supabase.auth.getUser();
    const path = `${now.getFullYear()}/${Date.now()}_${file.name.replace(/[^\w.\- ]+/g, "_")}`;
    const done: string[] = [];

    try {
      setBusy("Uploading file…");
      const { error: storageError } = await supabase.storage.from(BUCKET).upload(path, file);
      if (storageError) throw new Error(`File upload failed: ${storageError.message}`);

      if (chosen.length === 0) {
        // PDF or "store only"
        const { error } = await supabase.from("uploads").insert({
          reporting_month: month, reporting_year: year, as_of_date: lastDay(year, month), uploaded_by: user?.id,
          file_name: file.name, storage_path: path, description: desc || null, status: "Active", business_unit: pdfUnit,
        });
        if (error) throw new Error(error.message);
        setMessage({ kind: "ok", text: `Saved ${file.name}.` });
        reset(); return;
      }

      // Customers: match by code, then by name; create missing ones once for all months.
      setBusy("Matching customers…");
      const existing = await fetchAll((f, t) => supabase.from("customers").select("id, customer_code, name").order("id").range(f, t));
      const byCode = new Map(existing.map((c: any) => [c.customer_code.toLowerCase(), c.id]));
      const byName = new Map(existing.map((c: any) => [c.name.trim().toLowerCase(), c.id]));
      const toCreate = new Map<string, any>();
      for (const c of chosen) for (const inv of c.result.invoices) {
        const codeKey = inv.customer_code?.toLowerCase();
        if ((codeKey && byCode.has(codeKey)) || (!codeKey && byName.has(inv.customer_name.toLowerCase()))) continue;
        const code = inv.customer_code || makeCustomerCode(inv.customer_name);
        if (!toCreate.has(code.toLowerCase()) && !byCode.has(code.toLowerCase())) {
          toCreate.set(code.toLowerCase(), { customer_code: code, name: inv.customer_name, brand: brandForCode(inv.customer_code) });
        }
      }
      if (toCreate.size) {
        const { data: created, error } = await supabase.from("customers").insert([...toCreate.values()]).select("id, customer_code, name");
        if (error) throw new Error(`Couldn't add customers: ${error.message}`);
        (created ?? []).forEach((c: any) => { byCode.set(c.customer_code.toLowerCase(), c.id); byName.set(c.name.trim().toLowerCase(), c.id); });
      }
      // Corporate name from NetSuite's "Billing Addressee" column → fill customers whose corporate name is empty
      const billing = new Map<string, string>();
      for (const c of chosen) for (const inv of c.result.invoices) {
        const k = (inv.customer_code || inv.customer_name).toLowerCase();
        if (inv.billing_name && !billing.has(k)) billing.set(k, inv.billing_name);
      }
      let corporateFilled = 0;
      if (billing.size) {
        setBusy("Updating corporate names…");
        const current = await fetchAll((f, t) => supabase.from("customers").select("id, customer_code, name, registered_name").order("id").range(f, t));
        for (const cu of current as any[]) {
          const name = billing.get(cu.customer_code.toLowerCase()) ?? billing.get(cu.name.toLowerCase());
          if (name && !cu.registered_name) {
            const { error } = await supabase.from("customers").update({ registered_name: name }).eq("id", cu.id);
            if (!error) corporateFilled++;
          }
        }
      }
      const customerId = (inv: ParseResult["invoices"][number]) =>
        (inv.customer_code && byCode.get(inv.customer_code.toLowerCase())) ||
        byCode.get(makeCustomerCode(inv.customer_name).toLowerCase()) ||
        byName.get(inv.customer_name.toLowerCase());

      for (const [n, c] of chosen.entries()) {
        setBusy(`Importing ${unitLabel(c.unit)} ${c.month} ${c.year} (${n + 1} of ${chosen.length})…`);
        const { data: up, error: upError } = await supabase.from("uploads").insert({
          reporting_month: c.month, reporting_year: c.year, as_of_date: c.asOf, uploaded_by: user?.id,
          file_name: chosen.length > 1 ? `${file.name} — ${c.result.sheetName}` : file.name,
          storage_path: path, description: desc || `NetSuite A/R Aging Detail as of ${fmtDate(c.asOf)}`, status: "Active",
          source_total: c.result.sourceTotal, business_unit: c.unit,
        }).select("id").single();
        if (upError) {
          if (upError.code === "23505") throw new Error(`${c.month} ${c.year} from this file is already uploaded. Delete it first, or untick it.`);
          throw new Error(upError.message);
        }
        const invoiceRows = c.result.invoices.map((inv) => ({
          upload_id: up.id, invoice_number: inv.invoice_number, invoice_date: inv.invoice_date, due_date: inv.due_date,
          customer_id: customerId(inv), amount: inv.amount, balance: inv.balance,
          transaction_type: inv.transaction_type, remarks: inv.remarks, memo: inv.memo, age_days: inv.age_days,
          collection_status: inv.balance === 0 ? "Paid" : "Open",
        }));
        try {
          for (let i = 0; i < invoiceRows.length; i += 500) {
            setBusy(`Importing ${c.month} ${c.year}: ${Math.min(i + 500, invoiceRows.length).toLocaleString()} of ${invoiceRows.length.toLocaleString()} rows…`);
            const { error } = await supabase.from("invoices").insert(invoiceRows.slice(i, i + 500));
            if (error) throw new Error(`Couldn't save ${c.month} ${c.year}: ${error.message}`);
          }
        } catch (e) {
          await supabase.from("uploads").delete().eq("id", up.id); // this month's rows go with it
          throw e;
        }
        done.push(`${c.unit === "Vehicle" ? "CBU" : "Parts"} ${c.month.slice(0, 3)} ${c.year}`);
      }

      const filled = await fillCompanyDetails(mergedCompany(chosen));
      setMessage({ kind: "ok", text: `Imported ${done.length} month${done.length > 1 ? "s" : ""}: ${done.join(", ")}. Dashboard and reports now include them.${corporateFilled ? ` Corporate names added for ${corporateFilled} customer${corporateFilled > 1 ? "s" : ""} (from Billing Addressee).` : ""}${filled.length ? ` Company ${filled.join(", ")} saved to Settings from the report heading.` : ""}` });
      reset();
    } catch (e: any) {
      if (done.length === 0) await supabase.storage.from(BUCKET).remove([path]);
      setMessage({ kind: "error", text: `${e.message ?? "Import failed."}${done.length ? ` (${done.join(", ")} were imported before this.)` : ""}` });
    } finally {
      setBusy(null);
      load();
    }
  }

  // Copy company details from the report heading into Settings — only fields that are still empty.
  async function fillCompanyDetails(found: CompanyInfo): Promise<string[]> {
    if (!COMPANY_FIELDS.some((f) => found[f.key])) return [];
    const { data: co } = await supabase.from("company_settings").select("*").maybeSingle();
    if (!co) return [];
    const update: Record<string, string> = {};
    for (const f of COMPANY_FIELDS) {
      const current = (co as any)[f.key];
      const empty = !current || (f.key === "company_name" && current === "Your Company");
      if (empty && found[f.key]) update[f.key] = found[f.key] as string;
    }
    if (!Object.keys(update).length) return [];
    const { error } = await supabase.from("company_settings").update(update).eq("id", co.id ?? 1);
    if (error) return []; // only admins can change company settings; the import itself still succeeded
    return COMPANY_FIELDS.filter((f) => update[f.key]).map((f) => f.label.toLowerCase().replace("company ", ""));
  }

  async function download(row: UploadRow) {
    const { data, error } = await supabase.storage.from(BUCKET).download(row.storage_path);
    if (!data) { setMessage({ kind: "error", text: error?.message ?? "Download failed." }); return; }
    const url = URL.createObjectURL(data);
    const a = document.createElement("a");
    a.href = url; a.download = row.file_name.replace(/ — .*$/, ""); a.click();
    URL.revokeObjectURL(url);
  }

  async function toggleArchive(row: UploadRow) {
    const { error } = await supabase.from("uploads").update({ status: row.status === "Active" ? "Archived" : "Active" }).eq("id", row.id);
    if (error) setMessage({ kind: "error", text: error.message });
    load();
  }

  async function remove(row: UploadRow) {
    const n = totals[row.id]?.invoices ?? 0;
    if (!confirm(`Delete ${row.reporting_month} ${row.reporting_year} (${row.file_name})${n ? ` and its ${n.toLocaleString()} rows` : ""}? This cannot be undone.`)) return;
    const { error } = await supabase.from("uploads").delete().eq("id", row.id);
    if (error) { setMessage({ kind: "error", text: error.message }); return; }
    // The stored file can be shared by several months from one workbook; only remove it when nothing else uses it.
    if (!rows.some((r) => r.id !== row.id && r.storage_path === row.storage_path)) {
      await supabase.storage.from(BUCKET).remove([row.storage_path]);
    }
    load();
  }

  const chosen = candidates.filter((c) => c.selected);
  const shown = rows.filter((r) => unit === "All" || r.business_unit === unit);
  const years = [now.getFullYear() + 1, now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2];

  return (
    <div className="flex flex-col gap-4">
      {!file && (
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); handleFiles(e.dataTransfer.files); }}
          className="border-2 border-dashed rounded-xl p-7 text-center"
          style={{ borderColor: drag ? "var(--accent)" : "var(--line)", background: drag ? "var(--accent-soft)" : "var(--card)" }}
        >
          <Upload size={26} className="mx-auto mb-2" style={{ color: "var(--accent)" }} />
          <div className="font-semibold mb-1">{busy ?? "Drop your NetSuite A/R Aging Detail here, or"}</div>
          <label className="cursor-pointer">
            <span className="font-semibold text-sm underline" style={{ color: "var(--accent)" }}>browse to upload</span>
            <input type="file" accept=".xlsx,.xls,.csv,.pdf" className="hidden" onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <div className="text-xs mt-1.5" style={{ color: "var(--faint)" }}>
            One report, or a workbook with one tab per month — every month found is listed before anything is saved.
          </div>
        </div>
      )}

      <Notice message={message} onClose={() => setMessage(null)} />

      {file && (
        <div className="card p-4">
          <div className="flex items-center gap-2 mb-3">
            <FileSpreadsheet size={18} style={{ color: "var(--accent)" }} />
            <div className="font-bold text-sm flex-1 truncate">{file.name}</div>
          </div>

          {candidates.length > 0 ? (
            <>
              <div className="text-xs mb-2" style={{ color: "var(--sub)" }}>
                {candidates.length === 1 ? "1 aging report found." : `${candidates.length} monthly aging reports found.`} Aging is measured as of each report's "As of" date.
              </div>
              <div className="overflow-auto border rounded-lg mb-3" style={{ borderColor: "var(--line)" }}>
                <table className="w-full min-w-[720px] text-sm">
                  <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
                    <th className="p-2 w-8"></th><th className="text-left p-2">Sheet</th><th className="text-left p-2">Business unit</th><th className="text-left p-2">Period / As of</th>
                    <th className="text-right p-2">Rows</th><th className="text-right p-2">Customers</th>
                    <th className="text-right p-2">Receivable</th><th className="text-right p-2">Net balance</th>
                  </tr></thead>
                  <tbody>
                    {candidates.map((c) => (
                      <tr key={c.key} className="border-b last:border-0 align-top" style={{ borderColor: "var(--line)" }}>
                        <td className="p-2"><input type="checkbox" checked={c.selected} onChange={(e) => setCandidates(candidates.map((x) => x.key === c.key ? { ...x, selected: e.target.checked } : x))} /></td>
                        <td className="p-2 font-semibold">{c.result.sheetName}
                          {c.note && <div className={`text-[11px] font-normal flex gap-1 mt-0.5 ${c.tone === "warn" ? "text-amber-700" : ""}`}><AlertTriangle size={11} className="mt-0.5 shrink-0" />{c.note}</div>}
                          {c.result.skipped.length > 0 && <div className="text-[11px] font-normal" style={{ color: "var(--faint)" }}>{c.result.skipped.length} row(s) skipped: {c.result.skipped.slice(0, 2).map((s) => `row ${s.row} (${s.reason})`).join(", ")}</div>}
                        </td>
                        <td className="p-2">
                          <select className="input !py-1 w-auto" value={c.unit} onChange={(e) => setCandidates(candidates.map((x) => x.key === c.key ? { ...x, unit: e.target.value as "Parts" | "Vehicle" } : x))}>
                            <option value="Parts">Parts</option><option value="Vehicle">Vehicles (CBU)</option>
                          </select>
                          <div className="text-[11px]" style={{ color: c.detected ? "var(--faint)" : "#b45309" }}>{c.detected ? "detected from file name" : "not in file name — please check"}</div>
                        </td>
                        <td className="p-2">{c.month} {c.year}<div className="text-[11px]" style={{ color: "var(--faint)" }}>As of {fmtDate(c.asOf)}</div></td>
                        <td className="p-2 text-right">{c.result.invoices.length.toLocaleString()}</td>
                        <td className="p-2 text-right">{c.result.totals.customers}</td>
                        <td className="p-2 text-right">{pesoShort(c.result.totals.receivable)}</td>
                        <td className="p-2 text-right font-semibold">{peso(c.result.totals.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {(() => {
                const co = mergedCompany(candidates);
                const found = COMPANY_FIELDS.filter((f) => co[f.key]);
                return found.length > 0 && (
                  <div className="flex items-start gap-2 text-xs rounded-lg p-2.5 mb-3" style={{ background: "var(--accent-soft)" }}>
                    <Building2 size={14} className="mt-0.5 shrink-0" style={{ color: "var(--accent)" }} />
                    <div>
                      <b>Company details found in the report heading:</b> {found.map((f) => `${f.label}: ${co[f.key]}`).join(" · ")}.
                      <span style={{ color: "var(--sub)" }}> They'll fill any empty fields in Settings → Company & SOA (existing entries are kept).</span>
                    </div>
                  </div>
                );
              })()}
              <div className="flex flex-wrap gap-1.5 mb-3 text-xs" style={{ color: "var(--sub)" }}>
                Columns used:
                {Object.entries(candidates[0].result.mapping).map(([field, heading]) => (
                  <span key={field} className="rounded-full px-2 py-0.5" style={{ background: "var(--muted)" }}>{field.replace(/_/g, " ")} ← <b>{heading}</b></span>
                ))}
              </div>
            </>
          ) : (
            <div className="flex flex-wrap gap-2.5 items-end mb-3">
              <div className="text-sm w-full" style={{ color: "var(--sub)" }}>PDF files are stored for reference only. Choose the period it belongs to:</div>
              <select className="input w-auto" value={month} onChange={(e) => setMonth(e.target.value)}>{MONTHS.map((m) => <option key={m}>{m}</option>)}</select>
              <select className="input w-auto" value={year} onChange={(e) => setYear(+e.target.value)}>{years.map((y) => <option key={y}>{y}</option>)}</select>
              <select className="input w-auto" value={pdfUnit} onChange={(e) => setPdfUnit(e.target.value as "Parts" | "Vehicle")}><option value="Parts">Parts</option><option value="Vehicle">Vehicles (CBU)</option></select>
            </div>
          )}

          <input className="input mb-3" placeholder="Description (optional)" value={desc} onChange={(e) => setDesc(e.target.value)} />
          <div className="flex gap-2">
            <button onClick={confirmImport} disabled={!!busy || (candidates.length > 0 && chosen.length === 0)} className="btn-accent">
              {busy ?? (candidates.length ? `Import ${chosen.length} month${chosen.length === 1 ? "" : "s"} (${chosen.reduce((s, c) => s + c.result.invoices.length, 0).toLocaleString()} rows)` : "Save file")}
            </button>
            <button onClick={reset} disabled={!!busy} className="btn-ghost">Cancel</button>
          </div>
        </div>
      )}

      <div className="text-xs" style={{ color: "var(--sub)" }}>
        Showing <b>{unitLabel(unit)}</b> uploads. Each unit uses its own <b>latest active</b> upload by As-of date. Reports can show any month. Archive an upload to hide it.
      </div>
      <div className="card overflow-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead>
            <tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
              <th className="text-left p-3">Period</th><th className="text-left p-3">Unit</th><th className="text-left p-3">As of</th><th className="text-left p-3">File</th>
              <th className="text-right p-3">Rows</th><th className="text-right p-3">Net balance</th>
              <th className="text-left p-3">Status</th><th className="text-left p-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={8} className="p-5 text-center text-sm" style={{ color: "var(--faint)" }}>No uploads yet.</td></tr>}
            {shown.map((r) => (
              <tr key={r.id} className="border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                <td className="p-3 font-semibold">{r.reporting_month} {r.reporting_year}</td>
                <td className="p-3"><span className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: "var(--muted)" }}>{r.business_unit === "Vehicle" ? "CBU" : "Parts"}</span></td>
                <td className="p-3">{fmtDate(r.as_of_date)}</td>
                <td className="p-3 max-w-[280px] truncate" title={r.file_name}>{r.file_name}<div className="text-[11px]" style={{ color: "var(--faint)" }}>Uploaded {fmtDate(r.upload_date)}</div></td>
                <td className="p-3 text-right">{(totals[r.id]?.invoices ?? 0).toLocaleString()}</td>
                <td className="p-3 text-right">{peso(totals[r.id]?.net_balance)}</td>
                <td className="p-3">
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${r.status === "Active" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.status}</span>
                </td>
                <td className="p-3">
                  <div className="flex gap-1.5">
                    <button onClick={() => download(r)} title="Download original file" className="p-1.5 border rounded-md" style={{ borderColor: "var(--line)" }}><Download size={14} /></button>
                    <button onClick={() => toggleArchive(r)} title={r.status === "Active" ? "Archive" : "Restore"} className="p-1.5 border rounded-md" style={{ borderColor: "var(--line)" }}><Archive size={14} /></button>
                    <button onClick={() => remove(r)} title="Delete" className="p-1.5 border rounded-md" style={{ borderColor: "var(--line)" }}><Trash2 size={14} /></button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
