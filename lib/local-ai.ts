// Talks to the local AI engine (llamafile 0.10.5) running on THIS computer.
// The request goes from your browser straight to 127.0.0.1, so the AR data in the prompt never
// leaves your PC, and it works whether the portal itself is opened locally or from Vercel.
// No API key and no paid service are used.

export const LOCAL_AI_URL = (process.env.NEXT_PUBLIC_LOCAL_AI_URL || "http://127.0.0.1:8081").replace(/\/+$/, "");

export class LocalAIUnavailable extends Error {}

/** "ready", "loading" (model still loading) or "offline" (engine not running or blocked by the browser). */
export async function localAIStatus(signal?: AbortSignal): Promise<"ready" | "loading" | "offline"> {
  try {
    const res = await fetch(`${LOCAL_AI_URL}/health`, { signal, cache: "no-store" });
    if (res.ok) return "ready";
    return res.status === 503 ? "loading" : "offline";
  } catch {
    return "offline";
  }
}

/** Streams the answer token by token. Resolves with the full text. */
export async function streamLocalAI(
  prompt: string,
  onText: (textSoFar: string) => void,
  opts: { signal?: AbortSignal; maxTokens?: number; temperature?: number } = {},
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${LOCAL_AI_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: opts.signal,
      body: JSON.stringify({
        model: "local",
        stream: true,
        max_tokens: opts.maxTokens ?? 700,
        temperature: opts.temperature ?? 0.1,
        messages: [{ role: "user", content: prompt }],
      }),
    });
  } catch (e: any) {
    if (e?.name === "AbortError") throw e;
    throw new LocalAIUnavailable("offline");
  }
  if (res.status === 503) throw new LocalAIUnavailable("loading");
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    throw new Error(`The local AI returned an error (${res.status}). ${detail.slice(0, 200)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "", text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return text;
      try {
        const delta = JSON.parse(data).choices?.[0]?.delta?.content;
        if (delta) { text += delta; onText(text); }
      } catch { /* ignore keep-alive or partial lines */ }
    }
  }
  return text;
}
