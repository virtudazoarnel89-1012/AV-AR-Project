# AV Accounts Receivable Portal — Setup Guide

Real Next.js + TypeScript + Tailwind + Supabase codebase. Follow these steps in order.

## What's fully wired vs. scaffolded

**Fully working:** Auth (login/logout/session), Dashboard (live KPIs + charts), Monthly Uploads
(real Supabase Storage upload/download/archive/delete), Customers (CRUD), Accounts Receivable
(reads from a live `invoice_aging` view — aging is always computed as-of-today), Collection
Monitoring (mark paid), Search, Settings (users list, company info, currency), Audit trail
(DB triggers log every insert/update/delete on key tables), full RLS policies.

**Excel import (Stage 2):** on Monthly Uploads, drop a NetSuite A/R Aging export (.xlsx/.xls/.csv).
The app finds the invoice sheet and columns by itself (`lib/ar-import.ts`), shows a preview, then saves the
file, adds any new customers, and imports the invoices. Dashboard, AR and Reports read the
`invoice_aging_current` view — the latest active upload by reporting month — so monthly snapshots never
double-count. Deleting an upload deletes its invoices.

**Collections (Stage 3):** Collection Monitoring has New follow-up, Edit, Record payment (amount, date,
OR/reference, full or partial) and Delete, with filters (due today, overdue follow-ups, promises this week,
broken promises, paid) and month-to-date KPIs. Each open invoice on Accounts Receivable has a
"Log follow-up" button. On phones, a menu button opens the navigation drawer.

**Phase 1 — Foundation (AV-AR Management System blueprint, Option A: NetSuite is the book of record):**
dark Resolut-style theme with light-mode toggle, grouped menu and page titles; dashboard with 8 KPIs from
real data, Urgent Actions, Recent Activity, aging distribution, top 10 outstanding / overdue, historical AR
and collection performance; full Customer Master (TIN, address, branch, contacts, CC emails, assigned AR);
Customer 360 (Overview, Open Items, AR Aging, Collection History); 11 collection statuses with contact
person, customer response and next follow-up, each follow-up kept as its own history record; AR page with
aging filters, totals and CSV; clickable search. Lists read more than 1,000 rows via `lib/fetch-all.ts`.

**Stage 4 — Reports, SOA and monthly schedule:** Uploads reads every monthly tab of a workbook (e.g. JANUARY 2026 …
NOVEMBER 2026), takes each report's "As of" date, Transaction Type, Remarks and Memo, splits "CODE NAME" into code and
name, and flags copies (same As-of date). Aging is measured as of each report's As-of date (Current, 1–30, 31–60, 61–90,
91–120, Over 120, Credits). Reports: AR Aging Summary per customer with grand total (optional brand subtotals), Monthly
AR Schedule (customer × month) and AR Aging Detail — each exports to Excel and prints to PDF. Statement of Account page:
company header, open items as of the cutoff, amount due, aging box, print/save as PDF, and email drafts from the three
templates (copy or open in your email app) with SOA history. Dashboard: Monthly AR Aging Schedule chart and table.

**Dashboard + themes:** the dashboard mirrors the DASHBOARD PARTS sheet — AS OF report-date dropdown (any uploaded
month-end), Net Outstanding, Gross Overdue, 90+ Days, Customers w/ Balance, Aging by Customer Group (HYP/CHP/Others),
Aging Mix, Unapplied Credits (payments/credit memos/journals), Top 10 and Top 5 customers, Monthly AR Trend, Open
Balance by Remarks and Key Observations with a reconciliation check against the report's own grand total. Aging uses
NetSuite's Age column. 10 themes (Midnight Lime, Classic Light, Summer, White Christmas, Ocean Breeze, Sunset Glow,
Forest, Cherry Blossom, Autumn Harvest, Royal Gold) with a 3D look; pick from the palette button in the top bar.

**Phase 7 — Reports:** 11 reports, each with Excel export (multi-sheet where needed) and Print/PDF, negatives in brackets.
Aging (any month-end): AR Aging Summary (brand subtotals), AR Aging Detail, Customer Outstanding Balance (ranked, % share),
Long Outstanding Receivables (60/90/120/180/365 days), Unapplied Payments & Credits (by type and customer), Short Payments
(partly paid invoices, optional ₱ threshold). Trends: Monthly AR Schedule, Historical AR Movement (month-end table + customer
movement between two month-ends). Collections (date range): Monthly Collection Report, Collection Performance (by collector
and month: promises kept/broken, collected ÷ promised), SOA Sending History. Builders live in `lib/reports.ts`.

