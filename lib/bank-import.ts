// AV Bank Reconciliation — Phase 2: reading bank statements and book (cash ledger) exports.
// Works with any column layout: headings are matched automatically and can be corrected on screen.
// Tested layout: BPI BizLink "Transaction History Report" (Date, Check Number, SBA Reference No.,
// Branch, Transaction Code, Transaction Description, Debit, Credit, Running Balance).
import * as XLSX from "xlsx";
import { cell, cellText, docKey, isTotalRow, type FieldSpec, type SheetTable } from "@/lib/table-import";
import { toNumber } from "@/lib/ar-import";

export type Side = "bank" | "book";
export type DateOrder = "MDY" | "DMY";

export const BANK_FIELDS: FieldSpec[] = [
  { key: "date", label: "Date", aliases: ["transaction date", "txn date", "posting date", "value date", "trans date"], required: true },
  { key: "reference", label: "Check Number", aliases: ["reference", "reference no", "ref no", "ref", "check no", "cheque number", "cheque no", "document number", "instrument no"] },
  { key: "reference2", label: "SBA Reference No.", aliases: ["sba reference no", "reference 2", "bank reference", "confirmation no", "transaction reference", "trace no"] },
  { key: "memo", label: "Memo", aliases: ["remarks", "additional details", "additional information", "notes", "beneficiary", "remitter", "payor"] },
  { key: "description", label: "Transaction Description", aliases: ["description", "particulars", "details", "narration"] },
  { key: "debit", label: "Debit", aliases: ["withdrawal", "withdrawals", "debit amount", "dr", "money out"] },
  { key: "credit", label: "Credit", aliases: ["deposit", "deposits", "credit amount", "cr", "money in"] },
  { key: "amount", label: "Amount", aliases: ["net amount", "transaction amount"] },
  { key: "balance", label: "Running Balance", aliases: ["balance", "ending balance", "available balance", "ledger balance"] },
];
export const BOOK_FIELDS: FieldSpec[] = [
  { key: "date", label: "Date", aliases: ["transaction date", "posting date", "trandate", "gl date", "document date"], required: true },
  { key: "reference", label: "Document Number", aliases: ["number", "doc no", "document no", "reference", "ref no", "check no", "check number", "voucher no", "or no", "cv no"] },
  { key: "reference2", label: "Reference 2", aliases: ["transaction number", "internal id", "payee check no", "deposit no", "deposit number"] },
  { key: "memo", label: "Memo", aliases: ["memo main", "line memo", "memo (main)", "remarks", "notes", "explanation"] },
  { key: "description", label: "Name", aliases: ["description", "payee", "customer", "vendor", "entity", "particulars"] },
  { key: "debit", label: "Debit", aliases: ["debit amount", "dr", "amount debit"] },
  { key: "credit", label: "Credit", aliases: ["credit amount", "cr", "amount credit"] },
  { key: "amount", label: "Amount", aliases: ["net amount", "amount foreign currency"] },
  { key: "balance", label: "Balance", aliases: ["running balance", "ending balance"] },
];

export type Line = {
  row_no: number; txn_date: string; reference: string | null; description: string | null; memo: string | null;
  debit: number; credit: number; amount: number; running_balance: number | null; dup_key: string; raw: Record<string, unknown>;
};

const pad = (n: number) => String(n).padStart(2, "0");
// Text dates: the user picks month-first (BPI, US style) or day-first.
export function parseDate(v: unknown, order: DateOrder): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date && !isNaN(v.getTime())) { const d = new Date(v.getTime() + 12 * 3600e3); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  if (typeof v === "number") {
    if (v < 20000 || v > 80000) return null;
    const p = XLSX.SSF.parse_date_code(v); return p ? `${p.y}-${pad(p.m)}-${pad(p.d)}` : null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) {
    let [mo, d] = order === "MDY" ? [+m[1], +m[2]] : [+m[2], +m[1]];
    if (mo > 12 && d <= 12) [mo, d] = [d, mo];
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return `${y}-${pad(mo)}-${pad(d)}`;
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const num = (row: unknown[], idx: number) => { if (idx < 0) return null; const n = toNumber(cell(row, idx)); return n === null ? null : Math.round(n * 100) / 100; };

// Signs, from the CASH point of view (+ money in, − money out):
//   bank statement: Credit = deposit (+), Debit = withdrawal (−)
//   books (cash in bank GL): Debit = receipt (+), Credit = disbursement (−)
// "flip" reverses this for files that use the opposite convention.
export function buildLines(t: SheetTable, map: Record<string, number>, side: Side, order: DateOrder, flip: boolean) {
  const lines: Line[] = []; const skipped: number[] = [];
  t.rows.forEach((row, i) => {
    const rowNo = t.headerRow + 1 + i;
    if (isTotalRow(row)) return;
    const date = parseDate(cell(row, map.date ?? -1), order);
    const dr = Math.abs(num(row, map.debit ?? -1) ?? 0), cr = Math.abs(num(row, map.credit ?? -1) ?? 0);
    const single = num(row, map.amount ?? -1);
    const useDC = (map.debit ?? -1) >= 0 || (map.credit ?? -1) >= 0;
    let amount = useDC ? (side === "bank" ? cr - dr : dr - cr) : single ?? 0;
    if (flip) amount = -amount;
    amount = Math.round(amount * 100) / 100;
    if (!date || amount === 0) { if (row.some((v) => v !== null && String(v).trim() !== "")) skipped.push(rowNo); return; }
    const r1 = cellText(row, map.reference ?? -1), r2 = cellText(row, map.reference2 ?? -1);
    const reference = [r1, r2].filter(Boolean).join(" / ") || null;
    const raw: Record<string, unknown> = {};
    t.headers.forEach((h, j) => { const v = row[j]; if (h && v !== null && v !== "") raw[h] = v instanceof Date ? v.toISOString().slice(0, 10) : v; });
    lines.push({
      row_no: rowNo, txn_date: date, reference, description: cellText(row, map.description ?? -1) || null, memo: cellText(row, map.memo ?? -1) || null,
      debit: useDC ? dr : (side === "bank" ? (amount < 0 ? -amount : 0) : (amount > 0 ? amount : 0)),
      credit: useDC ? cr : (side === "bank" ? (amount > 0 ? amount : 0) : (amount < 0 ? -amount : 0)),
      amount, running_balance: num(row, map.balance ?? -1), dup_key: `${date}|${amount.toFixed(2)}|${docKey(r1 || r2)}`, raw,
    });
  });
  return { lines, skipped };
}

// Statement heading details (BPI: "Account Number:", "Period Covered:", "Currency:" in the rows above the table)
export function headerInfo(data: ArrayBuffer) {
  const wb = XLSX.read(data, { type: "array" });
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, blankrows: false, raw: false });
  const info: { accountLast4?: string; period?: string; currency?: string; accountName?: string } = {};
  for (const row of aoa.slice(0, 25)) {
    const cells = (row ?? []).map((v) => (v === null ? "" : String(v).trim())).filter(Boolean);
    for (let i = 0; i < cells.length - 1; i++) {
      const k = cells[i].toLowerCase(), v = cells[i + 1];
      if (k.startsWith("account number") || k.startsWith("account no")) { const d = v.replace(/\D/g, ""); if (d.length >= 4) info.accountLast4 = d.slice(-4); }
      else if (k.startsWith("period")) info.period = v;
      else if (k.startsWith("currency")) info.currency = v;
      else if (k.startsWith("account name")) info.accountName = v;
    }
  }
  return info;
}

export async function sha256(data: ArrayBuffer) {
  const h = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
