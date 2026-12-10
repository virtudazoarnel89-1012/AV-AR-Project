import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// AI feature: summarizes an uploaded AR file's data (already parsed into `invoices`)
// and flags overdue customers / at-risk invoices using Claude.
//
// Requires ANTHROPIC_API_KEY in your environment (see .env.example).
// Only signed-in admins / AR specialists can call it, so outsiders can't spend your API credits.
export async function POST(req: NextRequest) {
  const supabase = await createClient();

  // 1. Must be logged in
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  // 2. Must be an admin or AR specialist
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  if (!profile || !["admin", "ar_specialist"].includes(profile.role)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: "AI is not configured (ANTHROPIC_API_KEY missing)" }, { status: 500 });
  }

  let uploadId: string | undefined;
  try {
    ({ uploadId } = await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  if (!uploadId) return NextResponse.json({ error: "uploadId required" }, { status: 400 });

  const { data: invoices } = await supabase
    .from("invoice_aging")
    .select("invoice_number, balance, days_outstanding, aging_bucket, customer_id")
    .eq("upload_id", uploadId)
    .gt("balance", 0)
    .limit(500);

  if (!invoices || invoices.length === 0) {
    return NextResponse.json({ error: "No open invoices found for this upload" }, { status: 404 });
  }

  const summaryInput = invoices
    .map((i) => `${i.invoice_number}: balance ₱${i.balance}, ${i.days_outstanding} days past due (${i.aging_bucket})`)
    .join("\n");

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      max_tokens: 1000,
      messages: [
        {
          role: "user",
          content: `You are an AR analyst. Given this list of open invoices, write a short (5-8 sentence) plain-English summary highlighting: total exposure, which accounts are most at risk, and which need immediate escalation.\n\n${summaryInput}`,
        },
      ],
    }),
  });

  if (!response.ok) {
    return NextResponse.json({ error: `AI request failed (${response.status})` }, { status: 502 });
  }

  const data = await response.json();
  const summary = data.content?.map((c: any) => c.text).join("\n") ?? "No summary generated.";

  return NextResponse.json({ summary });
}
