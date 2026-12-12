// Builds the AR briefing prompt for the local AI (llamafile).
// Pure function: no database or network access, so it can be tested on its own.
// All totals are calculated here: the small local model only writes the commentary.

export type AgingRow = {
  customer_id: string | number;
  business_unit: string | null;
  balance: number | string | null;
  days_outstanding: number | null;
  customers?: { customer_code?: string | null; name?: string | null } | null;
};

type Account = { name: string; unit: string; net: number; overdue: number; over90: number; credits: number; creditItems: number; maxDays: number; items: number };

// Top accounts listed one by one; the rest are summed into one line. Qwen spends a token per digit,
// so 20 lines keep the request small (faster on a CPU) and well inside a 4,096-token context.
export const BRIEFING_TOP_ACCOUNTS = 20;

const peso = (n: number) => {
  const s = `₱${Math.round(Math.abs(n)).toLocaleString("en-PH")}`;
  return n < 0 ? `(${s})` : s;
};
const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "0.0%");

export function buildArBriefingPrompt(rows: AgingRow[], label = "") {
  const by = new Map<string, Account>();
  for (const r of rows) {
    const key = `${r.customer_id}|${r.business_unit}`;
    const a = by.get(key) ?? {
      name: `${r.customers?.customer_code ?? ""} ${r.customers?.name ?? ""}`.trim() || `Customer ${r.customer_id}`,
      unit: r.business_unit === "Vehicle" ? "CBU" : "Parts", net: 0, overdue: 0, over90: 0, credits: 0, creditItems: 0, maxDays: 0, items: 0,
    };
    const b = Number(r.balance) || 0;
    const d = Number(r.days_outstanding) || 0;
    a.net += b; a.items++;
    if (b > 0 && d > 0) a.overdue += b;
    if (b > 0 && d > 90) a.over90 += b;
    if (b > 0) a.maxDays = Math.max(a.maxDays, d);
    if (b < 0) { a.credits += b; a.creditItems++; } // payments / credit memos not yet applied
    by.set(key, a);
  }
  const list = [...by.values()].sort((a, b) => b.net - a.net);
  const sum = (xs: Account[], k: "net" | "overdue" | "over90" | "credits" | "creditItems") => xs.reduce((s, a) => s + a[k], 0);

  const total = sum(list, "net"), overdue = sum(list, "overdue"), over90 = sum(list, "over90");
  const withCredits = list.filter((a) => a.creditItems > 0);
  const creditTotal = sum(list, "credits"), creditItems = sum(list, "creditItems");
  const netNegative = list.filter((a) => a.net < 0).length;
  const top5 = list.slice(0, 5);
  const units = ["CBU", "Parts"].map((u) => {
    const xs = list.filter((a) => a.unit === u);
    return { u, n: xs.length, net: sum(xs, "net"), over90: sum(xs, "over90") };
  }).filter((x) => x.n > 0);

  const shown = list.slice(0, BRIEFING_TOP_ACCOUNTS);
  const rest = list.slice(BRIEFING_TOP_ACCOUNTS);
  const line = (a: Account) =>
    `- ${a.name} [${a.unit}]: net ${peso(a.net)}, overdue ${peso(a.overdue)}, over 90 days ${peso(a.over90)}, oldest ${a.maxDays} days, ${a.items} items` +
    (a.creditItems ? `, unapplied credits ${peso(a.credits)}` : "");
  const lines = shown.map(line);
  if (rest.length) {
    lines.push(`- All other ${rest.length} accounts together: net ${peso(sum(rest, "net"))}, overdue ${peso(sum(rest, "overdue"))}, over 90 days ${peso(sum(rest, "over90"))}`);
  }

  // Escalation candidates are chosen here, not by the model: the largest balances over 90 days,
  // then the largest overdue balances. The model only explains them and suggests next actions.
  // Suggested action by age of the oldest open item (a common credit-and-collection ladder).
  const action = (days: number) =>
    days > 120 ? "send a demand letter and hold new orders"
      : days > 90 ? "send a final reminder and call the customer's finance head"
        : "follow up by phone and send the statement of account";
  const escalate: { a: Account; reason: string }[] = [];
  for (const a of [...list].filter((x) => x.over90 > 0).sort((x, y) => y.over90 - x.over90).slice(0, 3)) {
    escalate.push({ a, reason: `${peso(a.over90)} over 90 days (oldest ${a.maxDays} days), ${peso(a.overdue)} overdue in total; suggested action: ${action(a.maxDays)}` });
  }
  for (const a of [...list].filter((x) => x.overdue > 0).sort((x, y) => y.overdue - x.overdue)) {
    if (escalate.length >= 5) break;
    if (!escalate.some((e) => e.a === a)) escalate.push({ a, reason: `${peso(a.overdue)} overdue (oldest ${a.maxDays} days); suggested action: ${action(a.maxDays)}` });
  }

  const facts = [
    `Total net AR: ${peso(total)} across ${list.length} customer-unit accounts`,
    `Overdue: ${peso(overdue)} (${pct(overdue, total)} of net AR)`,
    `Over 90 days: ${peso(over90)} (${pct(over90, total)} of net AR)`,
    `Top 5 accounts hold ${pct(sum(top5, "net"), total)} of net AR`,
    ...units.map((x) => `${x.u}: ${x.n} accounts, net ${peso(x.net)}, over 90 days ${peso(x.over90)}`),
    ...(units.length > 1
      ? [`Unit with more over 90 days: ${[...units].sort((x, y) => y.over90 - x.over90)[0].u} (${peso([...units].sort((x, y) => y.over90 - x.over90)[0].over90)})`]
      : []),
    ...(list.some((a) => a.overdue > 0)
      ? [(() => { const a = [...list].sort((x, y) => y.overdue - x.overdue)[0]; return `Largest overdue account: ${a.name} [${a.unit}] with ${peso(a.overdue)} overdue (${pct(a.overdue, overdue)} of all overdue)`; })()]
      : []),
    creditItems
      ? `Unapplied credits (negative items: payments or credit memos not yet applied): ${creditItems} items in ${withCredits.length} accounts, ${peso(creditTotal)}` +
        (netNegative ? `; ${netNegative} accounts have a net credit balance` : "")
      : "Unapplied credits (negative items): none",
  ];

  const prompt = `You are a senior credit and collection analyst at a Philippine automotive distributor.
Accounts receivable position${label ? ` (${label})` : ""}.

Key figures (already calculated, use them as given):
${facts.map((f) => `- ${f}`).join("\n")}

Accounts to escalate this week (selected by the portal, most urgent first):
${escalate.length ? escalate.map((e) => `- ${e.a.name} [${e.a.unit}]: ${e.reason}`).join("\n") : "- None: nothing is overdue"}

Accounts by net balance, largest first:
${lines.join("\n")}

Write a concise briefing for the AR supervisor in plain English, in three parts:
Overall position: 2 sentences using the key figures.
Accounts to escalate: one bullet for each account in the escalation list above, in the same order, with its amounts and its suggested action exactly as given.
Patterns: 2-3 bullets that use only the key figures (concentration, the unit with more 90+ days, the largest overdue account, unapplied credits).
Write plain text only: start bullets with "- ", and do not use # headings or ** bold.
Copy peso amounts exactly as written above; do not calculate new totals.
Do not invent facts, dates or names that are not in the data.`;

  return { prompt, accounts: list.length, total };
}
