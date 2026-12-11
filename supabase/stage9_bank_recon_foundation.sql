-- =====================================================================
-- Stage 9 — AV BANK RECONCILIATION · Phase 1: database foundation
-- Already applied to the live project. Safe to re-run.
--
-- Who can do what (uses the existing AV-AR roles):
--   admin          → everything, and the only role that can APPROVE a reconciliation
--   ar_specialist  → prepare: add bank accounts, import files, match, add remarks
--   collector / viewer → read only
-- Controls:
--   * original imported transactions can never be deleted or have their figures edited
--   * an import can be voided (kept for audit), never deleted
--   * the same file can't be imported twice for the same account and side
--   * every change is written to bank_audit_log (which nobody can edit or delete)
--   * approved reconciliations are locked; self-approval is allowed but flagged
-- =====================================================================

-- ---------- 1. Bank accounts ----------
create table if not exists public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,                              -- e.g. "BDO Current – Collections"
  bank_name text not null,
  account_last4 text check (account_last4 ~ '^[0-9]{4}$'),   -- only the last 4 digits are stored
  currency text not null default 'PHP',
  gl_account text,                                 -- book (general ledger) cash account code
  opening_date date not null default date_trunc('year', current_date)::date,
  bank_opening_balance numeric(16,2) not null default 0,   -- per bank statement on opening_date
  book_opening_balance numeric(16,2) not null default 0,   -- per books on opening_date
  status text not null default 'Active' check (status in ('Active','Inactive')),
  notes text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- 2. Imports (one row per uploaded file) ----------
