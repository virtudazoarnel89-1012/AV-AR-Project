import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { buildArBriefingPrompt } from "@/lib/ai-briefing";

// Prepares the AI briefing prompt for one month-end (one or both business units).
// The briefing is written by the LOCAL AI engine (llamafile 0.10.5 + Qwen) on the user's PC —
// no paid API and no API key. Only signed-in admins / AR specialists can request it.
// The prompt holds only per-customer totals — no addresses, TINs, emails or contact names.
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (!profile || !["admin", "ar_specialist"].includes(profile.role)) {
    return NextResponse.json({ error: "Only admins and AR specialists can use the AI summary." }, { status: 403 });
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

  // The AI itself runs on the user's own PC (llamafile). This route only checks who is asking and
  // prepares the prompt; the browser sends it to the local engine, so no data goes to an AI service.
  const { prompt, accounts, total } = buildArBriefingPrompt(rows, label);
  return NextResponse.json({ prompt, accounts, total });
}
