-- Lock down SECURITY DEFINER and other public functions reachable over /rest/v1/rpc.
--
-- 1. RLS policies that call the org helpers were written for role "public",
--    so anon evaluated them too (they can never match for anon: auth.uid() is null).
--    Scope them to authenticated so anon never needs EXECUTE on the helpers.
--    Without this, anon reads of organizations (the invite-token route) would fail
--    with "permission denied for function get_user_org_ids" once anon loses EXECUTE.
-- 2. Revoke EXECUTE from PUBLIC/anon everywhere, and from authenticated where a
--    function is only used by triggers or has no caller.
-- 3. deduct_stock_for_service: the app calls it via .rpc, so authenticated keeps
--    EXECUTE, but it now checks the caller belongs to p_org_id and that the
--    service record, technician and items all belong to that org.
-- 4. Fix search_path on the older functions.

-- 1. Policies -> authenticated
alter policy "Org members can add complaint follow-ups" on public.complaint_followups to authenticated;
alter policy "Org members can view complaint follow-ups" on public.complaint_followups to authenticated;
alter policy "Org members can add complaints" on public.complaints to authenticated;
alter policy "Org members can update complaints" on public.complaints to authenticated;
alter policy "Org members can view complaints" on public.complaints to authenticated;
alter policy "Org members can manage contract_payments" on public.contract_payments to authenticated;
alter policy "Org members can manage contract_recommended_parts" on public.contract_recommended_parts to authenticated;
alter policy "Org members can manage contracts" on public.contracts to authenticated;
alter policy "Org members can manage customers" on public.customers to authenticated;
alter policy "Org members can manage inventory_categories" on public.inventory_categories to authenticated;
alter policy "Org members can manage inventory_items" on public.inventory_items to authenticated;
alter policy "Org members can manage inventory_stock_movements" on public.inventory_stock_movements to authenticated;
alter policy "Org members can manage inventory_suppliers" on public.inventory_suppliers to authenticated;
alter policy "Org members can manage inventory_technician_stock" on public.inventory_technician_stock to authenticated;
alter policy "Admins can view invites for their org" on public.invites to authenticated;
alter policy "Org members can delete invoices" on public.invoices to authenticated;
alter policy "Org members can insert invoices" on public.invoices to authenticated;
alter policy "Org members can update invoices" on public.invoices to authenticated;
alter policy "Org members can view invoices" on public.invoices to authenticated;
alter policy "Admins can delete memberships" on public.memberships to authenticated;
alter policy "Admins can insert memberships" on public.memberships to authenticated;
alter policy "Admins can update memberships" on public.memberships to authenticated;
alter policy "Members can view org memberships" on public.memberships to authenticated;
alter policy "Users can view memberships in their org" on public.memberships to authenticated;
alter policy "Members can view orgs they belong to" on public.organizations to authenticated;
alter policy "Org members can delete quotations" on public.quotations to authenticated;
alter policy "Org members can insert quotations" on public.quotations to authenticated;
alter policy "Org members can update quotations" on public.quotations to authenticated;
alter policy "Org members can view quotations" on public.quotations to authenticated;
alter policy "Org members can manage reminders" on public.reminders_log to authenticated;
alter policy "Org members can manage service history" on public.service_history to authenticated;
alter policy "Org members can manage service_parts_used" on public.service_parts_used to authenticated;
alter policy "Org members can manage technicians" on public.technicians to authenticated;
alter policy "Technicians can link their own profile" on public.technicians to authenticated;

