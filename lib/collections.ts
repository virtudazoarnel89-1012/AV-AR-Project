// Shared collection rules — used by Collection Monitoring, the Dashboard and Customer 360.
import { todayISO } from "@/lib/fetch-all";

export const COLLECTION_STATUSES = [
  "Not Yet Contacted", "For Follow-up", "Email Sent", "Awaiting Response", "Payment Promised",
  "Under Negotiation", "For Reconciliation", "Partially Paid", "Fully Paid", "Escalated", "For Management Review",
] as const;

export const CONTACT_MODES = ["Call", "Email", "SMS / Viber", "Visit", "Letter", "Other"] as const;

// Tailwind classes (dark mode is mapped in globals.css)
export const STATUS_STYLE: Record<string, string> = {
  "Not Yet Contacted": "bg-slate-100 text-slate-600",
  "For Follow-up": "bg-slate-100 text-slate-600",
  "Email Sent": "bg-blue-50 text-blue-700",
  "Awaiting Response": "bg-blue-50 text-blue-700",
  "Payment Promised": "bg-emerald-50 text-emerald-700",
  "Under Negotiation": "bg-amber-50 text-amber-700",
  "For Reconciliation": "bg-amber-50 text-amber-700",
  "Partially Paid": "bg-amber-50 text-amber-700",
  "Fully Paid": "bg-emerald-50 text-emerald-700",
  "Escalated": "bg-red-50 text-red-700",
  "For Management Review": "bg-red-50 text-red-700",
  "Broken Promise": "bg-red-100 text-red-700",
};

type C = { status: string; promise_to_pay?: string | null; follow_up_date?: string | null; next_follow_up_date?: string | null };

export const isClosed = (c: C) => c.status === "Fully Paid";
export const isPromise = (c: C) => c.status === "Payment Promised" || c.status === "Partially Paid";
export const isBroken = (c: C) => !!c.promise_to_pay && c.promise_to_pay < todayISO() && isPromise(c);
// The date the next action is due: next follow-up if set, otherwise the follow-up date.
export const dueDate = (c: C) => c.next_follow_up_date || c.follow_up_date || null;
export const isOverdueFollowUp = (c: C) => { const d = dueDate(c); return !!d && d < todayISO() && !isClosed(c); };
export const isDueToday = (c: C) => dueDate(c) === todayISO() && !isClosed(c);
export const isAwaiting = (c: C) => c.status === "Email Sent" || c.status === "Awaiting Response";
export const needsEscalation = (c: C) => c.status === "Escalated" || c.status === "For Management Review";
export const displayStatus = (c: C) => (isBroken(c) ? "Broken Promise" : c.status);
