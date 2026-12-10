// The three SOA email templates from the AV-AR blueprint.
// Placeholders: [Customer Name], [Cutoff Date], [Amount Due], [Sender Name], [Company Name]
export const SOA_TEMPLATES = [
  {
    key: "regular",
    label: "Regular SOA submission",
    subject: "Statement of Account as of [Cutoff Date]",
    body: `Dear [Customer Name],

Good day!

Please find attached the Statement of Account reflecting your outstanding balance in our records as of [Cutoff Date], amounting to [Amount Due].

Kindly review the attached statement and confirm whether the balances are in agreement with your records.

Should there be any discrepancies or payments not yet reflected, kindly provide the corresponding payment details and supporting documents for our reconciliation.

We would appreciate your confirmation and assistance in settling any outstanding balances.

Thank you for your continued cooperation.

Best regards,
[Sender Name]
Accounts Receivable Department
[Company Name]`,
  },
  {
    key: "followup",
    label: "Outstanding balance follow-up",
    subject: "Follow-up on Outstanding Balance – [Customer Name]",
    body: `Dear [Customer Name],

Good day!

We would like to kindly follow up on the outstanding balance of [Amount Due] reflected in the attached Statement of Account as of [Cutoff Date].

May we request an update regarding the payment status and your expected settlement date?

If payment has already been made, kindly provide the corresponding deposit slip or proof of payment for our verification and reconciliation.

Your prompt response would be greatly appreciated.

Thank you.

Best regards,
[Sender Name]
Accounts Receivable Department
[Company Name]`,
  },
  {
    key: "confirmation",
    label: "SOA confirmation and reconciliation",
    subject: "Request for SOA Confirmation and Account Reconciliation – [Customer Name]",
    body: `Dear [Customer Name],

Good day!

Attached is our Statement of Account as of [Cutoff Date] for your review and reconciliation. It shows a balance of [Amount Due] in our records.

May we kindly request your confirmation if the outstanding balances reflected in our records are consistent with yours?

Should you identify any discrepancies, please provide the corresponding invoice references, payment details, or other supporting documents so we can properly investigate and reconcile the account.

We would appreciate receiving your feedback at your earliest convenience.

Thank you for your assistance and cooperation.

Best regards,
[Sender Name]
Accounts Receivable Department
[Company Name]`,
  },
] as const;

export function fillTemplate(text: string, values: Record<string, string>) {
  return text.replace(/\[(Customer Name|Cutoff Date|Amount Due|Sender Name|Company Name)\]/g, (_, k) => values[k] ?? `[${k}]`);
}

export const DEFAULT_SOA_NOTE =
  "Please examine this statement and report any discrepancy within fifteen (15) days from receipt; otherwise, the balance shown will be considered correct. Kindly disregard this statement if payment has already been made, and send us the proof of payment for proper application.";
