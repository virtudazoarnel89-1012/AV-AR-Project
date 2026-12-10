-- Stage 8: remaining blueprint phases
--   Phase 2  payments ledger (NetSuite payment / credit applications)
--   Phase 5  customer deposits, CWT (BIR 2307), AP offsets
--   Phase 6  reconciliation center
--   Phase 8  customer documents (private storage bucket)
-- Read: any signed-in user. Add, edit and delete: admin + AR specialist (is_editor).

-- ---------- Phase 2: payments ledger ----------
create table if not exists public.payment_imports (
  id uuid primary key default gen_random_uuid(),
  business_unit text not null default 'Parts' check (business_unit in ('Parts','Vehicle')),
  file_name text not null,
  rows integer not null default 0,
  total numeric(14,2) not null default 0,
  date_from date, date_to date,
  imported_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  business_unit text not null default 'Parts' check (business_unit in ('Parts','Vehicle')),
  import_id uuid references public.payment_imports(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  payment_date date not null,
  transaction_type text,            -- Payment, Credit Memo, Journal, Deposit Application…
  reference text,                   -- payment / OR / document number
  applied_to text,                  -- invoice number the line is applied to
  amount numeric(14,2) not null default 0,   -- amount applied on this line
  payment_method text,
  memo text,
  source text not null default 'NetSuite import' check (source in ('NetSuite import','Manual')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_payments_customer on public.payments (customer_id, payment_date desc);
create index if not exists idx_payments_unit_date on public.payments (business_unit, payment_date desc);
create index if not exists idx_payments_applied on public.payments (applied_to);
create index if not exists idx_payments_import on public.payments (import_id);

-- ---------- Phase 5: deposits, CWT, AP offsets ----------
create table if not exists public.customer_deposits (
  id uuid primary key default gen_random_uuid(),
  business_unit text not null default 'Parts' check (business_unit in ('Parts','Vehicle')),
  customer_id uuid not null references public.customers(id) on delete cascade,
  deposit_date date not null default current_date,
  reference text,
  amount numeric(14,2) not null check (amount > 0),
  applied_amount numeric(14,2) not null default 0 check (applied_amount >= 0),
  applied_to text,
  status text not null default 'Open' check (status in ('Open','Partially Applied','Applied','Refunded')),
  remarks text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_deposits_customer on public.customer_deposits (customer_id);

create table if not exists public.cwt_certificates (
  id uuid primary key default gen_random_uuid(),
  business_unit text not null default 'Parts' check (business_unit in ('Parts','Vehicle')),
  customer_id uuid not null references public.customers(id) on delete cascade,
  invoice_number text,
  quarter text,                     -- e.g. 2026-Q4
  tax_base numeric(14,2) not null default 0,
  rate numeric(5,2) not null default 2,      -- percent
  amount numeric(14,2) not null default 0,   -- CWT withheld
  status text not null default 'Pending' check (status in ('Pending','Received','Filed')),
  received_date date,
  form_reference text,
  remarks text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_cwt_customer on public.cwt_certificates (customer_id);

create table if not exists public.ap_offsets (
  id uuid primary key default gen_random_uuid(),
  business_unit text not null default 'Parts' check (business_unit in ('Parts','Vehicle')),
  customer_id uuid not null references public.customers(id) on delete cascade,
  offset_date date not null default current_date,
  ap_reference text,                -- supplier bill / AP voucher
  ar_reference text,                -- invoice being offset
  amount numeric(14,2) not null check (amount > 0),
  status text not null default 'Proposed' check (status in ('Proposed','Approved','Posted','Cancelled')),
  approved_by uuid references public.profiles(id) on delete set null,
  remarks text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_offsets_customer on public.ap_offsets (customer_id);

-- ---------- Phase 6: reconciliation ----------
create table if not exists public.reconciliations (
  id uuid primary key default gen_random_uuid(),
  business_unit text not null default 'Parts' check (business_unit in ('Parts','Vehicle','All')),
  customer_id uuid not null references public.customers(id) on delete cascade,
  as_of_date date not null,
  file_name text,
  our_balance numeric(14,2) not null default 0,
  customer_balance numeric(14,2) not null default 0,
  difference numeric(14,2) not null default 0,
  matched integer not null default 0,
  differences integer not null default 0,
  ours_only integer not null default 0,
  theirs_only integer not null default 0,
  lines jsonb not null default '[]'::jsonb,
  status text not null default 'Open' check (status in ('Open','Resolved')),
  notes text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_recon_customer on public.reconciliations (customer_id, created_at desc);

-- ---------- Phase 8: documents ----------
create table if not exists public.customer_documents (
  id uuid primary key default gen_random_uuid(),
  business_unit text check (business_unit in ('Parts','Vehicle')),
  customer_id uuid references public.customers(id) on delete cascade,
  doc_type text not null default 'Other',
  title text not null,
  file_name text not null,
  storage_path text not null,
  size_bytes bigint,
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_docs_customer on public.customer_documents (customer_id, created_at desc);

insert into storage.buckets (id, name, public) values ('customer-docs', 'customer-docs', false)
on conflict (id) do nothing;

drop policy if exists "customer_docs_read" on storage.objects;
drop policy if exists "customer_docs_write" on storage.objects;
drop policy if exists "customer_docs_delete" on storage.objects;
create policy "customer_docs_read" on storage.objects for select to authenticated using (bucket_id = 'customer-docs');
create policy "customer_docs_write" on storage.objects for insert to authenticated with check (bucket_id = 'customer-docs' and public.is_editor());
create policy "customer_docs_delete" on storage.objects for delete to authenticated using (bucket_id = 'customer-docs' and public.is_editor());

-- ---------- Row level security ----------
do $$ declare t text; begin
  foreach t in array array['payment_imports','payments','customer_deposits','cwt_certificates','ap_offsets','reconciliations','customer_documents'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "%s_read" on public.%I', t, t);
    execute format('drop policy if exists "%s_insert" on public.%I', t, t);
    execute format('drop policy if exists "%s_update" on public.%I', t, t);
    execute format('drop policy if exists "%s_delete" on public.%I', t, t);
    execute format('create policy "%s_read" on public.%I for select to authenticated using (true)', t, t);
    execute format('create policy "%s_insert" on public.%I for insert to authenticated with check (public.is_editor())', t, t);
    execute format('create policy "%s_update" on public.%I for update to authenticated using (public.is_editor()) with check (public.is_editor())', t, t);
    execute format('create policy "%s_delete" on public.%I for delete to authenticated using (public.is_editor())', t, t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
