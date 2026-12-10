-- =====================================================================
-- AV AR Portal — combined setup for an EXISTING project that already has a
-- simple `profiles` table (id, email, role default 'user', created_at).
-- Adds everything else from schema.sql + policies.sql + stage1_security.sql.
-- Additive only: no existing rows are deleted.
-- =====================================================================
create extension if not exists "uuid-ossp";

-- ---------- A. Bring profiles in line with the app ----------
alter table public.profiles add column if not exists full_name text;
update public.profiles set full_name = coalesce(full_name, email) where full_name is null;
alter table public.profiles alter column full_name set not null;
update public.profiles set email = '' where email is null;
alter table public.profiles alter column email set not null;
update public.profiles set role = 'collector' where role is null or role not in ('admin','ar_specialist','collector','viewer');
alter table public.profiles alter column role set default 'collector';
alter table public.profiles alter column role set not null;
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin','ar_specialist','collector','viewer'));

-- ---------- B. Remaining tables, view, audit triggers ----------
create table customers (
  id uuid primary key default uuid_generate_v4(),
  customer_code text unique not null,
  name text not null,
  credit_limit numeric(14,2) default 0,
  payment_terms text default 'Net 30',
  contact_person text,
  email text,
  phone text,
  status text default 'Active' check (status in ('Active','Inactive')),
  notes text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table uploads (
  id uuid primary key default uuid_generate_v4(),
  reporting_month text not null,
  reporting_year int not null,
  upload_date timestamptz default now(),
  uploaded_by uuid references profiles(id),
  file_name text not null,
  storage_path text not null,
  description text,
  status text default 'Active' check (status in ('Active','Archived')),
  version int default 1,
  created_at timestamptz default now(),
  unique (reporting_month, reporting_year, file_name)
);

create table upload_versions (
  id uuid primary key default uuid_generate_v4(),
  upload_id uuid references uploads(id) on delete cascade,
  version int not null,
  storage_path text not null,
  uploaded_by uuid references profiles(id),
  uploaded_at timestamptz default now()
);

create table invoices (
  id uuid primary key default uuid_generate_v4(),
  upload_id uuid references uploads(id),
  invoice_number text not null,
  invoice_date date not null,
  due_date date not null,
  customer_id uuid references customers(id),
  amount numeric(14,2) not null,
  balance numeric(14,2) not null,
  collection_status text default 'Open' check (collection_status in ('Open','Paid','Overdue','Critical')),
  remarks text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create or replace view invoice_aging as
select
  i.*,
  (current_date - i.due_date) as days_outstanding,
  case
    when (current_date - i.due_date) <= 0 then 'Current'
    when (current_date - i.due_date) between 1 and 30 then '1-30'
    when (current_date - i.due_date) between 31 and 60 then '31-60'
    when (current_date - i.due_date) between 61 and 90 then '61-90'
    when (current_date - i.due_date) between 91 and 120 then '91-120'
    else '120+'
  end as aging_bucket
from invoices i;

create table collections (
  id uuid primary key default uuid_generate_v4(),
  customer_id uuid references customers(id),
  invoice_id uuid references invoices(id),
  follow_up_date date,
  collector_id uuid references profiles(id),
  remarks text,
  promise_to_pay date,
  actual_payment_date date,
  payment_reference text,
  status text default 'Pending' check (status in ('Pending','Promised','Paid','Escalated')),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table notifications (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references profiles(id),
  type text check (type in ('upcoming_due','overdue','upload_reminder','large_balance')),
  message text not null,
  is_read boolean default false,
  created_at timestamptz default now()
);

create table audit_log (
  id uuid primary key default uuid_generate_v4(),
  actor_id uuid references profiles(id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  details jsonb,
  created_at timestamptz default now()
);

create or replace function log_audit() returns trigger as $$
begin
  insert into audit_log (actor_id, action, entity_type, entity_id, details)
  values (auth.uid(), TG_OP || '.' || TG_TABLE_NAME, TG_TABLE_NAME,
          coalesce(new.id, old.id),
          case when TG_OP = 'DELETE' then to_jsonb(old) else to_jsonb(new) end);
  return coalesce(new, old);
end;
$$ language plpgsql security definer;

create trigger trg_audit_invoices after insert or update or delete on invoices
  for each row execute function log_audit();
create trigger trg_audit_customers after insert or update or delete on customers
  for each row execute function log_audit();
create trigger trg_audit_uploads after insert or update or delete on uploads
  for each row execute function log_audit();

create table company_settings (
  id int primary key default 1,
  company_name text,
  address text,
  contact_email text,
  currency text default 'PHP',
  constraint single_row check (id = 1)
);
insert into company_settings (id, company_name, currency) values (1, 'Your Company', 'PHP') on conflict (id) do nothing;

create index idx_invoices_customer on invoices(customer_id);
create index idx_invoices_upload on invoices(upload_id);
create index idx_collections_customer on collections(customer_id);
create index idx_uploads_period on uploads(reporting_year, reporting_month);

-- ---------- C. Turn on row-level security ----------
alter table profiles enable row level security;
alter table customers enable row level security;
alter table uploads enable row level security;
alter table upload_versions enable row level security;
alter table invoices enable row level security;
alter table collections enable row level security;
alter table notifications enable row level security;
alter table audit_log enable row level security;
alter table company_settings enable row level security;


-- ---------- D. Stage 1 security ----------
-- ---------- Helper functions (fixed search_path for security) ----------
create or replace function public.is_editor() returns boolean as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin','ar_specialist')
  );
$$ language sql stable security definer set search_path = public;

create or replace function public.is_admin() returns boolean as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$ language sql stable security definer set search_path = public;

create or replace function public.my_role() returns text as $$
  select role from public.profiles where id = auth.uid();
$$ language sql stable security definer set search_path = public;

alter function public.log_audit() set search_path = public;

-- ---------- 1. View respects RLS ----------
alter view public.invoice_aging set (security_invoker = true);

-- ---------- 2. Remove the old open policies ----------
drop policy if exists "profiles_select_all"            on public.profiles;
drop policy if exists "profiles_update_own"            on public.profiles;
drop policy if exists "customers_select_all"           on public.customers;
drop policy if exists "customers_write_editors"        on public.customers;
drop policy if exists "uploads_select_all"             on public.uploads;
drop policy if exists "uploads_write_editors"          on public.uploads;
drop policy if exists "upload_versions_select_all"     on public.upload_versions;
drop policy if exists "upload_versions_write_editors"  on public.upload_versions;
drop policy if exists "invoices_select_all"            on public.invoices;
drop policy if exists "invoices_write_editors"         on public.invoices;
drop policy if exists "collections_select_all"         on public.collections;
drop policy if exists "collections_write_own_or_editor" on public.collections;
drop policy if exists "notifications_select_own"       on public.notifications;
drop policy if exists "notifications_write_own"        on public.notifications;
drop policy if exists "audit_select_admin"             on public.audit_log;
drop policy if exists "company_select_all"             on public.company_settings;
drop policy if exists "company_write_admin"            on public.company_settings;
-- (new names below, dropped too so this file can be re-run)
drop policy if exists "profiles_select_auth"           on public.profiles;
drop policy if exists "profiles_update_own_no_role"    on public.profiles;
drop policy if exists "profiles_admin_all"             on public.profiles;
drop policy if exists "customers_select_auth"          on public.customers;
drop policy if exists "uploads_select_auth"            on public.uploads;
drop policy if exists "upload_versions_select_auth"    on public.upload_versions;
drop policy if exists "invoices_select_auth"           on public.invoices;
drop policy if exists "collections_select_auth"        on public.collections;
drop policy if exists "company_select_auth"            on public.company_settings;

-- ---------- 3. New policies: logged-in users only ----------
-- Profiles
create policy "profiles_select_auth" on public.profiles
  for select to authenticated using (true);
create policy "profiles_update_own_no_role" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid() and role = public.my_role());   -- cannot change own role
create policy "profiles_admin_all" on public.profiles
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Customers
create policy "customers_select_auth" on public.customers
  for select to authenticated using (true);
create policy "customers_write_editors" on public.customers
  for all to authenticated using (public.is_editor()) with check (public.is_editor());

-- Uploads
create policy "uploads_select_auth" on public.uploads
  for select to authenticated using (true);
create policy "uploads_write_editors" on public.uploads
  for all to authenticated using (public.is_editor()) with check (public.is_editor());

create policy "upload_versions_select_auth" on public.upload_versions
  for select to authenticated using (true);
create policy "upload_versions_write_editors" on public.upload_versions
  for all to authenticated using (public.is_editor()) with check (public.is_editor());

-- Invoices
create policy "invoices_select_auth" on public.invoices
  for select to authenticated using (true);
create policy "invoices_write_editors" on public.invoices
  for all to authenticated using (public.is_editor()) with check (public.is_editor());

-- Collections
create policy "collections_select_auth" on public.collections
  for select to authenticated using (true);
create policy "collections_write_own_or_editor" on public.collections
  for all to authenticated
  using (collector_id = auth.uid() or public.is_editor())
  with check (collector_id = auth.uid() or public.is_editor());

-- Notifications
create policy "notifications_select_own" on public.notifications
  for select to authenticated using (user_id = auth.uid());
create policy "notifications_write_own" on public.notifications
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Audit log (admins only)
create policy "audit_select_admin" on public.audit_log
  for select to authenticated using (public.is_admin());

-- Company settings
create policy "company_select_auth" on public.company_settings
  for select to authenticated using (true);
create policy "company_write_admin" on public.company_settings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Belt and braces: the anon (logged-out) role gets no table access at all.
revoke all on all tables in schema public from anon;

-- ---------- 4. Auto-create a profile for every new user ----------
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, full_name, email, role)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email), new.email, 'collector')
  on conflict (id) do nothing;
  return new;
end;
$$ language plpgsql security definer set search_path = public;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill: users who signed up before this trigger existed
insert into public.profiles (id, full_name, email, role)
select u.id, coalesce(u.raw_user_meta_data->>'full_name', u.email), u.email, 'collector'
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id);

-- ---------- 5. Make yourself admin (edit the email, then run) ----------
-- update public.profiles set role = 'admin' where email = 'your-email@company.com';

-- ---------- E. Storage bucket matching the app code + upload rules ----------
insert into storage.buckets (id, name, public) values ('ar-uploads', 'ar-uploads', false)
on conflict (id) do nothing;

-- ---------- F. Helper functions: no access for logged-out visitors ----------
revoke execute on function public.handle_new_user(), public.log_audit(), public.is_admin(), public.is_editor(), public.my_role() from public, anon;
revoke execute on function public.handle_new_user(), public.log_audit() from authenticated;
grant execute on function public.is_admin(), public.is_editor(), public.my_role() to authenticated;
