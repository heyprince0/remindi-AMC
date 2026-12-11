-- Performance: indexes, Realtime cleanup, cheaper RLS helper.
-- No column or table is dropped; nothing the app reads changes.

-- 1. Realtime: nothing in the app listens to payment_transactions, but
--    Realtime still polls it. (memberships stays: membership-listener.tsx uses it.)
alter publication supabase_realtime drop table public.payment_transactions;

-- 2. Duplicate of the unique constraint unique_org_subscription (Supabase advisor).
drop index if exists public.idx_subscriptions_org_id;

-- 3. Missing indexes on columns almost every request filters by.
--    memberships.user_id is read by get_user_org_ids(), i.e. inside most RLS checks.
create index if not exists idx_memberships_user_id         on public.memberships (user_id);
create index if not exists idx_customers_org_id            on public.customers (org_id);
create index if not exists idx_contracts_org_id            on public.contracts (org_id);
create index if not exists idx_contracts_customer_id       on public.contracts (customer_id);
create index if not exists idx_technicians_org_id          on public.technicians (org_id);
create index if not exists idx_technicians_linked_user_id  on public.technicians (linked_user_id);
create index if not exists idx_quotations_org_id           on public.quotations (org_id);
create index if not exists idx_invoices_org_id             on public.invoices (org_id);
create index if not exists idx_service_history_org_id      on public.service_history (org_id);
create index if not exists idx_service_history_contract_id on public.service_history (contract_id);
create index if not exists idx_invites_org_id              on public.invites (org_id);
create index if not exists idx_technician_jobs_contract_id on public.technician_jobs (contract_id);
create index if not exists idx_contract_payments_contract  on public.contract_payments (contract_id);
create index if not exists idx_organizations_owner_id      on public.organizations (owner_id);

-- 4. Same body as before, now marked STABLE so Postgres can evaluate it once
--    per query instead of once per row in RLS policies.
create or replace function public.get_user_org_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select org_id from public.memberships where user_id = auth.uid();
$$;
