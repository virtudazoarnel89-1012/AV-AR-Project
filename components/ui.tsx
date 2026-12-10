"use client";

import { X, CheckCircle2, AlertTriangle } from "lucide-react";

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end md:items-center justify-center" onClick={onClose}>
      <div
        className={`card w-full ${wide ? "md:max-w-2xl" : "md:max-w-lg"} rounded-b-none md:rounded-2xl p-4 flex flex-col gap-3 max-h-[92vh] overflow-y-auto`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="font-display text-lg font-bold">{title}</div>
          <button onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div>
      <label className="text-xs font-semibold block mb-1" style={{ color: "var(--sub)" }}>{label}</label>
      {children}
      {hint && <div className="text-[11px] mt-0.5" style={{ color: "var(--faint)" }}>{hint}</div>}
    </div>
  );
}

export function Notice({ message, onClose }: { message: { kind: "ok" | "error"; text: string } | null; onClose: () => void }) {
  if (!message) return null;
  return (
    <div className={`flex items-start gap-2 rounded-xl p-3 text-sm ${message.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
      {message.kind === "ok" ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
      <div className="flex-1">{message.text}</div>
      <button onClick={onClose} aria-label="Dismiss"><X size={14} /></button>
    </div>
  );
}

export function Badge({ className, children }: { className?: string; children: React.ReactNode }) {
  return <span className={`text-xs font-semibold px-2 py-0.5 rounded-full whitespace-nowrap h-fit ${className ?? "bg-slate-100 text-slate-600"}`}>{children}</span>;
}

export function Stat({ label, value, tone, sub }: { label: string; value: string; tone?: "danger" | "accent"; sub?: string }) {
  return (
    <div className="card p-3.5">
      <div className="text-xs font-semibold" style={{ color: "var(--sub)" }}>{label}</div>
      <div className="font-display text-lg font-bold mt-0.5" style={{ color: tone === "danger" ? "var(--danger)" : tone === "accent" ? "var(--accent)" : "var(--text)" }}>{value}</div>
      {sub && <div className="text-[11px]" style={{ color: "var(--faint)" }}>{sub}</div>}
    </div>
  );
}
