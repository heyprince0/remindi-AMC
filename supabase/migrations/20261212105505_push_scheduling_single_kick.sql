-- Follow-up to push_scheduling:
--  * the daily run queued one notification per INSERT, and the per-statement
--    trigger then made one HTTP call per notification; now the run holds the
--    calls back and asks for a single dispatch at the end.
--  * trim contract / customer names (some have stray spaces).

create or replace function public.notif_after_insert_kick()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(current_setting('remindi.suppress_kick', true), '') = 'on' then
    return null;
  end if;
  if exists (select 1 from new_rows where status = 'pending' and next_attempt_at <= now()) then
    perform notif_kick_dispatch();
  end if;
  return null;
end;
$$;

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
  perform set_config('remindi.suppress_kick', 'on', true);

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
          v_body := coalesce(nullif(btrim(it.name), ''), 'Contract') || coalesce(' – ' || nullif(btrim(it.customer), ''), '') ||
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
        from (select coalesce(nullif(btrim(e->>'name'), ''), 'Contract') as name from jsonb_array_elements(r.items) e limit 3) x;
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
           string_agg(btrim(j.title), ', ' order by j.title) as titles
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
  perform set_config('remindi.suppress_kick', 'off', true);
  if v_after > v_before then perform notif_kick_dispatch(); end if;
  return jsonb_build_object('date', p_date, 'queued', v_after - v_before);
end;
$$;

revoke all on function public.generate_scheduled_notifications(date) from public, anon, authenticated;
