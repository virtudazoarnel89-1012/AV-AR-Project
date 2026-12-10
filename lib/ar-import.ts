// Reads an AR aging / open-invoice export (.xlsx, .xls or .csv — e.g. NetSuite "A/R Aging Detail")
// and turns it into clean invoice rows. Runs in the browser; nothing is sent anywhere until you import.
//
// It finds the right sheet and header row by itself, so extra title rows, logos or a
// "Summary" sheet at the front of the file are fine.
import * as XLSX from "xlsx";

export type ParsedInvoice = {
  row: number;            // row number in the Excel sheet (for error messages)
  invoice_number: string;
  customer_name: string;
  customer_code: string | null;
  invoice_date: string;   // YYYY-MM-DD
  due_date: string;       // YYYY-MM-DD
  amount: number;
  balance: number;
  terms: string | null;
};

export type ParseResult = {
  sheetName: string;
  headerRow: number;
  mapping: Partial<Record<Field, string>>; // field → the column heading we used
  invoices: ParsedInvoice[];
  skipped: { row: number; reason: string }[];
  warnings: string[];
  totals: { amount: number; balance: number; customers: number };
};

type Field =
  | "invoice_number" | "customer_name" | "customer_code" | "invoice_date"
  | "due_date" | "amount" | "balance" | "terms";

// Column headings we recognise for each field (compared lower-case, without punctuation).
const SYNONYMS: Record<Field, string[]> = {
  invoice_number: ["invoice number", "invoice no", "invoice", "document number", "document no", "doc no", "doc number", "number", "ref no", "reference", "transaction number", "tran id", "si no", "si number", "invoice #"],
  customer_name: ["customer name", "customer", "name", "client", "client name", "account name", "customer job", "company name", "bill to"],
  customer_code: ["customer code", "customer id", "customer no", "customer number", "client code", "account code", "account no", "cust id", "entity id"],
  invoice_date: ["invoice date", "date", "transaction date", "document date", "doc date", "trandate", "billing date", "posting date"],
  due_date: ["due date", "duedate", "date due", "maturity date", "due"],
  amount: ["amount", "original amount", "invoice amount", "amount gross", "gross amount", "total", "total amount", "orig amount", "amount foreign currency"],
  balance: ["amount remaining", "open balance", "balance", "balance due", "amount due", "outstanding", "outstanding balance", "remaining", "open amount", "amount open", "unpaid amount", "total open balance", "open"],
  terms: ["terms", "payment terms", "credit terms"],
};

const REQUIRED: Field[] = ["invoice_number", "customer_name"];

