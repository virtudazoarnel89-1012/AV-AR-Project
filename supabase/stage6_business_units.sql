-- =====================================================================
-- AV-AR — Stage 6: Business units (Parts and Vehicles / CBU)
-- Run in Supabase → SQL Editor after stage4_reports_soa.sql. Safe to run again.
-- No data is deleted.
--
--   • Every upload, collection follow-up and SOA belongs to a business unit:
--     'Parts' or 'Vehicle'. Existing uploads are tagged from their file name
--     (VEHICLE / CBU → Vehicle, otherwise Parts).
--   • "Latest" now means the latest active upload PER UNIT, so Parts and
--     Vehicles are both current at the same time.
--   • ar_customer_unit_summary: balances per customer per unit.
-- =====================================================================

-- ---------- Columns ----------
alter table public.uploads add column if not exists business_unit text not null default 'Parts';
alter table public.uploads drop constraint if exists uploads_business_unit_check;
alter table public.uploads add constraint uploads_business_unit_check check (business_unit in ('Parts','Vehicle'));
update public.uploads set business_unit = 'Vehicle'
 where business_unit = 'Parts' and file_name ~* '(vehicle|vehicles|cbu|vhcl|unit sales)';

alter table public.collections add column if not exists business_unit text not null default 'Parts';
alter table public.collections drop constraint if exists collections_business_unit_check;
alter table public.collections add constraint collections_business_unit_check check (business_unit in ('Parts','Vehicle'));
update public.collections c set business_unit = u.business_unit
  from public.invoices i join public.uploads u on u.id = i.upload_id
 where c.invoice_id = i.id and c.business_unit <> u.business_unit;

alter table public.soa_statements add column if not exists business_unit text not null default 'Parts';
alter table public.soa_statements drop constraint if exists soa_statements_business_unit_check;
alter table public.soa_statements add constraint soa_statements_business_unit_check check (business_unit in ('Parts','Vehicle'));

create index if not exists idx_uploads_unit on public.uploads(business_unit, as_of_date desc);
create index if not exists idx_collections_unit on public.collections(business_unit);

-- ---------- Views (rebuilt with business_unit) ----------
drop view if exists public.ar_customer_unit_summary;
drop view if exists public.ar_customer_summary;
drop view if exists public.ar_upload_totals;
drop view if exists public.ar_customer_period;
drop view if exists public.invoice_aging_current;
drop view if exists public.invoice_aging;

create view public.invoice_aging with (security_invoker = true) as
select
  i.*,
  coalesce(u.business_unit, 'Parts') as business_unit,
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

-- Latest active upload of EACH unit (plus invoices entered by hand)
create view public.invoice_aging_current with (security_invoker = true) as
select a.*
from public.invoice_aging a
where a.upload_id is null
   or a.upload_id in (
        select distinct on (u.business_unit) u.id
        from public.uploads u
        where u.status = 'Active' and exists (select 1 from public.invoices i where i.upload_id = u.id)
        order by u.business_unit, u.as_of_date desc nulls last, u.reporting_year desc,
                 public.month_number(u.reporting_month) desc nulls last, u.upload_date desc);

create view public.ar_customer_period with (security_invoker = true) as
select
  a.upload_id, a.business_unit, a.as_of_date, a.customer_id,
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
group by a.upload_id, a.business_unit, a.as_of_date, a.customer_id;

-- Per customer, both units combined (latest upload of each unit)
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

-- Per customer per unit (one row for Parts and one for Vehicle for every customer)
create view public.ar_customer_unit_summary with (security_invoker = true) as
select
  c.id as customer_id, bu.business_unit, c.customer_code, c.name, c.brand, c.branch, c.status, c.assigned_ar,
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
cross join (values ('Parts'), ('Vehicle')) as bu(business_unit)
left join public.invoice_aging_current a on a.customer_id = c.id and a.business_unit = bu.business_unit
group by c.id, bu.business_unit;

create view public.ar_upload_totals with (security_invoker = true) as
select
  u.id as upload_id, u.business_unit, u.reporting_month, u.reporting_year, u.status, u.upload_date, u.as_of_date, u.file_name, u.source_total,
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

revoke all on public.invoice_aging, public.invoice_aging_current, public.ar_customer_period, public.ar_customer_summary,
              public.ar_customer_unit_summary, public.ar_upload_totals from anon;
grant select on public.invoice_aging, public.invoice_aging_current, public.ar_customer_period, public.ar_customer_summary,
                public.ar_customer_unit_summary, public.ar_upload_totals to authenticated;

-- 6b: an SOA printed with "All units" selected is logged as 'All'
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid='public.soa_statements'::regclass and contype='c' and pg_get_constraintdef(oid) ilike '%business_unit%' loop
    execute format('alter table public.soa_statements drop constraint %I', c);
  end loop;
end $$;
alter table public.soa_statements add constraint soa_statements_business_unit_check check (business_unit in ('Parts','Vehicle','All'));
