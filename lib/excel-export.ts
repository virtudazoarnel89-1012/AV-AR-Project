// Small helper to download a formatted Excel sheet: title lines, header row, numbers kept as numbers.
import * as XLSX from "xlsx";

export type Col = { header: string; key: string; money?: boolean; width?: number };

export function downloadExcel(opts: {
  fileName: string;
  sheetName: string;
  titleLines: string[];
  columns: Col[];
  rows: Record<string, any>[];   // a row with _bold: true is a subtotal/total line
}) {
  const aoa: any[][] = [...opts.titleLines.map((t) => [t]), [], opts.columns.map((c) => c.header)];
  for (const r of opts.rows) aoa.push(opts.columns.map((c) => (r[c.key] === undefined ? null : r[c.key])));
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const first = opts.titleLines.length + 2; // 0-based index of first data row
  opts.columns.forEach((c, ci) => {
    if (!c.money) return;
    for (let ri = first; ri < aoa.length; ri++) {
      const ref = XLSX.utils.encode_cell({ r: ri, c: ci });
      if (ws[ref] && typeof ws[ref].v === "number") ws[ref].z = "#,##0.00;(#,##0.00);-";
    }
  });
  ws["!cols"] = opts.columns.map((c) => ({ wch: c.width ?? (c.money ? 16 : 14) }));
  ws["!freeze"] = { xSplit: 0, ySplit: first } as any;
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, opts.sheetName.slice(0, 31));
  XLSX.writeFile(wb, opts.fileName);
}
