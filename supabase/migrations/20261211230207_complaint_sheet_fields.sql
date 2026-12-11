-- Fields from the complaint follow-up sheet, plus import tracking.
alter table public.complaints
  add column complaint_date date not null default current_date,
  add column contact_name text,
  add column channel text check (channel in ('whatsapp', 'call', 'mail', 'in_person', 'other')),
  add column remarks text,
  add column import_batch_id uuid;

-- Existing complaints: the day they were entered is their complaint date.
update public.complaints set complaint_date = (created_at at time zone 'Asia/Kolkata')::date;

create index idx_complaints_org_complaint_date on public.complaints (org_id, complaint_date desc);
create index idx_complaints_import_batch on public.complaints (import_batch_id) where import_batch_id is not null;
