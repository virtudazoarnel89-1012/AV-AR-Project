// Business units: Parts and Vehicles (CBU). The choice in the top bar is kept in a cookie so
// both server pages (Dashboard) and browser pages read the same value.
export type Unit = "Parts" | "Vehicle" | "All";
export const UNITS: { key: Unit; label: string; short: string }[] = [
  { key: "Parts", label: "Parts", short: "Parts" },
  { key: "Vehicle", label: "Vehicles (CBU)", short: "CBU" },
  { key: "All", label: "All units", short: "All" },
];
export const UNIT_COOKIE = "av-unit";
export const DEFAULT_UNIT: Unit = "Parts";

export const asUnit = (v: string | null | undefined): Unit => (v === "Vehicle" || v === "All" || v === "Parts" ? v : DEFAULT_UNIT);
export const unitLabel = (u: Unit | string) => UNITS.find((x) => x.key === u)?.label ?? u;
export const unitTitle = (u: Unit) => (u === "All" ? "PARTS & VEHICLES" : u === "Vehicle" ? "VEHICLES (CBU)" : "PARTS");

// Guess the unit of an imported NetSuite file from its name, sheet name or report title
export function detectUnit(...texts: (string | null | undefined)[]): "Parts" | "Vehicle" | null {
  const t = texts.filter(Boolean).join(" ").toLowerCase();
  if (/\b(vehicle|vehicles|cbu|vhcl|unit sales)\b/.test(t)) return "Vehicle";
  if (/\bparts?\b/.test(t)) return "Parts";
  return null;
}

// Supabase query filter: all units, or one unit
export function byUnit<Q extends { eq: (col: string, v: string) => Q }>(q: Q, unit: Unit, column = "business_unit"): Q {
  return unit === "All" ? q : q.eq(column, unit);
}

// Month-ends available for a unit. With "All units", Parts and Vehicles uploads of the same
// month are combined (the latest upload of each unit within that month).
export type MonthGroup = {
  key: string;            // YYYY-MM
  asOf: string;           // latest as-of date in the group
  label: string;          // "Nov 2026"
  ids: string[];          // upload ids included
  units: string[];
  net: number;
  sourceTotal: number | null;
  rows: any[];            // the ar_upload_totals rows
};
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function monthGroups(uploads: any[], unit: Unit): MonthGroup[] {
  const list = uploads.filter((u) => u.status !== "Archived" && Number(u.invoices ?? 1) > 0 && (unit === "All" || u.business_unit === unit));
  // latest upload per (month, unit)
  const pick = new Map<string, any>();
  for (const u of list) {
    const k = `${String(u.as_of_date).slice(0, 7)}|${u.business_unit}`;
    const cur = pick.get(k);
    if (!cur || String(u.as_of_date) > String(cur.as_of_date) || (u.as_of_date === cur.as_of_date && String(u.upload_date) > String(cur.upload_date))) pick.set(k, u);
  }
  const groups = new Map<string, MonthGroup>();
  for (const u of pick.values()) {
    const key = String(u.as_of_date).slice(0, 7);
    const g: MonthGroup = groups.get(key) ?? { key, asOf: u.as_of_date, label: `${MON[+key.slice(5, 7) - 1]} ${key.slice(0, 4)}`, ids: [], units: [], net: 0, sourceTotal: 0, rows: [] };
    g.ids.push(u.upload_id); g.units.push(u.business_unit); g.rows.push(u);
    g.net = Math.round((g.net + Number(u.net_balance ?? 0)) * 100) / 100;
    g.sourceTotal = g.sourceTotal === null || u.source_total === null || u.source_total === undefined ? null : Math.round((g.sourceTotal + Number(u.source_total)) * 100) / 100;
    if (String(u.as_of_date) > g.asOf) g.asOf = u.as_of_date;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.key.localeCompare(a.key));
}

// Sum ar_upload_totals rows of one month group into a single "virtual upload"
export function combineTotals(g: MonthGroup) {
  const keys = ["current_amt", "d1_30", "d31_60", "d61_90", "d91_120", "over_120", "credits", "receivable", "net_balance", "invoices", "customers_with_balance"];
  const out: any = { upload_id: g.key, as_of_date: g.asOf, reporting_month: g.label.slice(0, 3), reporting_year: +g.key.slice(0, 4) };
  for (const k of keys) out[k] = Math.round(g.rows.reduce((s, r) => s + Number(r[k] ?? 0), 0) * 100) / 100;
  return out;
}
