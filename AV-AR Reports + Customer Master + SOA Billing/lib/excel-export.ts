// Download formatted Excel files: title lines, header row, numbers kept as numbers, one sheet per section.
import * as XLSX from "xlsx";

export type Col = { header: string; key: string; money?: boolean; pct?: boolean; width?: number };

type Sheet = {
  sheetName: string;
  titleLines: string[];
  columns: Col[];
  rows: Record<string, any>[];
};

function buildSheet(s: Sheet) {
  const aoa: any[][] = [...s.titleLines.map((t) => [t]), [], s.columns.map((c) => c.header)];
  for (const r of s.rows) aoa.push(s.columns.map((c) => (r[c.key] === undefined ? null : r[c.key])));
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const first = s.titleLines.length + 2;
  s.columns.forEach((c, ci) => {
    if (!c.money && !c.pct) return;
    for (let ri = first; ri < aoa.length; ri++) {
      const ref = XLSX.utils.encode_cell({ r: ri, c: ci });
      if (ws[ref] && typeof ws[ref].v === "number") ws[ref].z = c.pct ? "0.0%" : "#,##0.00;(#,##0.00);-";
    }
  });
  ws["!cols"] = s.columns.map((c) => ({ wch: c.width ?? (c.money ? 16 : 14) }));
  return ws;
}

export function downloadWorkbook(fileName: string, sheets: Sheet[]) {
  const wb = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const s of sheets) {
    let name = s.sheetName.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet";
    for (let i = 2; used.has(name); i++) name = `${s.sheetName.slice(0, 28)} ${i}`;
    used.add(name);
    XLSX.utils.book_append_sheet(wb, buildSheet(s), name);
  }
  XLSX.writeFile(wb, fileName);
}

// Single-sheet shortcut (kept for existing callers)
export function downloadExcel(opts: Sheet & { fileName: string }) {
  downloadWorkbook(opts.fileName, [opts]);
}
