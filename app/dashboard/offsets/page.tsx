"use client";

import RecordBook from "@/components/RecordBook";
import { peso } from "@/lib/fetch-all";

const n = (v: any) => Number(v ?? 0);

// Phase 5 — AP offsets: customer is also a supplier; net what we owe them against what they owe us
export default function OffsetsPage() {
  return (
    <RecordBook
      table="ap_offsets" noun="AP offset" exportName="AP Offsets"
      statuses={["Proposed", "Approved", "Posted", "Cancelled"]}
      statusStyle={{ Proposed: "bg-amber-50 text-amber-700", Approved: "bg-sky-50 text-sky-700", Posted: "bg-emerald-50 text-emerald-700", Cancelled: "bg-slate-100 text-slate-500" }}
      fields={[
        { key: "offset_date", label: "Offset date", type: "date", required: true },
        { key: "amount", label: "Amount offset (₱)", type: "money", required: true },
        { key: "ap_reference", label: "AP reference (supplier bill / voucher)", type: "text", required: true },
        { key: "ar_reference", label: "AR reference (invoice numbers)", type: "text", required: true },
        { key: "remarks", label: "Remarks / approval notes", type: "textarea" },
      ]}
      columns={[
        { key: "offset_date", label: "Date", date: true },
        { key: "ap_reference", label: "AP reference" },
        { key: "ar_reference", label: "AR reference" },
        { key: "amount", label: "Amount", money: true },
        { key: "remarks", label: "Remarks" },
      ]}
      kpis={[
        { label: "Waiting for approval", value: (rows) => peso(rows.filter((r) => r.status === "Proposed").reduce((s, r) => s + n(r.amount), 0)), tone: "danger" },
        { label: "Approved, not yet posted", value: (rows) => peso(rows.filter((r) => r.status === "Approved").reduce((s, r) => s + n(r.amount), 0)) },
        { label: "Posted", value: (rows) => peso(rows.filter((r) => r.status === "Posted").reduce((s, r) => s + n(r.amount), 0)), tone: "accent" },
      ]}
      help={<>Track offsets from <b>Proposed</b> → <b>Approved</b> → <b>Posted</b> (once the journal is entered in NetSuite). The AR side clears on the next aging upload.</>}
    />
  );
}