create table if not exists public.bank_imports (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references public.bank_accounts(id) on delete restrict,
  source text not null check (source in ('bank','book')),     -- bank statement or accounting records
  file_name text not null,
  file_hash text not null,                                   -- SHA-256 of the file: blocks duplicate imports
  storage_path text,                                         -- original file kept in the private bucket
  column_map jsonb not null default '{}'::jsonb,
  period_from date, period_to date,
  rows integer not null default 0,
  total_debit numeric(16,2) not null default 0,
  total_credit numeric(16,2) not null default 0,
  closing_balance numeric(16,2),                             -- statement ending balance, if the file has one
  status text not null default 'Active' check (status in ('Active','Voided')),
  void_reason text,
  imported_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_bank_import_file on public.bank_imports (bank_account_id, source, file_hash) where status = 'Active';
create index if not exists idx_bank_imports_acct on public.bank_imports (bank_account_id, source, created_at desc);

-- ---------- 3. Transactions (bank lines and book lines in one table) ----------
-- amount is signed from the CASH point of view: + money in (deposit / receipt), − money out.
create table if not exists public.bank_transactions (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references public.bank_accounts(id) on delete restrict,
  import_id uuid references public.bank_imports(id) on delete restrict,
  source text not null check (source in ('bank','book')),
  row_no integer,
  txn_date date not null,
  reference text,
  description text,
  debit numeric(16,2) not null default 0,
  credit numeric(16,2) not null default 0,
  amount numeric(16,2) not null,
  running_balance numeric(16,2),
  dup_key text,                                  -- date|amount|reference — finds duplicate lines
  status text not null default 'Unmatched' check (status in ('Unmatched','Suggested','Matched','Excluded')),
  category text check (category in ('Duplicate','Amount discrepancy','Timing difference','Bank charge','Interest income','Possible missing entry','Other')),
  resolution text not null default 'Open' check (resolution in ('Open','Investigating','Resolved')),
  remarks text,
  raw jsonb,                                     -- the original row exactly as it was in the file
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_btx_acct_date on public.bank_transactions (bank_account_id, source, txn_date);
create index if not exists idx_btx_status on public.bank_transactions (bank_account_id, status);
create index if not exists idx_btx_amount on public.bank_transactions (bank_account_id, amount);
create index if not exists idx_btx_ref on public.bank_transactions (bank_account_id, reference);
create index if not exists idx_btx_dup on public.bank_transactions (bank_account_id, source, dup_key);

-- ---------- 4. Reconciliations (one per account per period) ----------
create table if not exists public.bank_reconciliations (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references public.bank_accounts(id) on delete restrict,
  period_start date not null,
  period_end date not null check (period_end >= period_start),
  statement_ending_balance numeric(16,2),
  book_ending_balance numeric(16,2),
  status text not null default 'Draft' check (status in ('Draft','For approval','Approved','Reopened')),
  prepared_by uuid references public.profiles(id) on delete set null,
  submitted_at timestamptz,
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  self_approved boolean not null default false,
  summary jsonb,                                 -- snapshot of the figures at approval
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_bank_recon_period on public.bank_reconciliations (bank_account_id, period_end);

-- ---------- 5. Matches (a group of bank lines ↔ book lines) ----------
create table if not exists public.bank_matches (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references public.bank_accounts(id) on delete restrict,
  reconciliation_id uuid references public.bank_reconciliations(id) on delete set null,
  match_type text not null check (match_type in ('Exact','Reference','Date tolerance','Fuzzy description','Partial','Many bank to one book','One bank to many book','Manual')),
  confidence numeric(5,2) not null default 0 check (confidence between 0 and 100),
  bank_total numeric(16,2) not null default 0,
  book_total numeric(16,2) not null default 0,
  difference numeric(16,2) not null default 0,
  status text not null default 'Suggested' check (status in ('Suggested','Approved','Rejected')),
  reason text,                                   -- why the engine suggested it
  remarks text,
  created_by uuid references public.profiles(id) on delete set null,
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_bmatch_acct on public.bank_matches (bank_account_id, status);

create table if not exists public.bank_match_items (
  match_id uuid not null references public.bank_matches(id) on delete cascade,
  transaction_id uuid not null references public.bank_transactions(id) on delete restrict,
  approved boolean not null default false,
  primary key (match_id, transaction_id)
);
-- a transaction can belong to only ONE approved match
create unique index if not exists uq_bmatch_item_approved on public.bank_match_items (transaction_id) where approved;

-- ---------- 6. Audit log ----------
create table if not exists public.bank_audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  action text not null,
  entity text not null,
  entity_id uuid,
  details jsonb
);
create index if not exists idx_bank_audit_at on public.bank_audit_log (at desc);

-- ---------- 7. Controls (triggers) ----------
create or replace function public.bank_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.bank_audit_log (user_id, action, entity, entity_id, details)
  values (auth.uid(), tg_op, tg_table_name,
          case when tg_op = 'DELETE' then old.id else new.id end,
          case when tg_op = 'INSERT' then jsonb_build_object('new', to_jsonb(new))
               when tg_op = 'DELETE' then jsonb_build_object('old', to_jsonb(old))
               else jsonb_build_object('old', to_jsonb(old), 'new', to_jsonb(new)) end);
  return coalesce(new, old);
end $$;

do $$ declare t text; begin
  foreach t in array array['bank_accounts','bank_imports','bank_reconciliations','bank_matches'] loop
    execute format('drop trigger if exists trg_audit_%s on public.%I', t, t);
    execute format('create trigger trg_audit_%s after insert or update or delete on public.%I for each row execute function public.bank_audit()', t, t);
  end loop;
end $$;
-- transactions: log changes only (inserts are covered by the import's own log row)
drop trigger if exists trg_audit_bank_transactions on public.bank_transactions;
create trigger trg_audit_bank_transactions after update or delete on public.bank_transactions
  for each row execute function public.bank_audit();

-- original figures are read-only; only status / category / resolution / remarks may change
create or replace function public.bank_txn_protect() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Imported transactions cannot be deleted. Void the import instead.';
  end if;
  if new.txn_date is distinct from old.txn_date or new.amount is distinct from old.amount
     or new.debit is distinct from old.debit or new.credit is distinct from old.credit
     or new.reference is distinct from old.reference or new.description is distinct from old.description
     or new.source is distinct from old.source or new.bank_account_id is distinct from old.bank_account_id
     or new.raw is distinct from old.raw then
    raise exception 'Original transaction details cannot be edited.';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_btx_protect on public.bank_transactions;
create trigger trg_btx_protect before update or delete on public.bank_transactions
  for each row execute function public.bank_txn_protect();

-- imports: never deleted; voiding is one-way
create or replace function public.bank_import_protect() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'Imports cannot be deleted. Void the import instead.'; end if;
  if old.status = 'Voided' and new.status <> 'Voided' then raise exception 'A voided import cannot be restored. Import the file again.'; end if;
  if new.file_hash is distinct from old.file_hash or new.bank_account_id is distinct from old.bank_account_id or new.source is distinct from old.source then
    raise exception 'Import details cannot be edited.';
  end if;
  return new;
end $$;
drop trigger if exists trg_bimport_protect on public.bank_imports;
create trigger trg_bimport_protect before update or delete on public.bank_imports
  for each row execute function public.bank_import_protect();

-- reconciliations: only admins approve; approved ones are locked until an admin reopens them
create or replace function public.bank_recon_control() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'Approved' then raise exception 'An approved reconciliation cannot be deleted.'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.status = 'Approved' then
    if new.status <> 'Reopened' or not public.is_admin() then
      raise exception 'This reconciliation is approved and locked. An admin can reopen it.';
    end if;
    new.approved_by := null; new.approved_at := null; new.self_approved := false;
  end if;
  if new.status = 'Approved' and (tg_op = 'INSERT' or old.status <> 'Approved') then
    if not public.is_admin() then raise exception 'Only an admin can approve a reconciliation.'; end if;
    new.approved_by := auth.uid(); new.approved_at := now();
    new.self_approved := (new.prepared_by = auth.uid());
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_brecon_control on public.bank_reconciliations;
create trigger trg_brecon_control before insert or update or delete on public.bank_reconciliations
  for each row execute function public.bank_recon_control();

-- matches: approving/rejecting updates the items and the transactions' status
create or replace function public.bank_match_apply() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status then
    new.decided_by := auth.uid(); new.decided_at := now();
    update public.bank_match_items set approved = (new.status = 'Approved') where match_id = new.id;
    update public.bank_transactions t set status = case
        when new.status = 'Approved' then 'Matched'
        when exists (select 1 from public.bank_match_items i join public.bank_matches m on m.id = i.match_id
                     where i.transaction_id = t.id and m.id <> new.id and m.status in ('Suggested','Approved')) then 'Suggested'
        else 'Unmatched' end
      where t.id in (select transaction_id from public.bank_match_items where match_id = new.id);
  end if;
  return new;
end $$;
drop trigger if exists trg_bmatch_apply on public.bank_matches;
create trigger trg_bmatch_apply before update on public.bank_matches
  for each row execute function public.bank_match_apply();

-- ---------- 8. Summary view for the dashboard ----------
create or replace view public.bank_account_summary with (security_invoker = true) as
select a.id as bank_account_id, a.name, a.bank_name, a.account_last4, a.currency, a.status,
  a.opening_date, a.bank_opening_balance, a.book_opening_balance,
  (a.bank_opening_balance + coalesce(sum(t.amount) filter (where t.source = 'bank' and t.status <> 'Excluded'), 0))::numeric(16,2) as bank_balance,
  (a.book_opening_balance + coalesce(sum(t.amount) filter (where t.source = 'book' and t.status <> 'Excluded'), 0))::numeric(16,2) as book_balance,
  count(t.id) filter (where t.source = 'bank' and t.status <> 'Excluded') as bank_lines,
  count(t.id) filter (where t.source = 'book' and t.status <> 'Excluded') as book_lines,
  count(t.id) filter (where t.status = 'Matched') as matched,
  count(t.id) filter (where t.status in ('Unmatched','Suggested')) as unmatched,
  count(t.id) filter (where t.status = 'Suggested') as suggested,
  count(t.id) filter (where t.category is not null and t.resolution <> 'Resolved') as open_exceptions,
  max(t.txn_date) as last_txn_date
from public.bank_accounts a
left join public.bank_transactions t on t.bank_account_id = a.id
group by a.id;

-- ---------- 9. Private storage for original files ----------
insert into storage.buckets (id, name, public) values ('bank-files', 'bank-files', false) on conflict (id) do nothing;
drop policy if exists "bank_files_read" on storage.objects;
drop policy if exists "bank_files_write" on storage.objects;
create policy "bank_files_read" on storage.objects for select to authenticated using (bucket_id = 'bank-files' and public.is_editor());
create policy "bank_files_write" on storage.objects for insert to authenticated with check (bucket_id = 'bank-files' and public.is_editor());
-- (no delete policy: original files are kept)

-- ---------- 10. Row level security ----------
do $$ declare t text; begin
  foreach t in array array['bank_accounts','bank_imports','bank_transactions','bank_reconciliations','bank_matches','bank_match_items','bank_audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

drop policy if exists bank_accounts_read on public.bank_accounts;
drop policy if exists bank_accounts_insert on public.bank_accounts;
drop policy if exists bank_accounts_update on public.bank_accounts;
drop policy if exists bank_accounts_delete on public.bank_accounts;
create policy bank_accounts_read on public.bank_accounts for select to authenticated using (true);
create policy bank_accounts_insert on public.bank_accounts for insert to authenticated with check (public.is_editor());
create policy bank_accounts_update on public.bank_accounts for update to authenticated using (public.is_editor()) with check (public.is_editor());
create policy bank_accounts_delete on public.bank_accounts for delete to authenticated using (public.is_admin());

do $$ declare t text; begin
  foreach t in array array['bank_imports','bank_transactions','bank_reconciliations','bank_matches','bank_match_items'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_update', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.is_editor())', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.is_editor()) with check (public.is_editor())', t || '_update', t);
  end loop;
end $$;
-- deletes: only draft reconciliations (admin) and un-approved match items (when a suggestion is rebuilt)
drop policy if exists bank_reconciliations_delete on public.bank_reconciliations;
create policy bank_reconciliations_delete on public.bank_reconciliations for delete to authenticated using (public.is_admin());
drop policy if exists bank_matches_delete on public.bank_matches;
create policy bank_matches_delete on public.bank_matches for delete to authenticated using (public.is_editor() and status <> 'Approved');
drop policy if exists bank_match_items_delete on public.bank_match_items;
create policy bank_match_items_delete on public.bank_match_items for delete to authenticated using (public.is_editor() and not approved);

drop policy if exists bank_audit_read on public.bank_audit_log;
create policy bank_audit_read on public.bank_audit_log for select to authenticated using (public.is_editor());

grant select, insert, update on public.bank_accounts, public.bank_imports, public.bank_transactions, public.bank_reconciliations, public.bank_matches, public.bank_match_items to authenticated;
grant delete on public.bank_accounts, public.bank_reconciliations, public.bank_matches, public.bank_match_items to authenticated;
grant select on public.bank_audit_log, public.bank_account_summary to authenticated;
revoke all on public.bank_account_summary from anon;

-- audit rows show the user's name
alter table public.bank_audit_log drop constraint if exists bank_audit_log_user_id_fkey;
alter table public.bank_audit_log add constraint bank_audit_log_user_id_fkey foreign key (user_id) references public.profiles(id) on delete set null;
