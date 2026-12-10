// Reads NetSuite "A/R Aging Detail" exports (.xlsx, .xls or .csv) and turns them into clean rows.
// Runs in the browser; nothing is saved until you press Import.
//
// • Finds the invoice table by its headings, so title rows, a Summary sheet or side tables are fine.
// • Reads the "As of <date>" line so aging is measured as of the report date (like NetSuite's Age).
// • A workbook with one tab per month (JANUARY 2026 … NOVEMBER 2026) is read as several months.
import * as XLSX from "xlsx";

export type ParsedInvoice = {
  row: number;
  invoice_number: string;
  customer_name: string;
  customer_code: string | null;
  transaction_type: string | null;
  invoice_date: string;
  due_date: string;
  amount: number;
  balance: number;
  terms: string | null;
  remarks: string | null;
  memo: string | null;
  age_days: number | null;     // NetSuite "Age" column
  billing_name: string | null; // NetSuite "Address: Billing Addressee" = corporate name
};

export type ParseResult = {
  sheetName: string;
  headerRow: number;
  asOf: string | null;          // YYYY-MM-DD from "As of …"
  sourceTotal: number | null;   // the report's own grand "Total" row, for reconciliation
  company: CompanyInfo;         // company details found in the report heading
  mapping: Partial<Record<Field, string>>;
  invoices: ParsedInvoice[];
  skipped: { row: number; reason: string }[];
  warnings: string[];
  totals: { amount: number; balance: number; receivable: number; customers: number };
  score: number;
};

type Field =
  | "invoice_number" | "customer_name" | "customer_code" | "invoice_date" | "due_date"
  | "amount" | "balance" | "terms" | "transaction_type" | "remarks" | "memo" | "age" | "billing_name";

const SYNONYMS: Record<Field, string[]> = {
  invoice_number: ["invoice number", "invoice no", "invoice", "document number", "document no", "doc no", "doc number", "number", "ref no", "reference", "transaction number", "tran id", "si no", "si number", "invoice #"],
  customer_name: ["customer name", "customer", "name", "client", "client name", "account name", "customer job", "customer project"],
  customer_code: ["customer code", "customer id", "customer no", "customer number", "client code", "account code", "account no", "cust id", "entity id"],
  invoice_date: ["invoice date", "date", "transaction date", "document date", "doc date", "trandate", "billing date", "posting date"],
  due_date: ["due date", "duedate", "date due", "maturity date", "due"],
  amount: ["amount gross", "amount", "original amount", "invoice amount", "gross amount", "total", "total amount", "orig amount", "amount foreign currency"],
  balance: ["open balance", "amount remaining", "balance", "balance due", "amount due", "outstanding", "outstanding balance", "remaining", "open amount", "amount open", "unpaid amount", "total open balance", "open"],
  terms: ["terms", "payment terms", "credit terms"],
  transaction_type: ["transaction type", "type", "document type", "tran type"],
  remarks: ["remarks", "remark", "status remarks", "collection remarks"],
  memo: ["memo", "description", "notes"],
  age: ["age", "age days", "days", "days outstanding", "days past due", "days overdue"],
  billing_name: ["address billing addressee", "billing addressee", "addressee", "bill to", "billing name", "corporate name", "registered name", "company name"],
};

