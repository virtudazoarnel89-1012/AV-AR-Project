export default function KPICard({
  icon, label, value, sub,
}: { icon: React.ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-2">
      <div className="flex justify-between items-start">
        <span className="text-xs font-semibold text-slate-500">{label}</span>
        <span className="text-emerald-600">{icon}</span>
      </div>
      <div className="text-xl font-bold text-navy-900">{value}</div>
      {sub && <div className="text-[11px] text-slate-400">{sub}</div>}
    </div>
  );
}
