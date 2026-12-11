-- get_plan_usage: all plan-usage counts for one org in a single call.
--
-- Used by lib/hooks/use-plan-limits.ts. Before this, every page view sent 9
-- separate count requests (twice: header + page), which filled the database
-- connection pool when several people used Remindi at once.
--
-- SECURITY INVOKER: runs with the caller's permissions, so Row Level Security
-- applies exactly as it did for the separate requests. Nothing is dropped or
-- changed; the app falls back to the old requests if this function is missing.

create or replace function public.get_plan_usage(p_org_id uuid, p_quota_start date default null)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with org as (
    select owner_id from public.organizations where id = p_org_id
  )
  select json_build_object(
    'customers',   (select count(*) from public.customers   where org_id = p_org_id),
    'contracts',   (select count(*) from public.contracts   where org_id = p_org_id),
    'technicians', (select count(*) from public.technicians where org_id = p_org_id),
    'inventory',   (select count(*) from public.inventory_items
                     where org_id = p_org_id and is_active = true),
    'team_seats',  (select count(*) from public.memberships m
                     where m.org_id = p_org_id
                       and (not exists (select 1 from org where owner_id is not null)
                            or m.user_id is distinct from (select owner_id from org))),
    'quotations',  (select count(*) from public.quotations
                     where org_id = p_org_id
                       and (p_quota_start is null or created_at >= p_quota_start)),
    'invoices',    (select count(*) from public.invoices
                     where org_id = p_org_id
                       and (p_quota_start is null or created_at >= p_quota_start))
  );
$$;

revoke all on function public.get_plan_usage(uuid, date) from public, anon;
grant execute on function public.get_plan_usage(uuid, date) to authenticated;
