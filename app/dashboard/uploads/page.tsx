"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { parseWorkbook, makeCustomerCode, type ParseResult } from "@/lib/ar-import";
import { Upload, Download, Archive, Trash2, FileSpreadsheet, CheckCircle2, AlertTriangle, X } from "lucide-react";

type UploadRow = {
  id: string; reporting_month: string; reporting_year: number; upload_date: string;
  file_name: string; storage_path: string; description: string; status: string;
  invoices?: { count: number }[];
};

const BUCKET = "ar-uploads";
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const FIELD_LABELS: Record<string, string> = {
  invoice_number: "Invoice #", customer_name: "Customer", customer_code: "Customer code", invoice_date: "Invoice date",
  due_date: "Due date", amount: "Amount", balance: "Open balance", terms: "Terms",
};

export default function UploadsPage() {
  const supabase = createClient();
  const now = new Date();
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [desc, setDesc] = useState("");
  const [month, setMonth] = useState(MONTHS[now.getMonth()]);
  const [year, setYear] = useState(now.getFullYear());
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ParseResult | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("uploads")
      .select("*, invoices(count)")
      .order("reporting_year", { ascending: false })
      .order("upload_date", { ascending: false });
    setRows(data ?? []);
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  function reset() {
    setFile(null); setPreview(null); setDesc("");
  }

  // Step 1 — read the file in the browser and show a preview (nothing saved yet).
  async function handleFiles(files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    setMessage(null);
    setPreview(null);
    setFile(f);
    if (/\.pdf$/i.test(f.name)) return; // PDFs are stored only, not read into invoices
    try {
      setBusy("Reading file…");
      const result = parseWorkbook(await f.arrayBuffer(), f.name);
      setPreview(result);
    } catch (e: any) {
      setMessage({ kind: "error", text: e.message ?? "Couldn't read this file." });
      setFile(null);
    } finally {
      setBusy(null);
    }
  }

  // Step 2 — save the file, the upload record, any new customers, and the invoices.
  async function confirmImport() {
    if (!file) return;
    setMessage(null);
    const { data: { user } } = await supabase.auth.getUser();
    const path = `${year}/${month}/${Date.now()}_${file.name.replace(/[^\w.\- ]+/g, "_")}`;
    let uploadId: string | null = null;

    try {
      setBusy("Uploading file…");
      const { error: storageError } = await supabase.storage.from(BUCKET).upload(path, file);
      if (storageError) throw new Error(`File upload failed: ${storageError.message}`);

      const { data: up, error: upError } = await supabase.from("uploads").insert({
        reporting_month: month, reporting_year: year, uploaded_by: user?.id,
        file_name: file.name, storage_path: path, description: desc || null, status: "Active",
      }).select("id").single();
      if (upError) {
        await supabase.storage.from(BUCKET).remove([path]);
        if (upError.code === "23505") throw new Error(`"${file.name}" is already uploaded for ${month} ${year}. Delete that upload first, or rename the file.`);
        throw new Error(upError.message);
      }
      uploadId = up.id;

      if (preview && preview.invoices.length > 0) {
        // Customers: match by code first, then by name; create the ones that don't exist yet.
        setBusy("Matching customers…");
        const { data: existing, error: custErr } = await supabase.from("customers").select("id, customer_code, name");
        if (custErr) throw new Error(custErr.message);
        const byCode = new Map((existing ?? []).map((c: any) => [c.customer_code.toLowerCase(), c.id]));
        const byName = new Map((existing ?? []).map((c: any) => [c.name.trim().toLowerCase(), c.id]));
        const usedCodes = new Set((existing ?? []).map((c: any) => c.customer_code.toLowerCase()));

        const toCreate = new Map<string, { customer_code: string; name: string; payment_terms?: string }>();
        for (const inv of preview.invoices) {
          const nameKey = inv.customer_name.toLowerCase();
          if ((inv.customer_code && byCode.has(inv.customer_code.toLowerCase())) || byName.has(nameKey) || toCreate.has(nameKey)) continue;
          let code = inv.customer_code || makeCustomerCode(inv.customer_name);
          let n = 2;
          while (usedCodes.has(code.toLowerCase())) code = `${inv.customer_code || makeCustomerCode(inv.customer_name)}-${n++}`;
          usedCodes.add(code.toLowerCase());
          toCreate.set(nameKey, { customer_code: code, name: inv.customer_name, ...(inv.terms ? { payment_terms: inv.terms } : {}) });
        }
        if (toCreate.size > 0) {
          const { data: created, error } = await supabase.from("customers").insert([...toCreate.values()]).select("id, customer_code, name");
          if (error) throw new Error(`Couldn't add customers: ${error.message}`);
          (created ?? []).forEach((c: any) => { byCode.set(c.customer_code.toLowerCase(), c.id); byName.set(c.name.trim().toLowerCase(), c.id); });
        }

        // Invoices, in batches of 500.
        const invoiceRows = preview.invoices.map((inv) => ({
          upload_id: uploadId,
          invoice_number: inv.invoice_number,
          invoice_date: inv.invoice_date,
          due_date: inv.due_date,
          customer_id: (inv.customer_code && byCode.get(inv.customer_code.toLowerCase())) || byName.get(inv.customer_name.toLowerCase()),
          amount: inv.amount,
          balance: inv.balance,
          collection_status: inv.balance <= 0 ? "Paid" : "Open",
        }));
        for (let i = 0; i < invoiceRows.length; i += 500) {
          setBusy(`Saving invoices ${Math.min(i + 500, invoiceRows.length)} of ${invoiceRows.length}…`);
          const { error } = await supabase.from("invoices").insert(invoiceRows.slice(i, i + 500));
          if (error) throw new Error(`Couldn't save invoices: ${error.message}`);
        }
      }

      const count = preview?.invoices.length ?? 0;
      setMessage({
        kind: "ok",
        text: count > 0
          ? `Imported ${count} invoices (${peso(preview!.totals.balance)} open) for ${month} ${year}. The dashboard now shows this upload.`
          : `Saved ${file.name} for ${month} ${year}.`,
      });
      reset();
    } catch (e: any) {
      // Undo a half-finished import so a retry starts clean (invoices go with the upload).
      if (uploadId) {
        await supabase.from("uploads").delete().eq("id", uploadId);
        await supabase.storage.from(BUCKET).remove([path]);
      }
      setMessage({ kind: "error", text: e.message ?? "Import failed." });
    } finally {
      setBusy(null);
      load();
    }
  }

  async function download(row: UploadRow) {
    const { data, error } = await supabase.storage.from(BUCKET).download(row.storage_path);
    if (!data) { setMessage({ kind: "error", text: error?.message ?? "Download failed." }); return; }
    const url = URL.createObjectURL(data);
    const a = document.createElement("a");
    a.href = url; a.download = row.file_name; a.click();
    URL.revokeObjectURL(url);
  }

  async function toggleArchive(row: UploadRow) {
    const { error } = await supabase.from("uploads").update({ status: row.status === "Active" ? "Archived" : "Active" }).eq("id", row.id);
    if (error) setMessage({ kind: "error", text: error.message });
    load();
  }

  async function remove(row: UploadRow) {
    const n = row.invoices?.[0]?.count ?? 0;
    if (!confirm(`Delete ${row.file_name}${n ? ` and its ${n} invoices` : ""}? This cannot be undone.`)) return;
    const { error } = await supabase.from("uploads").delete().eq("id", row.id);
    if (error) { setMessage({ kind: "error", text: error.message }); return; }
    await supabase.storage.from(BUCKET).remove([row.storage_path]);
    load();
  }

  const years = [now.getFullYear() + 1, now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2];

  return (
    <div>
      {/* Period + description */}
      <div className="flex flex-wrap gap-2.5 mb-3 items-end">
        <div>
          <label className="text-xs font-semibold text-slate-500 block mb-1">Reporting month</label>
          <select className="border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white" value={month} onChange={(e) => setMonth(e.target.value)}>
            {MONTHS.map((m) => <option key={m}>{m}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-500 block mb-1">Year</label>
          <select className="border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white" value={year} onChange={(e) => setYear(+e.target.value)}>
            {years.map((y) => <option key={y}>{y}</option>)}
          </select>
        </div>
        <div className="flex-1 min-w-[200px]">
          <label className="text-xs font-semibold text-slate-500 block mb-1">Description (optional)</label>
          <input className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm" placeholder="e.g. NetSuite A/R Aging Detail" value={desc} onChange={(e) => setDesc(e.target.value)} />
        </div>
      </div>

      {/* Drop zone */}
      {!file && (
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); handleFiles(e.dataTransfer.files); }}
          className={`border-2 border-dashed rounded-xl p-7 text-center mb-4 ${drag ? "border-emerald-600 bg-emerald-50" : "border-slate-200 bg-white"}`}
        >
          <Upload size={26} className="mx-auto mb-2 text-emerald-600" />
          <div className="font-semibold mb-1">{busy ?? "Drag & drop your AR aging file, or"}</div>
          <label className="cursor-pointer">
            <span className="text-emerald-600 font-semibold text-sm underline">browse to upload</span>
            <input type="file" accept=".xlsx,.xls,.csv,.pdf" className="hidden" onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <div className="text-xs text-slate-400 mt-1.5">Excel or CSV files are read into invoices. PDFs are stored for reference only.</div>
        </div>
      )}

      {message && (
        <div className={`flex items-start gap-2 rounded-xl p-3 mb-4 text-sm ${message.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
          {message.kind === "ok" ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
          <div className="flex-1">{message.text}</div>
          <button onClick={() => setMessage(null)}><X size={14} /></button>
        </div>
      )}

      {/* Preview before import */}
      {file && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 mb-4">
          <div className="flex items-center gap-2 mb-3">
            <FileSpreadsheet size={18} className="text-emerald-600" />
            <div className="font-bold text-sm flex-1 truncate">{file.name}</div>
            <span className="text-xs text-slate-500">{month} {year}</span>
          </div>

          {preview ? (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 mb-3">
                <Stat label="Invoices found" value={String(preview.invoices.length)} />
                <Stat label="Customers" value={String(preview.totals.customers)} />
                <Stat label="Invoice amount" value={peso(preview.totals.amount)} />
                <Stat label="Open balance" value={peso(preview.totals.balance)} />
              </div>

              <div className="text-xs text-slate-500 mb-1.5">
                Read from sheet <b>{preview.sheetName}</b>, headings on row {preview.headerRow}. Columns used:
              </div>
              <div className="flex flex-wrap gap-1.5 mb-3">
                {Object.entries(preview.mapping).map(([field, heading]) => (
                  <span key={field} className="text-xs bg-slate-100 rounded-full px-2 py-0.5">
                    {FIELD_LABELS[field]} ← <b>{heading}</b>
                  </span>
                ))}
              </div>

              {(preview.warnings.length > 0 || preview.skipped.length > 0) && (
                <div className="bg-amber-50 text-amber-800 rounded-lg p-2.5 text-xs mb-3 space-y-1">
                  {preview.warnings.map((w) => <div key={w}>• {w}</div>)}
                  {preview.skipped.length > 0 && (
                    <div>
                      • {preview.skipped.length} row{preview.skipped.length > 1 ? "s" : ""} skipped:{" "}
                      {preview.skipped.slice(0, 5).map((s) => `row ${s.row} (${s.reason})`).join(", ")}
                      {preview.skipped.length > 5 ? "…" : ""}
                    </div>
                  )}
                </div>
              )}

              <div className="overflow-auto border border-slate-100 rounded-lg mb-3 max-h-64">
                <table className="w-full min-w-[640px] text-xs">
                  <thead className="bg-slate-50 sticky top-0"><tr className="text-slate-500">
                    <th className="text-left p-2">Invoice #</th><th className="text-left p-2">Customer</th>
                    <th className="text-left p-2">Invoice date</th><th className="text-left p-2">Due date</th>
                    <th className="text-right p-2">Amount</th><th className="text-right p-2">Balance</th>
                  </tr></thead>
                  <tbody>
                    {preview.invoices.slice(0, 10).map((i) => (
                      <tr key={i.row} className="border-t border-slate-100">
                        <td className="p-2 font-semibold">{i.invoice_number}</td><td className="p-2">{i.customer_name}</td>
                        <td className="p-2">{i.invoice_date}</td><td className="p-2">{i.due_date}</td>
                        <td className="p-2 text-right">{peso(i.amount)}</td><td className="p-2 text-right font-semibold">{peso(i.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {preview.invoices.length > 10 && <div className="text-xs text-slate-400 p-2">…and {preview.invoices.length - 10} more</div>}
              </div>
            </>
          ) : (
            <div className="text-sm text-slate-500 mb-3">PDF files are stored for reference; no invoices are read from them.</div>
          )}

          <div className="flex gap-2">
            <button
              onClick={confirmImport}
              disabled={!!busy || (preview !== null && preview.invoices.length === 0)}
              className="bg-emerald-600 text-white text-sm font-semibold rounded-lg px-4 py-2 disabled:opacity-60"
            >
              {busy ?? (preview ? `Import ${preview.invoices.length} invoices` : "Save file")}
            </button>
            <button onClick={reset} disabled={!!busy} className="border border-slate-200 text-sm font-semibold rounded-lg px-4 py-2">Cancel</button>
          </div>
        </div>
      )}

      <div className="text-xs text-slate-500 mb-2">
        The dashboard and AR pages show the <b>latest active</b> upload (by reporting month). Archive an upload to hide it.
      </div>
      <div className="bg-white border border-slate-200 rounded-xl overflow-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="text-xs text-slate-500 border-b border-slate-200">
              <th className="text-left p-3">Period</th>
              <th className="text-left p-3">Uploaded</th><th className="text-left p-3">File</th>
              <th className="text-left p-3">Invoices</th>
              <th className="text-left p-3">Description</th><th className="text-left p-3">Status</th>
              <th className="text-left p-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={7} className="p-5 text-center text-slate-400 text-sm">No uploads yet.</td></tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-slate-100">
                <td className="p-3">{r.reporting_month} {r.reporting_year}</td>
                <td className="p-3">{new Date(r.upload_date).toLocaleDateString()}</td>
                <td className="p-3">{r.file_name}</td>
                <td className="p-3">{r.invoices?.[0]?.count ?? 0}</td>
                <td className="p-3 text-slate-500">{r.description}</td>
                <td className="p-3">
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${r.status === "Active" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                    {r.status}
                  </span>
                </td>
                <td className="p-3">
                  <div className="flex gap-1.5">
                    <button onClick={() => download(r)} title="Download" className="p-1.5 border border-slate-200 rounded-md"><Download size={14} /></button>
                    <button onClick={() => toggleArchive(r)} title={r.status === "Active" ? "Archive" : "Restore"} className="p-1.5 border border-slate-200 rounded-md"><Archive size={14} /></button>
                    <button onClick={() => remove(r)} title="Delete" className="p-1.5 border border-slate-200 rounded-md"><Trash2 size={14} /></button>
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-slate-50 rounded-lg p-2.5">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="font-bold text-sm">{value}</div>
    </div>
  );
}
