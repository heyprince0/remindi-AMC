-- Plan / subscription push notifications for owners, admins and members
-- (never technicians).
--
-- Dates follow lib/billing-helpers.getSubscriptionAccessState:
--   trial:  status = 'trial', ends on trial_end_date
--   paid:   ends on end_date
--   after the end date: days 1-3 grace (full access), days 4-7 read-only,
--   from day 8 locked.

-- 1. New notification types.
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'service_due_tomorrow', 'service_due_today', 'service_overdue',
  'contract_expiring_7d', 'contract_expiring_1d', 'booking_new',
  'job_assigned', 'job_upcoming', 'schedule_today', 'job_rescheduled',
  'job_cancelled', 'booking_assigned',
  'plan_trial_ending', 'plan_expiring', 'plan_expired', 'plan_renewed',
  'test'
));

-- 2. Who hears about the plan: the owner and every admin and member.
--    Members get these without the business opt-in; they can still turn
--    each type off in their preferences.
create or replace function public.notif_plan_recipients(p_org uuid)
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select o.owner_id from organizations o where o.id = p_org and o.owner_id is not null
  union
  select m.user_id from memberships m where m.org_id = p_org and m.role in ('admin', 'member')
$$;
revoke all on function public.notif_plan_recipients(uuid) from public, anon, authenticated;

-- 3. notif_enqueue skips organisations whose access has lapsed. Plan
--    notifications are exactly the ones those organisations need, so they
--    bypass that check. Everything else is unchanged.
create or replace function public.notif_enqueue(
  p_user uuid, p_org uuid, p_audience text, p_type text,
  p_title text, p_body text, p_url text,
  p_entity_type text default null, p_entity_id uuid default null,
  p_dedupe text default null, p_delay interval default interval '0',
  p_data jsonb default '{}'
) returns void
language plpgsql security definer set search_path = public
as $$
begin
  if p_user is null then return; end if;
  if p_org is not null and p_type not like 'plan\_%' and not public.notif_org_active(p_org) then return; end if;
  if exists (
    select 1 from notification_preferences
    where user_id = p_user and p_type = any (disabled_types)
  ) then return; end if;

  insert into notifications (user_id, org_id, audience, type, title, body, url,
                             entity_type, entity_id, dedupe_key, next_attempt_at, data)
  values (p_user, p_org, p_audience, p_type, left(p_title, 120), left(p_body, 300), coalesce(p_url, '/'),
          p_entity_type, p_entity_id, coalesce(p_dedupe, gen_random_uuid()::text), now() + p_delay, p_data)
  on conflict (dedupe_key) do nothing;
end;
$$;
revoke all on function public.notif_enqueue(uuid, uuid, text, text, text, text, text, text, uuid, text, interval, jsonb) from public, anon, authenticated;

create or replace function public.notif_plan_name(p_plan text)
returns text
language sql stable security definer set search_path = public
as $$
  select coalesce((select nullif(btrim(name), '') from subscription_plans where id = p_plan), 'Remindi')
$$;
revoke all on function public.notif_plan_name(text) from public, anon, authenticated;

-- 4. Payment received / plan activated or changed: send right away.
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

-- 5. Daily reminders (run with the 08:00 IST job).
create or replace function public.generate_plan_notifications(p_date date default notif_today())
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  r record;
  v_user uuid;
  v_before bigint;
  v_after bigint;
  v_type text;
  v_title text;
  v_body text;
  v_kick text;
begin
  select count(*) into v_before from notifications;
  v_kick := current_setting('remindi.suppress_kick', true);
  perform set_config('remindi.suppress_kick', 'on', true);

  for r in
    select s.id, s.org_id, s.status, s.plan_id,
           notif_plan_name(s.plan_id) as plan_name,
           (s.status = 'trial') as is_trial,
           case when s.status = 'trial' then coalesce(s.trial_end_date, s.end_date) else s.end_date end as end_d
    from subscriptions s
    where s.org_id is not null
      and s.status in ('trial', 'active', 'expired')
  loop
    continue when r.end_d is null;
    v_type := null;

    if r.end_d - p_date in (3, 1) and r.is_trial then
      v_type := 'plan_trial_ending';
      v_title := case when r.end_d - p_date = 1 then 'Free trial ends tomorrow' else 'Free trial ends in 3 days' end;
      v_body := 'Your Remindi trial ends on ' || notif_fmt_date(r.end_d) ||
        '. Choose a plan to keep your reminders, contracts and team running.';
    elsif r.end_d - p_date in (7, 3, 1) and not r.is_trial and r.status = 'active' then
      v_type := 'plan_expiring';
      v_title := 'Plan ends ' || case r.end_d - p_date when 1 then 'tomorrow' else 'in ' || (r.end_d - p_date) || ' days' end;
      v_body := 'Your ' || r.plan_name || ' plan ends on ' || notif_fmt_date(r.end_d) ||
        '. Renew now so reminders and your team keep working without a break.';
    elsif p_date - r.end_d = 1 then
      v_type := 'plan_expired';
      v_title := case when r.is_trial then 'Your free trial has ended' else 'Your ' || r.plan_name || ' plan has expired' end;
      v_body := 'Choose a plan within 3 days to keep full access. After that Remindi becomes read-only.';
    elsif p_date - r.end_d = 4 then
      v_type := 'plan_expired';
      v_title := 'Remindi is now read-only';
      v_body := 'Your ' || case when r.is_trial then 'trial' else r.plan_name || ' plan' end ||
        ' ended on ' || notif_fmt_date(r.end_d) ||
        '. You can still view your data, but not add or change anything. Renew to unlock it.';
    elsif p_date - r.end_d = 8 then
      v_type := 'plan_expired';
      v_title := 'Your Remindi account is locked';
      v_body := 'Your ' || case when r.is_trial then 'trial' else r.plan_name || ' plan' end ||
        ' ended on ' || notif_fmt_date(r.end_d) || '. Choose a plan to get back in. Your data is safe.';
    end if;

    continue when v_type is null;

    for v_user in select * from notif_plan_recipients(r.org_id) loop
      perform notif_enqueue(v_user, r.org_id, 'business', v_type, v_title, v_body, '/billing', null, null,
        v_type || ':' || r.id || ':' || r.end_d || ':' || (p_date - r.end_d) || ':' || v_user);
    end loop;
  end loop;

  select count(*) into v_after from notifications;
  perform set_config('remindi.suppress_kick', coalesce(v_kick, 'off'), true);
  if v_after > v_before and coalesce(v_kick, 'off') <> 'on' then perform notif_kick_dispatch(); end if;
  return jsonb_build_object('date', p_date, 'queued', v_after - v_before);
end;
$$;
revoke all on function public.generate_plan_notifications(date) from public, anon, authenticated;

-- Same 08:00 IST slot as the service reminders.
select cron.unschedule('push-plan-reminders') where exists (select 1 from cron.job where jobname = 'push-plan-reminders');
select cron.schedule('push-plan-reminders', '31 2 * * *', $$select public.generate_plan_notifications()$$);