**Company details from the report:** when you import a NetSuite report, the company name (first heading row) and any
address, TIN, phone or email printed above the table are copied to Settings → Company & SOA — only into fields that are
still empty, so anything you typed is kept. The preview shows what was found before you import.

**Customer names:** Customer Code (e.g. CHP-CBB), Company / Branch Name (CHEVROLET BAGUIO) and Corporate Name
(NORTH LUZON AUTOCITY INC.). The SOA bills to the corporate name with "Account: <company / branch name>" underneath.
Corporate names fill automatically from NetSuite's "Address: Billing Addressee" column when empty. Customers → Master
downloads the customer master to Excel; edit it and use Upload to update status, names, corporate name, TIN, address,
emails, terms and limits in bulk (blank cell = no change, CLEAR = empty the field, new codes are added).

**Scaffolded / needs your finishing touches:**
- Monthly Collection Trend chart — placeholder series; wire it to a real aggregate query
  grouping `collections.actual_payment_date` by month (query pattern is commented in
  `components/DashboardCharts.tsx`).
- Excel/PDF export — CSV works out of the box; add `xlsx` (already a dependency) for Excel,
  and a PDF library (e.g. `@react-pdf/renderer`) for PDF, following the CSV pattern in
  `app/dashboard/reports/page.tsx`.
- AI briefing — the dashboard's "Generate AI summary" is written by a free local AI on your PC
  (llamafile 0.10.5 + Qwen2.5-3B; see `local-ai/README.md`). `app/api/ai/summarize` prepares
  the prompt; nothing is sent to an AI service.
- Notifications (upcoming due, overdue, upload reminder, large balance) — table exists
  (`notifications`), but nothing populates it yet. Add a Supabase Edge Function on a cron
  schedule (Supabase Dashboard → Edge Functions → Cron) that queries `invoice_aging` daily
  and inserts rows.
