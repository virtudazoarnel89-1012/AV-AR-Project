// The figures on the Accounts Receivable Dashboard — same rules as the DASHBOARD PARTS / Processing sheets:
//  • Buckets by Age: Current (<= 0), 1-30, 31-60, 61-90, 90+ — positive open balances only (gross).
//  • Gross Overdue = 1-30 + 31-60 + 61-90 + 90+ (current excluded).
//  • Unapplied credits = negative open balances, by type: Payments, Credit Memos, Journals.
//  • Net Outstanding = all positive balances − unapplied credits.
//  • Customer groups: HYP = codes starting HYP/HVP, CHP = codes starting CHP, Others = everything else.
//  • Customers w/ balance = customers whose net balance is above zero.
export type DashRow = {
  balance: number; days: number; type: string | null; remarks: string | null; memo: string | null;
  customer_id: string | null; code: string; name: string;
};
export type MonthPoint = { upload_id: string; label: string; as_of_date: string; net: number };

export const BUCKETS5 = ["Current", "1-30", "31-60", "61-90", "90+"] as const;
export const GROUPS = ["HYP", "CHP", "Others"] as const;

const bucketOf = (d: number) => (d <= 0 ? "Current" : d <= 30 ? "1-30" : d <= 60 ? "31-60" : d <= 90 ? "61-90" : "90+");
const groupOf = (code: string) => (/^(HYP|HVP)/i.test(code) ? "HYP" : /^CHP/i.test(code) ? "CHP" : "Others");
const creditType = (t: string | null) =>
  /payment/i.test(t ?? "") ? "Payments" : /credit/i.test(t ?? "") ? "Credit Memos" : /journal/i.test(t ?? "") ? "Journals" : "Other credits";
const r2 = (n: number) => Math.round(n * 100) / 100;
const M = (n: number) => `₱${(n / 1e6).toFixed(2)}M`;
const pct = (n: number) => `${Math.round(n * 100)}%`;

