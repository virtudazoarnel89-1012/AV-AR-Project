"use client";

import Link from "next/link";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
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
    { name: "31–60", value: total("d31_60"), color: c.warn },
    { name: "61–90", value: total("d61_90"), color: "#fb923c" },
    { name: "Over 90", value: total("over_90"), color: c.danger },
  ];
  const agingMax = Math.max(...aging.map((a) => a.value), 1);
  const agingTotal = aging.reduce((s, a) => s + a.value, 0) || 1;

  // AR history: one point per monthly upload
  const history = uploadTotals.map((u) => ({
    name: `${(u.reporting_month ?? "").slice(0, 3)} ${String(u.reporting_year).slice(2)}`,
    receivable: Number(u.receivable), overdue: Number(u.overdue_at_period_end),
  }));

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
  const topOverdue = [...summary].sort((a, b) => Number(b.over_90) - Number(a.over_90) || Number(b.overdue) - Number(a.overdue)).filter((r) => Number(r.overdue) > 0).slice(0, 10);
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

      <Panel title="Historical AR" sub="Receivable vs overdue per monthly upload">
        {history.length < 2 ? (
          <Empty text={history.length ? "Upload another month's aging to see the trend." : "No uploads yet."} />
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={history}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis fontSize={11} tickFormatter={pesoShort} tickLine={false} axisLine={false} width={60} />
              <Tooltip formatter={(v: number) => peso(v)} contentStyle={tooltipStyle} cursor={{ fill: c.muted }} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="receivable" name="Receivable" fill={c.info} radius={[4, 4, 0, 0]} />
              <Bar dataKey="overdue" name="Overdue" fill={c.danger} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </Panel>

      <Panel title="Top 10 Customers — Outstanding" sub="Open receivables, latest upload">
        <RankList rows={top10} valueKey="receivable" color={c.accent} />
      </Panel>

      <Panel title="Top 10 Overdue Accounts" sub="Ranked by amount over 90 days">
        <RankList rows={topOverdue} valueKey="overdue" color={c.danger} extra={(r) => `${pesoShort(r.over_90)} over 90 · oldest ${r.max_days_overdue}d`} />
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
