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
export type MLine = { id: string; source: "bank" | "book"; txn_date: string; amount: number; reference: string | null; description: string | null };
export type Suggestion = {
  match_type: "Exact" | "Reference" | "Date tolerance" | "Fuzzy description" | "Partial" | "Many bank to one book" | "One bank to many book";
  confidence: number; bankIds: string[]; bookIds: string[]; bank_total: number; book_total: number; difference: number; reason: string;
};
export type MatchOptions = { toleranceDays: number; fuzzyThreshold: number; maxGroup: number };
export const DEFAULT_OPTIONS: MatchOptions = { toleranceDays: 5, fuzzyThreshold: 0.55, maxGroup: 5 };

const cents = (n: number) => Math.round(n * 100);
const dayNo = (iso: string) => Math.round(Date.parse(iso + "T00:00:00Z") / 864e5);
const STOP = new Set(["the", "and", "for", "of", "to", "from", "payment", "pmt", "ref", "no", "inv", "invoice", "ck", "chk", "check", "php", "inc", "corp", "co"]);
const words = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));

// Reference keys: each reference token, plus long digit runs found in reference or description
// ("CK# 1000173996" on the bank side links to "CK-1000173996" or "1000173996" in the books).
export function refKeys(l: Pick<MLine, "reference" | "description">): Set<string> {
  const keys = new Set<string>();
  for (const tok of (l.reference ?? "").split(/[\/,;|]+/)) {
    const t = tok.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (t.length >= 3) { const d = t.replace(/^[A-Z]+/, "").replace(/^0+/, ""); keys.add(d.length >= 3 ? d : t); }
  }
  for (const m of `${l.reference ?? ""} ${l.description ?? ""}`.matchAll(/\d{5,}/g)) keys.add(m[0].replace(/^0+/, ""));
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
      bank_total: bt, book_total: ot, difference: Math.round((bt - ot) * 100) / 100, reason });
  };
  const free = (arr: L[] | undefined) => (arr ?? []).filter((x) => !x.used);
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
      .sort((a, b) => days(k, a) - days(k, b) || similarity(k.description, b.description) - similarity(k.description, a.description));
    if (!c.length) continue;
    const best = c[0], ambiguous = c.filter((b) => days(k, b) === days(k, best)).length > 1;
    const conflict = k.keys.size > 0 && best.keys.size > 0 && !shareRef(k.keys, best.keys);
    const bonus = similarity(k.description, best.description) >= 0.5 ? 5 : 0;
    add("Date tolerance", 85 - 3 * days(k, best) + bonus - (ambiguous ? 15 : 0) - (conflict ? 20 : 0), [k], [best],
      `Same amount, ${days(k, best)} day(s) apart${conflict ? " — but the references are different" : ""}${ambiguous ? " — other lines with the same amount also fit, check carefully" : ""}`);
  }
  // 4 Fuzzy description, same amount, wider window
  for (const k of bank) {
    if (k.used) continue;
    const c = free(byAmount.get(k.c)).filter((b) => days(k, b) <= tol * 3)
      .map((b) => ({ b, s: similarity(k.description, b.description) })).filter((x) => x.s >= opt.fuzzyThreshold).sort((a, b) => b.s - a.s);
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