function norm(v: unknown): string {
  return String(v ?? "").toLowerCase().replace(/[#.:_()\-/]/g, " ").replace(/\s+/g, " ").trim();
}

// How well a heading matches a field: 3 = exact synonym, 2 = starts with one, 1 = contains one, 0 = no.
function score(heading: string, field: Field): number {
  const h = norm(heading);
  if (!h) return 0;
  let best = 0;
  for (const s of SYNONYMS[field]) {
    const n = norm(s);
    if (h === n) return 3;
    if (h.startsWith(n + " ") || h.endsWith(" " + n)) best = Math.max(best, 2);
    else if (n.length > 4 && h.includes(n)) best = Math.max(best, 1);
  }
  return best;
}

function mapHeaders(headers: unknown[]): { map: Partial<Record<Field, number>>; points: number } {
  const map: Partial<Record<Field, number>> = {};
  const used = new Set<number>();
  let points = 0;
  // Assign the most specific fields first so "Amount Remaining" goes to balance, not amount.
  const order: Field[] = ["balance", "due_date", "customer_code", "invoice_number", "invoice_date", "customer_name", "amount", "terms"];
  for (const f of order) {
    let bestCol = -1, bestScore = 0;
    headers.forEach((h, i) => {
      if (used.has(i)) return;
      const s = score(String(h ?? ""), f);
      if (s > bestScore) { bestScore = s; bestCol = i; }
    });
    if (bestCol >= 0) { map[f] = bestCol; used.add(bestCol); points += bestScore; }
  }
  return { map, points };
}

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function toISODate(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date && !isNaN(v.getTime())) return iso(v);
  if (typeof v === "number") {
    if (v < 20000 || v > 80000) return null; // not a plausible Excel date serial (1954–2119)
    const p = XLSX.SSF.parse_date_code(v);
    return p ? `${p.y}-${pad(p.m)}-${pad(p.d)}` : null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);           // 2026-07-26
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);            // 7/26/2026 (US, as NetSuite PH exports)
  if (m) {
    let [, a, b, y] = m;
    let year = +y < 100 ? 2000 + +y : +y;
    let month = +a, day = +b;
    if (month > 12 && day <= 12) [month, day] = [day, month];        // 26/07/2026 → day-first
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${year}-${pad(month)}-${pad(day)}`;
  }
  const d = new Date(s);                                             // "Jul 26, 2026", "26-Jul-2026"
  return isNaN(d.getTime()) ? null : iso(d);
}

export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  let s = String(v).trim();
  const negative = /^\(.*\)$/.test(s) || /-\s*$/.test(s);
  s = s.replace(/[₱$,\s()]|PHP|USD/gi, "").replace(/-$/, "");
  if (s === "" || s === "-") return null;
  const n = Number(s);
  if (!isFinite(n)) return null;
  return negative ? -Math.abs(n) : n;
}

function termsDays(terms: string | null): number | null {
  if (!terms) return null;
  const m = terms.match(/(\d{1,3})/);
  if (/due on receipt|cod|cash/i.test(terms)) return 0;
  return m ? +m[1] : null;
}

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return iso(new Date(y, m - 1, d + days));
}

const TOTAL_ROW = /^(grand\s+)?total|^sub\s*total|^balance forward|^report total/i;

export function parseWorkbook(data: ArrayBuffer, fileName = ""): ParseResult {
  const wb = XLSX.read(data, { type: "array", cellDates: true, raw: fileName.toLowerCase().endsWith(".csv") ? false : undefined });

  // 1. Pick the sheet + header row with the best column match (prefer detail sheets).
  let best: { sheet: string; rowIdx: number; map: Partial<Record<Field, number>>; points: number; rows: unknown[][] } | null = null;
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: null, blankrows: false });
    const bonus = /detail|invoice|open/i.test(name) ? 1 : /summary|pivot|chart|dashboard/i.test(name) ? -2 : 0;
    for (let r = 0; r < Math.min(rows.length, 30); r++) {
      const { map, points } = mapHeaders(rows[r] ?? []);
      if (!REQUIRED.every((f) => map[f] !== undefined)) continue;
      if (map.balance === undefined && map.amount === undefined) continue;
      const total = points + bonus;
      if (!best || total > best.points) best = { sheet: name, rowIdx: r, map, points: total, rows };
    }
  }

  if (!best) {
    throw new Error(
      "Couldn't find the invoice table in this file. It needs columns for invoice/document number, customer, and an amount or open balance."
    );
  }

  const { rows, map, rowIdx, sheet } = best;
  const headers = rows[rowIdx] ?? [];
  const mapping: ParseResult["mapping"] = {};
  (Object.keys(map) as Field[]).forEach((f) => (mapping[f] = String(headers[map[f]!] ?? "")));

  const warnings: string[] = [];
  if (map.due_date === undefined) {
    warnings.push(map.terms !== undefined
      ? "No due date column — due dates were worked out from invoice date + terms."
      : "No due date column — invoice date is used as the due date, so aging may look older than it is.");
  }
  if (map.balance === undefined) warnings.push("No open-balance column — the full invoice amount is treated as unpaid.");
  if (map.amount === undefined) warnings.push("No original amount column — amount is set equal to the open balance.");
  if (map.invoice_date === undefined) warnings.push("No invoice date column — the due date is used as the invoice date.");

  // 2. Read the data rows.
  const cell = (r: unknown[], f: Field) => (map[f] === undefined ? null : r[map[f]!]);
  const invoices: ParsedInvoice[] = [];
  const skipped: ParseResult["skipped"] = [];
  const seen = new Set<string>();
  let lastCustomer = ""; // NetSuite groups rows under a customer heading; carry it down

  for (let r = rowIdx + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const excelRow = r + 1;
    const invNo = String(cell(row, "invoice_number") ?? "").trim();
    let customer = String(cell(row, "customer_name") ?? "").trim();
    const firstText = String(row.find((v) => v !== null && v !== "") ?? "");

    if (!invNo && !customer) continue;                                   // blank row
    if (TOTAL_ROW.test(firstText) || TOTAL_ROW.test(invNo) || TOTAL_ROW.test(customer)) continue;

    if (customer) lastCustomer = customer; else customer = lastCustomer;
    if (!invNo) continue;                                                // customer group heading row
    if (!customer) { skipped.push({ row: excelRow, reason: "no customer" }); continue; }

    const amountRaw = toNumber(cell(row, "amount"));
    const balanceRaw = toNumber(cell(row, "balance"));
    if (amountRaw === null && balanceRaw === null) { skipped.push({ row: excelRow, reason: "no amount" }); continue; }
    const balance = balanceRaw ?? amountRaw!;
    const amount = amountRaw ?? balance;

    const terms = cell(row, "terms") ? String(cell(row, "terms")).trim() : null;
    let invoiceDate = toISODate(cell(row, "invoice_date"));
    let dueDate = toISODate(cell(row, "due_date"));
    if (!dueDate && invoiceDate) {
      const days = termsDays(terms);
      dueDate = days !== null ? addDays(invoiceDate, days) : invoiceDate;
    }
    if (!invoiceDate) invoiceDate = dueDate;
    if (!dueDate || !invoiceDate) { skipped.push({ row: excelRow, reason: "no usable date" }); continue; }

    const key = `${invNo}|${customer.toLowerCase()}`;
    if (seen.has(key)) { skipped.push({ row: excelRow, reason: `duplicate of invoice ${invNo}` }); continue; }
    seen.add(key);

    const code = cell(row, "customer_code");
    invoices.push({
      row: excelRow,
      invoice_number: invNo,
      customer_name: customer,
      customer_code: code ? String(code).trim() : null,
      invoice_date: invoiceDate,
      due_date: dueDate,
      amount: Math.round(amount * 100) / 100,
      balance: Math.round(balance * 100) / 100,
      terms,
    });
  }

  if (invoices.length === 0) warnings.push("No invoice rows were found under the header row.");

  return {
    sheetName: sheet,
    headerRow: rowIdx + 1,
    mapping,
    invoices,
    skipped,
    warnings,
    totals: {
      amount: invoices.reduce((s, i) => s + i.amount, 0),
      balance: invoices.reduce((s, i) => s + i.balance, 0),
      customers: new Set(invoices.map((i) => i.customer_name.toLowerCase())).size,
    },
  };
}

// Customer code for customers that don't have one in the file: "C-ACME-CORP".
export function makeCustomerCode(name: string): string {
  const slug = name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24);
  return `C-${slug || "CUSTOMER"}`;
}
