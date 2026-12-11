"use client";

// Printable bank reconciliation statement (screen + Print / Save as PDF).
import { useState } from "react";
import { fmtDate } from "@/lib/fetch-all";
import { money } from "@/lib/bank";
import type { ReconResult, RLine } from "@/lib/bank-recon";

export default function BankReconStatement({ r, title, subtitle, currency = "PHP", signoff }: {
  r: ReconResult; title: string; subtitle: string; currency?: string;
  signoff?: { prepared?: string; preparedAt?: string; approved?: string; approvedAt?: string; self?: boolean; status?: string };
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const m = (n: number) => money(n, currency);
  const Section = ({ id, label, items, total, sign }: { id: string; label: string; items: RLine[]; total: number; sign: "+" | "−" }) => (
    <>
      <tr className="cursor-pointer" onClick={() => setOpen((o) => ({ ...o, [id]: !o[id] }))}>
        <td className="py-1.5 pl-4">{sign} {label} <span className="text-xs no-print" style={{ color: "var(--faint)" }}>({items.length}) {items.length ? (open[id] ? "▾" : "▸") : ""}</span></td>
        <td className="py-1.5 text-right">{m(Math.abs(total))}</td>
      </tr>
      {items.map((l) => (
        <tr key={l.id} className={`text-xs ${open[id] ? "" : "hidden print:table-row"}`} style={{ color: "var(--sub)" }}>
          <td className="py-0.5 pl-10">{fmtDate(l.txn_date)} · {l.reference ?? "—"} · {l.description ?? ""}{l.memo ? ` · ${l.memo}` : ""}</td>
          <td className="py-0.5 text-right pr-24">{m(Math.abs(l.amount))}</td>
        </tr>
      ))}
    </>
  );
  return (
    <div className="card p-5 print-area">
      <div className="text-center mb-3">
        <div className="font-display text-lg font-bold">BANK RECONCILIATION STATEMENT</div>
        <div className="text-sm font-semibold">{title}</div>
        <div className="text-xs" style={{ color: "var(--sub)" }}>{subtitle} · As of {fmtDate(r.periodEnd)}</div>
      </div>
      <table className="w-full text-sm">
        <tbody>
          <tr className="font-bold"><td className="py-1.5">Balance per bank statement</td><td className="py-1.5 text-right">{m(r.statementBalance)}</td></tr>
          <Section id="dit" label="Deposits in transit" items={r.depositsInTransit} total={r.totals.dit} sign="+" />
          <Section id="oc" label="Outstanding checks / disbursements" items={r.outstandingChecks} total={r.totals.oc} sign="−" />
          <tr className="font-bold border-t" style={{ borderColor: "var(--line)" }}><td className="py-1.5">Adjusted bank balance</td><td className="py-1.5 text-right">{m(r.adjustedBank)}</td></tr>
          <tr><td className="py-2" colSpan={2}></td></tr>
          <tr className="font-bold"><td className="py-1.5">Balance per books</td><td className="py-1.5 text-right">{m(r.bookBalance)}</td></tr>
          <Section id="cr" label="Bank credits not yet in books (interest, unrecorded receipts)" items={r.bankCreditsNotInBooks} total={r.totals.bankCredits} sign="+" />
          <Section id="dr" label="Bank debits not yet in books (bank charges, auto-debits)" items={r.bankDebitsNotInBooks} total={r.totals.bankDebits} sign="−" />
          <tr className="cursor-pointer" onClick={() => setOpen((o) => ({ ...o, diff: !o.diff }))}>
            <td className="py-1.5 pl-4">± Differences on matched items (bank − books) <span className="text-xs no-print" style={{ color: "var(--faint)" }}>({r.discrepancies.length})</span></td>
            <td className="py-1.5 text-right">{m(r.diffTotal)}</td>
          </tr>
          {r.discrepancies.map((d) => (
            <tr key={d.id} className={`text-xs ${open.diff ? "" : "hidden print:table-row"}`} style={{ color: "var(--sub)" }}>
              <td className="py-0.5 pl-10">{d.match_type} · {d.items.map((i) => fmtDate(i.txn_date)).join(", ")}{d.remarks ? ` · ${d.remarks}` : d.auto_note ? ` · ${d.auto_note.slice(0, 120)}` : ""}</td>
              <td className="py-0.5 text-right pr-24">{m(d.difference)}</td>
            </tr>
          ))}
          <tr className="font-bold border-t" style={{ borderColor: "var(--line)" }}><td className="py-1.5">Adjusted book balance</td><td className="py-1.5 text-right">{m(r.adjustedBook)}</td></tr>
          <tr className="font-bold border-t-2" style={{ borderColor: "var(--text)" }}>
            <td className="py-2">Unreconciled difference</td>
            <td className={`py-2 text-right ${Math.abs(r.unreconciled) >= 0.005 ? "text-red-600" : "text-emerald-600"}`}>{m(r.unreconciled)}</td>
          </tr>
        </tbody>
      </table>
      {Math.abs(r.statementVsComputed) >= 0.005 && (
        <div className="text-xs mt-2 text-amber-700">The statement balance differs from the balance built from imported bank lines by {m(r.statementVsComputed)} — some bank lines may be missing from the imports, or the opening balance needs checking.</div>
      )}
      <div className="grid grid-cols-2 gap-6 mt-8 text-xs">
        <div><div className="border-t pt-1" style={{ borderColor: "var(--text)" }}>Prepared by: <b>{signoff?.prepared ?? ""}</b></div><div style={{ color: "var(--sub)" }}>{signoff?.preparedAt ?? ""}</div></div>
        <div><div className="border-t pt-1" style={{ borderColor: "var(--text)" }}>Approved by: <b>{signoff?.approved ?? ""}</b>{signoff?.self ? " (self-approved)" : ""}</div><div style={{ color: "var(--sub)" }}>{signoff?.approvedAt ?? ""}</div></div>
      </div>
    </div>
  );
}
