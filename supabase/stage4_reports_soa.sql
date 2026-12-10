-- =====================================================================
-- AV-AR — Stage 4: As-of aging, monthly schedule, reports and SOA
-- Run in Supabase → SQL Editor, after phase1_foundation.sql. Safe to run again.
-- No invoice or collection rows are deleted.
--
--   1. Each upload keeps its NetSuite "As of" date and its grand Total.
--      Aging uses NetSuite's own Age column when the report has one (so the
--      buckets match your Excel dashboard exactly); otherwise days are counted
--      from the due date to the As-of date. Buckets: Current, 1-30, 31-60,
--      61-90, 91-120, 120+ (the dashboard groups 91-120 and 120+ as 90+).
--   2. Invoices keep NetSuite Transaction Type and Memo (Remarks go in the existing remarks column).
--   3. Customer codes are split from names ("CHP-CBN CHEVROLET BACOLOD" →
--      code CHP-CBN, name CHEVROLET BACOLOD) and tagged with a brand.
--   4. Views for the per-customer aging summary, the monthly AR schedule
--      and the dashboard's monthly aging chart.
--   5. soa_statements: history of generated SOAs and drafted emails.
-- =====================================================================

-- ---------- 1 & 2. New columns ----------
alter table public.uploads add column if not exists as_of_date date;
update public.uploads set as_of_date = least(
    (make_date(reporting_year, coalesce(public.month_number(reporting_month), 1), 1) + interval '1 month - 1 day')::date,
    upload_date::date)
  where as_of_date is null;

alter table public.uploads add column if not exists source_total numeric(14,2);
alter table public.invoices add column if not exists age_days int;
alter table public.invoices add column if not exists transaction_type text;
alter table public.invoices add column if not exists memo text;

alter table public.company_settings add column if not exists phone text;
alter table public.company_settings add column if not exists tin text;
alter table public.company_settings add column if not exists soa_note text;

-- ---------- 3. Customer code / name split + brand ----------
alter table public.customers add column if not exists brand text;

-- Only customers created by the import (code starts with "C-" and the name starts with the real code).
with parsed as (
  select id,
         (regexp_match(name, '^([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?:\s+PC)?)\s+-?\s*(.+)$')) as m
  from public.customers
  where customer_code like 'C-%'
)
update public.customers c
   set customer_code = upper(regexp_replace(p.m[1], '\s+', ' ', 'g')),
       name = trim(p.m[2])
  from parsed p
 where c.id = p.id and p.m is not null
   and not exists (select 1 from public.customers x where x.customer_code = upper(regexp_replace(p.m[1], '\s+', ' ', 'g')) and x.id <> c.id);

create or replace function public.brand_for_code(code text) returns text
  language sql immutable set search_path = public as $$
  select case
    when code ~* '^(HYP|HVP|HMC)' then 'Hyundai'
    when code ~* '^CHP' then 'Chevrolet'
    when code ~* '^KGM' then 'KGM'
    else 'Other' end;
$$;
update public.customers set brand = public.brand_for_code(customer_code) where brand is null;

-- ---------- 4. Views (rebuilt so aging uses the upload's As-of date) ----------
drop view if exists public.ar_customer_summary;
drop view if exists public.ar_upload_totals;
drop view if exists public.ar_customer_period;
drop view if exists public.invoice_aging_current;
drop view if exists public.invoice_aging;

create view public.invoice_aging with (security_invoker = true) as
select
  i.*,
  coalesce(u.as_of_date, current_date) as as_of_date,
  coalesce(i.age_days, coalesce(u.as_of_date, current_date) - i.due_date) as days_outstanding,
  case
    when coalesce(i.age_days, coalesce(u.as_of_date, current_date) - i.due_date) <= 0 then 'Current'
    when coalesce(i.age_days, coalesce(u.as_of_date, current_date) - i.due_date) between 1 and 30 then '1-30'
    when coalesce(i.age_days, coalesce(u.as_of_date, current_date) - i.due_date) between 31 and 60 then '31-60'
    when coalesce(i.age_days, coalesce(u.as_of_date, current_date) - i.due_date) between 61 and 90 then '61-90'
    when coalesce(i.age_days, coalesce(u.as_of_date, current_date) - i.due_date) between 91 and 120 then '91-120'
    else '120+'
  end as aging_bucket
from public.invoices i
left join public.uploads u on u.id = i.upload_id;

-- Latest active upload (by As-of date) + invoices entered by hand
create view public.invoice_aging_current with (security_invoker = true) as
select a.*
from public.invoice_aging a
where a.upload_id is null
   or a.upload_id = (
        select u.id from public.uploads u
        where u.status = 'Active' and exists (select 1 from public.invoices i where i.upload_id = u.id)
        order by u.as_of_date desc nulls last, u.reporting_year desc, public.month_number(u.reporting_month) desc nulls last, u.upload_date desc
        limit 1);

-- Per customer per upload: the building block for the aging summary and monthly schedule
create view public.ar_customer_period with (security_invoker = true) as
select
  a.upload_id, a.as_of_date, a.customer_id,
  count(*) filter (where a.balance <> 0)                                                     as open_items,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = 'Current'), 0)::numeric(14,2) as current_amt,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '1-30'), 0)::numeric(14,2)    as d1_30,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '31-60'), 0)::numeric(14,2)   as d31_60,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '61-90'), 0)::numeric(14,2)   as d61_90,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '91-120'), 0)::numeric(14,2)  as d91_120,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '120+'), 0)::numeric(14,2)    as over_120,
  coalesce(sum(a.balance) filter (where a.balance < 0), 0)::numeric(14,2)                    as credits,
  coalesce(sum(a.balance) filter (where a.balance > 0), 0)::numeric(14,2)                    as receivable,
  coalesce(sum(a.balance), 0)::numeric(14,2)                                                 as net_balance,
  min(a.due_date) filter (where a.balance > 0)                                               as oldest_due_date,
  coalesce(max(a.days_outstanding) filter (where a.balance > 0), 0)                          as max_days_overdue
