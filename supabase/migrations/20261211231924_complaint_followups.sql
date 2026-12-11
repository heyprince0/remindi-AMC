-- Follow-up history of a complaint: entries staff add (call, WhatsApp,
-- visit, note) and steps recorded by the app (created, assigned, started,
-- resolved, reopened). Entries are never edited.
create table public.complaint_followups (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  complaint_id uuid not null references public.complaints(id) on delete cascade,
  kind text not null
    check (kind in ('call', 'whatsapp', 'visit', 'note', 'created', 'assigned', 'started', 'resolved', 'reopened')),
  note text,
  next_followup_date date,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name text not null,
  created_at timestamptz not null default now()
);

create index idx_complaint_followups_complaint on public.complaint_followups (complaint_id, created_at desc);
create index idx_complaint_followups_org on public.complaint_followups (org_id, created_at desc);

alter table public.complaint_followups enable row level security;

create policy "Org members can view complaint follow-ups" on public.complaint_followups
  for select using (org_id in (select public.get_user_org_ids()));

create policy "Org members can add complaint follow-ups" on public.complaint_followups
  for insert with check (org_id in (select public.get_user_org_ids()));

create policy "Admins and members can delete complaint follow-ups" on public.complaint_followups
  for delete using (
    exists (
      select 1 from public.memberships m
      where m.user_id = auth.uid()
        and m.org_id = complaint_followups.org_id
        and m.role in ('admin', 'member')
    )
  );

-- Next planned follow-up, for the list, the "Follow-up due" filter and the overview
alter table public.complaints add column next_followup_date date;
create index idx_complaints_next_followup on public.complaints (org_id, next_followup_date)
  where next_followup_date is not null;

-- Existing complaints start their history with "Complaint added"
insert into public.complaint_followups (org_id, complaint_id, kind, note, created_by, created_by_name, created_at)
select c.org_id, c.id, 'created',
       case when c.import_batch_id is not null then 'Imported from spreadsheet' end,
       c.created_by, c.created_by_name, c.created_at
from public.complaints c;
