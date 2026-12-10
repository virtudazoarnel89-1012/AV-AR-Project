// Report builders. Each takes plain rows from the database and returns sections of lines
// (with customer subtotals and a grand total) that the Reports page renders, prints and exports.
import type { Col } from "@/lib/excel-export";

export type Line = Record<string, any> & { _header?: boolean; _bold?: boolean; _grand?: boolean; _href?: string };
export type Section = { title?: string; note?: string; columns: (Col & { date?: boolean; num?: boolean; wrap?: boolean })[]; lines: Line[] };
export type ReportOut = { subtitle: string; sections: Section[] };

// ---------- input row types ----------
export type AgingRow = {
  id: string; customer_id: string | null; code: string; name: string; brand: string;
  transaction_type: string | null; invoice_date: string; invoice_number: string; due_date: string;
  days: number; amount: number; balance: number; remarks: string | null; memo: string | null;
};
export type UploadTotal = {
  upload_id: string; reporting_month: string; reporting_year: number; as_of_date: string;
  current_amt: number; d1_30: number; d31_60: number; d61_90: number; d91_120: number; over_120: number;
  credits: number; receivable: number; net_balance: number; customers_with_balance: number;
};
export type PeriodRow = { upload_id: string; customer_id: string; net_balance: number };
export type CollectionRow = {
  id: string; customer_id: string | null; customer: string; code: string; invoice: string | null; collector: string;
  status: string; follow_up_date: string | null; created_at: string; promise_to_pay: string | null;
  promised_amount: number | null; amount_paid: number | null; actual_payment_date: string | null; payment_reference: string | null;
};
export type SoaRow = {
  created_at: string; customer: string; code: string; as_of_date: string; net_balance: number;
  action: string; email_to: string | null; template: string | null; by: string;
};

