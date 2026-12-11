"use client";

// AV Bank Reconciliation — Phase 2: import bank statements and book (cash ledger) records.
// Steps on screen: 1) choose account + side  2) choose file  3) check columns, signs and dates  4) import.
// Controls: same file can't be imported twice (SHA-256 fingerprint), lines already imported are skipped,
// the original file is kept in private storage, imports can be voided but never deleted.
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, fmtDate } from "@/lib/fetch-all";
import { readTables, guessMapping, type SheetTable } from "@/lib/table-import";
import { BANK_FIELDS, BOOK_FIELDS, buildLines, headerInfo, sha256, type DateOrder, type Side } from "@/lib/bank-import";
import { acctLabel, money, type BankAccount } from "@/lib/bank";
import { Field, Notice, Badge } from "@/components/ui";
import { Upload, FileSpreadsheet, Ban, AlertTriangle } from "lucide-react";

export default function BankImportPage() {
  const supabase = createClient();
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [acctId, setAcctId] = useState("");
  const [side, setSide] = useState<Side>("bank");
  const [file, setFile] = useState<File | null>(null);
  const [data, setData] = useState<ArrayBuffer | null>(null);
  const [hash, setHash] = useState("");
  const [tables, setTables] = useState<SheetTable[]>([]);
  const [sheet, setSheet] = useState(0);
  const [map, setMap] = useState<Record<string, number>>({});
  const [order, setOrder] = useState<DateOrder>("MDY");
  const [flip, setFlip] = useState(false);
  const [info, setInfo] = useState<ReturnType<typeof headerInfo>>({});
  const [existing, setExisting] = useState<Map<string, number>>(new Map());
  const [dupFile, setDupFile] = useState<any>(null);
  const [imports, setImports] = useState<any[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [me, setMe] = useState("");
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const fields = side === "bank" ? BANK_FIELDS : BOOK_FIELDS;
  const acct = accounts.find((a) => a.id === acctId);

  useEffect(() => {
    (async () => {
      const [{ data: { user } }, { data: acc }] = await Promise.all([
        supabase.auth.getUser(), supabase.from("bank_accounts").select("*").eq("status", "Active").order("name"),
      ]);
      setMe(user?.id ?? ""); setAccounts((acc ?? []) as BankAccount[]);
      const pre = new URLSearchParams(location.search).get("account");
      setAcctId(pre && acc?.some((a) => a.id === pre) ? pre : acc?.[0]?.id ?? "");
    })();
  }, [supabase]);

  const loadImports = useCallback(async () => {
    if (!acctId) return;
    const { data } = await supabase.from("bank_imports").select("*, profiles:imported_by(full_name)").eq("bank_account_id", acctId).order("created_at", { ascending: false }).limit(30);
    setImports(data ?? []);
  }, [supabase, acctId]);
  useEffect(() => { loadImports(); }, [loadImports]);

  function reset() { setFile(null); setData(null); setTables([]); setHash(""); setDupFile(null); setInfo({}); }
  useEffect(() => { reset(); setFlip(false); }, [side, acctId]);

  async function choose(f: File | undefined) {
    if (!f) return;
    setMessage(null);
    try {
      const buf = await f.arrayBuffer();
      const t = readTables(buf, fields, { rawText: /\.(csv|txt)$/i.test(f.name) });
      if (!t.length) throw new Error(`Couldn't find the transaction table. The file needs a heading row with at least a Date column and Debit / Credit (or Amount).`);
      const h = await sha256(buf);
      const { data: same } = await supabase.from("bank_imports").select("id, file_name, created_at").eq("bank_account_id", acctId).eq("source", side).eq("file_hash", h).eq("status", "Active").maybeSingle();
      setFile(f); setData(buf); setTables(t); setSheet(0); setMap(guessMapping(t[0].headers, fields)); setHash(h); setDupFile(same);
      setInfo(side === "bank" ? headerInfo(buf) : {});
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
  }

  const built = useMemo(() => tables[sheet] ? buildLines(tables[sheet], map, side, order, flip) : { lines: [], skipped: [] }, [tables, sheet, map, side, order, flip]);
  const lines = built.lines;
  const span = useMemo(() => lines.reduce((a, l) => ({ min: !a.min || l.txn_date < a.min ? l.txn_date : a.min, max: !a.max || l.txn_date > a.max ? l.txn_date : a.max }), { min: "", max: "" }), [lines]);

  // lines already in the database for this account/side and dates → skipped on import
  useEffect(() => {
    if (!acctId || !span.min) { setExisting(new Map()); return; }
    fetchAll((f, t) => supabase.from("bank_transactions").select("dup_key").eq("bank_account_id", acctId).eq("source", side).neq("status", "Excluded")
      .gte("txn_date", span.min).lte("txn_date", span.max).order("id").range(f, t))
      .then((rows) => { const m = new Map<string, number>(); rows.forEach((r: any) => m.set(r.dup_key, (m.get(r.dup_key) ?? 0) + 1)); setExisting(m); })
      .catch(() => setExisting(new Map()));
  }, [supabase, acctId, side, span.min, span.max]);

  // which lines are new / already imported / repeated inside this file
  const plan = useMemo(() => {
    const left = new Map(existing); const seen = new Map<string, number>();
    return lines.map((l) => {
      const inDb = left.get(l.dup_key) ?? 0;
      if (inDb > 0) { left.set(l.dup_key, inDb - 1); return { l, state: "already" as const }; }
      const n = (seen.get(l.dup_key) ?? 0) + 1; seen.set(l.dup_key, n);
      return { l, state: n > 1 ? ("repeat" as const) : ("new" as const) };
    });
  }, [lines, existing]);
  const toImport = plan.filter((p) => p.state !== "already");
  const moneyIn = toImport.reduce((s, p) => s + Math.max(p.l.amount, 0), 0);
  const moneyOut = toImport.reduce((s, p) => s + Math.min(p.l.amount, 0), 0);
  const lastBal = [...lines].reverse().find((l) => l.running_balance !== null)?.running_balance ?? null;
  const missing = fields.filter((f) => f.required && (map[f.key] ?? -1) < 0);
  const noAmount = (map.debit ?? -1) < 0 && (map.credit ?? -1) < 0 && (map.amount ?? -1) < 0;
  const before = acct ? lines.filter((l) => l.txn_date < acct.opening_date).length : 0;
  const acctMismatch = side === "bank" && info.accountLast4 && acct?.account_last4 && info.accountLast4 !== acct.account_last4;

  async function doImport() {
    if (!file || !data || !acct || !toImport.length) return;
    setBusy("Saving the original file…"); setMessage(null);
    try {
      const path = `${acct.id}/${side}/${hash.slice(0, 16)}_${file.name.replace(/[^\w.\- ]+/g, "_")}`;
      const up = await supabase.storage.from("bank-files").upload(path, file, { upsert: false });
      if (up.error && !/exists|duplicate/i.test(up.error.message)) throw new Error(up.error.message.includes("policy") ? "Only admins and AR specialists can import files." : up.error.message);
      const t = tables[sheet];
      const colmap = Object.fromEntries(Object.entries(map).filter(([, v]) => v >= 0).map(([k, v]) => [k, t.headers[v]]));
      const { data: imp, error: ie } = await supabase.from("bank_imports").insert({
        bank_account_id: acct.id, source: side, file_name: file.name, file_hash: hash, storage_path: path,
        column_map: { ...colmap, sheet: t.sheetName, date_order: order, flipped: flip },
        period_from: span.min || null, period_to: span.max || null, rows: toImport.length,
        total_debit: toImport.reduce((s, p) => s + p.l.debit, 0), total_credit: toImport.reduce((s, p) => s + p.l.credit, 0),
        closing_balance: lastBal, imported_by: me || null,
      }).select("id").single();
      if (ie) throw new Error(ie.message.includes("uq_bank_import_file") ? "This exact file was already imported for this account." : ie.message.includes("row-level") ? "Only admins and AR specialists can import files." : ie.message);
      const recs = toImport.map((p) => ({
        bank_account_id: acct.id, import_id: imp.id, source: side, row_no: p.l.row_no, txn_date: p.l.txn_date, reference: p.l.reference,
        description: p.l.description, memo: p.l.memo, debit: p.l.debit, credit: p.l.credit, amount: p.l.amount, running_balance: p.l.running_balance,
        dup_key: p.l.dup_key, raw: p.l.raw, category: p.state === "repeat" ? "Duplicate" : null,
      }));
      for (let i = 0; i < recs.length; i += 500) {
        setBusy(`Saving ${Math.min(i + 500, recs.length).toLocaleString()} of ${recs.length.toLocaleString()} lines…`);
        const { error } = await supabase.from("bank_transactions").insert(recs.slice(i, i + 500));
        if (error) {
          await supabase.from("bank_imports").update({ status: "Voided", void_reason: `Import stopped: ${error.message}`.slice(0, 300) }).eq("id", imp.id);
          await supabase.from("bank_transactions").update({ status: "Excluded" }).eq("import_id", imp.id);
          throw new Error(`Import stopped and voided: ${error.message}`);
        }
      }
      const repeats = toImport.filter((p) => p.state === "repeat").length;
      setMessage({ kind: "ok", text: `Imported ${recs.length.toLocaleString()} ${side === "bank" ? "bank" : "book"} lines (${fmtDate(span.min)} – ${fmtDate(span.max)}).${lines.length - toImport.length ? ` ${lines.length - toImport.length} line(s) already imported were skipped.` : ""}${repeats ? ` ${repeats} repeated line(s) were flagged as possible duplicates to review.` : ""}` });
      reset(); loadImports();
    } catch (e: any) { setMessage({ kind: "error", text: e.message }); }
    setBusy(null);
  }

  async function voidImport(imp: any) {
    const { count } = await supabase.from("bank_transactions").select("id", { count: "exact", head: true }).eq("import_id", imp.id).eq("status", "Matched");
    if (count) { setMessage({ kind: "error", text: `${count} line(s) from this file are already matched. Undo those matches first.` }); return; }
    const reason = prompt(`Void "${imp.file_name}"? Its ${imp.rows} lines will be excluded (kept for audit, not deleted). Reason:`);
    if (!reason?.trim()) return;
    const { error } = await supabase.from("bank_imports").update({ status: "Voided", void_reason: reason.trim() }).eq("id", imp.id);
    if (error) { setMessage({ kind: "error", text: error.message }); return; }
    await supabase.from("bank_transactions").update({ status: "Excluded" }).eq("import_id", imp.id).neq("status", "Matched");
    setMessage({ kind: "ok", text: "Import voided. Its lines are excluded from balances and matching." }); loadImports();
  }

  async function openOriginal(imp: any) {
    const { data: u, error } = await supabase.storage.from("bank-files").createSignedUrl(imp.storage_path, 60);
    if (error || !u) { setMessage({ kind: "error", text: error?.message ?? "Couldn't open the file." }); return; }
    window.open(u.signedUrl, "_blank", "noopener");
  }

  if (!accounts.length) return <div className="card p-6 text-sm">Add a bank account first under <a className="underline" href="/dashboard/bank/accounts?new=1">Bank Accounts</a>.</div>;
  const t = tables[sheet];

  return (
    <div className="flex flex-col gap-4">
      <div className="card p-4 grid grid-cols-1 md:grid-cols-3 gap-2.5 items-end">
        <div className="md:col-span-2"><Field label="1 · Bank account">
          <select className="input" value={acctId} onChange={(e) => setAcctId(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{acctLabel(a)}</option>)}</select>
        </Field></div>
        <Field label="2 · What are you importing?">
          <div className="grid grid-cols-2 gap-1.5">
            {(["bank", "book"] as Side[]).map((s) => (
              <button key={s} onClick={() => setSide(s)} className="text-xs font-semibold rounded-lg border py-2"
                style={side === s ? { background: "var(--accent)", color: "var(--accent-ink)", borderColor: "var(--accent)" } : { borderColor: "var(--line)" }}>
                {s === "bank" ? "Bank statement" : "Book records"}</button>
            ))}
          </div>
        </Field>
      </div>

      <Notice message={message} onClose={() => setMessage(null)} />

      {!file ? (
        <div className="card p-5 flex flex-wrap gap-3 items-center">
          <FileSpreadsheet size={22} style={{ color: "var(--accent)" }} />
          <div className="flex-1 min-w-[240px] text-sm">
            <b>3 · Choose the {side === "bank" ? "bank statement" : "book / cash-in-bank ledger"} file</b> (Excel or CSV)
            <div className="text-xs" style={{ color: "var(--sub)" }}>{side === "bank"
              ? "e.g. BPI BizLink Transaction History Report. Debits = money out, credits = money in."
              : "e.g. NetSuite GL detail / account register for the cash-in-bank account. Debits = receipts, credits = disbursements."}</div>
          </div>
          <label className="btn-accent cursor-pointer"><Upload size={14} /> Choose file
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} /></label>
        </div>
      ) : t && (
        <div className="card p-4 flex flex-col gap-3">
          <div className="flex justify-between gap-2 flex-wrap"><b className="text-sm">{file.name}</b><button onClick={reset} className="text-xs underline">Choose another file</button></div>
          {dupFile && <div className="text-sm text-red-600 flex gap-1.5"><Ban size={15} /> This exact file was already imported on {new Date(dupFile.created_at).toLocaleDateString("en-PH")}. Void that import first if you need to bring it in again.</div>}
          {acctMismatch && <div className="text-sm text-amber-700 flex gap-1.5"><AlertTriangle size={15} /> The statement is for account ending {info.accountLast4}, but the selected account ends {acct?.account_last4}. Check you picked the right account.</div>}
          {(info.period || info.currency) && <div className="text-xs" style={{ color: "var(--sub)" }}>From the statement heading: {info.accountLast4 ? `account ••${info.accountLast4} · ` : ""}{info.currency ?? ""}{info.period ? ` · ${info.period}` : ""}</div>}

          <div className="text-xs font-semibold" style={{ color: "var(--sub)" }}>4 · Check the columns (matched automatically — change any that are wrong)</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {tables.length > 1 && <Field label="Sheet"><select className="input" value={sheet} onChange={(e) => { setSheet(+e.target.value); setMap(guessMapping(tables[+e.target.value].headers, fields)); }}>{tables.map((x, i) => <option key={i} value={i}>{x.sheetName}</option>)}</select></Field>}
            {fields.map((f) => (
              <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`}>
                <select className="input" value={map[f.key] ?? -1} onChange={(e) => setMap({ ...map, [f.key]: +e.target.value })}>
                  <option value={-1}>— not in file —</option>{t.headers.map((h, i) => <option key={i} value={i}>{h || `(column ${i + 1})`}</option>)}
                </select>
              </Field>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <Field label="Dates in the file are"><select className="input" value={order} onChange={(e) => setOrder(e.target.value as DateOrder)}>
              <option value="MDY">Month first — 12/04/2026 = 4 Dec 2026 (BPI)</option><option value="DMY">Day first — 04/12/2026 = 4 Dec 2026</option></select></Field>
            <label className="flex items-center gap-2 text-sm mt-5"><input type="checkbox" checked={flip} onChange={(e) => setFlip(e.target.checked)} />
              Reverse signs (only if money in shows as negative below)</label>
          </div>

          {missing.length > 0 || noAmount ? (
            <div className="text-sm text-red-600">Choose the column for {missing.length ? missing.map((f) => f.label).join(", ") : "Debit / Credit or Amount"}.</div>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
                <div className="card p-2.5"><div className="text-xs" style={{ color: "var(--sub)" }}>Lines to import</div><b>{toImport.length.toLocaleString()}</b>{lines.length - toImport.length > 0 && <div className="text-xs text-amber-700">{lines.length - toImport.length} already imported → skipped</div>}</div>
                <div className="card p-2.5"><div className="text-xs" style={{ color: "var(--sub)" }}>Money in</div><b className="text-emerald-600">{money(moneyIn, acct?.currency)}</b></div>
                <div className="card p-2.5"><div className="text-xs" style={{ color: "var(--sub)" }}>Money out</div><b className="text-red-600">{money(moneyOut, acct?.currency)}</b></div>
                <div className="card p-2.5"><div className="text-xs" style={{ color: "var(--sub)" }}>Dates</div><b>{span.min ? `${fmtDate(span.min)} – ${fmtDate(span.max)}` : "—"}</b>{lastBal !== null && <div className="text-xs">Ending balance in file {money(lastBal, acct?.currency)}</div>}</div>
              </div>
              {before > 0 && <div className="text-xs text-amber-700">{before} line(s) are dated before the account's opening date ({fmtDate(acct?.opening_date)}). They'll be imported but check the opening balance.</div>}
              {built.skipped.length > 0 && <div className="text-xs" style={{ color: "var(--sub)" }}>{built.skipped.length} row(s) without a valid date or amount were ignored (e.g. headings, totals, blank lines).</div>}
              <div className="overflow-auto border rounded-lg" style={{ borderColor: "var(--line)" }}>
                <table className="w-full min-w-[820px] text-xs">
                  <thead><tr style={{ color: "var(--sub)" }}><th className="p-2 text-left">Date</th><th className="p-2 text-left">Reference</th><th className="p-2 text-left">Description</th><th className="p-2 text-left">Memo</th><th className="p-2 text-right">Debit</th><th className="p-2 text-right">Credit</th><th className="p-2 text-right">Cash effect</th><th className="p-2 text-left">Status</th></tr></thead>
                  <tbody>{plan.slice(0, 12).map(({ l, state }, i) => (
                    <tr key={i} className={`border-t ${state === "already" ? "opacity-50" : ""}`} style={{ borderColor: "var(--line)" }}>
                      <td className="p-2 whitespace-nowrap">{fmtDate(l.txn_date)}</td><td className="p-2">{l.reference}</td><td className="p-2 max-w-[220px] truncate">{l.description}</td><td className="p-2 max-w-[220px] truncate" title={l.memo ?? ""}>{l.memo}</td>
                      <td className="p-2 text-right">{l.debit ? money(l.debit) : ""}</td><td className="p-2 text-right">{l.credit ? money(l.credit) : ""}</td>
                      <td className={`p-2 text-right font-semibold ${l.amount < 0 ? "text-red-600" : "text-emerald-600"}`}>{money(l.amount)}</td>
                      <td className="p-2">{state === "already" ? "Already imported" : state === "repeat" ? <span className="text-amber-700">Repeated in file — flagged</span> : "New"}</td>
                    </tr>))}</tbody>
                </table>
              </div>
              {plan.length > 12 && <div className="text-xs" style={{ color: "var(--faint)" }}>First 12 of {plan.length.toLocaleString()} lines shown.</div>}
            </>
          )}
          <div className="flex gap-2">
            <button onClick={doImport} disabled={!!busy || !!dupFile || !toImport.length || missing.length > 0 || noAmount} className="btn-accent">{busy ?? `Import ${toImport.length.toLocaleString()} lines`}</button>
            <button onClick={reset} disabled={!!busy} className="btn-ghost">Cancel</button>
          </div>
        </div>
      )}

      <div className="card p-4">
        <div className="font-semibold text-sm mb-2">Import history — {acct ? acctLabel(acct) : ""}</div>
        {!imports.length && <div className="text-xs" style={{ color: "var(--faint)" }}>Nothing imported yet for this account.</div>}
        {imports.map((i) => (
          <div key={i.id} className="flex flex-wrap justify-between gap-2 text-xs py-2 border-b last:border-0" style={{ borderColor: "var(--line)" }}>
            <div className={i.status === "Voided" ? "opacity-60" : ""}>
              <Badge className={i.source === "bank" ? "bg-sky-50 text-sky-700" : "bg-violet-50 text-violet-700"}>{i.source === "bank" ? "Bank" : "Books"}</Badge>{" "}
              <button onClick={() => openOriginal(i)} className="font-semibold hover:underline">{i.file_name}</button> · {i.rows} lines · {fmtDate(i.period_from)} – {fmtDate(i.period_to)}
              {i.closing_balance !== null && ` · ending ${money(i.closing_balance)}`}
              {i.status === "Voided" && <span className="text-red-600"> · VOIDED: {i.void_reason}</span>}
            </div>
            <div className="flex items-center gap-2" style={{ color: "var(--faint)" }}>
              {new Date(i.created_at).toLocaleString("en-PH")} · {i.profiles?.full_name ?? ""}
              {i.status === "Active" && <button onClick={() => voidImport(i)} className="px-2 py-0.5 border rounded-full" style={{ borderColor: "var(--line)" }}>Void</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
