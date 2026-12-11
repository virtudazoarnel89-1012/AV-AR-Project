// AV Bank Reconciliation — Phase 3: matching engine.
// Pure function: takes unmatched bank and book lines, returns SUGGESTED matches with a confidence score
// and the reason. It never approves anything — a person approves or rejects every suggestion.
//
// Passes, strongest first (a line is used in at most one suggestion):
//   1 Exact             same amount + same date + same reference (100) / no reference either side (92)
//   2 Reference         same reference + same amount, dates within tolerance (96 − 1/day)
//   3 Date tolerance    same amount, dates within tolerance, no reference link (85 − 3/day, −15 if ambiguous)
//   4 Fuzzy description same amount, dates within 3× tolerance, similar descriptions (60–85)
//   5 Many-to-one       2–5 lines on one side add up exactly to one line on the other, dates within tolerance (70–80)
//   6 Partial           same reference but different amount → suggested with the difference (55)
//   7 Near amount       no reference, difference ≤ ₱1,000 or exactly a CWT %, within tolerance (45–55, labelled Partial)
export type MLine = { id: string; source: "bank" | "book"; txn_date: string; amount: number; reference: string | null; description: string | null; memo?: string | null };
export type Suggestion = {
  match_type: "Exact" | "Reference" | "Date tolerance" | "Fuzzy description" | "Partial" | "Many bank to one book" | "One bank to many book";
  confidence: number; bankIds: string[]; bookIds: string[]; bank_total: number; book_total: number; difference: number; reason: string;
  auto_note: string | null;   // plain-language explanation of differences, timing and memo links
};
export type MatchOptions = { toleranceDays: number; fuzzyThreshold: number; maxGroup: number };
export const DEFAULT_OPTIONS: MatchOptions = { toleranceDays: 5, fuzzyThreshold: 0.55, maxGroup: 5 };

const cents = (n: number) => Math.round(n * 100);
const dayNo = (iso: string) => Math.round(Date.parse(iso + "T00:00:00Z") / 864e5);
const STOP = new Set(["the", "and", "for", "of", "to", "from", "payment", "pmt", "ref", "no", "inv", "invoice", "ck", "chk", "check", "php", "inc", "corp", "co"]);
const words = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));

