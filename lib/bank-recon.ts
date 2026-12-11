// AV Bank Reconciliation — the bank reconciliation statement for one account as of a period end.
//
//   Balance per bank statement                         S
//   + Deposits in transit      (book receipts not yet credited by the bank)
//   − Outstanding checks       (book disbursements not yet debited by the bank)
//   = Adjusted bank balance
//
//   Balance per books                                  K
//   + Bank credits not in books (interest, unrecorded collections)
//   − Bank debits not in books  (bank charges, auto-debits)
//   ± Amount differences on matched items (bank − book)
//   = Adjusted book balance
//
//   Unreconciled difference = adjusted bank − adjusted book  (must be 0.00 before approval)
//
// A line counts as "reconciled" only if it is in an APPROVED match whose other lines are also dated
// on or before the period end. Suggested matches don't count until a person approves them.
export type RLine = { id: string; source: "bank" | "book"; txn_date: string; amount: number; reference: string | null; description: string | null;
  memo?: string | null; status: string; category: string | null; remarks?: string | null; auto_note?: string | null };
export type RMatch = { id: string; difference: number; match_type: string; auto_note?: string | null; remarks?: string | null; items: { id: string; source: "bank" | "book"; txn_date: string }[] };
export type ReconResult = ReturnType<typeof computeRecon>;

const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = (a: { amount: number }[]) => r2(a.reduce((s, x) => s + Number(x.amount), 0));

export function computeRecon(opts: {
  bankOpening: number; bookOpening: number; openingDate: string; periodEnd: string; statementBalance?: number | null;
  lines: RLine[]; matches: RMatch[];
}) {
  const lines = opts.lines.filter((l) => l.status !== "Excluded" && l.txn_date >= opts.openingDate && l.txn_date <= opts.periodEnd);
  const late = new Set<string>();             // matched, but the other side is after the period end → still outstanding
  const reconciledMatches: RMatch[] = [];
  for (const m of opts.matches) {
    const after = m.items.some((i) => i.txn_date > opts.periodEnd);
    const inside = m.items.filter((i) => i.txn_date <= opts.periodEnd);
    if (!inside.length) continue;
    if (after) inside.forEach((i) => late.add(i.id)); else reconciledMatches.push(m);
  }
  const open = (l: RLine) => l.status !== "Matched" || late.has(l.id);
  const bank = lines.filter((l) => l.source === "bank"), book = lines.filter((l) => l.source === "book");
  const bankBal = r2(opts.bankOpening + sum(bank)), bookBal = r2(opts.bookOpening + sum(book));
  const S = opts.statementBalance === null || opts.statementBalance === undefined || isNaN(Number(opts.statementBalance)) ? bankBal : r2(Number(opts.statementBalance));

  const dit = book.filter((l) => open(l) && l.amount > 0);
  const oc = book.filter((l) => open(l) && l.amount < 0);
  const bankCredits = bank.filter((l) => open(l) && l.amount > 0);
  const bankDebits = bank.filter((l) => open(l) && l.amount < 0);
  const discrepancies = reconciledMatches.filter((m) => Math.abs(Number(m.difference)) >= 0.005);
  const diffTotal = r2(discrepancies.reduce((s, m) => s + Number(m.difference), 0));

  const adjBank = r2(S + sum(dit) + sum(oc));
  const adjBook = r2(bookBal + sum(bankCredits) + sum(bankDebits) + diffTotal);
  const matchedLines = lines.filter((l) => !open(l)).length;
  return {
    periodEnd: opts.periodEnd, statementBalance: S, computedBankBalance: bankBal, statementVsComputed: r2(S - bankBal), bookBalance: bookBal,
    depositsInTransit: dit, outstandingChecks: oc,
    bankCreditsNotInBooks: bankCredits, bankDebitsNotInBooks: bankDebits,
    interest: bankCredits.filter((l) => l.category === "Interest income"), bankCharges: bankDebits.filter((l) => l.category === "Bank charge"),
    discrepancies, diffTotal,
    totals: { dit: sum(dit), oc: sum(oc), bankCredits: sum(bankCredits), bankDebits: sum(bankDebits) },
    adjustedBank: adjBank, adjustedBook: adjBook, unreconciled: r2(adjBank - adjBook),
    counts: { bank: bank.length, book: book.length, matched: matchedLines, open: lines.length - matchedLines,
      suggested: lines.filter((l) => l.status === "Suggested").length,
      duplicates: lines.filter((l) => l.category === "Duplicate").length },
    completion: lines.length ? Math.round((matchedLines / lines.length) * 1000) / 10 : 100,
  };
}

// Load everything computeRecon needs for one account (client-side, uses the signed-in user's access)
export async function loadReconData(supabase: any, fetchAll: any, accountId: string, from: string, to: string) {
  const [lines, matches] = await Promise.all([
    fetchAll((f: number, t: number) => supabase.from("bank_transactions")
      .select("id, source, txn_date, amount, reference, description, memo, status, category, remarks, auto_note, resolution")
      .eq("bank_account_id", accountId).gte("txn_date", from).lte("txn_date", to).neq("status", "Excluded").order("txn_date").order("id").range(f, t)),
    fetchAll((f: number, t: number) => supabase.from("bank_matches")
      .select("id, difference, match_type, auto_note, remarks, bank_total, book_total, confidence, decided_at, bank_match_items(bank_transactions(id, source, txn_date, reference, description, memo, amount))")
      .eq("bank_account_id", accountId).eq("status", "Approved").order("id").range(f, t)),
  ]);
  const ms: (RMatch & { raw: any })[] = matches.map((m: any) => ({
    id: m.id, difference: Number(m.difference), match_type: m.match_type, auto_note: m.auto_note, remarks: m.remarks, raw: m,
    items: (m.bank_match_items ?? []).map((i: any) => i.bank_transactions).filter(Boolean).map((t: any) => ({ id: t.id, source: t.source, txn_date: t.txn_date })),
  }));
  return { lines: lines as RLine[], matches: ms };
}

export const monthEnd = (ym: string) => { const [y, m] = ym.split("-").map(Number); const d = new Date(Date.UTC(y, m, 0)); return d.toISOString().slice(0, 10); };