-- 3. deduct_stock_for_service with tenant checks
create or replace function public.deduct_stock_for_service(
  p_org_id uuid,
  p_service_history_id uuid,
  p_technician_id uuid,
  p_parts jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  part record;
  tech_qty numeric;
begin
  if auth.uid() is null
     or not exists (select 1 from memberships m where m.user_id = auth.uid() and m.org_id = p_org_id) then
    raise exception 'not a member of this organization' using errcode = '42501';
  end if;

  if not exists (select 1 from service_history sh where sh.id = p_service_history_id and sh.org_id = p_org_id) then
    raise exception 'service record not found in this organization' using errcode = '42501';
  end if;

  if p_technician_id is not null
     and not exists (select 1 from technicians t where t.id = p_technician_id and t.org_id = p_org_id) then
    raise exception 'technician not found in this organization' using errcode = '42501';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_parts) as x(item_id uuid, quantity numeric)
    left join inventory_items i on i.id = x.item_id and i.org_id = p_org_id
    where i.id is null
  ) then
    raise exception 'item not found in this organization' using errcode = '42501';
  end if;

  for part in select * from jsonb_to_recordset(p_parts) as x(item_id uuid, quantity numeric)
  loop
    insert into service_parts_used (org_id, service_history_id, item_id, quantity)
    values (p_org_id, p_service_history_id, part.item_id, part.quantity);

    select quantity into tech_qty
      from inventory_technician_stock
      where technician_id = p_technician_id and item_id = part.item_id and org_id = p_org_id;

    if tech_qty is not null and tech_qty >= part.quantity then
      update inventory_technician_stock
        set quantity = quantity - part.quantity, updated_at = now()
        where technician_id = p_technician_id and item_id = part.item_id and org_id = p_org_id;
    else
      update inventory_items
        set current_stock = current_stock - part.quantity
        where id = part.item_id and org_id = p_org_id;
    end if;

    insert into inventory_stock_movements
      (org_id, item_id, movement_type, quantity, reason, reference_type, reference_id, technician_id)
    values
      (p_org_id, part.item_id, 'out', part.quantity, 'service_used', 'service_history', p_service_history_id, p_technician_id);
  end loop;
end;
$function$;

-- 2. EXECUTE grants
-- Called by the app via .rpc
revoke execute on function public.deduct_stock_for_service(uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.deduct_stock_for_service(uuid, uuid, uuid, jsonb) to authenticated, service_role;

-- Used inside RLS policies, which now apply to authenticated only
revoke execute on function public.get_user_org_ids() from public, anon;
revoke execute on function public.current_user_org_id() from public, anon;
revoke execute on function public.is_admin_for_org(uuid) from public, anon;
grant execute on function public.get_user_org_ids() to authenticated, service_role;
grant execute on function public.current_user_org_id() to authenticated, service_role;
grant execute on function public.is_admin_for_org(uuid) to authenticated, service_role;

-- No caller anywhere (app, policies, triggers, functions, views, cron)
revoke execute on function public.is_admin_or_member(uuid) from public, anon, authenticated;
revoke execute on function public.expire_subscriptions() from public, anon, authenticated;

-- Trigger functions only (firing a trigger does not check EXECUTE)
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.update_updated_at_column() from public, anon, authenticated;
revoke execute on function public.create_trial_subscription() from public, anon, authenticated;
revoke execute on function public.set_inventory_items_updated_at() from public, anon, authenticated;
revoke execute on function public.set_updated_at() from public, anon, authenticated;

-- SECURITY INVOKER read helper (respects RLS); keep for signed-in users only
revoke execute on function public.get_distinct_item_names(uuid) from public, anon;
grant execute on function public.get_distinct_item_names(uuid) to authenticated, service_role;

-- 4. Fixed search_path
alter function public.expire_subscriptions() set search_path = public;
alter function public.current_user_org_id() set search_path = public;
alter function public.is_admin_for_org(uuid) set search_path = public;
alter function public.update_updated_at_column() set search_path = public;
alter function public.create_trial_subscription() set search_path = public;
alter function public.set_inventory_items_updated_at() set search_path = public;
alter function public.get_distinct_item_names(uuid) set search_path = public;
alter function public.handle_new_user() set search_path = public;
alter function public.set_updated_at() set search_path = public;