const n = (v: any) => Number(v ?? 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
const sum = (rows: any[], k: string) => r2(rows.reduce((s, r) => s + n(r[k]), 0));
const href = (cid: string | null) => (cid ? `/dashboard/customers/${cid}` : undefined);
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (iso: string) => `${MONTH[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const bucket6 = (d: number) => (d <= 0 ? "current_amt" : d <= 30 ? "d1_30" : d <= 60 ? "d31_60" : d <= 90 ? "d61_90" : d <= 120 ? "d91_120" : "over_120");

function byCustomer<T extends { code: string; name: string; customer_id: string | null }>(rows: T[]) {
  const m = new Map<string, T[]>();
  for (const r of rows) { const k = r.customer_id ?? r.code ?? r.name; m.set(k, [...(m.get(k) ?? []), r]); }
  return [...m.values()].sort((a, b) => (a[0].code || a[0].name).localeCompare(b[0].code || b[0].name));
}

const AGE_COLS: Section["columns"] = [
  { header: "Current", key: "current_amt", money: true }, { header: "1–30", key: "d1_30", money: true },
  { header: "31–60", key: "d31_60", money: true }, { header: "61–90", key: "d61_90", money: true },
  { header: "91–120", key: "d91_120", money: true }, { header: "Over 120", key: "over_120", money: true },
  { header: "Credits", key: "credits", money: true }, { header: "Net Balance", key: "net", money: true },
];
const AGE_KEYS = AGE_COLS.map((c) => c.key);

// ================= 1. AR Aging Summary =================
export function agingSummary(rows: AgingRow[], opts: { byBrand: boolean; hideZero: boolean }): ReportOut {
  const custs = byCustomer(rows).map((items) => {
    const o: Line = { code: items[0].code, name: items[0].name, brand: items[0].brand, _href: href(items[0].customer_id) };
    AGE_KEYS.forEach((k) => (o[k] = 0));
    for (const i of items) { if (i.balance > 0) o[bucket6(i.days)] += i.balance; else o.credits += i.balance; o.net += i.balance; }
    AGE_KEYS.forEach((k) => (o[k] = r2(o[k])));
    return o;
  }).filter((c) => !opts.hideZero || Math.abs(c.net) >= 0.005 || AGE_KEYS.some((k) => k !== "net" && c[k] !== 0));
  const total = (list: Line[], label: string, extra: Partial<Line> = {}): Line => ({ code: "", name: label, ...Object.fromEntries(AGE_KEYS.map((k) => [k, sum(list, k)])), ...extra });
  const lines: Line[] = [];
  if (opts.byBrand) {
    for (const b of [...new Set(custs.map((c) => c.brand))].sort()) {
      const g = custs.filter((c) => c.brand === b);
      lines.push({ _header: true, code: b }, ...g, total(g, `Total ${b}`, { _bold: true }));
    }
  } else lines.push(...custs);
  lines.push(total(custs, `GRAND TOTAL (${custs.length} customers)`, { _grand: true }));
  return {
    subtitle: "One line per customer, grand total at the bottom",
    sections: [{ columns: [{ header: "Code", key: "code", width: 14 }, { header: "Customer", key: "name", width: 40 }, ...AGE_COLS], lines }],
  };
}

// ================= 2. AR Aging Detail =================
export function agingDetail(rows: AgingRow[]): ReportOut {
  const lines: Line[] = [];
  for (const items of byCustomer(rows)) {
    const c = items[0];
    lines.push({ _header: true, type: `${c.code} ${c.name}`.trim(), _href: href(c.customer_id) });
    for (const i of [...items].sort((a, b) => a.invoice_date.localeCompare(b.invoice_date))) {
      lines.push({ type: i.transaction_type ?? "—", date: i.invoice_date, doc: i.invoice_number, due: i.due_date, age: i.days, amount: i.amount, balance: i.balance, remarks: [i.remarks, i.memo].filter(Boolean).join(" · ") });
    }
    lines.push({ _bold: true, type: `Total - ${c.code} ${c.name}`.trim(), balance: sum(items, "balance") });
  }
  lines.push({ _grand: true, type: `GRAND TOTAL (${rows.length.toLocaleString()} open items)`, balance: sum(rows, "balance") });
  return {
    subtitle: "Every open item, subtotal per customer",
    sections: [{
      columns: [
        { header: "Transaction Type", key: "type", width: 34 }, { header: "Date", key: "date", date: true, width: 12 },
        { header: "Document No.", key: "doc", width: 18 }, { header: "Due Date", key: "due", date: true, width: 12 },
        { header: "Age", key: "age", num: true, width: 7 }, { header: "Amount (Gross)", key: "amount", money: true },
        { header: "Open Balance", key: "balance", money: true }, { header: "Remarks / Memo", key: "remarks", width: 40, wrap: true },
      ], lines,
    }],
  };
}

// ================= 3. Monthly AR Schedule (customer × month) =================
export function monthlySchedule(months: UploadTotal[], periods: PeriodRow[], customers: Record<string, { code: string; name: string }>, hideZero: boolean): ReportOut {
  const ms = [...months].sort((a, b) => a.as_of_date.localeCompare(b.as_of_date));
  const ids = new Set(ms.map((m) => m.upload_id));
  const map = new Map<string, Record<string, number>>();
  for (const p of periods) {
    if (!ids.has(p.upload_id)) continue;
    const row = map.get(p.customer_id) ?? {};
    row[p.upload_id] = n(p.net_balance);
    map.set(p.customer_id, row);
  }
  const lines: Line[] = [...map.entries()]
    .map(([cid, vals]) => ({ code: customers[cid]?.code ?? "", name: customers[cid]?.name ?? "(no customer)", _href: href(cid), ...vals }))
    .filter((r: any) => !hideZero || ms.some((m) => Math.abs(n(r[m.upload_id])) >= 0.005))
    .sort((a, b) => a.code.localeCompare(b.code));
  lines.push({ _grand: true, code: "", name: "GRAND TOTAL", ...Object.fromEntries(ms.map((m) => [m.upload_id, sum(lines, m.upload_id)])) });
  return {
    subtitle: `Net open balance per customer per month-end · ${ms.length} months`,
    sections: [{ columns: [{ header: "Code", key: "code", width: 14 }, { header: "Customer", key: "name", width: 40 }, ...ms.map((m) => ({ header: monthLabel(m.as_of_date), key: m.upload_id, money: true }))], lines }],
  };
}

// ================= 4. Customer Outstanding Balance =================
export function customerOutstanding(rows: AgingRow[]): ReportOut {
  const custs = byCustomer(rows).map((items) => {
    const c = items[0];
    const pos = items.filter((i) => i.balance > 0);
    return {
      code: c.code, name: c.name, brand: c.brand, _href: href(c.customer_id),
      items: items.length, receivable: sum(pos, "balance"),
      overdue: sum(pos.filter((i) => i.days > 0), "balance"), over90: sum(pos.filter((i) => i.days > 90), "balance"),
      credits: sum(items.filter((i) => i.balance < 0), "balance"), net: sum(items, "balance"),
      oldest: pos.length ? Math.max(...pos.map((i) => i.days)) : 0,
    } as Line;
  }).filter((c) => Math.abs(c.net) >= 0.005 || c.receivable > 0).sort((a, b) => b.net - a.net);
  const totalNet = sum(custs, "net");
  custs.forEach((c, i) => { c.rank = i + 1; c.share = totalNet ? c.net / totalNet : 0; });
  const lines: Line[] = [...custs, {
    _grand: true, rank: "", code: "", name: `GRAND TOTAL (${custs.length} customers)`, items: sum(custs, "items"),
    receivable: sum(custs, "receivable"), overdue: sum(custs, "overdue"), over90: sum(custs, "over90"),
    credits: sum(custs, "credits"), net: totalNet, share: 1,
  }];
  return {
    subtitle: "Customers ranked by net outstanding balance",
    sections: [{ columns: [
      { header: "#", key: "rank", num: true, width: 5 }, { header: "Code", key: "code", width: 14 }, { header: "Customer", key: "name", width: 38 },
      { header: "Items", key: "items", num: true, width: 7 }, { header: "Receivable", key: "receivable", money: true },
      { header: "Overdue", key: "overdue", money: true }, { header: "Over 90", key: "over90", money: true },
      { header: "Credits", key: "credits", money: true }, { header: "Net Balance", key: "net", money: true },
      { header: "% of Total", key: "share", pct: true, width: 10 }, { header: "Oldest (days)", key: "oldest", num: true, width: 10 },
    ], lines }],
  };
}

// ================= 5. Unapplied Payments & Credits =================
export function unappliedCredits(rows: AgingRow[]): ReportOut {
  const credits = rows.filter((r) => r.balance < 0);
  const typeOf = (t: string | null) => (/payment/i.test(t ?? "") ? "Payments" : /credit/i.test(t ?? "") ? "Credit Memos" : /journal/i.test(t ?? "") ? "Journals" : "Other");
  const byType = ["Payments", "Credit Memos", "Journals", "Other"]
    .map((t) => ({ type: t, count: credits.filter((c) => typeOf(c.transaction_type) === t).length, amount: sum(credits.filter((c) => typeOf(c.transaction_type) === t), "balance") }))
    .filter((t) => t.count > 0);
  const lines: Line[] = [];
  for (const items of byCustomer(credits)) {
    const c = items[0];
    lines.push({ _header: true, type: `${c.code} ${c.name}`.trim(), _href: href(c.customer_id) });
    for (const i of [...items].sort((a, b) => a.invoice_date.localeCompare(b.invoice_date))) {
      lines.push({ type: i.transaction_type ?? "—", date: i.invoice_date, doc: i.invoice_number, age: i.days, amount: i.amount, balance: i.balance, remarks: [i.remarks, i.memo].filter(Boolean).join(" · ") });
    }
    lines.push({ _bold: true, type: `Total - ${c.code} ${c.name}`.trim(), balance: sum(items, "balance") });
  }
  lines.push({ _grand: true, type: `GRAND TOTAL (${credits.length} items)`, balance: sum(credits, "balance") });
  return {
    subtitle: "Payments, credit memos and journals not yet applied to invoices",
    sections: [
      { title: "By type", columns: [{ header: "Type", key: "type", width: 20 }, { header: "Items", key: "count", num: true, width: 8 }, { header: "Unapplied Amount", key: "amount", money: true }],
        lines: [...byType, { _grand: true, type: "TOTAL", count: credits.length, amount: sum(credits, "balance") }] },
      { title: "By customer", columns: [
        { header: "Type", key: "type", width: 34 }, { header: "Date", key: "date", date: true, width: 12 }, { header: "Document No.", key: "doc", width: 18 },
        { header: "Age", key: "age", num: true, width: 7 }, { header: "Original Amount", key: "amount", money: true },
        { header: "Unapplied", key: "balance", money: true }, { header: "Remarks / Memo", key: "remarks", width: 40, wrap: true },
      ], lines },
    ],
  };
}

// ================= 6. Short Payments (partially paid invoices) =================
export function shortPayments(rows: AgingRow[], maxBalance: number | null): ReportOut {
  const items = rows.filter((r) => r.balance > 0 && r.amount > 0 && r.balance < r.amount - 0.005 && (maxBalance === null || r.balance <= maxBalance));
  const lines: Line[] = [];
  for (const group of byCustomer(items)) {
    const c = group[0];
    lines.push({ _header: true, doc: `${c.code} ${c.name}`.trim(), _href: href(c.customer_id) });
    for (const i of [...group].sort((a, b) => b.days - a.days)) {
      lines.push({ doc: i.invoice_number, date: i.invoice_date, age: i.days, amount: i.amount, paid: r2(i.amount - i.balance), balance: i.balance, pct: i.balance / i.amount, remarks: [i.remarks, i.memo].filter(Boolean).join(" · ") });
    }
    lines.push({ _bold: true, doc: `Total - ${c.code}`, amount: sum(group, "amount"), paid: r2(sum(group, "amount") - sum(group, "balance")), balance: sum(group, "balance") });
  }
  lines.push({ _grand: true, doc: `GRAND TOTAL (${items.length} invoices)`, amount: sum(items, "amount"), paid: r2(sum(items, "amount") - sum(items, "balance")), balance: sum(items, "balance") });
  return {
    subtitle: maxBalance === null ? "Invoices partly paid — remaining balance short of the invoice amount" : `Partly paid invoices with a remaining balance of ₱${maxBalance.toLocaleString()} or less (write-off / follow-up candidates)`,
    sections: [{ columns: [
      { header: "Document No.", key: "doc", width: 22 }, { header: "Invoice Date", key: "date", date: true, width: 12 }, { header: "Age", key: "age", num: true, width: 7 },
      { header: "Invoice Amount", key: "amount", money: true }, { header: "Paid", key: "paid", money: true }, { header: "Short / Unpaid", key: "balance", money: true },
      { header: "% Unpaid", key: "pct", pct: true, width: 9 }, { header: "Remarks / Memo", key: "remarks", width: 36, wrap: true },
    ], lines }],
  };
}

// ================= 7. Long Outstanding Receivables =================
export function longOutstanding(rows: AgingRow[], minDays: number): ReportOut {
  const items = rows.filter((r) => r.balance > 0 && r.days > minDays);
  const groups = byCustomer(items).sort((a, b) => sum(b, "balance") - sum(a, "balance"));
  const lines: Line[] = [];
  for (const group of groups) {
    const c = group[0];
    lines.push({ _header: true, doc: `${c.code} ${c.name}`.trim(), _href: href(c.customer_id) });
    for (const i of [...group].sort((a, b) => b.days - a.days)) {
      lines.push({ doc: i.invoice_number, type: i.transaction_type ?? "—", date: i.invoice_date, due: i.due_date, age: i.days, balance: i.balance, remarks: [i.remarks, i.memo].filter(Boolean).join(" · ") });
    }
    lines.push({ _bold: true, doc: `Total - ${c.code}`, balance: sum(group, "balance") });
  }
  lines.push({ _grand: true, doc: `GRAND TOTAL (${items.length} items, ${groups.length} customers)`, balance: sum(items, "balance") });
  return {
    subtitle: `Open receivables more than ${minDays} days past due, largest customers first`,
    sections: [{ columns: [
      { header: "Document No.", key: "doc", width: 24 }, { header: "Type", key: "type", width: 10 }, { header: "Invoice Date", key: "date", date: true, width: 12 },
      { header: "Due Date", key: "due", date: true, width: 12 }, { header: "Days", key: "age", num: true, width: 7 },
      { header: "Open Balance", key: "balance", money: true }, { header: "Remarks / Memo", key: "remarks", width: 40, wrap: true },
    ], lines }],
  };
}

// ================= 8. Historical AR Movement =================
export function arMovement(months: UploadTotal[], periods: PeriodRow[], customers: Record<string, { code: string; name: string }>, currentId: string, compareId: string): ReportOut {
  const ms = [...months].sort((a, b) => a.as_of_date.localeCompare(b.as_of_date));
  const monthLines: Line[] = ms.map((m, i) => {
    const prev = ms[i - 1];
    const change = prev ? r2(n(m.net_balance) - n(prev.net_balance)) : null;
    return {
      month: monthLabel(m.as_of_date), receivable: n(m.receivable), credits: n(m.credits), net: n(m.net_balance),
      change, pctChange: prev && n(prev.net_balance) ? (change as number) / n(prev.net_balance) : null,
      current: n(m.current_amt), d1_30: n(m.d1_30), d31_60: n(m.d31_60), d61_90: n(m.d61_90), d90: r2(n(m.d91_120) + n(m.over_120)),
      customers: m.customers_with_balance,
    };
  });
  const cur = ms.find((m) => m.upload_id === currentId);
  const cmp = ms.find((m) => m.upload_id === compareId);
  const a = new Map(periods.filter((p) => p.upload_id === compareId).map((p) => [p.customer_id, n(p.net_balance)]));
  const b = new Map(periods.filter((p) => p.upload_id === currentId).map((p) => [p.customer_id, n(p.net_balance)]));
  const custLines: Line[] = [...new Set([...a.keys(), ...b.keys()])].map((cid) => {
    const before = a.get(cid) ?? 0, after = b.get(cid) ?? 0, change = r2(after - before);
    const status = Math.abs(before) < 0.005 && Math.abs(after) >= 0.005 ? "New balance" : Math.abs(after) < 0.005 && Math.abs(before) >= 0.005 ? "Cleared" : change > 0.005 ? "Increased" : change < -0.005 ? "Decreased" : "No change";
    return { code: customers[cid]?.code ?? "", name: customers[cid]?.name ?? "(no customer)", _href: href(cid), before: r2(before), after: r2(after), change, status };
  }).filter((l) => l.status !== "No change" || Math.abs(l.after) >= 0.005).sort((x, y) => y.change - x.change);
  custLines.push({ _grand: true, code: "", name: "TOTAL", before: sum(custLines, "before"), after: sum(custLines, "after"), change: sum(custLines, "change"), status: "" });
  return {
    subtitle: "Month-end AR balances and how each customer moved between two month-ends",
    sections: [
      { title: "Month-end AR movement", columns: [
        { header: "Month-end", key: "month", width: 12 }, { header: "Receivable", key: "receivable", money: true }, { header: "Credits", key: "credits", money: true },
        { header: "Net AR", key: "net", money: true }, { header: "Change", key: "change", money: true }, { header: "% Change", key: "pctChange", pct: true, width: 9 },
        { header: "Current", key: "current", money: true }, { header: "1–30", key: "d1_30", money: true }, { header: "31–60", key: "d31_60", money: true },
        { header: "61–90", key: "d61_90", money: true }, { header: "90+", key: "d90", money: true }, { header: "Customers", key: "customers", num: true, width: 9 },
      ], lines: monthLines },
      { title: cur && cmp ? `Customer movement: ${monthLabel(cmp.as_of_date)} → ${monthLabel(cur.as_of_date)}` : "Customer movement", columns: [
        { header: "Code", key: "code", width: 14 }, { header: "Customer", key: "name", width: 38 },
        { header: cmp ? monthLabel(cmp.as_of_date) : "Before", key: "before", money: true }, { header: cur ? monthLabel(cur.as_of_date) : "After", key: "after", money: true },
        { header: "Change", key: "change", money: true }, { header: "Status", key: "status", width: 14 },
      ], lines: custLines },
    ],
  };
}

// ================= 9. Monthly Collection Report =================
export function monthlyCollection(rows: CollectionRow[], from: string, to: string): ReportOut {
  const paid = rows.filter((r) => n(r.amount_paid) > 0 && r.actual_payment_date && r.actual_payment_date >= from && r.actual_payment_date <= to)
    .sort((a, b) => a.actual_payment_date!.localeCompare(b.actual_payment_date!));
  const months = [...new Set(paid.map((p) => p.actual_payment_date!.slice(0, 7)))].sort();
  const monthLines: Line[] = months.map((m) => {
    const list = paid.filter((p) => p.actual_payment_date!.startsWith(m));
    return { month: monthLabel(m + "-01"), payments: list.length, customers: new Set(list.map((l) => l.customer_id)).size, amount: sum(list, "amount_paid") };
  });
  monthLines.push({ _grand: true, month: "TOTAL", payments: paid.length, customers: new Set(paid.map((l) => l.customer_id)).size, amount: sum(paid, "amount_paid") });
  const detail: Line[] = paid.map((p) => ({ date: p.actual_payment_date, customer: `${p.code} ${p.customer}`.trim(), _href: href(p.customer_id), invoice: p.invoice ?? "All invoices", ref: p.payment_reference ?? "", amount: n(p.amount_paid), collector: p.collector, status: p.status }));
  detail.push({ _grand: true, date: "", customer: `TOTAL (${paid.length} payments)`, amount: sum(paid, "amount_paid") });
  return {
    subtitle: "Payments recorded in Collection Monitoring",
    sections: [
      { title: "By month", columns: [{ header: "Month", key: "month", width: 12 }, { header: "Payments", key: "payments", num: true, width: 9 }, { header: "Customers", key: "customers", num: true, width: 9 }, { header: "Amount Collected", key: "amount", money: true }], lines: monthLines },
      { title: "Payments", note: "A record that received several partial payments shows the total paid on its latest payment date.", columns: [
        { header: "Payment Date", key: "date", date: true, width: 12 }, { header: "Customer", key: "customer", width: 36 }, { header: "Invoice", key: "invoice", width: 16 },
        { header: "OR / Reference", key: "ref", width: 18 }, { header: "Amount", key: "amount", money: true }, { header: "Collector", key: "collector", width: 18 }, { header: "Status", key: "status", width: 14 },
      ], lines: detail },
    ],
  };
}

// ================= 10. Collection Performance =================
export function collectionPerformance(rows: CollectionRow[], from: string, to: string, today: string): ReportOut {
  const inRange = (d: string | null) => !!d && d >= from && d <= to;
  const logged = rows.filter((r) => inRange(r.follow_up_date ?? r.created_at.slice(0, 10)));
  const promises = rows.filter((r) => inRange(r.promise_to_pay));
  const isPaid = (r: CollectionRow) => n(r.amount_paid) > 0;
  const isBroken = (r: CollectionRow) => !!r.promise_to_pay && r.promise_to_pay < today && !isPaid(r) && r.status !== "Fully Paid";
  const collectors = [...new Set([...logged, ...promises].map((r) => r.collector))].sort();
  const row = (label: string, lg: CollectionRow[], pr: CollectionRow[], pd: CollectionRow[]): Line => {
    const promised = sum(pr, "promised_amount"), collected = sum(pd, "amount_paid");
    return {
      collector: label, followups: lg.length, promises: pr.length, promised, kept: pr.filter(isPaid).length,
      broken: pr.filter(isBroken).length, collected, rate: promised ? collected / promised : null,
      keptRate: pr.length ? pr.filter(isPaid).length / pr.length : null,
    };
  };
  const paidInRange = rows.filter((r) => isPaid(r) && inRange(r.actual_payment_date));
  const lines: Line[] = collectors.map((c) => row(c, logged.filter((r) => r.collector === c), promises.filter((r) => r.collector === c), paidInRange.filter((r) => r.collector === c)));
  lines.push({ ...row("TOTAL", logged, promises, paidInRange), _grand: true });
  const months = [...new Set([...promises.map((p) => p.promise_to_pay!.slice(0, 7)), ...paidInRange.map((p) => p.actual_payment_date!.slice(0, 7))])].sort();
  const monthLines: Line[] = months.map((m) => {
    const pr = promises.filter((p) => p.promise_to_pay!.startsWith(m)), pd = paidInRange.filter((p) => p.actual_payment_date!.startsWith(m));
    const promised = sum(pr, "promised_amount"), collected = sum(pd, "amount_paid");
    return { month: monthLabel(m + "-01"), promised, collected, rate: promised ? collected / promised : null, broken: pr.filter(isBroken).length };
  });
  return {
    subtitle: "Follow-ups, promises kept and broken, and amounts collected",
    sections: [
      { title: "By collector", columns: [
        { header: "Collector", key: "collector", width: 22 }, { header: "Follow-ups", key: "followups", num: true, width: 10 },
        { header: "Promises", key: "promises", num: true, width: 9 }, { header: "Promised Amount", key: "promised", money: true },
        { header: "Kept", key: "kept", num: true, width: 7 }, { header: "Broken", key: "broken", num: true, width: 7 },
        { header: "% Kept", key: "keptRate", pct: true, width: 8 }, { header: "Collected", key: "collected", money: true },
        { header: "Collected ÷ Promised", key: "rate", pct: true, width: 12 },
      ], lines },
      { title: "By month", columns: [
        { header: "Month", key: "month", width: 12 }, { header: "Promised (due that month)", key: "promised", money: true },
        { header: "Collected", key: "collected", money: true }, { header: "Collected ÷ Promised", key: "rate", pct: true, width: 12 },
        { header: "Broken Promises", key: "broken", num: true, width: 10 },
      ], lines: monthLines },
    ],
  };
}

// ================= 11. SOA Sending History =================
export function soaHistory(rows: SoaRow[], from: string, to: string): ReportOut {
  const list = rows.filter((r) => r.created_at.slice(0, 10) >= from && r.created_at.slice(0, 10) <= to).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const lines: Line[] = list.map((r) => ({
    when: new Date(r.created_at).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" }), customer: `${r.code} ${r.customer}`.trim(),
    asOf: r.as_of_date, amount: n(r.net_balance), action: r.action, to: r.email_to ?? "", template: r.template ?? "", by: r.by,
  }));
  lines.push({ _grand: true, when: `TOTAL (${list.length})`, customer: `${new Set(list.map((l) => l.code)).size} customers` });
  return {
    subtitle: "SOAs printed and emails drafted from the Statement of Account page",
    sections: [{ columns: [
      { header: "Date / Time", key: "when", width: 20 }, { header: "Customer", key: "customer", width: 36 }, { header: "SOA As of", key: "asOf", date: true, width: 12 },
      { header: "Amount Due", key: "amount", money: true }, { header: "Action", key: "action", width: 14 }, { header: "Sent To", key: "to", width: 26 },
      { header: "Template", key: "template", width: 14 }, { header: "By", key: "by", width: 18 },
    ], lines }],
  };
}
