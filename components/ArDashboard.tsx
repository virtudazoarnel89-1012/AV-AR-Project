"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, PieChart, Pie, Cell, LabelList,
} from "recharts";
import { useThemeColors } from "@/lib/use-theme-colors";
import { peso, pesoShort } from "@/lib/fetch-all";
import type { DashboardModel } from "@/lib/ar-dashboard";
import { CalendarDays, CheckCircle2, AlertTriangle, Loader2 } from "lucide-react";

type Option = { id: string; asOf: string; label: string; note?: string };
const fmtAsOf = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const M = (n: number) => `₱${(n / 1e6).toFixed(2)}M`;

// Gradient + soft shadow so bars and slices look raised (3D).
// Called as a function: Recharts only keeps a plain <defs> element as a chart child.
function defs(colors: Record<string, string>) {
  return (
    <defs>
      {Object.entries(colors).map(([id, c]) => (
        <linearGradient key={id} id={`g-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={c} stopOpacity={1} />
          <stop offset="100%" stopColor={c} stopOpacity={0.72} />
        </linearGradient>
      ))}
      <filter id="lift" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="2" dy="3" stdDeviation="2.5" floodColor="#000" floodOpacity="0.28" />
      </filter>
    </defs>
  );
}

export default function ArDashboard({ model: m, options, selectedId, unitTitle }: { model: DashboardModel; options: Option[]; selectedId: string; unitTitle: string }) {
  const c = useThemeColors();
  const router = useRouter();
  const [pending, start] = useTransition();
  const tooltip = { background: c.card, border: `1px solid ${c.line}`, borderRadius: 10, color: c.text, fontSize: 12, boxShadow: "0 10px 24px -10px rgba(0,0,0,.5)" };
  const groupColors = { HYP: c.c2, CHP: c.c1, Others: c.c4 };
  const mixColors = [c.c1, c.c2, c.c3, c.c4, c.c6];
  const creditColors = [c.c2, c.c3, c.c4, c.c5];

  const kpis = [
    { icon: "💰", label: "Net Outstanding", value: m.net, sub: `As of ${m.asOfText}` },
    { icon: "⏰", label: "Gross Overdue", value: m.grossOverdue, sub: "Past-due invoices" },
    { icon: "🚨", label: "90+ Days", value: m.gross90, sub: `${Math.round(m.share90 * 100)}% of gross overdue`, danger: true },
    { icon: "👥", label: "Customers w/ Balance", value: m.withBalance, count: true, sub: `Top 5 hold ${Math.round(m.top5Share * 100)}% of net` },
  ];
  const sel = m.trend.find((t) => t.selected);

  return (
    <div className="flex flex-col gap-4">
      {/* Header with report date picker */}
      <div className="card p-4 flex flex-wrap items-center gap-3">
        <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
          <div className="font-display text-lg sm:text-xl md:text-2xl font-bold tracking-wide">ACCOUNTS RECEIVABLE DASHBOARD <span style={{ color: "var(--accent)" }}>· {unitTitle}</span></div>
          <div className="text-xs" style={{ color: "var(--sub)" }}>Aging, overdue exposure, credits and top customers (open items snapshot)</div>
        </div>
        <label className="flex items-center gap-2 rounded-xl px-3 py-2 w-full sm:w-auto" style={{ background: "var(--muted)", boxShadow: "inset 0 2px 4px rgba(0,0,0,.15)" }}>
          {pending ? <Loader2 size={16} className="animate-spin" style={{ color: "var(--accent)" }} /> : <CalendarDays size={16} style={{ color: "var(--accent)" }} />}
          <span className="text-xs font-bold tracking-wider" style={{ color: "var(--sub)" }}>AS OF</span>
          <select
            className="bg-transparent font-bold text-sm outline-none cursor-pointer"
            value={selectedId}
            onChange={(e) => start(() => router.push(`/dashboard?asof=${e.target.value}`))}
          >
            {options.map((o) => <option key={o.id} value={o.id} style={{ background: c.card }}>{fmtAsOf(o.asOf)}{o.note ? ` (${o.note})` : ""}</option>)}
          </select>
        </label>
      </div>

      <div className={`flex flex-col gap-4 transition-opacity ${pending ? "opacity-50" : ""}`}>
        {/* KPI cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {kpis.map((k) => (
            <div key={k.label} className="card card-3d p-4">
              <div className="flex items-center gap-2.5 mb-2">
                <span className="w-9 h-9 rounded-xl flex items-center justify-center text-lg"
                  style={{ background: "linear-gradient(145deg, var(--card2), var(--muted))", boxShadow: "inset 0 1px 0 rgba(255,255,255,var(--hl)), 0 4px 10px -4px var(--shadow)" }}>{k.icon}</span>
                <span className="text-xs font-semibold" style={{ color: "var(--sub)" }}>{k.label}</span>
              </div>
              <div className="kpi-value font-display text-lg sm:text-2xl md:text-[28px] font-bold break-all" style={{ color: k.danger ? "var(--danger)" : "var(--text)" }}>
                {k.count ? k.value : peso(k.value)}
              </div>
              <div className="text-[11px] mt-1" style={{ color: "var(--faint)" }}>{k.sub}</div>
            </div>
          ))}
        </div>

        {/* Aging by group · Aging mix · Unapplied credits */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Panel title="Aging by Customer Group" right={`Gross ${M(m.grossOverdue + (m.agingMix.find((x) => x.bucket === "Current")?.value ?? 0))}`}>
            <ResponsiveContainer width="100%" height={250}>
              <BarChart data={m.agingByGroup} margin={{ left: -8, right: 4 }}>
                {defs(groupColors)}
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="bucket" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis fontSize={10} tickFormatter={pesoShort} tickLine={false} axisLine={false} width={58} />
                <Tooltip formatter={(v: number) => peso(v)} contentStyle={tooltip} cursor={{ fill: c.muted }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {(["HYP", "CHP", "Others"] as const).map((g, i) => (
                  <Bar key={g} dataKey={g} stackId="g" fill={`url(#g-${g})`} filter="url(#lift)" radius={i === 2 ? [5, 5, 0, 0] : 0} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </Panel>

          <Panel title="Aging Mix" right={M(m.agingMix.reduce((s, x) => s + x.value, 0))}>
            <ResponsiveContainer width="100%" height={250}>
              <PieChart>
                {defs(Object.fromEntries(m.agingMix.map((x, i) => [`mix${i}`, mixColors[["Current", "1-30", "31-60", "61-90", "90+"].indexOf(x.bucket)]])))}
                <Pie data={m.agingMix} dataKey="value" nameKey="bucket" innerRadius={58} outerRadius={92} paddingAngle={2} filter="url(#lift)" stroke="none">
                  {m.agingMix.map((_, i) => <Cell key={i} fill={`url(#g-mix${i})`} />)}
                </Pie>
                <Tooltip formatter={(v: number) => peso(v)} contentStyle={tooltip} />
                <Legend wrapperStyle={{ fontSize: 11 }} formatter={(v: string) => {
                  const x = m.agingMix.find((a) => a.bucket === v)!; const tot = m.agingMix.reduce((s, a) => s + a.value, 0) || 1;
                  return `${v} · ${Math.round((x.value / tot) * 100)}%`;
                }} />
              </PieChart>
            </ResponsiveContainer>
          </Panel>

          <Panel title="Unapplied Credits" right={M(m.unapplied)}>
            <ResponsiveContainer width="100%" height={250}>
              <BarChart data={m.credits} margin={{ left: -8, right: 4, top: 16 }}>
                {defs(Object.fromEntries(m.credits.map((x, i) => [`cr${i}`, creditColors[i]])))}
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="type" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis fontSize={10} tickFormatter={pesoShort} tickLine={false} axisLine={false} width={58} />
                <Tooltip formatter={(v: number) => peso(v)} contentStyle={tooltip} cursor={{ fill: c.muted }} />
                <Bar dataKey="value" name="Amount" radius={[6, 6, 0, 0]} filter="url(#lift)">
                  {m.credits.map((_, i) => <Cell key={i} fill={`url(#g-cr${i})`} />)}
                  <LabelList dataKey="value" position="top" formatter={(v: number) => pesoShort(v)} style={{ fontSize: 10, fill: c.sub }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </Panel>
        </div>

        {/* Top 10 · Top 5 */}
        <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] gap-4">
          <Panel title="Top 10 Customers – Net Outstanding" right={`Net ${M(m.net)}`}>
            <ResponsiveContainer width="100%" height={330}>
              <BarChart data={m.top10} layout="vertical" margin={{ left: 0, right: 48 }}>
                {defs({ top: c.c1 })}
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" fontSize={10} tickFormatter={pesoShort} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="code" fontSize={10} width={78} tickLine={false} axisLine={false} />
                <Tooltip formatter={(v: number) => peso(v)} labelFormatter={(_, p: any) => p?.[0]?.payload?.label} contentStyle={tooltip} cursor={{ fill: c.muted }} />
                <Bar dataKey="net" name="Net balance" fill="url(#g-top)" radius={[0, 6, 6, 0]} filter="url(#lift)">
                  <LabelList dataKey="net" position="right" formatter={(v: number) => pesoShort(v)} style={{ fontSize: 10, fill: c.sub }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </Panel>

          <Panel title="Top 5 Customers" right={`Top 5 = ${Math.round(m.top5Share * 100)}% of net`}>
            <div className="flex flex-col gap-3.5 pt-1">
              {m.top5.map((t, i) => (
                <div key={t.label}>
                  <div className="flex items-start gap-2.5">
                    <span className="w-7 h-7 shrink-0 rounded-lg flex items-center justify-center text-xs font-bold"
                      style={{ background: "linear-gradient(180deg, var(--accent), var(--accent2))", color: "var(--accent-ink)", boxShadow: "inset 0 1px 0 rgba(255,255,255,.35), 0 3px 8px -3px var(--shadow)" }}>{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex justify-between gap-2 text-sm">
                        <span className="font-semibold truncate" title={t.label}>{t.label}</span>
                        <span className="font-bold whitespace-nowrap">{peso(t.net)}</span>
                      </div>
                      <div className="h-2.5 rounded-full mt-1.5" style={{ background: "var(--muted)", boxShadow: "inset 0 1px 2px rgba(0,0,0,.2)" }}>
                        <div className="h-2.5 rounded-full" style={{ width: `${(t.net / (m.top5[0]?.net || 1)) * 100}%`, background: "linear-gradient(180deg, var(--accent), var(--accent2))", boxShadow: "0 2px 6px -2px var(--shadow)" }} />
                      </div>
                      <div className="text-[11px] mt-1" style={{ color: "var(--faint)" }}>
                        Overdue {M(t.overdue)}  ·  {m.net ? ((t.net / m.net) * 100).toFixed(1) : "0.0"}% of net outstanding
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        </div>

        {/* Monthly trend · Remarks */}
        <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] gap-4">
          <Panel title={`Monthly AR Trend - ${m.asOfText.slice(-4)}`}
            right={`Latest ${M(sel?.net ?? m.net)}${m.mom === null ? "" : `  |  ${m.mom >= 0 ? "+" : ""}${(m.mom * 100).toFixed(1)}% MoM`}`}>
            {m.trend.length < 2 ? (
              <div className="h-[260px] flex items-center justify-center text-sm text-center px-6" style={{ color: "var(--faint)" }}>
                Upload more month-ends (your monthly workbook imports in one go) to see the trend.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={m.trend} margin={{ left: -8, right: 4, top: 18 }}>
                  {defs({ tr: c.c2, trSel: c.c1 })}
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis fontSize={10} tickFormatter={pesoShort} tickLine={false} axisLine={false} width={58} />
                  <Tooltip formatter={(v: number) => peso(v)} contentStyle={tooltip} cursor={{ fill: c.muted }} />
                  <Bar dataKey="net" name="Net AR" radius={[6, 6, 0, 0]} filter="url(#lift)">
                    {m.trend.map((t) => <Cell key={t.upload_id} fill={t.selected ? "url(#g-trSel)" : "url(#g-tr)"} />)}
                    <LabelList dataKey="net" position="top" formatter={(v: number) => `${(v / 1e6).toFixed(1)}M`} style={{ fontSize: 10, fill: c.sub }} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </Panel>

          <Panel title="Open Balance by Remarks" right={`Top 6 = ${Math.round(m.top6Share * 100)}% of net`}>
            <div className="flex flex-col gap-3 pt-1">
              {m.top6.map((r, i) => (
                <div key={r.label} className="flex items-start gap-2.5">
                  <span className="w-6 h-6 shrink-0 rounded-md flex items-center justify-center text-[11px] font-bold"
                    style={{ background: "var(--muted)", boxShadow: "inset 0 1px 0 rgba(255,255,255,var(--hl)), 0 2px 5px -2px var(--shadow)" }}>{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex justify-between gap-2 text-sm">
                      <span className="truncate" title={r.label}>{r.label}</span>
                      <span className="font-semibold whitespace-nowrap">{peso(r.amount)}</span>
                    </div>
                    <div className="h-2 rounded-full mt-1" style={{ background: "var(--muted)", boxShadow: "inset 0 1px 2px rgba(0,0,0,.2)" }}>
                      <div className="h-2 rounded-full" style={{ width: `${Math.max(0, (r.amount / (m.top6[0]?.amount || 1)) * 100)}%`, background: c.c3 }} />
                    </div>
                    <div className="text-[11px] mt-0.5" style={{ color: "var(--faint)" }}>{m.net ? ((r.amount / m.net) * 100).toFixed(1) : "0.0"}% of net outstanding</div>
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        </div>

        {/* Key observations */}
        <Panel title="Key Observations" right={`As of ${m.asOfText}`}>
          <div className="flex flex-col">
            {m.observations.map((o) => (
              <div key={o.tag} className="flex flex-col sm:flex-row gap-1 sm:gap-4 py-2.5 border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                <span className="text-[11px] font-bold tracking-wider sm:w-40 shrink-0 flex items-center gap-1.5"
                  style={{ color: o.tag === "DATA CHECK" ? (o.ok ? "var(--accent)" : "var(--warn)") : "var(--accent)" }}>
                  {o.tag === "DATA CHECK" && (o.ok ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />)}{o.tag}
                </span>
                <span className="text-sm">{o.text}</span>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}

function Panel({ title, right, children }: { title: string; right?: string; children: React.ReactNode }) {
  return (
    <div className="card p-4">
      <div className="flex justify-between items-baseline gap-2 mb-2.5">
        <h2 className="font-display text-base md:text-lg font-bold">{title}</h2>
        {right && <span className="text-xs font-semibold whitespace-nowrap rounded-full px-2.5 py-0.5" style={{ background: "var(--accent-soft)", color: "var(--text)" }}>{right}</span>}
      </div>
      {children}
    </div>
  );
}