export function buildDashboard(rows: DashRow[], opts: { asOf: string; sourceLabel: string; sourceTotal: number | null; months: MonthPoint[]; selectedUploadId: string }) {
  const gross: Record<string, number> = Object.fromEntries(BUCKETS5.map((b) => [b, 0]));
  const byGroup: Record<string, Record<string, number>> = Object.fromEntries(BUCKETS5.map((b) => [b, Object.fromEntries(GROUPS.map((g) => [g, 0]))]));
  const credits: Record<string, number> = { Payments: 0, "Credit Memos": 0, Journals: 0, "Other credits": 0 };
  const cust = new Map<string, { code: string; name: string; net: number; overdue: number }>();
  const remarks = new Map<string, number>();

  for (const r of rows) {
    const b = Number(r.balance);
    const key = r.customer_id ?? r.code ?? r.name;
    const c = cust.get(key) ?? { code: r.code, name: r.name, net: 0, overdue: 0 };
    c.net += b;
    if (b > 0) {
      const bucket = bucketOf(r.days);
      gross[bucket] += b;
      byGroup[bucket][groupOf(r.code)] += b;
      if (bucket !== "Current") c.overdue += b;
    } else if (b < 0) {
      credits[creditType(r.type)] += -b;
    }
    cust.set(key, c);
    const label = (r.remarks || r.memo || "(no remarks)").trim();
    remarks.set(label, (remarks.get(label) ?? 0) + b);
  }

  const grossOverdue = gross["1-30"] + gross["31-60"] + gross["61-90"] + gross["90+"];
  const grossAll = grossOverdue + gross["Current"];
  const unapplied = credits.Payments + credits["Credit Memos"] + credits.Journals + credits["Other credits"];
  const net = r2(grossAll - unapplied);
  const customers = [...cust.values()].map((c) => ({ ...c, net: r2(c.net), overdue: r2(c.overdue), label: `${c.code} ${c.name}`.trim() }));
  const withBalance = customers.filter((c) => c.net > 0.005).length;
  const top10 = [...customers].sort((a, b) => b.net - a.net).slice(0, 10);
  const top5 = top10.slice(0, 5);
  const top5Share = net ? top5.reduce((s, c) => s + c.net, 0) / net : 0;
  const share90 = grossOverdue ? gross["90+"] / grossOverdue : 0;
  const remarkRows = [...remarks.entries()].map(([label, amount]) => ({ label, amount: r2(amount) })).sort((a, b) => b.amount - a.amount);
  const top6 = remarkRows.slice(0, 6);
  const top6Share = net ? top6.reduce((s, r) => s + r.amount, 0) / net : 0;

  // Monthly trend for the selected month's year, and MoM vs the previous month-end
  const year = opts.asOf.slice(0, 4);
  const months = opts.months.filter((m) => m.as_of_date.startsWith(year)).sort((a, b) => a.as_of_date.localeCompare(b.as_of_date));
  const idx = months.findIndex((m) => m.upload_id === opts.selectedUploadId);
  const prev = idx > 0 ? months[idx - 1] : null;
  const mom = prev && prev.net ? (net - prev.net) / prev.net : null;

  const diff = opts.sourceTotal === null ? null : r2(net - opts.sourceTotal);
  const largest = top10[0];
  const topRemark = remarkRows[0];
  const asOfText = new Date(opts.asOf + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

  const observations = [
    { tag: "NET AR", text: `Net outstanding of ${M(net)}${mom === null ? "" : `, ${mom >= 0 ? "+" : ""}${(mom * 100).toFixed(1)}% vs prior month`} across ${withBalance} customers with a balance` },
    { tag: "OVERDUE RISK", text: `${pct(share90)} of gross overdue (${M(gross["90+"])} of ${M(grossOverdue)}) is aged 90+ days${share90 >= 0.5 ? " - prioritise collection follow-up" : ""}` },
    { tag: "CONCENTRATION", text: largest ? `Top 5 customers hold ${pct(top5Share)} of net; ${largest.label} is the largest at ${M(largest.net)}` : "No customer balances" },
    { tag: "UNAPPLIED CREDITS", text: `${M(unapplied)} awaiting application: payments ${M(credits.Payments)}, credit memos ${M(credits["Credit Memos"])}, journals ${M(credits.Journals)}${credits["Other credits"] ? `, other ${M(credits["Other credits"])}` : ""}` },
    { tag: "COLLECTION STATUS", text: topRemark ? `Largest status: ${topRemark.label} at ${M(topRemark.amount)} (${net ? Math.round((topRemark.amount / net) * 100) : 0}% of net)` : "No remarks recorded" },
    { tag: "DATA CHECK", text: diff === null ? `Source ${opts.sourceLabel}: imported ${rows.length.toLocaleString()} open items (report total not captured)` : `Source ${opts.sourceLabel}: ${Math.abs(diff) < 0.005 ? "RECONCILED" : "DIFFERENCE"} (difference ₱${Math.abs(diff).toLocaleString("en-PH", { minimumFractionDigits: 2 })})`, ok: diff !== null && Math.abs(diff) < 0.005 },
  ];

  return {
    asOfText, net, grossOverdue: r2(grossOverdue), gross90: r2(gross["90+"]), share90, withBalance, top5Share,
    agingByGroup: BUCKETS5.map((b) => ({ bucket: b, ...Object.fromEntries(GROUPS.map((g) => [g, r2(byGroup[b][g])])) })),
    agingMix: BUCKETS5.map((b) => ({ bucket: b, value: r2(gross[b]) })).filter((x) => x.value > 0),
    credits: [{ type: "Payments", value: r2(credits.Payments) }, { type: "Credit Memos", value: r2(credits["Credit Memos"]) }, { type: "Journals", value: r2(credits.Journals) },
      ...(credits["Other credits"] ? [{ type: "Other", value: r2(credits["Other credits"]) }] : [])],
    unapplied: r2(unapplied),
    top10, top5, top6, top6Share,
    trend: months.map((m) => ({ ...m, selected: m.upload_id === opts.selectedUploadId })), mom,
    observations,
  };
}
export type DashboardModel = ReturnType<typeof buildDashboard>;
