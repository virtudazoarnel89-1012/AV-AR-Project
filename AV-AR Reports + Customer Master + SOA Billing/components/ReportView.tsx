"use client";

import { Fragment } from "react";
import Link from "next/link";
import { pesoAcct, fmtDate } from "@/lib/fetch-all";
import type { ReportOut, Section, Line } from "@/lib/reports";

// Renders any report: one table per section, customer headers, subtotals and a grand total.
export default function ReportView({ title, company, period, report }: { title: string; company: string; period: string; report: ReportOut }) {
  return (
    <div className="card p-4 md:p-5">
      <div className="mb-4">
        <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--sub)" }}>{company}</div>
        <div className="font-display text-xl font-bold">{title}</div>
        <div className="text-sm" style={{ color: "var(--sub)" }}>{period}</div>
        <div className="text-xs" style={{ color: "var(--faint)" }}>{report.subtitle}</div>
      </div>
      {report.sections.map((s, i) => <SectionTable key={i} s={s} />)}
    </div>
  );
}

function cell(c: Section["columns"][number], v: any) {
  if (v === null || v === undefined || v === "") return "";
  if (c.money) return Math.abs(Number(v)) < 0.005 ? "-" : pesoAcct(v);
  if (c.pct) return `${(Number(v) * 100).toFixed(1)}%`;
  if (c.date) return fmtDate(v);
  if (c.num) return typeof v === "number" ? v.toLocaleString() : v;
  return String(v);
}

function SectionTable({ s }: { s: Section }) {
  const right = (c: Section["columns"][number]) => c.money || c.pct || c.num;
  const first = s.columns[0].key;
  return (
    <div className="mb-6 last:mb-0">
      {s.title && <div className="font-semibold mb-1">{s.title}</div>}
      {s.note && <div className="text-xs mb-2" style={{ color: "var(--faint)" }}>{s.note}</div>}
      <div className="overflow-auto">
        <table className="w-full text-sm report-table" style={{ minWidth: Math.max(600, s.columns.length * 92) }}>
          <thead>
            <tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
              {s.columns.map((c) => <th key={c.key} className={`p-2 whitespace-nowrap ${right(c) ? "text-right" : "text-left"}`}>{c.header}</th>)}
            </tr>
          </thead>
          <tbody>
            {s.lines.length <= 1 && s.lines.every((l) => l._grand) && (
              <tr><td colSpan={s.columns.length} className="p-4 text-center" style={{ color: "var(--faint)" }}>No records for this selection.</td></tr>
            )}
            {s.lines.map((l: Line, i) => l._header ? (
              <tr key={i}>
                <td colSpan={s.columns.length} className="p-2 pt-4 font-bold">
                  {l._href ? <Link href={l._href} className="hover:underline">{l[first]}</Link> : l[first]}
                </td>
              </tr>
            ) : (
              <tr key={i} className={`${l._grand ? "font-bold border-t-2" : "border-b"} ${l._bold ? "font-bold" : ""}`}
                style={{ borderColor: l._grand ? "var(--text)" : "var(--line)", background: l._bold ? "var(--muted)" : undefined }}>
                {s.columns.map((c, ci) => (
                  <td key={c.key} className={`p-2 ${right(c) ? "text-right whitespace-nowrap" : ""} ${c.wrap ? "text-xs max-w-[280px]" : "whitespace-nowrap"}`}
                    style={c.wrap ? { color: "var(--sub)" } : undefined}>
                    {ci <= 2 && l._href && !l._grand && !l._bold && (c.key === "name" || c.key === "customer")
                      ? <Link href={l._href} className="hover:underline">{cell(c, l[c.key])}</Link>
                      : <Fragment>{cell(c, l[c.key])}</Fragment>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
