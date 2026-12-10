// Supabase returns at most 1,000 rows per request. Your aging file alone has 1,228 invoices,
// so lists that must be complete fetch page by page with this helper.
//
//   const rows = await fetchAll((from, to) =>
//     supabase.from("invoice_aging_current").select("*").order("id").range(from, to));
export async function fetchAll<T = any>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 1000
): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    all.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return all;
}

export const peso = (n: number | string | null | undefined, decimals = 2) => {
  if (n == null || n === "") return "—";
  const v = Number(n);
  const s = `₱${Math.abs(v).toLocaleString("en-PH", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
  return v < 0 && Math.abs(v) >= 0.5 * 10 ** -decimals ? `-${s}` : s;
};

// Accounting style for reports: negatives in brackets, e.g. (₱1,250.00)
export const pesoAcct = (n: number | string | null | undefined) => {
  const v = Number(n ?? 0);
  const s = peso(Math.abs(v));
  return v < -0.004 ? `(${s})` : s;
};

// Short form for KPI cards and charts: ₱32.34M, ₱845.2K
export const pesoShort = (n: number | string | null | undefined) => {
  const v = Number(n ?? 0);
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (a >= 1e6) return `${sign}₱${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}₱${(a / 1e3).toFixed(1)}K`;
  return `${sign}₱${a.toFixed(0)}`;
};

export const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d.length === 10 ? d + "T00:00:00" : d).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" }) : "—";

export const todayISO = () => new Date().toLocaleDateString("en-CA");
