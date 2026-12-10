import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// AI summary of the AR position for one month-end (one or both business units).
// Needs ANTHROPIC_API_KEY in Vercel → Settings → Environment Variables (optional ANTHROPIC_MODEL).
// Only signed-in admins / AR specialists can call it, so outsiders can't spend your API credits.
// Only per-customer totals are sent — no addresses, TINs, emails or contact names.
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (!profile || !["admin", "ar_specialist"].includes(profile.role)) {
    return NextResponse.json({ error: "Only admins and AR specialists can use the AI summary." }, { status: 403 });
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: "AI summary isn't set up yet: add ANTHROPIC_API_KEY in Vercel → Settings → Environment Variables, then redeploy." }, { status: 500 });
  }

  let uploadIds: string[] = [], label = "";
  try {
    const body = await req.json();
    uploadIds = Array.isArray(body.uploadIds) ? body.uploadIds.slice(0, 4) : body.uploadId ? [body.uploadId] : [];
    label = String(body.label ?? "").slice(0, 80);
  } catch { return NextResponse.json({ error: "Invalid request body" }, { status: 400 }); }
  if (!uploadIds.length) return NextResponse.json({ error: "uploadIds required" }, { status: 400 });

  // Aggregate per customer (paged — Supabase returns at most 1000 rows per request)
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("invoice_aging")
      .select("customer_id, business_unit, balance, days_outstanding, customers(customer_code, name)")
      .in("upload_id", uploadIds).neq("balance", 0).order("id").range(from, from + 999);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  if (!rows.length) return NextResponse.json({ error: "No open items for this month-end." }, { status: 404 });

  type Agg = { name: string; unit: string; net: number; overdue: number; over90: number; maxDays: number; items: number };
  const by = new Map<string, Agg>();
  for (const r of rows) {
    const k = `${r.customer_id}|${r.business_unit}`;
    const a = by.get(k) ?? { name: `${r.customers?.customer_code ?? ""} ${r.customers?.name ?? ""}`.trim(), unit: r.business_unit, net: 0, overdue: 0, over90: 0, maxDays: 0, items: 0 };
    const b = Number(r.balance);
    a.net += b; a.items++;
    if (b > 0 && r.days_outstanding > 0) a.overdue += b;
    if (b > 0 && r.days_outstanding > 90) a.over90 += b;
    if (b > 0) a.maxDays = Math.max(a.maxDays, r.days_outstanding ?? 0);
    by.set(k, a);
  }
  const list = [...by.values()].sort((a, b) => b.net - a.net);
  const f = (n: number) => `₱${Math.round(n).toLocaleString("en-PH")}`;
  const total = list.reduce((s, a) => s + a.net, 0);
  const lines = list.slice(0, 60).map((a) => `${a.name} [${a.unit === "Vehicle" ? "CBU" : "Parts"}]: net ${f(a.net)}, overdue ${f(a.overdue)}, over 90 days ${f(a.over90)}, oldest ${a.maxDays} days, ${a.items} items`).join("\n");

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
      max_tokens: 900,
      messages: [{
        role: "user",
        content: `You are a senior credit & collection analyst at a Philippine automotive distributor. Below is the accounts receivable position ${label ? `(${label}) ` : ""}by customer. Total net AR ${f(total)} across ${list.length} customer-unit accounts.\n\n${lines}\n\nWrite a concise briefing for the AR supervisor in plain English:\n1. Overall position (2 sentences).\n2. Top 3-5 accounts to escalate this week, each with the reason and a concrete next action.\n3. Any pattern worth noting (concentration, a unit or brand with heavy 90+ days, unapplied credits = negative balances).\nUse short bullet points. Use peso amounts as given. Don't invent facts beyond the numbers.`,
      }],
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    return NextResponse.json({ error: `AI request failed (${response.status}). ${detail.slice(0, 200)}` }, { status: 502 });
  }
  const data = await response.json();
  return NextResponse.json({ summary: data.content?.map((c: any) => c.text).join("\n") ?? "No summary generated." });
}
