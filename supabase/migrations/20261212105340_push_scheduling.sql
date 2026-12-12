-- ════════════════════════════════════════════════════════════════════════════
-- Push notifications: daily reminders, immediate dispatch, retries, cleanup.
-- ════════════════════════════════════════════════════════════════════════════

-- Linter: pin search_path on the two helpers from the previous migration.
alter function public.notif_today() set search_path = public;
alter function public.notif_fmt_date(date) set search_path = public;

-- ── 1. Daily reminders ───────────────────────────────────────────────────────
-- Safe to run any number of times a day: every notification has a dedupe_key
-- that includes the date, so a re-run queues nothing new.
create or replace function public.generate_scheduled_notifications(p_date date default public.notif_today())
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  r record;
  it record;
  v_user uuid;
  v_before bigint;
  v_after bigint;
  v_title text;
  v_body text;
  v_url text;
begin
  select count(*) into v_before from notifications;

  -- ── Business: services and contract ends, per organisation ──
  -- Contract end date uses the same rule as the Contracts page:
  -- 'old' contracts store end_date; 'new' ones are start_date + duration_years.
  for r in
    with c as (
      select c.id, c.org_id, c.contract_name, cu.name as customer_name, c.next_service_date,
             case
               when c.contract_type = 'old' then c.end_date
               when c.start_date is not null and coalesce(c.duration_years, 0) > 0
                 then (c.start_date + make_interval(years => c.duration_years))::date
             end as end_d
      from contracts c
      left join customers cu on cu.id = c.customer_id
      where c.status = 'active' and c.org_id is not null
    ),
    items as (
      select org_id, 'service_due_tomorrow' as type, id, contract_name, customer_name, next_service_date as d from c where next_service_date = p_date + 1
      union all
      select org_id, 'service_due_today', id, contract_name, customer_name, next_service_date from c where next_service_date = p_date
      union all
      select org_id, 'service_overdue', id, contract_name, customer_name, next_service_date from c where p_date - next_service_date in (1, 3, 7)
      union all
      select org_id, 'contract_expiring_7d', id, contract_name, customer_name, end_d from c where end_d = p_date + 7
      union all
      select org_id, 'contract_expiring_1d', id, contract_name, customer_name, end_d from c where end_d = p_date + 1
    )
    select org_id, type, count(*) as n,
           jsonb_agg(jsonb_build_object('id', id, 'name', contract_name, 'customer', customer_name, 'd', d)
                     order by contract_name) as items
    from items
    group by org_id, type
  loop
    if not notif_org_active(r.org_id) then continue; end if;

    for v_user in select * from notif_business_recipients(r.org_id) loop
      if r.n <= 3 then
        -- A few: one notification each, opening the contract.
        for it in select * from jsonb_to_recordset(r.items) as x(id uuid, name text, customer text, d date) loop
          v_title := case r.type
            when 'service_due_tomorrow' then 'Service due tomorrow'
            when 'service_due_today' then 'Service due today'
            when 'service_overdue' then 'Service overdue'
            when 'contract_expiring_7d' then 'Contract ends in 7 days'
            when 'contract_expiring_1d' then 'Contract ends tomorrow'
          end;
          v_body := coalesce(it.name, 'Contract') || coalesce(' – ' || it.customer, '') ||
            case r.type
              when 'service_overdue' then ' · was due ' || notif_fmt_date(it.d) || ' (' || (p_date - it.d) || ' day' || case when p_date - it.d = 1 then '' else 's' end || ' ago)'
              when 'contract_expiring_7d' then ' · ends ' || notif_fmt_date(it.d)
              when 'contract_expiring_1d' then ' · ends ' || notif_fmt_date(it.d)
              else ''
            end;
          perform notif_enqueue(v_user, r.org_id, 'business', r.type, v_title, v_body,
            '/contracts/' || it.id, 'contract', it.id,
            r.type || ':' || it.id || ':' || p_date || ':' || v_user);
        end loop;
      else
        -- Many: one summary, so a busy day is not a wall of notifications.
        v_title := r.n || case r.type
          when 'service_due_tomorrow' then ' services due tomorrow'
          when 'service_due_today' then ' services due today'
          when 'service_overdue' then ' services overdue'
          when 'contract_expiring_7d' then ' contracts end in 7 days'
          when 'contract_expiring_1d' then ' contracts end tomorrow'
        end;
        select string_agg(x.name, ', ') into v_body
        from (select coalesce(e->>'name', 'Contract') as name from jsonb_array_elements(r.items) e limit 3) x;
        v_body := v_body || ' and ' || (r.n - 3) || ' more';
        v_url := case when r.type like 'contract_%' then '/contracts' else '/alerts' end;
        perform notif_enqueue(v_user, r.org_id, 'business', r.type, v_title, v_body, v_url, null, null,
          r.type || ':org:' || r.org_id || ':' || p_date || ':' || v_user);
      end if;
    end loop;
  end loop;

  -- ── Technicians: today's and tomorrow's assigned visits ──
  for r in
    select j.technician_id, j.org_id, t.linked_user_id,
           case when j.due_date = p_date then 'schedule_today' else 'job_upcoming' end as type,
           count(*) as n,
           string_agg(j.title, ', ' order by j.title) as titles
    from technician_jobs j
    join technicians t on t.id = j.technician_id
    where j.status = 'pending'
      and j.due_date in (p_date, p_date + 1)
      and t.linked_user_id is not null
    group by 1, 2, 3, 4
  loop
    if r.type = 'schedule_today' then
      v_title := 'Today''s schedule';
      v_body := r.n || ' service visit' || case when r.n = 1 then '' else 's' end || ' today: ' || r.titles;
    else
      v_title := case when r.n = 1 then 'Upcoming service tomorrow' else r.n || ' services tomorrow' end;
      v_body := r.titles;
    end if;
    perform notif_enqueue(r.linked_user_id, r.org_id, 'technician', r.type, v_title, v_body,
      '/technicians/' || r.technician_id, 'technician', r.technician_id,
      r.type || ':' || r.technician_id || ':' || p_date);
  end loop;

  select count(*) into v_after from notifications;
  return jsonb_build_object('date', p_date, 'queued', v_after - v_before);
