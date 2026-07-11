"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { Upload, Eye, Download, Archive, Trash2 } from "lucide-react";

type UploadRow = {
  id: string; reporting_month: string; reporting_year: number; upload_date: string;
  file_name: string; storage_path: string; description: string; status: string;
};

const BUCKET = "ar-uploads";

export default function UploadsPage() {
  const supabase = createClient();
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [desc, setDesc] = useState("");
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase.from("uploads").select("*").order("upload_date", { ascending: false });
    setRows(data ?? []);
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  async function handleFiles(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setBusy(true);
    const now = new Date();
    const month = now.toLocaleString("en-US", { month: "long" });
    const year = now.getFullYear();
    const path = `${year}/${month}/${Date.now()}_${file.name}`;

    const { error: storageError } = await supabase.storage.from(BUCKET).upload(path, file);
    if (storageError) { alert(storageError.message); setBusy(false); return; }

    const { data: { user } } = await supabase.auth.getUser();
    const { error: dbError } = await supabase.from("uploads").insert({
      reporting_month: month, reporting_year: year, uploaded_by: user?.id,
      file_name: file.name, storage_path: path, description: desc || null, status: "Active",
    });
    if (dbError) alert(dbError.message);

    setDesc("");
    setBusy(false);
    load();
  }

  async function download(row: UploadRow) {
    const { data } = await supabase.storage.from(BUCKET).download(row.storage_path);
    if (!data) return;
    const url = URL.createObjectURL(data);
    const a = document.createElement("a");
    a.href = url; a.download = row.file_name; a.click();
    URL.revokeObjectURL(url);
  }

  async function toggleArchive(row: UploadRow) {
    await supabase.from("uploads").update({ status: row.status === "Active" ? "Archived" : "Active" }).eq("id", row.id);
    load();
  }

  async function remove(row: UploadRow) {
    if (!confirm(`Delete ${row.file_name}? This cannot be undone.`)) return;
    await supabase.storage.from(BUCKET).remove([row.storage_path]);
    await supabase.from("uploads").delete().eq("id", row.id);
    load();
  }

  return (
    <div>
      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); handleFiles(e.dataTransfer.files); }}
        className={`border-2 border-dashed rounded-xl p-7 text-center mb-4 ${drag ? "border-emerald-600 bg-emerald-50" : "border-slate-200 bg-white"}`}
      >
        <Upload size={26} className="mx-auto mb-2 text-emerald-600" />
        <div className="font-semibold mb-1">{busy ? "Uploading…" : "Drag & drop your file, or"}</div>
        <label className="cursor-pointer">
          <span className="text-emerald-600 font-semibold text-sm underline">browse to upload</span>
          <input type="file" accept=".xlsx,.csv,.pdf" className="hidden" onChange={(e) => handleFiles(e.target.files)} />
        </label>
        <div className="text-xs text-slate-400 mt-1.5">Accepts .xlsx, .csv, .pdf</div>
        <input
          className="max-w-xs mx-auto mt-3 block w-full border border-slate-200 rounded-lg px-3 py-2 text-sm"
          placeholder="Description (optional)" value={desc} onChange={(e) => setDesc(e.target.value)}
        />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="text-xs text-slate-500 border-b border-slate-200">
              <th className="text-left p-3">Month</th><th className="text-left p-3">Year</th>
              <th className="text-left p-3">Uploaded</th><th className="text-left p-3">File</th>
              <th className="text-left p-3">Description</th><th className="text-left p-3">Status</th>
              <th className="text-left p-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-slate-100">
                <td className="p-3">{r.reporting_month}</td>
                <td className="p-3">{r.reporting_year}</td>
                <td className="p-3">{new Date(r.upload_date).toLocaleDateString()}</td>
                <td className="p-3">{r.file_name}</td>
                <td className="p-3 text-slate-500">{r.description}</td>
                <td className="p-3">
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${r.status === "Active" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                    {r.status}
                  </span>
                </td>
                <td className="p-3">
                  <div className="flex gap-1.5">
                    <button onClick={() => download(r)} title="Download" className="p-1.5 border border-slate-200 rounded-md"><Download size={14} /></button>
                    <button onClick={() => toggleArchive(r)} title="Archive" className="p-1.5 border border-slate-200 rounded-md"><Archive size={14} /></button>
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
