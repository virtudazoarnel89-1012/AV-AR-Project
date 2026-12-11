-- Stage 10 — AV Bank Reconciliation: Memo column + automatic notes. Already applied live. Safe to re-run.
alter table public.bank_transactions add column if not exists memo text;               -- e.g. NetSuite Memo: deposit slip no., ORs, payor
alter table public.bank_transactions add column if not exists auto_note text;          -- written by the matching engine (user remarks stay in "remarks")
alter table public.bank_transactions add column if not exists category_auto boolean not null default false;  -- category was suggested by the engine
alter table public.bank_matches add column if not exists auto_note text;               -- engine's explanation of differences / warnings

-- memo is part of the original record → read-only like amount, date and reference
create or replace function public.bank_txn_protect() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Imported transactions cannot be deleted. Void the import instead.';
  end if;
  if new.txn_date is distinct from old.txn_date or new.amount is distinct from old.amount
     or new.debit is distinct from old.debit or new.credit is distinct from old.credit
     or new.reference is distinct from old.reference or new.description is distinct from old.description
     or new.memo is distinct from old.memo
     or new.source is distinct from old.source or new.bank_account_id is distinct from old.bank_account_id
     or new.raw is distinct from old.raw then
    raise exception 'Original transaction details cannot be edited.';
  end if;
  new.updated_at := now();
  return new;
end $$;
