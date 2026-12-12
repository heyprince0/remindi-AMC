-- Bring back the "payment received / plan active" notification
-- (removed in 20261212122405; kept after all).
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'service_due_tomorrow', 'service_due_today', 'service_overdue',
  'contract_expiring_7d', 'contract_expiring_1d', 'booking_new',
  'job_assigned', 'job_upcoming', 'schedule_today', 'job_rescheduled',
  'job_cancelled', 'booking_assigned',
  'plan_trial_ending', 'plan_expiring', 'plan_expired', 'plan_renewed',
  'test'
));

create or replace function public.notif_on_subscription()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid;
  v_plan text;
  v_body text;
begin
  begin
    if new.status = 'active' and new.org_id is not null and (
         old.status is distinct from 'active'
      or (new.end_date is not null and new.end_date > coalesce(old.end_date, '-infinity'::date))
      or new.plan_id is distinct from old.plan_id
    ) then
      v_plan := notif_plan_name(new.plan_id);
      v_body := 'Thank you! Your ' || v_plan || ' plan is active' ||
        coalesce(' until ' || notif_fmt_date(new.end_date), '') || '.';
      for v_user in select * from notif_plan_recipients(new.org_id) loop
        perform notif_enqueue(v_user, new.org_id, 'business', 'plan_renewed',
          v_plan || ' plan is active', v_body, '/billing', null, null,
          'plan_renewed:' || new.id || ':' || coalesce(new.plan_id, '') || ':' ||
            coalesce(new.end_date::text, '') || ':' || v_user);
      end loop;
    end if;
  exception when others then
    raise warning 'notif_on_subscription failed: %', sqlerrm;
  end;
  return new;
end;
$$;
revoke all on function public.notif_on_subscription() from public, anon, authenticated;

drop trigger if exists notif_subscription_changed on public.subscriptions;
create trigger notif_subscription_changed
  after update of status, end_date, plan_id on public.subscriptions
  for each row execute function public.notif_on_subscription();
