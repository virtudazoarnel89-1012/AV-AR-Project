// Shared helpers for AV Bank Reconciliation
export type BankAccount = {
  id: string; name: string; bank_name: string; account_last4: string | null; currency: string; gl_account: string | null;
  opening_date: string; bank_opening_balance: number; book_opening_balance: number; status: "Active" | "Inactive"; notes: string | null;
};
export type BankSummary = {
  bank_account_id: string; name: string; bank_name: string; account_last4: string | null; currency: string; status: string;
  bank_balance: number; book_balance: number; bank_lines: number; book_lines: number; matched: number; unmatched: number;
  suggested: number; open_exceptions: number; last_txn_date: string | null;
};
export const acctLabel = (a: { name: string; bank_name: string; account_last4: string | null }) =>
  `${a.name} · ${a.bank_name}${a.account_last4 ? ` ••${a.account_last4}` : ""}`;
export const money = (n: number | null | undefined, cur = "PHP") =>
  `${Number(n ?? 0) < 0 ? "-" : ""}${cur === "PHP" ? "₱" : cur + " "}${Math.abs(Number(n ?? 0)).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// share of lines (bank + book) that are matched
export const completion = (s: Pick<BankSummary, "matched" | "bank_lines" | "book_lines">) => {
  const total = Number(s.bank_lines) + Number(s.book_lines);
  return total ? Math.round((Number(s.matched) / total) * 1000) / 10 : 0;
};
