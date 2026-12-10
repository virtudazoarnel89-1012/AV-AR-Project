-- =====================================================================
-- AV-AR Management System — Phase 1: Foundation
-- Run ONCE in Supabase → SQL Editor, after stage3_collections.sql.
-- Additive: no customer, invoice or collection rows are deleted.
--
--   1. Customer Master fields (TIN, address, branch, emails, assigned AR…)
--   2. The 11 collection statuses + contact person, customer response,
--      next follow-up date. Existing records are mapped to the new names.
--   3. Summary views for the dashboard and Customer 360:
--        ar_customer_summary – per-customer balances/aging (latest upload)
--        ar_upload_totals    – AR total per monthly upload (history chart)
-- =====================================================================

-- ---------- 1. Customer Master ----------
alter table public.customers add column if not exists registered_name text;
alter table public.customers add column if not exists branch text;
alter table public.customers add column if not exists address text;
alter table public.customers add column if not exists tin text;
alter table public.customers add column if not exists accounting_contact text;
alter table public.customers add column if not exists cc_emails text;          -- comma-separated extra recipients
alter table public.customers add column if not exists assigned_ar uuid references public.profiles(id) on delete set null;
create index if not exists idx_customers_assigned on public.customers(assigned_ar);
create index if not exists idx_customers_name on public.customers(lower(name));

-- ---------- 2. Collection statuses + history fields ----------
alter table public.collections add column if not exists contact_person text;
alter table public.collections add column if not exists contact_email text;
alter table public.collections add column if not exists customer_response text;
alter table public.collections add column if not exists next_follow_up_date date;

alter table public.collections drop constraint if exists collections_status_check;
update public.collections set status = case status
    when 'Pending'  then 'For Follow-up'
    when 'Promised' then 'Payment Promised'
    when 'Partial'  then 'Partially Paid'
    when 'Paid'     then 'Fully Paid'
    else status end
  where status in ('Pending','Promised','Partial','Paid');
alter table public.collections alter column status set default 'For Follow-up';
alter table public.collections add constraint collections_status_check check (status in (
  'Not Yet Contacted','For Follow-up','Email Sent','Awaiting Response','Payment Promised',
  'Under Negotiation','For Reconciliation','Partially Paid','Fully Paid','Escalated','For Management Review'));
create index if not exists idx_collections_next on public.collections(next_follow_up_date);

-- ---------- 3. Summary views (respect row-level security) ----------
create or replace view public.ar_customer_summary with (security_invoker = true) as
select
  c.id as customer_id, c.customer_code, c.name, c.branch, c.status, c.assigned_ar,
  c.payment_terms, c.credit_limit, c.email,
  coalesce(sum(a.balance), 0)::numeric(14,2)                                              as net_balance,
  coalesce(sum(a.balance) filter (where a.balance > 0), 0)::numeric(14,2)                 as receivable,
  coalesce(sum(a.balance) filter (where a.balance < 0), 0)::numeric(14,2)                 as unapplied_credits,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = 'Current'), 0)::numeric(14,2) as current_amt,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '1-30'), 0)::numeric(14,2)    as d1_30,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '31-60'), 0)::numeric(14,2)   as d31_60,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '61-90'), 0)::numeric(14,2)   as d61_90,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.days_outstanding > 90), 0)::numeric(14,2)    as over_90,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.days_outstanding > 0), 0)::numeric(14,2)     as overdue,
  count(a.id) filter (where a.balance <> 0)                                                as open_items,
  min(a.due_date) filter (where a.balance > 0)                                             as oldest_due_date,
  coalesce(max(a.days_outstanding) filter (where a.balance > 0), 0)                        as max_days_overdue
from public.customers c
left join public.invoice_aging_current a on a.customer_id = c.id
group by c.id;

create or replace view public.ar_upload_totals with (security_invoker = true) as
select
  u.id as upload_id, u.reporting_month, u.reporting_year, u.status, u.upload_date,
  public.month_number(u.reporting_month) as month_no,
  count(i.id)                                                                as invoices,
  coalesce(sum(i.balance), 0)::numeric(14,2)                                 as net_balance,
  coalesce(sum(i.balance) filter (where i.balance > 0), 0)::numeric(14,2)    as receivable,
  coalesce(sum(i.balance) filter (where i.balance > 0 and i.due_date <
    (make_date(u.reporting_year, coalesce(public.month_number(u.reporting_month), 1), 1) + interval '1 month')::date), 0)::numeric(14,2) as overdue_at_period_end
from public.uploads u
left join public.invoices i on i.upload_id = u.id
group by u.id;

revoke all on public.ar_customer_summary, public.ar_upload_totals from anon;
grant select on public.ar_customer_summary, public.ar_upload_totals to authenticated;
