-- Customer complaints: one row per complaint, shown on the Complaints page and
-- merged into customer, service and technician history lists.
create table public.complaints (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  customer_name text not null,
  customer_phone text,
  problem_note text not null,
  status text not null default 'not_assigned'
    check (status in ('not_assigned', 'assigned', 'in_progress', 'resolved')),
  technician_id uuid references public.technicians(id) on delete set null,
  assigned_at timestamptz,
  resolved_at timestamptz,
  resolution_note text,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name text not null,
  created_by_role text not null
    check (created_by_role in ('owner', 'admin', 'member', 'technician')),
  raised_by_technician_id uuid references public.technicians(id) on delete set null,
  created_at timestamptz not null default now()
);

create index idx_complaints_org_created on public.complaints (org_id, created_at desc);
create index idx_complaints_customer on public.complaints (customer_id);
create index idx_complaints_technician on public.complaints (technician_id);
create index idx_complaints_raised_by_technician on public.complaints (raised_by_technician_id);

alter table public.complaints enable row level security;

create policy "Org members can view complaints" on public.complaints
  for select using (org_id in (select public.get_user_org_ids()));

create policy "Org members can add complaints" on public.complaints
  for insert with check (org_id in (select public.get_user_org_ids()));

create policy "Org members can update complaints" on public.complaints
  for update using (org_id in (select public.get_user_org_ids()))
  with check (org_id in (select public.get_user_org_ids()));

-- Technicians can add and progress complaints, but only office staff delete them.
create policy "Admins and members can delete complaints" on public.complaints
  for delete using (
    exists (
      select 1 from public.memberships m
      where m.user_id = auth.uid()
        and m.org_id = complaints.org_id
        and m.role in ('admin', 'member')
    )
  );
