"use client";

import RecordBook from "@/components/RecordBook";
import { peso } from "@/lib/fetch-all";

const n = (v: any) => Number(v ?? 0);
const unapplied = (r: any) => r.status === "Refunded" ? 0 : Math.max(n(r.amount) - n(r.applied_amount), 0);

// Phase 5 — customer deposits / advances and how much is still unapplied
export default function DepositsPage() {
  return (
    <RecordBook
      table="customer_deposits" noun="Deposit" exportName="Customer Deposits"
      statuses={["Open", "Partially Applied", "Applied", "Refunded"]}
      statusStyle={{ Open: "bg-amber-50 text-amber-700", "Partially Applied": "bg-sky-50 text-sky-700", Applied: "bg-emerald-50 text-emerald-700", Refunded: "bg-slate-100 text-slate-500" }}
      fields={[
        { key: "deposit_date", label: "Deposit date", type: "date", required: true },
        { key: "reference", label: "Reference (OR / deposit slip)", type: "text" },
        { key: "amount", label: "Amount received (₱)", type: "money", required: true },
        { key: "applied_amount", label: "Amount applied so far (₱)", type: "money", default: 0 },
        { key: "applied_to", label: "Applied to (invoice numbers)", type: "text", wide: true },
        { key: "remarks", label: "Remarks", type: "textarea" },
      ]}
      compute={(r) => {
        const applied = n(r.applied_amount);
        if (r.status === "Refunded") return { applied_amount: applied };
        return { applied_amount: applied, status: applied <= 0 ? "Open" : applied >= n(r.amount) ? "Applied" : "Partially Applied" };
      }}
      validate={(r) => n(r.applied_amount) > n(r.amount) ? "Applied amount can't be more than the deposit." : null}
      columns={[
        { key: "deposit_date", label: "Date", date: true },
        { key: "reference", label: "Reference" },
        { key: "amount", label: "Amount", money: true },
        { key: "applied_amount", label: "Applied", money: true },
        { key: "_unapplied", label: "Unapplied", money: true, render: (r) => <b>{peso(unapplied(r))}</b> },
        { key: "applied_to", label: "Applied to" },
      ]}
      kpis={[
        { label: "Unapplied deposits", value: (rows) => peso(rows.reduce((s, r) => s + unapplied(r), 0)), tone: "accent" },
        { label: "Open deposits", value: (rows) => String(rows.filter((r) => r.status === "Open" || r.status === "Partially Applied").length) },
        { label: "Received this year", value: (rows) => peso(rows.filter((r) => String(r.deposit_date).slice(0, 4) === String(new Date().getFullYear())).reduce((s, r) => s + n(r.amount), 0)) },
      ]}
      help={<>Record advances and deposits from customers. The status updates itself from the applied amount. Unapplied deposits are money you owe back or can still apply to invoices.</>}
    />
  );
}
