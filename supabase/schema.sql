create extension if not exists "uuid-ossp";

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null default 'collector' check (role in ('admin','ar_specialist','collector','viewer')),
  email text not null,
  created_at timestamptz default now()
);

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
insert into company_settings (id, company_name, currency) values (1, 'Your Company', 'PHP');

create index idx_invoices_customer on invoices(customer_id);
create index idx_invoices_upload on invoices(upload_id);
create index idx_collections_customer on collections(customer_id);
create index idx_uploads_period on uploads(reporting_year, reporting_month);
