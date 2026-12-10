"use client";

import Link from "next/link";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, ComposedChart, Line,
} from "recharts";
import { useThemeColors } from "@/lib/use-theme-colors";
import { peso, pesoShort } from "@/lib/fetch-all";
import { COLLECTION_STATUSES, displayStatus } from "@/lib/collections";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default function DashboardCharts({ summary, uploadTotals, collections }: { summary: any[]; uploadTotals: any[]; collections: any[] }) {
  const c = useThemeColors();
  const total = (k: string) => summary.reduce((s, r) => s + Number(r[k] ?? 0), 0);

  // Aging distribution (open receivables, not original amounts)
  const aging = [
    { name: "Current", value: total("current_amt"), color: c.accent },
    { name: "1–30", value: total("d1_30"), color: c.info },
    { name: "31–60", value: total("d31_60"), color: "#a78bfa" },
    { name: "61–90", value: total("d61_90"), color: c.warn },
    { name: "91–120", value: total("d91_120"), color: "#fb923c" },
    { name: "Over 120", value: total("over_120"), color: c.danger },
  ];
  const agingMax = Math.max(...aging.map((a) => a.value), 1);
  const agingTotal = aging.reduce((s, a) => s + a.value, 0) || 1;

  // Monthly AR aging schedule: one column per monthly upload, stacked by aging bucket, net AR as a line
  const history = uploadTotals.map((u, i) => {
    const prev = uploadTotals[i - 1];
    return {
      name: `${(u.reporting_month ?? "").slice(0, 3)} ${String(u.reporting_year).slice(2)}`,
      asOf: u.as_of_date,
      current: Number(u.current_amt), d1_30: Number(u.d1_30), d31_60: Number(u.d31_60), d61_90: Number(u.d61_90),
      d91_120: Number(u.d91_120), over_120: Number(u.over_120), credits: Number(u.credits),
      net: Number(u.net_balance), receivable: Number(u.receivable),
      mom: prev ? Number(u.net_balance) - Number(prev.net_balance) : null,
      customers: u.customers_with_balance,
    };
  });
  const SERIES = [
    { key: "current", label: "Current", color: c.accent }, { key: "d1_30", label: "1–30", color: c.info },
    { key: "d31_60", label: "31–60", color: "#a78bfa" }, { key: "d61_90", label: "61–90", color: c.warn },
    { key: "d91_120", label: "91–120", color: "#fb923c" }, { key: "over_120", label: "Over 120", color: c.danger },
  ];

  // Collections per month (last 6 months) from recorded payments
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
    return { key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, name: `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`, collected: 0, promised: 0 };
  });
  for (const r of collections) {
    const pm = months.find((m) => r.actual_payment_date?.startsWith(m.key));
    if (pm) pm.collected += Number(r.amount_paid ?? 0);
    const pr = months.find((m) => r.promise_to_pay?.startsWith(m.key));
    if (pr) pr.promised += Number(r.promised_amount ?? 0);
  }

  const top10 = [...summary].sort((a, b) => Number(b.receivable) - Number(a.receivable)).filter((r) => Number(r.receivable) > 0).slice(0, 10);
  const topOverdue = [...summary].sort((a, b) => Number(b.over_120) - Number(a.over_120) || Number(b.overdue) - Number(a.overdue)).filter((r) => Number(r.overdue) > 0).slice(0, 10);
  const statusCounts = [...COLLECTION_STATUSES, "Broken Promise"]
    .map((s) => ({ name: s, count: collections.filter((r) => displayStatus(r) === s).length }))
    .filter((s) => s.count > 0);

  const tooltipStyle = { background: c.card, border: `1px solid ${c.line}`, borderRadius: 8, color: c.text, fontSize: 12 };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <Panel title="AR Aging Distribution" sub="Open receivables by days past due">
        <div className="flex flex-col gap-3 pt-1">
          {aging.map((a) => (
            <div key={a.name}>
              <div className="flex justify-between text-xs mb-1">
                <span style={{ color: "var(--sub)" }}>{a.name}</span>
                <span className="font-semibold">{peso(a.value, 0)} <span style={{ color: "var(--faint)" }}>· {((a.value / agingTotal) * 100).toFixed(1)}%</span></span>
              </div>
              <div className="h-2.5 rounded-full" style={{ background: "var(--muted)" }}>
                <div className="h-2.5 rounded-full" style={{ width: `${(a.value / agingMax) * 100}%`, background: a.color }} />
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <div className="lg:col-span-2">
        <Panel title="Monthly AR Aging Schedule" sub="Open receivables per month-end by aging bucket; line = net AR after credits">
          {history.length < 2 ? (
            <Empty text={history.length ? "Upload more months of the NetSuite aging (your monthly workbook can be imported in one go) to see the trend." : "No uploads yet."} />
          ) : (
            <>
              <ResponsiveContainer width="100%" height={300}>
                <ComposedChart data={history}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis fontSize={11} tickFormatter={pesoShort} tickLine={false} axisLine={false} width={64} />
                  <Tooltip formatter={(v: number, name: string) => [peso(v), name]} contentStyle={tooltipStyle} cursor={{ fill: c.muted }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  {SERIES.map((s) => <Bar key={s.key} dataKey={s.key} name={s.label} stackId="aging" fill={s.color} />)}
                  <Line type="monotone" dataKey="net" name="Net AR" stroke={c.text} strokeWidth={2} dot={{ r: 3 }} />
                </ComposedChart>
              </ResponsiveContainer>
              <div className="overflow-auto mt-3">
                <table className="w-full min-w-[760px] text-xs">
                  <thead><tr className="border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
                    <th className="text-left p-2">Month-end</th><th className="text-right p-2">Receivable</th><th className="text-right p-2">Credits</th>
                    <th className="text-right p-2">Net AR</th><th className="text-right p-2">MoM change</th><th className="text-right p-2">Over 120</th>
                    <th className="text-right p-2">% over 120</th><th className="text-right p-2">Customers</th>
                  </tr></thead>
                  <tbody>
                    {history.map((h) => (
                      <tr key={h.asOf} className="border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                        <td className="p-2 font-semibold">{h.name}</td>
                        <td className="p-2 text-right">{peso(h.receivable, 0)}</td>
                        <td className="p-2 text-right">{peso(h.credits, 0)}</td>
                        <td className="p-2 text-right font-semibold">{peso(h.net, 0)}</td>
                        <td className="p-2 text-right" style={{ color: h.mom == null ? "var(--faint)" : h.mom > 0 ? "var(--danger)" : "var(--accent)" }}>
                          {h.mom == null ? "—" : `${h.mom > 0 ? "+" : ""}${peso(h.mom, 0)}`}
                        </td>
                        <td className="p-2 text-right">{peso(h.over_120, 0)}</td>
                        <td className="p-2 text-right">{h.receivable ? ((h.over_120 / h.receivable) * 100).toFixed(1) : "0.0"}%</td>
                        <td className="p-2 text-right">{h.customers}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Panel>
      </div>

      <Panel title="Top 10 Customers — Outstanding" sub="Open receivables, latest upload">
        <RankList rows={top10} valueKey="receivable" color={c.accent} />
      </Panel>

      <Panel title="Top 10 Overdue Accounts" sub="Ranked by amount over 120 days, then total overdue">
        <RankList rows={topOverdue} valueKey="overdue" color={c.danger} extra={(r) => `${pesoShort(r.over_120)} over 120 · oldest ${r.max_days_overdue}d`} />
      </Panel>

      <Panel title="Monthly Collection Performance" sub="Payments recorded vs amounts promised (last 6 months)">
        {collections.length === 0 ? (
          <Empty text="Record payments in Collection Monitoring to see this chart." />
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={months}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis fontSize={11} tickFormatter={pesoShort} tickLine={false} axisLine={false} width={60} />
              <Tooltip formatter={(v: number) => peso(v)} contentStyle={tooltipStyle} cursor={{ fill: c.muted }} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="promised" name="Promised" fill={c.sub} radius={[4, 4, 0, 0]} />
              <Bar dataKey="collected" name="Collected" fill={c.accent} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </Panel>

      <Panel title="Collection Status" sub="Follow-up records by status">
        {statusCounts.length === 0 ? (
          <Empty text="No follow-ups logged yet." />
        ) : (
          <div className="flex flex-col gap-2 pt-1">
            {statusCounts.map((s) => {
              const max = Math.max(...statusCounts.map((x) => x.count));
              return (
                <div key={s.name} className="flex items-center gap-3 text-xs">
                  <span className="w-40 shrink-0 truncate" style={{ color: "var(--sub)" }}>{s.name}</span>
                  <div className="flex-1 h-2 rounded-full" style={{ background: "var(--muted)" }}>
                    <div className="h-2 rounded-full" style={{ width: `${(s.count / max) * 100}%`, background: s.name === "Broken Promise" ? c.danger : c.accent }} />
                  </div>
                  <span className="w-8 text-right font-semibold">{s.count}</span>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}

function Panel({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="card p-4">
      <h2 className="font-display text-lg font-bold">{title}</h2>
      <p className="text-xs mb-3" style={{ color: "var(--sub)" }}>{sub}</p>
      {children}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="h-[180px] flex items-center justify-center text-sm text-center px-6" style={{ color: "var(--faint)" }}>{text}</div>;
}

function RankList({ rows, valueKey, color, extra }: { rows: any[]; valueKey: string; color: string; extra?: (r: any) => string }) {
  if (rows.length === 0) return <Empty text="No balances." />;
  const max = Math.max(...rows.map((r) => Number(r[valueKey])), 1);
  return (
    <div className="flex flex-col gap-2.5">
      {rows.map((r, i) => (
        <Link key={r.customer_id} href={`/dashboard/customers/${r.customer_id}`} className="group">
          <div className="flex justify-between gap-3 text-xs mb-1">
            <span className="truncate group-hover:underline"><span style={{ color: "var(--faint)" }}>{i + 1}.</span> {r.name}</span>
            <span className="font-semibold whitespace-nowrap">{peso(r[valueKey], 0)}</span>
          </div>
          <div className="h-1.5 rounded-full" style={{ background: "var(--muted)" }}>
            <div className="h-1.5 rounded-full" style={{ width: `${(Number(r[valueKey]) / max) * 100}%`, background: color }} />
          </div>
          {extra && <div className="text-[11px] mt-0.5" style={{ color: "var(--faint)" }}>{extra(r)}</div>}
        </Link>
      ))}
    </div>
  );
}
