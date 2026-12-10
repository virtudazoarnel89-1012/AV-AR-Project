"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";

// "AI summary" button on the dashboard — briefing on the selected month-end and unit.
export default function AiSummary({ uploadIds, label }: { uploadIds: string[]; label: string }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/ai/summarize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uploadIds, label }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "AI summary failed.");
      setText(data.summary);
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  }

  return (
    <div className="no-print card p-4 mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles size={16} style={{ color: "var(--accent)" }} />
        <div className="font-semibold text-sm flex-1">AI briefing — {label}</div>
        <button onClick={run} disabled={busy} className="btn-accent">{busy ? "Thinking…" : text ? "Refresh" : "Generate AI summary"}</button>
      </div>
      {error && <div className="text-sm text-red-600 mt-2">{error}</div>}
      {text && <div className="text-sm mt-3 whitespace-pre-wrap leading-relaxed">{text}</div>}
      {!text && !error && <div className="text-xs mt-1" style={{ color: "var(--faint)" }}>Sends only customer codes, names and totals — no addresses, TINs or emails. Admins and AR specialists only.</div>}
    </div>
  );
}
