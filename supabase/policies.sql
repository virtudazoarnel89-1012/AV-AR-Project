alter table profiles enable row level security;
alter table customers enable row level security;
alter table uploads enable row level security;
alter table upload_versions enable row level security;
alter table invoices enable row level security;
alter table collections enable row level security;
alter table notifications enable row level security;
alter table audit_log enable row level security;
alter table company_settings enable row level security;

create or replace function is_editor() returns boolean as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role in ('admin','ar_specialist')
  );
$$ language sql stable security definer;

create policy "profiles_select_all" on profiles for select using (true);
create policy "profiles_update_own" on profiles for update using (id = auth.uid());

create policy "customers_select_all" on customers for select using (true);
create policy "customers_write_editors" on customers for all using (is_editor()) with check (is_editor());

create policy "uploads_select_all" on uploads for select using (true);
create policy "uploads_write_editors" on uploads for all using (is_editor()) with check (is_editor());

create policy "upload_versions_select_all" on upload_versions for select using (true);
create policy "upload_versions_write_editors" on upload_versions for all using (is_editor()) with check (is_editor());

create policy "invoices_select_all" on invoices for select using (true);
create policy "invoices_write_editors" on invoices for all using (is_editor()) with check (is_editor());

create policy "collections_select_all" on collections for select using (true);
create policy "collections_write_own_or_editor" on collections for all
  using (collector_id = auth.uid() or is_editor())
  with check (collector_id = auth.uid() or is_editor());

create policy "notifications_select_own" on notifications for select using (user_id = auth.uid());
create policy "notifications_write_own" on notifications for update using (user_id = auth.uid());

create policy "audit_select_admin" on audit_log for select using (
  exists (select 1 from profiles where id = auth.uid() and role = 'admin')
);

create policy "company_select_all" on company_settings for select using (true);
create policy "company_write_admin" on company_settings for all using (
  exists (select 1 from profiles where id = auth.uid() and role = 'admin')
);
