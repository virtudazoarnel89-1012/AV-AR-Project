// Customer Master in Excel: download every customer, edit in Excel, upload to update in bulk.
// The Customer Code column is the key. Blank cells mean "leave as is" (type CLEAR to empty a field).
import * as XLSX from "xlsx";
import { downloadWorkbook } from "@/lib/excel-export";

export const MASTER_COLUMNS = [
  { key: "customer_code", header: "Customer Code", width: 14, required: true },
  { key: "name", header: "Company / Branch Name", width: 34 },
  { key: "registered_name", header: "Corporate Name (Bill to)", width: 40 },
  { key: "status", header: "Status (Active/Inactive)", width: 12 },
  { key: "tin", header: "TIN", width: 18 },
  { key: "address", header: "Business Address", width: 50 },
  { key: "contact_person", header: "Contact Person", width: 22 },
  { key: "accounting_contact", header: "Accounting Contact", width: 22 },
  { key: "email", header: "Email (SOA recipient)", width: 28 },
  { key: "cc_emails", header: "Additional Emails (comma separated)", width: 36 },
  { key: "phone", header: "Contact Number", width: 16 },
  { key: "payment_terms", header: "Parts Credit Terms", width: 12 },
  { key: "credit_limit", header: "Parts Credit Limit", width: 14 },
  { key: "vehicle_payment_terms", header: "CBU Credit Terms", width: 12 },
  { key: "vehicle_credit_limit", header: "CBU Credit Limit", width: 14 },
  { key: "branch", header: "Area / Region", width: 16 },
  { key: "notes", header: "Remarks", width: 30 },
] as const;
type Key = (typeof MASTER_COLUMNS)[number]["key"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isMoney = (k: string) => k === "credit_limit" || k === "vehicle_credit_limit";

export function downloadMaster(customers: any[]) {
  const rows = [...customers]
    .sort((a, b) => String(a.customer_code).localeCompare(String(b.customer_code)))
    .map((c) => Object.fromEntries(MASTER_COLUMNS.map((col) => [col.key, isMoney(col.key) ? Number(c[col.key] ?? 0) : c[col.key] ?? ""])));
  downloadWorkbook(`Customer Master ${new Date().toLocaleDateString("en-CA")}.xlsx`, [{
    sheetName: "Customer Master",
    titleLines: ["Customer Master — edit and upload back on the Customers page", "Customer Code is the key. Blank cell = no change. Type CLEAR to empty a field. New codes are added as new customers."],
    columns: MASTER_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width, money: isMoney(c.key) })),
    rows,
  }]);
}

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export type MasterChange = {
  code: string; id: string | null; isNew: boolean;
  set: Partial<Record<Key, any>>; fields: string[]; errors: string[];
};

export function parseMaster(data: ArrayBuffer, existing: any[]): { changes: MasterChange[]; unchanged: number; skipped: string[] } {
  const wb = XLSX.read(data, { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const aoa = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: null, blankrows: false });
  // Find the header row: the one containing "Customer Code"
  const hIdx = aoa.findIndex((r) => (r ?? []).some((v) => norm(v) === "customer code"));
  if (hIdx < 0) throw new Error("Couldn't find a \"Customer Code\" column. Use the file from Download customer master.");
  const header = aoa[hIdx].map(norm);
  const ALIASES: Partial<Record<Key, string[]>> = {
    name: ["company branch name", "company name", "branch name", "customer name", "name"],
    registered_name: ["corporate name bill to", "corporate name", "registered name", "registered company name", "billing addressee"],
    status: ["status active inactive", "status", "account status"],
    address: ["business address", "address"], email: ["email soa recipient", "email", "email address"],
    cc_emails: ["additional emails comma separated", "additional emails", "cc", "cc emails"],
    phone: ["contact number", "phone"], payment_terms: ["parts credit terms", "credit terms", "terms"], credit_limit: ["parts credit limit", "credit limit"],
    vehicle_payment_terms: ["cbu credit terms", "vehicle credit terms"], vehicle_credit_limit: ["cbu credit limit", "vehicle credit limit"], branch: ["area region", "area", "region"], notes: ["remarks", "notes"],
  };
  const colOf = Object.fromEntries(MASTER_COLUMNS.map((c) => {
    const names = [norm(c.header), ...(ALIASES[c.key] ?? [])];
    return [c.key, header.findIndex((h) => names.includes(h))];
  })) as Record<Key, number>;

  const byCode = new Map(existing.map((c) => [String(c.customer_code).toLowerCase(), c]));
  const changes: MasterChange[] = [];
  const skipped: string[] = [];
  let unchanged = 0;
  const seen = new Set<string>();

  for (let r = hIdx + 1; r < aoa.length; r++) {
    const row = aoa[r] ?? [];
    const code = String(row[colOf.customer_code] ?? "").trim().toUpperCase();
    if (!code) continue;
    if (seen.has(code.toLowerCase())) { skipped.push(`row ${r + 1}: ${code} appears twice`); continue; }
    seen.add(code.toLowerCase());
    const cur = byCode.get(code.toLowerCase());
    const set: Partial<Record<Key, any>> = {};
    const errors: string[] = [];

    for (const col of MASTER_COLUMNS) {
      if (col.key === "customer_code") continue;
      const idx = colOf[col.key];
      if (idx === undefined || idx < 0) continue;
      const raw = row[idx];
      if (raw === null || raw === undefined || String(raw).trim() === "") continue; // blank = no change
      let v: any = String(raw).trim();
      if (v.toUpperCase() === "CLEAR") v = null;
      else if (col.key === "status") {
        v = /^inact/i.test(v) ? "Inactive" : /^act/i.test(v) ? "Active" : (errors.push(`status "${raw}" must be Active or Inactive`), undefined);
      } else if (isMoney(col.key)) {
        const n = Number(String(raw).replace(/[₱,\s]/g, ""));
        v = isFinite(n) && n >= 0 ? n : (errors.push(`credit limit "${raw}" isn't a number`), undefined);
      } else if (col.key === "email") {
        if (!EMAIL_RE.test(v)) { errors.push(`email "${v}" looks wrong`); v = undefined; }
      } else if (col.key === "cc_emails") {
        const list = v.split(/[,;\s]+/).filter(Boolean);
        const bad = list.find((e: string) => !EMAIL_RE.test(e));
        if (bad) { errors.push(`additional email "${bad}" looks wrong`); v = undefined; } else v = list.join(", ");
      }
      if (v === undefined) continue;
      const before = cur ? (isMoney(col.key) ? Number(cur[col.key] ?? 0) : cur[col.key] ?? null) : null;
      if (cur && (before === v || (before ?? "") === (v ?? ""))) continue;
      set[col.key] = v;
    }

    if (!cur) {
      if (!set.name) { skipped.push(`row ${r + 1}: new code ${code} needs a Company / Branch Name`); continue; }
      changes.push({ code, id: null, isNew: true, set: { customer_code: code, status: "Active", ...set }, fields: Object.keys(set), errors });
    } else if (Object.keys(set).length || errors.length) {
      changes.push({ code, id: cur.id, isNew: false, set, fields: Object.keys(set), errors });
    } else unchanged++;
  }
  return { changes, unchanged, skipped };
}

export const FIELD_LABEL: Record<string, string> = Object.fromEntries(MASTER_COLUMNS.map((c) => [c.key, c.header.replace(/ \(.*\)$/, "")]));
