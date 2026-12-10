-- =====================================================================
-- AV AR Portal — Stage 3: Collection workflow
-- Run ONCE in Supabase → SQL Editor, after Stage 2.
--
--   • Adds amounts to collection records: promised amount, amount paid,
--     and how the customer was contacted.
--   • Adds the "Partial" status (part of a promise paid).
--     "Broken promise" is not stored — the app shows it when a promise date
--     has passed and the record isn't Paid.
--   • Keeps updated_at current and logs every change in the audit trail.
-- =====================================================================

alter table public.collections add column if not exists promised_amount numeric(14,2);
alter table public.collections add column if not exists amount_paid numeric(14,2);
alter table public.collections add column if not exists contact_mode text;

alter table public.collections drop constraint if exists collections_contact_mode_check;
alter table public.collections add constraint collections_contact_mode_check
  check (contact_mode is null or contact_mode in ('Call','Email','SMS / Viber','Visit','Letter','Other'));

alter table public.collections drop constraint if exists collections_status_check;
alter table public.collections add constraint collections_status_check
  check (status in ('Pending','Promised','Partial','Paid','Escalated'));

alter table public.collections drop constraint if exists collections_amounts_check;
alter table public.collections add constraint collections_amounts_check
  check ((promised_amount is null or promised_amount >= 0) and (amount_paid is null or amount_paid >= 0));

-- New records default to the person creating them as collector.
alter table public.collections alter column collector_id set default auth.uid();

-- updated_at
create or replace function public.touch_updated_at() returns trigger
  language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke execute on function public.touch_updated_at() from public, anon, authenticated;

drop trigger if exists trg_touch_collections on public.collections;
create trigger trg_touch_collections before update on public.collections
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_touch_customers on public.customers;
create trigger trg_touch_customers before update on public.customers
  for each row execute function public.touch_updated_at();

-- Audit trail for collections
drop trigger if exists trg_audit_collections on public.collections;
create trigger trg_audit_collections after insert or update or delete on public.collections
  for each row execute function public.log_audit();

create index if not exists idx_collections_followup on public.collections(follow_up_date);
create index if not exists idx_collections_payment on public.collections(actual_payment_date);
create index if not exists idx_collections_invoice on public.collections(invoice_id);
