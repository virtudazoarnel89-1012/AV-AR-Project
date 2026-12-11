-- Stage 11 — AV Bank Reconciliation · Phase 6 security hardening. Already applied live. Safe to re-run.
-- 1) Bank data is readable only by admin, AR specialist and viewer (auditor) — not by collectors.
create or replace function public.is_bank_reader() returns boolean as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role in ('admin','ar_specialist','viewer'));
$$ language sql stable security definer set search_path = public;
revoke all on function public.is_bank_reader() from public, anon;
grant execute on function public.is_bank_reader() to authenticated;

do $$ declare t text; begin
  foreach t in array array['bank_imports','bank_transactions','bank_reconciliations','bank_matches','bank_match_items'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_bank_reader())', t || '_read', t);
  end loop;
end $$;
drop policy if exists bank_accounts_read on public.bank_accounts;
create policy bank_accounts_read on public.bank_accounts for select to authenticated using (public.is_bank_reader());
drop policy if exists bank_audit_read on public.bank_audit_log;
create policy bank_audit_read on public.bank_audit_log for select to authenticated using (public.is_bank_reader());

-- 2) Trigger functions can't be called directly through the API (they still run as triggers)
revoke all on function public.bank_audit() from public, anon, authenticated;
revoke all on function public.bank_match_apply() from public, anon, authenticated;
revoke all on function public.bank_txn_protect() from public, anon, authenticated;
revoke all on function public.bank_import_protect() from public, anon, authenticated;
revoke all on function public.bank_recon_control() from public, anon, authenticated;
