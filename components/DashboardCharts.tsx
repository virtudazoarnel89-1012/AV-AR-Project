"use client";

import {
  LineChart, Line, BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis,
  CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";

const AGE_COLORS: Record<string, string> = {
  Current: "#0FA968", "1-30": "#E8B93A", "31-60": "#E8931A", "61-90": "#E8641A", "91-120": "#D8432E", "120+": "#B01E2E",
};

export default function DashboardCharts({ invoices, uploads }: { invoices: any[]; uploads: any[] }) {
  const agingDist = Object.keys(AGE_COLORS)
    .map((b) => ({
      name: b,
      value: invoices.filter((i) => i.aging_bucket === b && Number(i.balance) > 0).reduce((s, i) => s + Number(i.balance), 0),
    }))
    .filter((d) => d.value > 0);

  const uploadActivity = uploads.map((u) => ({ name: `${u.reporting_month?.slice(0, 3)}`, files: 1 }));

  const trend = [{ month: "This month", collected: 0 }];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="font-bold text-sm mb-2.5">Monthly Collection Trend</div>
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={trend}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="month" fontSize={11} />
            <YAxis fontSize={11} />
            <Tooltip />
            <Line type="monotone" dataKey="collected" stroke="#0FA968" strokeWidth={2.5} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="font-bold text-sm mb-2.5">Aging Distribution</div>
        <ResponsiveContainer width="100%" height={220}>
          <PieChart>
            <Pie data={agingDist} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={(d) => d.name}>
              {agingDist.map((d, i) => <Cell key={i} fill={AGE_COLORS[d.name]} />)}
            </Pie>
            <Tooltip />
          </PieChart>
        </ResponsiveContainer>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 lg:col-span-2">
        <div className="font-bold text-sm mb-2.5">Monthly Upload Activity</div>
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={uploadActivity}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="name" fontSize={11} />
            <YAxis fontSize={11} allowDecimals={false} />
            <Tooltip />
            <Bar dataKey="files" fill="#0FA968" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