// Reference keys: each reference token, plus long digit runs found in reference or description
// ("CK# 1000173996" on the bank side links to "CK-1000173996" or "1000173996" in the books).
export function refKeys(l: Pick<MLine, "reference" | "description" | "memo">): Set<string> {
  const keys = new Set<string>();
  for (const tok of (l.reference ?? "").split(/[\/,;|]+/)) {
    const t = tok.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (t.length >= 3) { const d = t.replace(/^[A-Z]+/, "").replace(/^0+/, ""); keys.add(d.length >= 3 ? d : t); }
  }
  // long numbers in the description or memo (check no., deposit slip, OR / SI no. written in the NetSuite memo)
  for (const m of `${l.reference ?? ""} ${l.description ?? ""} ${l.memo ?? ""}`.matchAll(/\d{5,}/g)) keys.add(m[0].replace(/^0+/, ""));
  // short document numbers written in the memo like "OR 1201, OR-1202" or "DS#4521"
  for (const m of (l.memo ?? "").toUpperCase().matchAll(/\b(?:OR|SI|AR|CR|DS|DEP|CK|CHK|CHECK|REF|INV)\s*[#:.\-]?\s*0*(\d{3,})/g)) keys.add(m[1]);
  return keys;
}
const shareRef = (a: Set<string>, b: Set<string>) => { for (const k of a) if (b.has(k)) return true; return false; };

// Description similarity 0..1 (Dice coefficient on meaningful words)
export function similarity(a: string | null, b: string | null) {
  const A = new Set(words(a)), B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let both = 0; for (const w of A) if (B.has(w)) both++;
  return (2 * both) / (A.size + B.size);
}

export function runMatching(bankIn: MLine[], bookIn: MLine[], opt: MatchOptions = DEFAULT_OPTIONS): Suggestion[] {
  type L = MLine & { c: number; d: number; keys: Set<string>; used: boolean };
  const prep = (l: MLine): L => ({ ...l, c: cents(Number(l.amount)), d: dayNo(l.txn_date), keys: refKeys(l), used: false });
  const bank = bankIn.map(prep), book = bookIn.map(prep);
  const out: Suggestion[] = [];
  const byAmount = new Map<number, L[]>();
  for (const b of book) { const arr = byAmount.get(b.c) ?? []; arr.push(b); byAmount.set(b.c, arr); }
  const tol = opt.toleranceDays;
  const add = (type: Suggestion["match_type"], conf: number, bk: L[], bo: L[], reason: string) => {
    bk.forEach((x) => (x.used = true)); bo.forEach((x) => (x.used = true));
    const bt = bk.reduce((s, x) => s + x.c, 0) / 100, ot = bo.reduce((s, x) => s + x.c, 0) / 100;
    out.push({ match_type: type, confidence: Math.max(1, Math.min(100, Math.round(conf))), bankIds: bk.map((x) => x.id), bookIds: bo.map((x) => x.id),
      bank_total: bt, book_total: ot, difference: Math.round((bt - ot) * 100) / 100, reason, auto_note: matchNote(bk, bo, bt, ot) });
  };
  const free = (arr: L[] | undefined) => (arr ?? []).filter((x) => !x.used);
  const sim = (a: L, b: L) => similarity(`${a.description ?? ""} ${a.memo ?? ""}`, `${b.description ?? ""} ${b.memo ?? ""}`);
  const days = (a: L, b: L) => Math.abs(a.d - b.d);

  // 1 Exact
  for (const k of bank) {
    if (k.used) continue;
    const c = free(byAmount.get(k.c)).filter((b) => b.d === k.d);
    const withRef = c.find((b) => shareRef(k.keys, b.keys));
    if (withRef) { add("Exact", 100, [k], [withRef], "Same amount, date and reference"); continue; }
    const noRefs = c.filter((b) => !k.keys.size || !b.keys.size);
    if (noRefs.length === 1 && c.length === 1) add("Exact", 92, [k], [noRefs[0]], "Same amount and date (no reference to compare)");
  }
  // 2 Reference, same amount within tolerance
  for (const k of bank) {
    if (k.used || !k.keys.size) continue;
    const c = free(byAmount.get(k.c)).filter((b) => days(k, b) <= tol && shareRef(k.keys, b.keys)).sort((a, b) => days(k, a) - days(k, b));
    if (c[0]) add("Reference", 96 - days(k, c[0]), [k], [c[0]], `Same reference and amount, ${days(k, c[0])} day(s) apart`);
  }
  // 3 Date tolerance, same amount
  for (const k of bank) {
    if (k.used) continue;
    const c = free(byAmount.get(k.c)).filter((b) => days(k, b) <= tol)
      .sort((a, b) => days(k, a) - days(k, b) || sim(k, b) - sim(k, a));
    if (!c.length) continue;
    const best = c[0], ambiguous = c.filter((b) => days(k, b) === days(k, best)).length > 1;
    const conflict = k.keys.size > 0 && best.keys.size > 0 && !shareRef(k.keys, best.keys);
    const bonus = sim(k, best) >= 0.5 ? 5 : 0;
    add("Date tolerance", 85 - 3 * days(k, best) + bonus - (ambiguous ? 15 : 0) - (conflict ? 20 : 0), [k], [best],
      `Same amount, ${days(k, best)} day(s) apart${conflict ? " — but the references are different" : ""}${ambiguous ? " — other lines with the same amount also fit, check carefully" : ""}`);
  }
  // 4 Fuzzy description, same amount, wider window
  for (const k of bank) {
    if (k.used) continue;
    const c = free(byAmount.get(k.c)).filter((b) => days(k, b) <= tol * 3)
      .map((b) => ({ b, s: sim(k, b) })).filter((x) => x.s >= opt.fuzzyThreshold).sort((a, b) => b.s - a.s);
    if (c[0]) add("Fuzzy description", 60 + 25 * c[0].s - Math.min(10, days(k, c[0].b) / 2), [k], [c[0].b],
      `Same amount, descriptions ${Math.round(c[0].s * 100)}% alike, ${days(k, c[0].b)} day(s) apart`);
  }
  // 5 Groups: one line = sum of several lines on the other side (same sign, within tolerance)
  const group = (singles: L[], many: L[], type: Suggestion["match_type"], singleIsBank: boolean) => {
    for (const s of singles) {
      if (s.used) continue;
      const pool = many.filter((m) => !m.used && Math.sign(m.c) === Math.sign(s.c) && Math.abs(m.c) < Math.abs(s.c) && days(s, m) <= tol)
        .sort((a, b) => days(s, a) - days(s, b)).slice(0, 14);
      if (pool.length < 2) continue;
      let found: L[] | null = null;
      const dfs = (start: number, sum: number, pick: L[]) => {
        if (found || pick.length > opt.maxGroup) return;
        if (sum === s.c && pick.length >= 2) { found = [...pick]; return; }
        for (let i = start; i < pool.length && !found; i++) {
          const next = sum + pool[i].c;
          if (Math.abs(next) > Math.abs(s.c)) continue;
          pick.push(pool[i]); dfs(i + 1, next, pick); pick.pop();
        }
      };
      dfs(0, 0, []);
      if (found) {
        const f = found as L[];
        const refBonus = f.some((m) => shareRef(m.keys, s.keys)) ? 10 : 0;
        add(type, 70 + refBonus - f.length, singleIsBank ? [s] : f, singleIsBank ? f : [s], `${f.length} ${singleIsBank ? "book" : "bank"} lines add up exactly to one ${singleIsBank ? "bank" : "book"} line`);
      }
    }
  };
  group(bank, book, "One bank to many book", true);
  group(book, bank, "Many bank to one book", false);
  // 6 Partial: same reference, different amount
  for (const k of bank) {
    if (k.used || !k.keys.size) continue;
    const c = book.filter((b) => !b.used && Math.sign(b.c) === Math.sign(k.c) && days(k, b) <= tol * 3 && shareRef(k.keys, b.keys)).sort((a, b) => Math.abs(a.c - k.c) - Math.abs(b.c - k.c));
    if (c[0]) add("Partial", 55, [k], [c[0]], `Same reference but amounts differ by ${((k.c - c[0].c) / 100).toLocaleString("en-PH", { minimumFractionDigits: 2 })}`);
  }
  // 7 Near amount (no reference link): small difference (≤ ₱1,000) or exactly a CWT rate, dates within tolerance.
  //   Low confidence on purpose — it's there so short deposits (charges / CWT) get a note instead of two loose lines.
  for (const k of bank) {
    if (k.used) continue;
    const c = book.filter((b) => !b.used && Math.sign(b.c) === Math.sign(k.c) && days(k, b) <= tol).map((b) => {
      const diff = Math.abs(k.c - b.c), pct = diff / Math.abs(b.c || 1);
      const cwt = [0.01, 0.02, 0.05, 0.1, 0.15].some((r) => Math.abs(pct - r) < 0.0006);
      return { b, diff, ok: diff <= 100000 || cwt, score: (cwt ? 0 : diff) + days(k, b) * 100 };
    }).filter((x) => x.ok).sort((a, b) => a.score - b.score);
    if (c[0] && (c.length === 1 || c[1].score > c[0].score)) add("Partial", 45 + (sim(k, c[0].b) >= 0.5 ? 10 : 0), [k], [c[0].b], `Amounts close but not equal, ${days(k, c[0].b)} day(s) apart`);
  }
  return out.sort((a, b) => b.confidence - a.confidence);
}

// Suggest an exception category for an unmatched BANK line from its description (used in Phase 4)
export function guessCategory(l: Pick<MLine, "description" | "amount" | "source">): string | null {
  const d = (l.description ?? "").toLowerCase();
  if (l.source !== "bank") return null;
  if (/(service|svc|bank|handling|atm|transfer|wire|sms|annual|maintenance|penalty)\s*(chg|charge|fee)|\bfee\b|charges?\b|\bdst\b/.test(d) && l.amount < 0) return "Bank charge";
  if (/interest|int\s*(cr|credit|earned|income)/.test(d) && l.amount > 0) return "Interest income";
  if (/withholding|w\/tax|wtax/.test(d) && l.amount < 0) return "Bank charge";
  return null;
}


// ---------------------------------------------------------------------------------------------
// Automatic notes — plain-language explanations. They never change figures and never approve anything.
// ---------------------------------------------------------------------------------------------
const peso = (n: number) => `₱${Math.abs(n).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fdate = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
const snippet = (t: string | null | undefined) => (t ? `“${t.length > 90 ? t.slice(0, 87) + "…" : t}”` : "");

function matchNote(bank: MLine[], book: MLine[], bt: number, ot: number): string | null {
  const notes: string[] = [];
  // linked through the book memo?
  const bankKeys = new Set(bank.flatMap((b) => [...refKeys(b)]));
  const viaMemo = book.find((b) => b.memo && [...refKeys({ reference: null, description: null, memo: b.memo })].some((k) => bankKeys.has(k))
    && ![...refKeys({ reference: b.reference, description: b.description })].some((k) => bankKeys.has(k)));
  if (viaMemo) notes.push(`Linked through the book memo ${snippet(viaMemo.memo)}.`);
  // timing
  const bd = bank.map((b) => b.txn_date).sort(), od = book.map((b) => b.txn_date).sort();
  const gap = Math.round((Date.parse(bd[bd.length - 1]) - Date.parse(od[od.length - 1])) / 864e5);
  const inflow = ot > 0;
  if (gap > 0) notes.push(inflow ? `Recorded in the books on ${fdate(od[od.length - 1])}; credited by the bank ${gap} day(s) later on ${fdate(bd[bd.length - 1])} (deposit in transit at the earlier date).`
    : `Issued in the books on ${fdate(od[od.length - 1])}; cleared by the bank ${gap} day(s) later on ${fdate(bd[bd.length - 1])}.`);
  else if (gap < 0) notes.push(`The bank shows it ${-gap} day(s) before the books — check the posting date in the books.`);
  // amount difference
  const diff = Math.round((bt - ot) * 100) / 100;
  if (Math.abs(diff) >= 0.005) {
    const pct = Math.abs(diff) / Math.abs(ot || 1);
    const cwt = [0.01, 0.02, 0.05, 0.1, 0.15].find((r) => Math.abs(pct - r) < 0.0006);
    if (inflow && diff < 0 && cwt) notes.push(`Bank received ${peso(diff)} less — exactly ${Math.round(cwt * 100)}% of the book amount. Likely creditable withholding tax (CWT) deducted by the customer: request BIR Form 2307 and book the CWT.`);
    else if (inflow && diff < 0 && Math.abs(diff) <= 1000) notes.push(`Bank credited ${peso(diff)} less than the books — likely a bank / remittance charge deducted. Record it as bank charges or follow up with the bank.`);
    else if (inflow && diff < 0) notes.push(`Bank credited ${peso(diff)} less than recorded — possible short payment, partial deposit, or an error in the book entry. Verify the deposit slip.`);
    else if (inflow && diff > 0) notes.push(`Bank credited ${peso(diff)} more than recorded — possible overpayment by the customer, another receipt in the same deposit, or a book entry error.`);
    else if (!inflow && Math.abs(diff) <= 1000) notes.push(`Bank debited ${peso(diff)} ${diff < 0 ? "more" : "less"} than the books — possibly a bank charge included in the debit, or a rounding / encoding difference.`);
    else notes.push(`Bank debited ${peso(diff)} ${diff < 0 ? "more" : "less"} than the books — check the check / transfer amount against the voucher.`);
  }
  return notes.length ? notes.join(" ") : null;
}

export type LineNote = { id: string; category: string | null; note: string };
// Notes and suggested categories for lines the engine could NOT match.
// periodEnd = last date of the reconciliation period (to spot deposits in transit / outstanding checks).
export function analyzeUnmatched(lines: MLine[], periodEnd: string, toleranceDays: number): LineNote[] {
  const out: LineNote[] = [];
  const key = (l: MLine) => `${l.source}|${l.txn_date}|${Math.round(Number(l.amount) * 100)}|${[...refKeys(l)].sort()[0] ?? ""}`;
  const counts = new Map<string, number>();
  lines.forEach((l) => counts.set(key(l), (counts.get(key(l)) ?? 0) + 1));
  const end = Date.parse(periodEnd);
  for (const l of lines) {
    const amt = Number(l.amount), age = Math.round((end - Date.parse(l.txn_date)) / 864e5);
    const detail = [l.description, l.memo].filter(Boolean).join(" · ");
    const n = counts.get(key(l)) ?? 1;
    if (n > 1) { out.push({ id: l.id, category: "Duplicate", note: `Same date, amount and reference appears ${n} times on the ${l.source === "bank" ? "bank statement" : "books"} — possible duplicate ${l.source === "bank" ? "posting by the bank" : "entry"}. ${snippet(detail)}`.trim() }); continue; }
    if (l.source === "bank") {
      const cat = guessCategory(l);
      if (cat === "Bank charge") out.push({ id: l.id, category: cat, note: `Bank charge / fee not yet in the books ${snippet(detail)}. Record it (Bank charges expense / Cash in bank).` });
      else if (cat === "Interest income") out.push({ id: l.id, category: cat, note: `Interest credited by the bank not yet in the books ${snippet(detail)}. Record interest income (and any final tax withheld, if shown separately).` });
      else if (amt > 0) out.push({ id: l.id, category: "Possible missing entry", note: `Credit of ${peso(amt)} on ${fdate(l.txn_date)} not found in the books ${snippet(detail)}. Possible unrecorded collection, direct customer payment, or a transfer — identify the payor and record it.` });
      else out.push({ id: l.id, category: "Possible missing entry", note: `Debit of ${peso(amt)} on ${fdate(l.txn_date)} not found in the books ${snippet(detail)}. Possible auto-debit, unrecorded disbursement, or bank error — verify with the bank.` });
    } else {
      const isCheck = /\b(ck|chk|check|cheque)\b/i.test(`${l.reference ?? ""} ${detail}`) || /^\s*\d{6,}\s*$/.test(l.reference ?? "");
      if (amt > 0 && age <= toleranceDays) out.push({ id: l.id, category: "Timing difference", note: `Deposit in transit — recorded ${fdate(l.txn_date)} in the books, not yet credited by the bank as of ${fdate(periodEnd)}. ${snippet(l.memo)}`.trim() });
      else if (amt > 0) out.push({ id: l.id, category: "Possible missing entry", note: `Receipt of ${peso(amt)} recorded ${fdate(l.txn_date)} (${age} days ago) but no bank credit found. ${l.memo ? `Memo ${snippet(l.memo)} — ` : ""}check the validated deposit slip, or whether it was deposited to another account.` });
      else if (isCheck && age > 180) out.push({ id: l.id, category: "Timing difference", note: `Stale check — issued ${fdate(l.txn_date)} (${age} days), still not presented. Consider cancelling / reversing per policy.` });
      else if (isCheck) out.push({ id: l.id, category: "Timing difference", note: `Outstanding check — issued ${fdate(l.txn_date)}, not yet presented to the bank. ${snippet(l.memo)}`.trim() });
      else out.push({ id: l.id, category: "Possible missing entry", note: `Disbursement of ${peso(amt)} recorded ${fdate(l.txn_date)} but no matching bank debit. Check if it was paid from another account or not yet processed. ${snippet(l.memo)}`.trim() });
    }
  }
  return out;
}