from public.invoice_aging a
where a.upload_id is not null
group by a.upload_id, a.as_of_date, a.customer_id;

create view public.ar_customer_summary with (security_invoker = true) as
select
  c.id as customer_id, c.customer_code, c.name, c.brand, c.branch, c.status, c.assigned_ar,
  c.payment_terms, c.credit_limit, c.email,
  coalesce(sum(a.balance), 0)::numeric(14,2)                                              as net_balance,
  coalesce(sum(a.balance) filter (where a.balance > 0), 0)::numeric(14,2)                 as receivable,
  coalesce(sum(a.balance) filter (where a.balance < 0), 0)::numeric(14,2)                 as unapplied_credits,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = 'Current'), 0)::numeric(14,2) as current_amt,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '1-30'), 0)::numeric(14,2)    as d1_30,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '31-60'), 0)::numeric(14,2)   as d31_60,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '61-90'), 0)::numeric(14,2)   as d61_90,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '91-120'), 0)::numeric(14,2)  as d91_120,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.aging_bucket = '120+'), 0)::numeric(14,2)    as over_120,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.days_outstanding > 90), 0)::numeric(14,2)    as over_90,
  coalesce(sum(a.balance) filter (where a.balance > 0 and a.days_outstanding > 0), 0)::numeric(14,2)     as overdue,
  count(a.id) filter (where a.balance <> 0)                                                as open_items,
  min(a.due_date) filter (where a.balance > 0)                                             as oldest_due_date,
  coalesce(max(a.days_outstanding) filter (where a.balance > 0), 0)                        as max_days_overdue,
  max(a.as_of_date)                                                                        as as_of_date
from public.customers c
left join public.invoice_aging_current a on a.customer_id = c.id
group by c.id;

-- One row per upload: monthly AR aging schedule for the dashboard
create view public.ar_upload_totals with (security_invoker = true) as
select
  u.id as upload_id, u.reporting_month, u.reporting_year, u.status, u.upload_date, u.as_of_date, u.file_name, u.source_total,
  public.month_number(u.reporting_month) as month_no,
  coalesce(sum(p.open_items), 0)::int          as invoices,
  coalesce(sum(p.current_amt), 0)::numeric(14,2) as current_amt,
  coalesce(sum(p.d1_30), 0)::numeric(14,2)       as d1_30,
  coalesce(sum(p.d31_60), 0)::numeric(14,2)      as d31_60,
  coalesce(sum(p.d61_90), 0)::numeric(14,2)      as d61_90,
  coalesce(sum(p.d91_120), 0)::numeric(14,2)     as d91_120,
  coalesce(sum(p.over_120), 0)::numeric(14,2)    as over_120,
  coalesce(sum(p.credits), 0)::numeric(14,2)     as credits,
  coalesce(sum(p.receivable), 0)::numeric(14,2)  as receivable,
  coalesce(sum(p.net_balance), 0)::numeric(14,2) as net_balance,
  coalesce(sum(p.receivable - p.current_amt), 0)::numeric(14,2) as overdue_at_period_end,
  count(p.customer_id) filter (where p.receivable > 0) as customers_with_balance
from public.uploads u
left join public.ar_customer_period p on p.upload_id = u.id
group by u.id;

revoke all on public.invoice_aging, public.invoice_aging_current, public.ar_customer_period,
              public.ar_customer_summary, public.ar_upload_totals from anon;
grant select on public.invoice_aging, public.invoice_aging_current, public.ar_customer_period,
                public.ar_customer_summary, public.ar_upload_totals to authenticated;

create index if not exists idx_uploads_asof on public.uploads(as_of_date);

-- ---------- 5. SOA history ----------
create table if not exists public.soa_statements (
  id uuid primary key default extensions.uuid_generate_v4(),
  customer_id uuid not null references public.customers(id),
  upload_id uuid references public.uploads(id) on delete set null,
  as_of_date date not null,
  statement_date date not null default current_date,
  net_balance numeric(14,2) not null,
  open_items int not null default 0,
  template text,
  email_to text,
  email_cc text,
  subject text,
  body text,
  action text not null default 'Generated' check (action in ('Generated','Printed','Email drafted','Email opened')),
  generated_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz default now()
);
alter table public.soa_statements enable row level security;
drop policy if exists "soa_select_auth" on public.soa_statements;
drop policy if exists "soa_insert_own" on public.soa_statements;
drop policy if exists "soa_admin_all" on public.soa_statements;
create policy "soa_select_auth" on public.soa_statements for select to authenticated using (true);
create policy "soa_insert_own" on public.soa_statements for insert to authenticated with check (generated_by = auth.uid());
create policy "soa_admin_all" on public.soa_statements for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.soa_statements from anon;
create index if not exists idx_soa_customer on public.soa_statements(customer_id, created_at desc);
