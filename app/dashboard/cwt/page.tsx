"use client";

import RecordBook from "@/components/RecordBook";
import { peso, todayISO } from "@/lib/fetch-all";

const n = (v: any) => Number(v ?? 0);
const thisQuarter = () => { const d = todayISO(); return `${d.slice(0, 4)}-Q${Math.floor((+d.slice(5, 7) - 1) / 3) + 1}`; };

// Phase 5 — creditable withholding tax: track BIR Form 2307 from each customer
export default function CwtPage() {
  return (
    <RecordBook
      table="cwt_certificates" noun="CWT certificate" exportName="CWT Monitoring"
      statuses={["Pending", "Received", "Filed"]}
      statusStyle={{ Pending: "bg-amber-50 text-amber-700", Received: "bg-sky-50 text-sky-700", Filed: "bg-emerald-50 text-emerald-700" }}
      fields={[
        { key: "quarter", label: "Quarter", type: "text", default: thisQuarter(), hint: "e.g. 2026-Q4", required: true },
        { key: "invoice_number", label: "Invoice number(s)", type: "text" },
        { key: "tax_base", label: "Tax base / income payment (₱)", type: "money", required: true },
        { key: "rate", label: "Rate (%)", type: "number", default: 2, hint: "2% goods · 5% services · 1% for some purchases" },
        { key: "amount", label: "CWT amount (₱)", type: "money", hint: "Leave blank to compute tax base × rate" },
        { key: "received_date", label: "2307 received on", type: "date", default: "" },
        { key: "form_reference", label: "2307 reference / remarks on form", type: "text" },
        { key: "remarks", label: "Remarks", type: "textarea" },
      ]}
      compute={(r) => {
        const amount = r.amount === null || r.amount === undefined ? Math.round(n(r.tax_base) * n(r.rate)) / 100 : n(r.amount);
        const status = r.status === "Pending" && r.received_date ? "Received" : r.status;
        return { amount, rate: r.rate ?? 2, status };
      }}
      columns={[
        { key: "quarter", label: "Quarter" },
        { key: "invoice_number", label: "Invoice(s)" },
        { key: "tax_base", label: "Tax base", money: true },
        { key: "rate", label: "Rate", render: (r) => `${n(r.rate)}%` },
        { key: "amount", label: "CWT", money: true },
        { key: "received_date", label: "2307 received", date: true },
        { key: "form_reference", label: "Reference" },
      ]}
      kpis={[
        { label: "CWT still to collect (2307 pending)", value: (rows) => peso(rows.filter((r) => r.status === "Pending").reduce((s, r) => s + n(r.amount), 0)), tone: "danger" },
        { label: "Pending certificates", value: (rows) => String(rows.filter((r) => r.status === "Pending").length) },
        { label: `Received for ${thisQuarter()}`, value: (rows) => peso(rows.filter((r) => r.quarter === thisQuarter() && r.status !== "Pending").reduce((s, r) => s + n(r.amount), 0)) },
        { label: "Filed", value: (rows) => peso(rows.filter((r) => r.status === "Filed").reduce((s, r) => s + n(r.amount), 0)), tone: "accent" },
      ]}
      help={<>Log the CWT a customer deducted when paying. Keep it <b>Pending</b> until their BIR Form 2307 arrives — those short payments stay open in NetSuite until then.</>}
    />
  );
}
