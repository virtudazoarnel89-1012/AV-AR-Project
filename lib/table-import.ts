// Generic spreadsheet reader for imports whose exact layout varies (NetSuite saved searches,
// customer statements). Finds the heading row, guesses which column is which, and lets the
// page let the user correct the guess before anything is saved.
import * as XLSX from "xlsx";
import { toISODate, toNumber } from "@/lib/ar-import";

export type FieldSpec = { key: string; label: string; aliases: string[]; required?: boolean };
export type SheetTable = { sheetName: string; headerRow: number; headers: string[]; rows: unknown[][] };

export const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Read every sheet; pick the heading row as the first row (in the top 40) that matches the most aliases.
// rawText: keep CSV cells as typed text (so "04/12/2026" isn't turned into a date before the user picks day/month order)
export function readTables(data: ArrayBuffer, fields: FieldSpec[], opts: { rawText?: boolean } = {}): SheetTable[] {
  const wb = XLSX.read(data, { type: "array", cellDates: !opts.rawText, raw: !!opts.rawText });
  const allAliases = new Set(fields.flatMap((f) => [norm(f.label), ...f.aliases.map(norm)]));
  const out: SheetTable[] = [];
  for (const name of wb.SheetNames) {
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: null, blankrows: false, raw: true });
    let best = -1, bestScore = 0;
    for (let r = 0; r < Math.min(aoa.length, 40); r++) {
      const score = (aoa[r] ?? []).filter((v) => allAliases.has(norm(v))).length;
      if (score > bestScore) { best = r; bestScore = score; }
    }
    if (best < 0 || bestScore < 2) continue;
    const headers = (aoa[best] ?? []).map((v) => String(v ?? "").trim());
    const rows = aoa.slice(best + 1).filter((r) => (r ?? []).some((v) => v !== null && String(v).trim() !== ""));
    out.push({ sheetName: name, headerRow: best + 1, headers, rows });
  }
  return out;
}

// field key → column index (-1 = not mapped)
export function guessMapping(headers: string[], fields: FieldSpec[]): Record<string, number> {
  const h = headers.map(norm);
  const used = new Set<number>();
  const map: Record<string, number> = {};
  for (const f of fields) {
    const names = [norm(f.label), ...f.aliases.map(norm)];
    let idx = -1;
    for (const n of names) { idx = h.findIndex((x, i) => x === n && !used.has(i)); if (idx >= 0) break; }
    if (idx < 0) for (const n of names) { idx = h.findIndex((x, i) => !used.has(i) && n.length > 3 && x.includes(n)); if (idx >= 0) break; }
    map[f.key] = idx;
    if (idx >= 0) used.add(idx);
  }
  return map;
}

export const cell = (row: unknown[], idx: number) => (idx >= 0 ? row[idx] : null);
export const cellText = (row: unknown[], idx: number) => { const v = cell(row, idx); return v === null || v === undefined ? "" : String(v).trim(); };
export const cellDate = (row: unknown[], idx: number) => toISODate(cell(row, idx));
export const cellNum = (row: unknown[], idx: number) => toNumber(cell(row, idx));

// Document numbers compared loosely: "INV-000123", "inv 123" and "123" all match.
export const docKey = (s: unknown) => {
  const t = String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const digits = t.replace(/^[A-Z]+/, "").replace(/^0+/, "");
  return digits || t;
};

// A row that is really a subtotal / grand total line
export const isTotalRow = (row: unknown[]) => row.some((v) => /^\s*(grand\s*)?total\b/i.test(String(v ?? "")));