- Predictive "likely to become overdue" — not implemented; this needs either a simple
  heuristic (e.g. customer's historical late-payment rate) or a trained model. Flag if you
  want a heuristic version scaffolded next.
- File preview (viewing PDF/Excel in-browser without downloading) — currently only
  download/delete/archive are wired; preview needs a modal + a PDF.js or SheetJS viewer.

## 1. Create the Supabase project

1. Go to https://supabase.com → New Project. Pick a name, database password, and region.
2. Wait for provisioning (~2 min).
3. In your new project: **Settings → API** — copy the `Project URL` and `anon public` key.

## 2. Set up the database

1. Open **SQL Editor** in your Supabase project.
2. Paste and run `supabase/schema.sql` (creates all tables + the `invoice_aging` view + audit triggers).
3. Paste and run `supabase/policies.sql` (enables RLS with role-based access).
   Then paste and run `supabase/stage1_security.sql` (locks data to logged-in users, stops
   self-promotion to admin, and creates the auto-profile trigger below — so step 4 is already done).
   **Already have a project with a simple `profiles` table?** Run `supabase/setup_existing_project.sql`
   instead of all three files (run it once only).
   Then run `supabase/stage2_import.sql` (Excel import support: latest-upload view + cascade delete).
   Then run `supabase/stage3_collections.sql` (collection amounts, Partial status, audit on collections).
   Then run `supabase/phase1_foundation.sql` (Customer Master fields, 11 collection statuses, summary views).
   Then run `supabase/stage4_reports_soa.sql` (as-of aging, transaction type, code/name split, monthly views, SOA history).
4. Create the auto-profile trigger so every new auth user gets a `profiles` row:

```sql
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, full_name, email, role)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email), new.email, 'collector');
  return new;
end;
$$ language plpgsql security definer;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
```

5. Manually promote your own user to admin after you sign up (Step 5):
```sql
update profiles set role = 'admin' where email = 'your-email@company.com';
```

## 3. Create the Storage bucket

1. **Storage → New Bucket** → name it `ar-uploads` → keep it **private** (not public).
2. Add a Storage policy so authenticated users can read/write:
```sql
create policy "authenticated read" on storage.objects for select
  using (bucket_id = 'ar-uploads' and auth.role() = 'authenticated');
create policy "authenticated write" on storage.objects for insert
  with check (bucket_id = 'ar-uploads' and auth.role() = 'authenticated');
create policy "authenticated delete" on storage.objects for delete
  using (bucket_id = 'ar-uploads' and auth.role() = 'authenticated');
```

## 4. Configure the app

```bash
cp .env.example .env.local
```
Fill in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from Step 1.
The AI briefing uses a free local AI on your own PC instead of a paid API: see `local-ai/README.md`.

## 5. Install and run

```bash
npm install
npm run dev
```
Visit http://localhost:3000 — you'll land on `/login`.

**First account:** Supabase Auth needs at least one user. Easiest path: in Supabase Dashboard
→ Authentication → Users → **Add user** (set email + password directly, skip email
confirmation for local dev). Then log in with those credentials.

## 6. Generate real TypeScript types (recommended)

```bash
npx supabase login
npx supabase gen types typescript --project-id YOUR-PROJECT-REF > types/database.types.ts
```
This replaces the loose placeholder in `types/database.types.ts` with real, strongly-typed
table definitions and will surface type errors if your queries drift from the schema.

## 7. Importing your existing aging data

The uploads flow currently stores the **raw file** in Storage and a metadata row in `uploads`
— it does not yet parse the file into `invoices` rows automatically. To finish that pipeline:
1. Add a Supabase Edge Function (or a Next.js API route) triggered after upload.
2. Use the `xlsx` package (already installed) to parse the file — the parsing logic you
   already validated in the chat prototype (customer-block detection, aging bucket
   calculation) can be ported almost directly into that function.
3. Insert parsed rows into `invoices`, tagging each with the `upload_id` so historical
   months stay separated and are never overwritten.

## 8. Deploy
   
Easiest path: push this repo to GitHub, then import it into **Vercel** (vercel.com/new).
Add the same environment variables from `.env.local` in Vercel's project settings. Supabase
requires no separate deployment — it's already hosted.

## Project structure

```
app/
  login/                  - Login page
  dashboard/
    layout.tsx            - Sidebar + topbar shell
    page.tsx              - Dashboard (KPIs + charts)
    uploads/               - Monthly Uploads module
    customers/              - Customers module
    ar/                     - Accounts Receivable module
    collections/            - Collection Monitoring module
    reports/                 - Reports + export
    search/                  - Cross-module search
    settings/                - Users, company, currency, backup
  api/
    ai/summarize/           - Prepares the AI briefing prompt (the local AI writes it)
components/               - Shared UI (Sidebar, Topbar, KPICard, DashboardCharts)
lib/supabase/              - Browser + server Supabase clients
supabase/
  schema.sql                - Full Postgres schema
  policies.sql               - Row Level Security policies
middleware.ts               - Route protection (redirects unauthenticated users)
```

## Business units — Parts and Vehicles (CBU)

The switch at the top of every page (**Parts · CBU · All**) filters the whole app and is remembered on the device.

| Page | What the unit does |
|---|---|
| Dashboard | Uses the unit's own month-ends. "All" adds Parts + CBU of the same month. |
| Customers / Customer 360 | Balances for the chosen unit; Customer 360 also shows both units side by side. |
| Accounts Receivable | Open items of the unit (a Unit column appears under "All"). |
| Collection Monitoring | Follow-ups of the unit; each follow-up records its unit (taken from the invoice). |
| Statement of Account | Separate SOA per unit; "All" prints one combined SOA with a Unit column. |
| Reports | Every report follows the unit; trend reports combine units by month under "All". |
| Search | Invoices of the unit, tagged Parts / CBU. |
| Uploads | Each sheet gets a unit, detected from the file name (VEHICLE / CBU → CBU, PARTS → Parts) — check it before importing. |

Database: `supabase/stage6_business_units.sql` (already applied to the live project).

### Per-user default unit and per-unit credit terms (stage 7)

- **Settings → My profile → Default business unit**: the unit the app opens to on a new device. Admins can set it for each user in **Users & roles** (e.g. CBU collectors → Vehicles (CBU)). "Use my default on this device" resets the top switch to it.
- **Customers → Edit**: separate **Parts** and **Vehicles (CBU)** credit terms, credit limit and assigned AR. Over-limit flags, the Assigned column and the SOA "Terms" line follow the selected unit. Under "All units" the credit limit is Parts + CBU.
- **Collections**: picking a customer and unit fills in that unit's assigned AR as the collector.
- **Customer Master Excel** now has Parts / CBU Credit Terms and Credit Limit columns (old files with "Credit Terms" still upload as Parts).
- Due dates and aging still come from NetSuite; the terms here are for the SOA, credit-limit checks and reference.

Database: `supabase/stage7_unit_defaults_terms.sql` (already applied to the live project).

## All blueprint phases (stage 8)

| Menu | What it does |
|---|---|
| **Collections → Payments** (Phase 2) | Import NetSuite payment / applied-transactions exports (Excel or CSV, any column order — the app matches headings and you can correct them). Re-importing the same lines is skipped. Shows whether each applied invoice is still open in the latest aging. Manual payments too. Excel export with a by-month sheet. |
| **Statement of Account → email** (Phase 4) | “Outlook draft with SOA attached” downloads an .eml that opens in Outlook as an unsent draft with the Excel SOA attached. Also Email app, Outlook web, Gmail, Excel SOA, Copy, and **Mark as sent** (logged to SOA history). |
| **Treasury → Customer Deposits** (Phase 5) | Advances received, applied amount, unapplied balance; status updates itself. |
| **Treasury → CWT (BIR 2307)** (Phase 5) | CWT per quarter; amount = tax base × rate if left blank; Pending → Received → Filed. |
| **Treasury → AP Offsets** (Phase 5) | Proposed → Approved → Posted, with AP and AR references. |
| **Treasury → Reconciliation** (Phase 6) | Upload the customer's statement / AP ledger; matched by document number (INV-000123 = 123). Shows Matched, Amount differs, Only in our books, Only in customer's books, with likely reasons. Save to history, export Excel to send the customer. |
| **Workspace → Documents** (Phase 8) | Private file store per customer (2307s, signed SOAs, deposit slips…). |
| **Bell icon** | Broken promises, overdue follow-ups, follow-ups today, promises due in 7 days, pending 2307s, offsets to approve, unapplied deposits, open reconciliations. |
| **Dashboard → AI briefing** | Written by the local AI on your PC (llamafile 0.10.5 + Qwen2.5-3B, free, offline). Run `local-ai\Setup-AI.bat` once, then `local-ai\Start-AI.bat`. No API key; the figures never leave your PC. See `local-ai/README.md`. |

Customer 360 has new **Payments** and **Treasury & Docs** tabs and a **Reconcile** button. Every new page follows the Parts / CBU / All switch.

Database: `supabase/stage8_all_phases.sql` (already applied to the live project). Who can change data: admins and AR specialists; collectors and viewers can view.

### Live backgrounds
Palette button (top bar) → **Live background**: Off, Aurora lake, or Milky Way and fireflies, with **Subtle** or **Lively**. Saved per device. Drawn live with WebGL (no video files), at reduced resolution to save battery; pauses when the tab is hidden, holds a still frame if the device asks for reduced motion, and never prints.

## AV Bank Reconciliation (module inside AV-AR)

Same login, roles and database as AV-AR. Menu: **Bank Reconciliation → Bank Rec Dashboard / Bank Accounts**.

| Phase | Status |
|---|---|
| 1 · Database + dashboard + bank accounts | ✅ `supabase/stage9_bank_recon_foundation.sql` (applied live) |
| 2 · Excel / CSV import (bank statement + book records, column mapping, duplicate-file and duplicate-line checks) | ✅ **Import Files** and **Bank & Book Lines** pages (tested with a BPI BizLink Transaction History Report) |
| 3 · Matching engine (exact, reference, date tolerance, fuzzy description, partial, many-to-one, one-to-many, confidence scores; never auto-confirms) | ✅ **Matching** page · `lib/bank-match.ts` |
| 4 · Exceptions + reconciliation workspace | ✅ **Workspace & Exceptions** (manual match with totals; difference needs a remark; exceptions by category with resolution + remarks; exclude with reason) and **Month-end Sign-off** (Draft → Submit → admin Approve / Return; approved months locked and frozen; Reopen by admin) · `lib/bank-recon.ts` |
| 5 · Reports | ✅ **Bank Rec Reports**: reconciliation statement, matched, unmatched, discrepancy, duplicate, monthly summary, audit trail — Excel and Print / Save as PDF |
| 6 · Security | ✅ `stage11_bank_security.sql`: bank data readable only by admin / AR specialist / viewer (not collectors); trigger functions not callable from the API. Turn on Supabase Leaked Password Protection. |
| 7 · Testing and deployment | ✅ Parser tested on a BPI BizLink export; matching, notes and statement maths tested with sample data; database controls tested live (rolled back). Deploy = upload to GitHub → Vercel. |

**Memo + automatic notes** (`stage10_bank_memo_notes.sql`, applied live): the Memo column is imported on both sides and read by the matcher (deposit slip no., OR / SI / check numbers, payor names). The engine writes a plain-language note on every suggestion with a difference or timing gap (e.g. exactly 2% short → likely CWT, ≤ ₱1,000 short → likely bank charge) and on every unmatched line (deposit in transit, outstanding / stale check, unrecorded bank charge or interest, possible missing entry, duplicate) with a suggested category. Notes never change figures; your own remarks are kept separately.

Controls built into the database: imported lines can't be edited or deleted (imports are voided, not deleted), the same file can't be imported twice, only admins approve, approved reconciliations are locked (self-approval allowed but flagged), and every change goes to `bank_audit_log`.
