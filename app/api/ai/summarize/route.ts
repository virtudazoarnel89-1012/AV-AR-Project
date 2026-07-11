import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Bonus AI feature: summarizes an uploaded AR file's data (already parsed into `invoices`)
// and flags overdue customers / at-risk invoices using Claude.
//
// Requires ANTHROPIC_API_KEY in your environment (see .env.example).
export async function POST(req: NextRequest) {
  const { uploadId } = await req.json();
  if (!uploadId) return NextResponse.json({ error: "uploadId required" }, { status: 400 });

  const supabase = await createClient();
  const { data: invoices } = await supabase
    .from("invoice_aging")
    .select("invoice_number, balance, days_outstanding, aging_bucket, customer_id")
    .eq("upload_id", uploadId);

  if (!invoices || invoices.length === 0) {
    return NextResponse.json({ error: "No invoices found for this upload" }, { status: 404 });
  }

  const summaryInput = invoices
    .map((i) => `${i.invoice_number}: balance ₱${i.balance}, ${i.days_outstanding} days overdue (${i.aging_bucket})`)
    .join("\n");

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY!,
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

  const data = await response.json();
  const summary = data.content?.map((c: any) => c.text).join("\n") ?? "No summary generated.";

  return NextResponse.json({ summary });
}
