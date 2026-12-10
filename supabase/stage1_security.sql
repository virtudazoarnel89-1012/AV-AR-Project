-- =====================================================================
-- AV AR Portal — Stage 1 security fix
-- Run ONCE in Supabase → SQL Editor, AFTER schema.sql and policies.sql.
-- Safe to re-run: every statement drops/replaces what it creates.
--
-- What it fixes:
--   1. Data was readable by anyone holding the public anon key
--      (policies used "using (true)" with no role) → now logged-in users only.
--   2. The invoice_aging view bypassed RLS → now respects it (security_invoker).
--   3. Any user could promote themselves to admin by editing their own
--      profile row → users can edit their name only; only admins change roles.
--   4. Adds the handle_new_user trigger so every new login gets a profile.
-- =====================================================================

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

-- ---------- 6. Helper functions: no access for logged-out visitors ----------
revoke execute on function public.handle_new_user(), public.log_audit(), public.is_admin(), public.is_editor(), public.my_role() from public, anon;
revoke execute on function public.handle_new_user(), public.log_audit() from authenticated;
grant execute on function public.is_admin(), public.is_editor(), public.my_role() to authenticated;