const REQUIRED: Field[] = ["invoice_number", "customer_name"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function norm(v: unknown): string {
  return String(v ?? "").toLowerCase().replace(/[#.:_()\-/]/g, " ").replace(/\s+/g, " ").trim();
}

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
  // Most specific first so "Open Balance" goes to balance and "Transaction Type" isn't taken as a date.
  const order: Field[] = ["balance", "due_date", "age", "billing_name", "transaction_type", "customer_code", "invoice_number", "invoice_date", "customer_name", "amount", "terms", "remarks", "memo"];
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
  if (v instanceof Date && !isNaN(v.getTime())) {
    // Excel dates can land a few seconds before midnight after time-zone conversion; round to the nearest day.
    return iso(new Date(v.getTime() + 12 * 3600 * 1000));
  }
  if (typeof v === "number") {
    if (v < 20000 || v > 80000) return null;
    const p = XLSX.SSF.parse_date_code(v);
    return p ? `${p.y}-${pad(p.m)}-${pad(p.d)}` : null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    const [, a, b, y] = m;
    const year = +y < 100 ? 2000 + +y : +y;
    let month = +a, day = +b;
    if (month > 12 && day <= 12) [month, day] = [day, month];
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${year}-${pad(month)}-${pad(day)}`;
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : iso(d);
}

export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  let s = String(v).trim();
  const negative = /^\(.*\)$/.test(s) || /-\s*$/.test(s) || /^-/.test(s);
  s = s.replace(/[₱$,\s()]|PHP|USD/gi, "").replace(/^-|-$/g, "");
  if (s === "") return null;
  const n = Number(s);
  if (!isFinite(n)) return null;
  return negative ? -Math.abs(n) : n;
}

function termsDays(terms: string | null): number | null {
  if (!terms) return null;
  if (/due on receipt|cod|cash/i.test(terms)) return 0;
  const m = terms.match(/(\d{1,3})/);
  return m ? +m[1] : null;
}

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return iso(new Date(y, m - 1, d + days));
}

// "CHP-CBN CHEVROLET BACOLOD" → code CHP-CBN; "HYP-HAM PC HYUNDAI …" → code "HYP-HAM PC";
// "CHP-ALA - NEW CHEVROLET ALABANG" → code CHP-ALA. Names without a code are left alone.
export function splitCustomer(raw: string): { code: string | null; name: string } {
  // "KGM - KLP KGM LAS PINAS" → "KGM-KLP KGM LAS PINAS"
  const s = raw.replace(/\s+/g, " ").trim().replace(/^([A-Za-z0-9]+) - ([A-Za-z0-9]+)\b/, "$1-$2");
  const m = s.match(/^([A-Za-z0-9]+(?:-[A-Za-z0-9]+)+|[A-Z0-9]{2,8})((?:\s+PC)?)\s+-?\s*(.+)$/);
  if (!m) return { code: null, name: s };
  return { code: (m[1] + (m[2] ? " PC" : "")).toUpperCase(), name: m[3].trim() };
}

export function brandForCode(code: string | null): string {
  if (!code) return "Other";
  if (/^(HYP|HVP|HMC)/i.test(code)) return "Hyundai";
  if (/^CHP/i.test(code)) return "Chevrolet";
  if (/^KGM/i.test(code)) return "KGM";
  return "Other";
}

const TOTAL_ROW = /^(grand\s+)?total\b|^sub\s*total|^balance forward|^report total/i;

function findAsOf(rows: unknown[][]): string | null {
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    for (const cell of rows[r] ?? []) {
      const m = String(cell ?? "").match(/as\s+of\s+([A-Za-z]+\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]+\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})/i);
      if (m) return toISODate(m[1].replace(".", ""));
    }
  }
  return null;
}

export type CompanyInfo = { company_name: string | null; address: string | null; tin: string | null; phone: string | null; contact_email: string | null };

// Company details printed above the table (NetSuite puts the company name on the first row).
// Report titles, dates and the "As of" line are ignored.
export function findCompanyInfo(rows: unknown[][], headerRow: number): CompanyInfo {
  const info: CompanyInfo = { company_name: null, address: null, tin: null, phone: null, contact_email: null };
  const texts: string[] = [];
  for (let r = 0; r < Math.min(headerRow, 10); r++) {
    for (const cell of rows[r] ?? []) {
      if (cell === null || cell === undefined || cell instanceof Date || typeof cell === "number") continue;
      const t = String(cell).replace(/\s+/g, " ").trim();
      if (t) texts.push(t);
    }
  }
  const isTitle = (t: string) =>
    /aging|a\/r |receivable|statement|summary|detail|report|as of|as at|period|page \d|printed|generated|currency|subsidiary:|^date|filters?:|^\d/i.test(t);
  for (const t of texts) {
    const tin = t.match(/\b(?:TIN|VAT\s*Reg(?:istration)?|Tax\s*(?:ID|No))[\s.:#]*(\d{3}[-\s]?\d{3}[-\s]?\d{3}(?:[-\s]?\d{3,5})?)/i)
      ?? t.match(/^(\d{3}-\d{3}-\d{3}(?:-\d{3,5})?)$/);
    if (tin && !info.tin) { info.tin = tin[1].replace(/\s/g, "-"); continue; }
    const email = t.match(/[\w.+-]+@[\w-]+\.[\w.]+/);
    if (email && !info.contact_email) info.contact_email = email[0];
    const phone = t.match(/(?:tel|phone|telephone|mobile|contact)[\s.:#no]*([+()\d][\d\s()+-]{6,})/i) ?? t.match(/^(\+?63[\d\s()-]{8,}|\(0\d{1,2}\)\s?[\d\s-]{6,}|0\d{2,3}[\s-]?\d{3}[\s-]?\d{4})$/);
    if (phone && !info.phone) info.phone = phone[1].trim();
    if (email || phone) continue;
    const looksLikeAddress = /\b(street|st\.|ave\.?|avenue|road|rd\.|blvd|brgy|barangay|city|bldg|building|tower|floor|\d+\/F|philippines|metro manila|taguig|makati|pasig|quezon|manila|cebu|davao)\b/i.test(t);
    if (info.company_name && !info.address && looksLikeAddress && !/as of|aging|statement/i.test(t)) { info.address = t; continue; }
    if (isTitle(t)) continue;
    if (!info.company_name && /[A-Za-z]{3}/.test(t) && t.length <= 120 && !looksLikeAddress) { info.company_name = t; continue; }
  }
  return info;
}

function parseSheet(name: string, rows: unknown[][], rowIdx: number, map: Partial<Record<Field, number>>, points: number): ParseResult {
  const headers = rows[rowIdx] ?? [];
  const mapping: ParseResult["mapping"] = {};
  (Object.keys(map) as Field[]).forEach((f) => (mapping[f] = String(headers[map[f]!] ?? "")));
  const asOf = findAsOf(rows);
  const company = findCompanyInfo(rows, rowIdx);

  const warnings: string[] = [];
  if (!asOf) warnings.push("No \"As of\" date found in the report heading — the reporting month you pick is used as the as-of date.");
  if (map.due_date === undefined) {
    warnings.push(map.terms !== undefined
      ? "No due date column — due dates were worked out from invoice date + terms."
      : "No due date column — invoice date is used as the due date.");
  }
  if (map.balance === undefined) warnings.push("No open-balance column — the full amount is treated as unpaid.");
  if (map.amount === undefined) warnings.push("No original amount column — amount is set equal to the open balance.");

  const cell = (r: unknown[], f: Field) => (map[f] === undefined ? null : r[map[f]!]);
  const text = (r: unknown[], f: Field) => { const v = cell(r, f); const s = v == null ? "" : String(v).trim(); return s && s !== "-" && s !== "0" ? s : null; };
  const invoices: ParsedInvoice[] = [];
  const skipped: ParseResult["skipped"] = [];
  const seen = new Set<string>();
  let lastCustomer = "";
  let sourceTotal: number | null = null;

  for (let r = rowIdx + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const excelRow = r + 1;
    const invNo = String(cell(row, "invoice_number") ?? "").trim();
    let customer = String(cell(row, "customer_name") ?? "").trim();
    const firstText = String(row.find((v) => v !== null && v !== "") ?? "");

    if (/^\s*(grand\s+)?total\s*$/i.test(firstText) && sourceTotal === null) {
      const v = toNumber(cell(row, "balance")); if (v !== null) sourceTotal = Math.round(v * 100) / 100;
    }
    if (!invNo && !customer) continue;
    if (TOTAL_ROW.test(firstText) || TOTAL_ROW.test(invNo) || TOTAL_ROW.test(customer)) continue;

    if (customer) lastCustomer = customer; else customer = lastCustomer;
    if (!invNo) continue; // customer heading row
    if (!customer) { skipped.push({ row: excelRow, reason: "no customer" }); continue; }

    const amountRaw = toNumber(cell(row, "amount"));
    const balanceRaw = toNumber(cell(row, "balance"));
    if (amountRaw === null && balanceRaw === null) { skipped.push({ row: excelRow, reason: "no amount" }); continue; }
    // The report has an Open Balance column but this row's cell is blank → nothing is open (e.g. cleared by hand).
    if (map.balance !== undefined && balanceRaw === null) { skipped.push({ row: excelRow, reason: `${invNo} has no open balance` }); continue; }
    const balance = balanceRaw ?? amountRaw!;
    const amount = amountRaw ?? balance;

    const terms = text(row, "terms");
    let invoiceDate = toISODate(cell(row, "invoice_date"));
    let dueDate = toISODate(cell(row, "due_date"));
    if (!dueDate && invoiceDate) {
      const days = termsDays(terms);
      dueDate = days !== null ? addDays(invoiceDate, days) : invoiceDate;
    }
    if (!invoiceDate) invoiceDate = dueDate;
    if (!dueDate || !invoiceDate) { skipped.push({ row: excelRow, reason: "no usable date" }); continue; }

    const { code, name } = splitCustomer(customer);
    const explicitCode = text(row, "customer_code");
    const key = `${invNo}|${(explicitCode || code || name).toLowerCase()}`;
    if (seen.has(key)) { skipped.push({ row: excelRow, reason: `duplicate of ${invNo}` }); continue; }
    seen.add(key);

    invoices.push({
      row: excelRow,
      invoice_number: invNo,
      customer_name: name,
      customer_code: explicitCode || code,
      transaction_type: text(row, "transaction_type"),
      invoice_date: invoiceDate,
      due_date: dueDate,
      amount: Math.round(amount * 100) / 100,
      balance: Math.round(balance * 100) / 100,
      terms,
      remarks: text(row, "remarks"),
      memo: text(row, "memo"),
      age_days: (() => { const a = toNumber(cell(row, "age")); return a === null ? null : Math.round(a); })(),
      billing_name: text(row, "billing_name"),
    });
  }

  if (invoices.length === 0) warnings.push("No rows were found under the header row.");
  const custKeys = new Set(invoices.map((i) => (i.customer_code || i.customer_name).toLowerCase()));

  return {
    sheetName: name,
    headerRow: rowIdx + 1,
    asOf,
    sourceTotal,
    company,
    mapping,
    invoices,
    skipped,
    warnings,
    totals: {
      amount: invoices.reduce((s, i) => s + i.amount, 0),
      balance: Math.round(invoices.reduce((s, i) => s + i.balance, 0) * 100) / 100,
      receivable: Math.round(invoices.filter((i) => i.balance > 0).reduce((s, i) => s + i.balance, 0) * 100) / 100,
      customers: custKeys.size,
    },
    score: points,
  };
}

function bestHeader(rows: unknown[][]) {
  let best: { rowIdx: number; map: Partial<Record<Field, number>>; points: number } | null = null;
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const { map, points } = mapHeaders(rows[r] ?? []);
    if (!REQUIRED.every((f) => map[f] !== undefined)) continue;
    if (map.balance === undefined && map.amount === undefined) continue;
    if (!best || points > best.points) best = { rowIdx: r, map, points };
  }
  return best;
}

// Every sheet that looks like an aging detail report, in workbook order.
export function parseWorkbookAll(data: ArrayBuffer): ParseResult[] {
  const wb = XLSX.read(data, { type: "array", cellDates: true });
  const results: ParseResult[] = [];
  for (const name of wb.SheetNames) {
    if (/summary|pivot|chart|dashboard|dash board|control|processing|calc|analysis|risk|top 5|performance/i.test(name)) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: null, blankrows: false });
    const h = bestHeader(rows);
    if (!h) continue;
    const res = parseSheet(name, rows, h.rowIdx, h.map, h.points);
    if (res.invoices.length > 0) results.push(res);
  }
  if (results.length === 0) {
    throw new Error("Couldn't find an aging table in this file. It needs columns for document number, customer, and an amount or open balance.");
  }
  return results;
}

// Single best sheet (kept for callers that only want one).
export function parseWorkbook(data: ArrayBuffer): ParseResult {
  return parseWorkbookAll(data).sort((a, b) => b.invoices.length - a.invoices.length)[0];
}

// Reporting month/year from an As-of date or a sheet name like "MARCH 2026".
export function periodOf(r: ParseResult): { month: string; year: number } | null {
  const src = r.asOf ? new Date(r.asOf + "T00:00:00") : null;
  if (src) return { month: MONTHS[src.getMonth()].replace(/^./, (c) => c.toUpperCase()), year: src.getFullYear() };
  const m = r.sheetName.toLowerCase().match(new RegExp(`(${MONTHS.join("|")})\\s*(\\d{4})`));
  return m ? { month: m[1].replace(/^./, (c) => c.toUpperCase()), year: +m[2] } : null;
}

export function makeCustomerCode(name: string): string {
  const slug = name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24);
  return `C-${slug || "CUSTOMER"}`;
}
