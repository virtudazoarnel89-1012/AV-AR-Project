-- Stage 7: default business unit per user + credit terms, credit limit and assigned AR per unit
-- Existing payment_terms / credit_limit / assigned_ar = Parts. New vehicle_* columns = Vehicles (CBU).

alter table public.profiles add column if not exists default_unit text
  check (default_unit in ('Parts','Vehicle','All'));

alter table public.customers add column if not exists vehicle_payment_terms text;
alter table public.customers add column if not exists vehicle_credit_limit numeric(14,2) not null default 0;
alter table public.customers add column if not exists assigned_ar_vehicle uuid references public.profiles(id) on delete set null;

-- Per-unit view: terms / limit / assigned AR now come from the unit's own fields
create or replace view public.ar_customer_unit_summary with (security_invoker = true) as
select c.id as customer_id, bu.business_unit, c.customer_code, c.name, c.brand, c.branch, c.status,
  case when bu.business_unit = 'Vehicle' then c.assigned_ar_vehicle else c.assigned_ar end as assigned_ar,
  case when bu.business_unit = 'Vehicle' then c.vehicle_payment_terms else c.payment_terms end as payment_terms,
  case when bu.business_unit = 'Vehicle' then c.vehicle_credit_limit else c.credit_limit end::numeric(14,2) as credit_limit,
  c.email,
  coalesce(sum(a.balance), 0)::numeric(14,2) as net_balance,
  coalesce(sum(a.balance) filter (where a.balance > 0), 0)::numeric(14,2) as receivable,
  coalesce(sum(a.balance) filter (where a.balance < 0), 0)::numeric(14,2) as unapplied_credits,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = 'Current'), 0)::numeric(14,2) as current_amt,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '1-30'), 0)::numeric(14,2) as d1_30,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '31-60'), 0)::numeric(14,2) as d31_60,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '61-90'), 0)::numeric(14,2) as d61_90,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '91-120'), 0)::numeric(14,2) as d91_120,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '120+'), 0)::numeric(14,2) as over_120,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.days_outstanding > 90), 0)::numeric(14,2) as over_90,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.days_outstanding > 0), 0)::numeric(14,2) as overdue,
  count(a.id) filter (where a.balance <> 0) as open_items,
  min(a.due_date) filter (where a.balance > 0) as oldest_due_date,
  coalesce(max(a.days_outstanding) filter (where a.balance > 0), 0) as max_days_overdue,
  max(a.as_of_date) as as_of_date
from public.customers c
cross join (values ('Parts'), ('Vehicle')) bu(business_unit)
left join public.invoice_aging_current a on a.customer_id = c.id and a.business_unit = bu.business_unit
group by c.id, bu.business_unit;

-- All-units view: credit limit = Parts + CBU limits
create or replace view public.ar_customer_summary with (security_invoker = true) as
select c.id as customer_id, c.customer_code, c.name, c.brand, c.branch, c.status, c.assigned_ar, c.payment_terms,
  (coalesce(c.credit_limit, 0) + coalesce(c.vehicle_credit_limit, 0))::numeric(14,2) as credit_limit,
  c.email,
  coalesce(sum(a.balance), 0)::numeric(14,2) as net_balance,
  coalesce(sum(a.balance) filter (where a.balance > 0), 0)::numeric(14,2) as receivable,
  coalesce(sum(a.balance) filter (where a.balance < 0), 0)::numeric(14,2) as unapplied_credits,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = 'Current'), 0)::numeric(14,2) as current_amt,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '1-30'), 0)::numeric(14,2) as d1_30,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '31-60'), 0)::numeric(14,2) as d31_60,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '61-90'), 0)::numeric(14,2) as d61_90,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '91-120'), 0)::numeric(14,2) as d91_120,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '120+'), 0)::numeric(14,2) as over_120,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.days_outstanding > 90), 0)::numeric(14,2) as over_90,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.days_outstanding > 0), 0)::numeric(14,2) as overdue,
  count(a.id) filter (where a.balance <> 0) as open_items,
  min(a.due_date) filter (where a.balance > 0) as oldest_due_date,
  coalesce(max(a.days_outstanding) filter (where a.balance > 0), 0) as max_days_overdue,
  max(a.as_of_date) as as_of_date
from public.customers c
left join public.invoice_aging_current a on a.customer_id = c.id
group by c.id;

grant select on public.ar_customer_unit_summary, public.ar_customer_summary to authenticated;
revoke all on public.ar_customer_unit_summary, public.ar_customer_summary from anon;
