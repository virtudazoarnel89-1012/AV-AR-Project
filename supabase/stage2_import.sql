-- =====================================================================
-- AV AR Portal — Stage 2: Excel import support
-- Run ONCE in Supabase → SQL Editor, after the Stage 1 security file.
--
--   1. Deleting an upload also deletes the invoices that came from it.
--   2. Deleting an invoice keeps its collection notes (link is cleared).
--   3. New view `invoice_aging_current`: only the invoices from the LATEST
--      active upload (by reporting month), plus any invoices added by hand.
--      Each monthly aging file is a full snapshot, so adding every upload
--      together would double-count the same open invoices.
-- =====================================================================

-- 1 & 2. Cascade rules
alter table public.invoices drop constraint if exists invoices_upload_id_fkey;
alter table public.invoices add constraint invoices_upload_id_fkey
  foreign key (upload_id) references public.uploads(id) on delete cascade;

alter table public.collections drop constraint if exists collections_invoice_id_fkey;
alter table public.collections add constraint collections_invoice_id_fkey
  foreign key (invoice_id) references public.invoices(id) on delete set null;

-- 3. Latest-snapshot view
create or replace function public.month_number(m text) returns int
  language sql immutable set search_path = public as $$
  select array_position(array['january','february','march','april','may','june','july',
                              'august','september','october','november','december'], lower(trim(m)));
$$;

create or replace view public.invoice_aging_current with (security_invoker = true) as
select a.*
from public.invoice_aging a
where a.upload_id is null
   or a.upload_id = (
        select u.id
        from public.uploads u
        where u.status = 'Active'
          and exists (select 1 from public.invoices i where i.upload_id = u.id)
        order by u.reporting_year desc, public.month_number(u.reporting_month) desc nulls last, u.upload_date desc
        limit 1
      );

revoke all on public.invoice_aging_current from anon;
grant select on public.invoice_aging_current to authenticated;

create index if not exists idx_uploads_status on public.uploads(status);
