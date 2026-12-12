"use client";

import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { LOCAL_AI_URL, LocalAIUnavailable, localAIStatus, streamLocalAI } from "@/lib/local-ai";

type EngineState = "checking" | "ready" | "loading" | "offline";

// "AI briefing" on the dashboard — written by the local AI engine on this PC (llamafile 0.10.5).
export default function AiSummary({ uploadIds, label }: { uploadIds: string[]; label: string }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "preparing" | "writing">("");
  const [engine, setEngine] = useState<EngineState>("checking");
  const abortRef = useRef<AbortController | null>(null);

  async function check() {
    setEngine("checking");
    setEngine(await localAIStatus());
  }
  useEffect(() => { check(); return () => abortRef.current?.abort(); }, []);

  async function run() {
    setBusy("preparing"); setError(null); setText(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const res = await fetch("/api/ai/summarize", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadIds, label }), signal: ac.signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not prepare the AI briefing.");
      setBusy("writing");
      const full = await streamLocalAI(data.prompt, (t) => setText(t), { signal: ac.signal });
      setText(full || "The local AI returned an empty answer. Try again.");
      setEngine("ready");
    } catch (e: any) {
      if (e?.name === "AbortError") { /* stopped by the user: keep the partial text */ }
      else if (e instanceof LocalAIUnavailable) {
        setEngine(e.message === "loading" ? "loading" : "offline");
        setError(e.message === "loading"
          ? "The local AI is still loading its model. Wait a few seconds and try again."
          : "The local AI is not reachable. See the steps below.");
      } else setError(e?.message ?? "AI summary failed.");
    }
    abortRef.current = null;
    setBusy("");
  }

  const stop = () => abortRef.current?.abort();

  return (
    <div className="no-print card p-4 mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles size={16} style={{ color: "var(--accent)" }} />
        <div className="font-semibold text-sm flex-1">AI briefing — {label}</div>
        <span className="text-xs" style={{ color: "var(--faint)" }} title={LOCAL_AI_URL}>
          Local AI: {engine === "checking" ? "checking…" : engine === "ready" ? "ready" : engine === "loading" ? "loading model…" : "not running"}
        </span>
        {busy
          ? <button onClick={stop} className="btn-ghost">Stop</button>
          : engine === "offline"
            ? <button onClick={check} className="btn-ghost">Check again</button>
            : null}
        <button onClick={run} disabled={!!busy || engine === "checking"} className="btn-accent">
          {busy === "preparing" ? "Preparing…" : busy === "writing" ? "Writing…" : text ? "Refresh" : "Generate AI summary"}
        </button>
      </div>

      {error && <div className="text-sm text-red-600 mt-2">{error}</div>}
      {busy === "writing" && !text && (
        <div className="text-xs mt-2" style={{ color: "var(--faint)" }}>
          Reading the figures… on a normal PC the first words appear after 15–60 seconds.
        </div>
      )}
      {text && <div className="text-sm mt-3 whitespace-pre-wrap leading-relaxed">{text}</div>}

      {engine === "offline" && !busy && (
        <div className="text-xs mt-2 leading-relaxed" style={{ color: "var(--faint)" }}>
          The AI briefing runs on this computer, without internet or paid services. To turn it on:
          double-click <b>local-ai\Start-AI.bat</b> (first time: run <b>local-ai\Setup-AI.bat</b>),
          or open AV AI Assistant, which uses the same engine. If the engine is running but this still says
          "not running", allow this site to access <b>apps on this device / local network</b> when the browser
          asks (padlock icon in the address bar → Site settings). Engine address: {LOCAL_AI_URL}
        </div>
      )}
      {!text && !error && engine !== "offline" && (
        <div className="text-xs mt-1" style={{ color: "var(--faint)" }}>
          Written by the local AI on this PC — nothing is sent to an AI service. Uses only customer codes, names
          and totals. Admins and AR specialists only. Check important points against the figures above.
        </div>
      )}
    </div>
  );
}
