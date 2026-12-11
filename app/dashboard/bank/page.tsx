"use client";

// AV BANK RECONCILIATION — dashboard. Every figure comes from the database (bank_account_summary view):
// nothing here is sample data. Until files are imported (Phase 2) the balances equal the opening balances.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fmtDate } from "@/lib/fetch-all";
import { acctLabel, completion, money, type BankSummary } from "@/lib/bank";
import { Stat, Notice, Badge } from "@/components/ui";
import { Landmark, Plus, ShieldCheck } from "lucide-react";

export default function BankDashboard() {
  const supabase = createClient();
  const [rows, setRows] = useState<BankSummary[]>([]);
  const [recons, setRecons] = useState<any[]>([]);
  const [activity, setActivity] = useState<any[]>([]);
  const [acct, setAcct] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [s, r, a] = await Promise.all([
        supabase.from("bank_account_summary").select("*").order("name"),
        supabase.from("bank_reconciliations").select("*, bank_accounts(name, bank_name, account_last4)").order("period_end", { ascending: false }).limit(8),
        supabase.from("bank_audit_log").select("at, action, entity, details, profiles:user_id(full_name)").order("at", { ascending: false }).limit(8),
      ]);
      if (s.error) setError(s.error.message);
      setRows((s.data ?? []) as BankSummary[]);
      setRecons(r.data ?? []);
      setActivity(a.data ?? []);
      setLoading(false);
    })();
  }, [supabase]);

  const shown = acct === "all" ? rows.filter((r) => r.status === "Active") : rows.filter((r) => r.bank_account_id === acct);
  const tot = useMemo(() => shown.reduce((t, r) => ({
    bank: t.bank + Number(r.bank_balance), book: t.book + Number(r.book_balance), matched: t.matched + Number(r.matched),
    unmatched: t.unmatched + Number(r.unmatched), exc: t.exc + Number(r.open_exceptions), bank_lines: t.bank_lines + Number(r.bank_lines), book_lines: t.book_lines + Number(r.book_lines),
  }), { bank: 0, book: 0, matched: 0, unmatched: 0, exc: 0, bank_lines: 0, book_lines: 0 }), [shown]);
  const pct = completion(tot);
  const diff = Math.round((tot.bank - tot.book) * 100) / 100;

  if (!loading && !rows.length) return (
    <div className="card p-8 text-center flex flex-col items-center gap-3 max-w-xl mx-auto mt-6">
      <Landmark size={34} style={{ color: "var(--accent)" }} />
      <div className="font-display text-xl font-bold">AV Bank Reconciliation</div>
      <div className="text-sm" style={{ color: "var(--sub)" }}>Start by adding the bank account you reconcile, with its opening balances per bank and per books. Statement and book uploads come next.</div>
      {error && <Notice message={{ kind: "error", text: error }} onClose={() => setError(null)} />}
      <Link href="/dashboard/bank/accounts?new=1" className="btn-accent"><Plus size={14} /> Add bank account</Link>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2 items-center">
        <select className="input w-auto min-w-[260px]" value={acct} onChange={(e) => setAcct(e.target.value)}>
          <option value="all">All active bank accounts</option>
          {rows.map((r) => <option key={r.bank_account_id} value={r.bank_account_id}>{acctLabel(r)}{r.status === "Inactive" ? " (inactive)" : ""}</option>)}
        </select>
        <Link href={`/dashboard/bank/import${acct === "all" ? "" : `?account=${acct}`}`} className="btn-accent">Import files</Link>
        <Link href={`/dashboard/bank/matching${acct === "all" ? "" : `?account=${acct}`}`} className="btn-ghost">Run matching</Link>
        <Link href={`/dashboard/bank/transactions${acct === "all" ? "" : `?account=${acct}`}`} className="btn-ghost">View lines</Link>
        <Link href={`/dashboard/bank/workspace${acct === "all" ? "" : `?account=${acct}`}`} className="btn-ghost">Exceptions</Link>
        <Link href={`/dashboard/bank/reconciliations${acct === "all" ? "" : `?account=${acct}`}`} className="btn-ghost">Month-end sign-off</Link>
        <Link href="/dashboard/bank/accounts" className="btn-ghost">Manage bank accounts</Link>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Bank statement balance" value={money(tot.bank)} sub={`${tot.bank_lines.toLocaleString()} bank lines`} />
        <Stat label="Book balance" value={money(tot.book)} sub={`${tot.book_lines.toLocaleString()} book lines`} />
        <Stat label="Difference (bank − book)" value={money(diff)} tone={Math.abs(diff) >= 0.01 ? "danger" : "accent"} sub={Math.abs(diff) < 0.01 ? "in balance" : "to be explained"} />
        <Stat label="Reconciliation completion" value={`${pct}%`} tone="accent" sub={`${tot.matched.toLocaleString()} of ${(tot.bank_lines + tot.book_lines).toLocaleString()} lines matched`} />
        <Stat label="Matched transactions" value={tot.matched.toLocaleString()} />
        <Stat label="Unmatched transactions" value={tot.unmatched.toLocaleString()} tone={tot.unmatched ? "danger" : undefined} />
        <Stat label="Open discrepancies / exceptions" value={tot.exc.toLocaleString()} tone={tot.exc ? "danger" : undefined} />
        <Stat label="Bank accounts" value={String(shown.length)} sub={acct === "all" ? "active" : "selected"} />
      </div>

      <div className="card p-3">
        <div className="text-xs font-semibold mb-2" style={{ color: "var(--sub)" }}>Completion</div>
        <div className="h-3 rounded-full overflow-hidden" style={{ background: "var(--muted)" }}>
          <div className="h-full rounded-full" style={{ width: `${Math.min(pct, 100)}%`, background: "linear-gradient(90deg, var(--accent2), var(--accent))" }} />
        </div>
      </div>

      <div className="card overflow-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead><tr className="text-xs border-b" style={{ color: "var(--sub)", borderColor: "var(--line)" }}>
            <th className="text-left p-3">Bank account</th><th className="text-right p-3">Bank balance</th><th className="text-right p-3">Book balance</th>
            <th className="text-right p-3">Difference</th><th className="text-right p-3">Matched</th><th className="text-right p-3">Unmatched</th><th className="text-right p-3">Exceptions</th><th className="text-left p-3">Completion</th><th className="text-left p-3">Last transaction</th>
          </tr></thead>
          <tbody>
            {loading && <tr><td colSpan={9} className="p-5 text-center" style={{ color: "var(--faint)" }}>Loading…</td></tr>}
            {shown.map((r) => {
              const d = Math.round((Number(r.bank_balance) - Number(r.book_balance)) * 100) / 100;
              return (
                <tr key={r.bank_account_id} className="border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                  <td className="p-3"><div className="font-semibold">{r.name}</div><div className="text-xs" style={{ color: "var(--faint)" }}>{r.bank_name}{r.account_last4 ? ` ••${r.account_last4}` : ""} · {r.currency}</div></td>
                  <td className="p-3 text-right">{money(r.bank_balance, r.currency)}</td>
                  <td className="p-3 text-right">{money(r.book_balance, r.currency)}</td>
                  <td className={`p-3 text-right font-semibold ${Math.abs(d) >= 0.01 ? "text-red-600" : ""}`}>{money(d, r.currency)}</td>
                  <td className="p-3 text-right">{Number(r.matched).toLocaleString()}</td>
                  <td className="p-3 text-right">{Number(r.unmatched).toLocaleString()}</td>
                  <td className="p-3 text-right">{Number(r.open_exceptions).toLocaleString()}</td>
                  <td className="p-3">{completion(r)}%</td>
                  <td className="p-3">{r.last_txn_date ? fmtDate(r.last_txn_date) : "No imports yet"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="card p-4">
          <div className="font-semibold text-sm mb-2">Reconciliations</div>
          {!recons.length && <div className="text-xs" style={{ color: "var(--faint)" }}>None yet. Start one under Month-end Sign-off.</div>}
          {recons.map((r) => (
            <div key={r.id} className="flex justify-between text-xs py-1.5 border-b last:border-0" style={{ borderColor: "var(--line)" }}>
              <div><b>{r.bank_accounts?.name}</b> · {fmtDate(r.period_start)} – {fmtDate(r.period_end)}</div>
              <Badge>{r.status}{r.self_approved ? " (self-approved)" : ""}</Badge>
            </div>
          ))}
        </div>
        <div className="card p-4">
          <div className="font-semibold text-sm mb-2 flex items-center gap-1.5"><ShieldCheck size={14} /> Audit trail (latest)</div>
          {!activity.length && <div className="text-xs" style={{ color: "var(--faint)" }}>No activity yet. Every change to bank accounts, imports, matches and reconciliations is recorded here and can't be edited.</div>}
          {activity.map((a, i) => (
            <div key={i} className="text-xs py-1.5 border-b last:border-0" style={{ borderColor: "var(--line)" }}>
              <b>{a.action === "INSERT" ? "Added" : a.action === "UPDATE" ? "Changed" : "Removed"}</b> {a.entity.replace("bank_", "").replace(/_/g, " ")}
              {a.details?.new?.name ? ` “${a.details.new.name}”` : ""} · {new Date(a.at).toLocaleString("en-PH")} · {a.profiles?.full_name ?? "system"}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