end;
$$;

-- ── 2. Send right away: ask the app to dispatch ─────────────────────────────
-- URL and secret live in Supabase Vault (push_dispatch_url, push_dispatch_secret);
-- the same secret is PUSH_DISPATCH_SECRET in Vercel.
create or replace function public.notif_kick_dispatch()
returns void
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_url text;
  v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_dispatch_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'push_dispatch_secret';
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
exception when others then
  raise warning 'notif_kick_dispatch failed: %', sqlerrm;
end;
$$;

-- One call per statement, not per row: a morning batch of 50 is one request.
create or replace function public.notif_after_insert_kick()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if exists (select 1 from new_rows where status = 'pending' and next_attempt_at <= now()) then
    perform notif_kick_dispatch();
  end if;
  return null;
end;
$$;

drop trigger if exists notif_kick_after_insert on public.notifications;
create trigger notif_kick_after_insert
  after insert on public.notifications
  referencing new table as new_rows
  for each statement execute function public.notif_after_insert_kick();

-- For the 5-minute sweep: retries, delayed cancellations, stuck rows.
create or replace function public.notif_kick_if_due()
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if exists (
    select 1 from notifications
    where (status = 'pending' and next_attempt_at <= now())
       or (status = 'sending' and next_attempt_at < now() - interval '10 minutes')
  ) then
    perform notif_kick_dispatch();
  end if;
end;
$$;

revoke all on function public.generate_scheduled_notifications(date) from public, anon, authenticated;
revoke all on function public.notif_kick_dispatch() from public, anon, authenticated;
revoke all on function public.notif_after_insert_kick() from public, anon, authenticated;
revoke all on function public.notif_kick_if_due() from public, anon, authenticated;

-- ── 3. Vault entries (the secret is generated here, never written in a file) ─
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'push_dispatch_url') then
    perform vault.create_secret('https://www.remindi.online/api/push/dispatch', 'push_dispatch_url',
      'Where the database sends "please dispatch push notifications"');
  end if;
  if not exists (select 1 from vault.secrets where name = 'push_dispatch_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'push_dispatch_secret',
      'Copy into Vercel as PUSH_DISPATCH_SECRET');
  end if;
end $$;

-- ── 4. Schedules (UTC) ───────────────────────────────────────────────────────
do $$
begin
  perform cron.unschedule(jobid) from cron.job
  where jobname in ('push-daily-reminders', 'push-dispatch-sweep', 'push-notifications-cleanup');
end $$;

-- 08:00 IST
select cron.schedule('push-daily-reminders', '30 2 * * *', $$select public.generate_scheduled_notifications()$$);
select cron.schedule('push-dispatch-sweep', '*/5 * * * *', $$select public.notif_kick_if_due()$$);
-- Sundays 03:00 IST: history older than 90 days
select cron.schedule('push-notifications-cleanup', '30 21 * * 6',
  $$delete from public.notifications where created_at < now() - interval '90 days'$$);
