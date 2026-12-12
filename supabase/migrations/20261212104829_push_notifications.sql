-- ════════════════════════════════════════════════════════════════════════════
-- Push notifications: devices, preferences, history/outbox, event triggers.
-- Scheduling (pg_cron) is in the next migration.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. push_subscriptions: one row per device, not per user ─────────────────
alter table public.push_subscriptions drop constraint if exists push_subscriptions_user_id_unique;

alter table public.push_subscriptions
  add column if not exists endpoint text generated always as (subscription->>'endpoint') stored,
  add column if not exists user_agent text,
  add column if not exists device_label text,
  add column if not exists last_success_at timestamptz,
  add column if not exists failure_count integer not null default 0,
  add column if not exists last_error text,
  add column if not exists updated_at timestamptz not null default now();

alter table public.push_subscriptions alter column user_id set not null;
create unique index if not exists push_subscriptions_endpoint_key on public.push_subscriptions (endpoint);
create index if not exists push_subscriptions_user_id_idx on public.push_subscriptions (user_id);
-- RLS stays as it was: "Users manage own subscriptions" (auth.uid() = user_id).

-- ── 2. Per-user preferences ──────────────────────────────────────────────────
create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  -- notification types the user turned off; empty = everything on
  disabled_types text[] not null default '{}',
  -- members (role 'member') get business notifications only when they opt in
  business_opt_in boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.notification_preferences enable row level security;

create policy "Users read own notification preferences" on public.notification_preferences
  for select using (user_id = auth.uid());
create policy "Users insert own notification preferences" on public.notification_preferences
  for insert with check (user_id = auth.uid());
create policy "Users update own notification preferences" on public.notification_preferences
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── 3. Notifications: the history the user sees, and the outbox ─────────────
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete cascade,
  audience text not null check (audience in ('business', 'technician', 'any')),
  type text not null check (type in (
    -- business
    'service_due_tomorrow', 'service_due_today', 'service_overdue',
    'contract_expiring_7d', 'contract_expiring_1d', 'booking_new',
    -- technician
    'job_assigned', 'job_upcoming', 'schedule_today',
    'job_rescheduled', 'job_cancelled', 'booking_assigned',
    -- both
    'test'
  )),
  title text not null,
  body text not null,
  url text not null default '/',
  entity_type text,
  entity_id uuid,
  data jsonb not null default '{}',
  -- the same dedupe_key is never queued twice: this is what makes scheduling idempotent
  dedupe_key text not null unique,
  status text not null default 'pending' check (status in (
    'pending', 'sending', 'sent', 'partial', 'failed', 'no_device', 'expired'
  )),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  devices_sent integer not null default 0,
  devices_failed integer not null default 0,
  last_error text,
  sent_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notifications_user_created_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications (user_id) where read_at is null;
create index if not exists notifications_pending_idx on public.notifications (next_attempt_at) where status in ('pending', 'sending');

alter table public.notifications enable row level security;

create policy "Users read own notifications" on public.notifications
  for select using (user_id = auth.uid());
create policy "Users mark own notifications read" on public.notifications
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Users may only change read_at; only the server (service role / triggers) inserts.
revoke insert, update, delete on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

-- ── 4. Helpers ───────────────────────────────────────────────────────────────

-- "Today" for Remindi's users.
create or replace function public.notif_today()
returns date language sql stable
as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- Same rule as getSubscriptionAccessState(): no notifications once an org is locked.
create or replace function public.notif_org_active(p_org uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from subscriptions s
    where s.org_id = p_org
      and (
        (s.status = 'trial' and s.trial_end_date >= public.notif_today())
        or s.end_date is null
        or s.end_date >= public.notif_today() - 7
      )
  )
$$;

-- Who gets business notifications: the owner, admins, and members who opted in.
create or replace function public.notif_business_recipients(p_org uuid)
returns setof uuid language sql stable security definer set search_path = public
as $$
  select o.owner_id from organizations o where o.id = p_org and o.owner_id is not null
  union
  select m.user_id from memberships m where m.org_id = p_org and m.role = 'admin'
  union
  select m.user_id from memberships m
  join notification_preferences p on p.user_id = m.user_id and p.business_opt_in
  where m.org_id = p_org and m.role = 'member'
$$;

-- Queue one notification. Silently does nothing when the type is turned off,
-- the org is locked, or the same dedupe_key was already queued.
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
  if p_org is not null and not public.notif_org_active(p_org) then return; end if;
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

-- "12 Dec"
create or replace function public.notif_fmt_date(d date)
returns text language sql immutable
as $$ select case when d is null then '' else to_char(d, 'FMDD Mon') end $$;

-- ── 5. Technician job events ─────────────────────────────────────────────────
-- Pages write technician_jobs directly through Supabase, so these triggers are
-- the one place every change passes through. They never let a notification
-- problem block the change itself.
create or replace function public.notif_on_technician_job()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_new_user uuid;
  v_old_user uuid;
  v_queued record;
  v_due text;
begin
  begin
    if tg_op in ('INSERT', 'UPDATE') then
      select linked_user_id into v_new_user from technicians where id = new.technician_id;
    end if;
    if tg_op in ('UPDATE', 'DELETE') then
      select linked_user_id into v_old_user from technicians where id = old.technician_id;
    end if;

    -- ── new job ──
    if tg_op = 'INSERT' then
      if new.status <> 'pending' or v_new_user is null or v_new_user = v_actor then return null; end if;
      v_due := case when new.due_date is null then '' else ' · due ' || notif_fmt_date(new.due_date) end;

      -- Reassigning deletes the pending job and inserts a new one. If a
      -- cancellation for the same visit is still queued for this technician,
      -- it was a re-assignment to them: drop it, and at most say "rescheduled".
      if new.contract_id is not null then
        select id, data into v_queued from notifications
        where user_id = v_new_user and type = 'job_cancelled' and status = 'pending'
          and data->>'contract_id' = new.contract_id::text
        order by created_at desc limit 1;
        if found then
          delete from notifications where id = v_queued.id;
          if (v_queued.data->>'due_date') is distinct from new.due_date::text then
            perform notif_enqueue(v_new_user, new.org_id, 'technician', 'job_rescheduled',
              'Service rescheduled',
              new.title || case when new.due_date is null then ' — date removed' else ' moved to ' || notif_fmt_date(new.due_date) end,
              '/technicians/' || new.technician_id,
              'technician_job', new.id,
              'job_rescheduled:' || new.id || ':' || coalesce(new.due_date::text, 'none'));
          end if;
          return null;
        end if;
      end if;

      perform notif_enqueue(v_new_user, new.org_id, 'technician', 'job_assigned',
        case when new.contract_id is not null then 'New service assigned' else 'New job assigned' end,
        new.title || v_due,
        '/technicians/' || new.technician_id,
        'technician_job', new.id,
        'job_assigned:' || new.id || ':' || new.technician_id);
      return null;
    end if;

    -- ── changed job ──
    if tg_op = 'UPDATE' then
      if new.technician_id is distinct from old.technician_id then
        if old.status = 'pending' and v_old_user is not null and v_old_user is distinct from v_actor then
          perform notif_enqueue(v_old_user, old.org_id, 'technician', 'job_cancelled',
            'Service reassigned', old.title || ' was assigned to someone else',
            '/technicians/' || old.technician_id,
            'technician_job', old.id,
            'job_cancelled:' || old.id || ':' || old.technician_id);
        end if;
        if new.status = 'pending' and v_new_user is not null and v_new_user is distinct from v_actor then
          perform notif_enqueue(v_new_user, new.org_id, 'technician', 'job_assigned',
            case when new.contract_id is not null then 'New service assigned' else 'New job assigned' end,
            new.title || case when new.due_date is null then '' else ' · due ' || notif_fmt_date(new.due_date) end,
            '/technicians/' || new.technician_id,
            'technician_job', new.id,
            'job_assigned:' || new.id || ':' || new.technician_id);
        end if;
      elsif new.status = 'cancelled' and old.status is distinct from 'cancelled' then
        if v_new_user is not null and v_new_user is distinct from v_actor then
          perform notif_enqueue(v_new_user, new.org_id, 'technician', 'job_cancelled',
            'Service cancelled', new.title || ' was cancelled',
            '/technicians/' || new.technician_id,
            'technician_job', new.id,
            'job_cancelled:' || new.id || ':' || new.technician_id);
        end if;
      elsif new.status = 'pending' and new.due_date is distinct from old.due_date then
        if v_new_user is not null and v_new_user is distinct from v_actor then
          perform notif_enqueue(v_new_user, new.org_id, 'technician', 'job_rescheduled',
            'Service rescheduled',
            new.title || case when new.due_date is null then ' — date removed' else ' moved to ' || notif_fmt_date(new.due_date) end,
            '/technicians/' || new.technician_id,
            'technician_job', new.id,
            'job_rescheduled:' || new.id || ':' || coalesce(new.due_date::text, 'none'));
        end if;
      end if;
      return null;
    end if;

    -- ── deleted job ── (held 2 minutes so a re-assignment can cancel it out)
    if tg_op = 'DELETE' then
      if old.status = 'pending' and v_old_user is not null and v_old_user is distinct from v_actor then
        perform notif_enqueue(v_old_user, old.org_id, 'technician', 'job_cancelled',
          'Service cancelled',
          old.title || case when old.due_date is null then '' else ' (due ' || notif_fmt_date(old.due_date) || ')' end || ' was cancelled',
          '/technicians/' || old.technician_id,
          'technician_job', old.id,
          'job_cancelled:' || old.id || ':' || old.technician_id,
          interval '2 minutes',
          jsonb_build_object('contract_id', old.contract_id, 'due_date', old.due_date));
      end if;
      return null;
    end if;
  exception when others then
    raise warning 'notif_on_technician_job failed: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists notif_technician_jobs on public.technician_jobs;
create trigger notif_technician_jobs
  after insert or update or delete on public.technician_jobs
  for each row execute function public.notif_on_technician_job();

-- ── 6. Complaint (booking) events ────────────────────────────────────────────
create or replace function public.notif_on_complaint()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_user uuid;
  v_old_user uuid;
  v_hide boolean;
  v_text text;
  r record;
begin
  begin
    select coalesce(hide_customer_info, false) into v_hide from organizations where id = new.org_id;
    v_text := left(regexp_replace(coalesce(new.problem_note, ''), '\s+', ' ', 'g'), 100);

    -- New booking → business recipients (not for spreadsheet imports, not to whoever added it)
    if tg_op = 'INSERT' and new.import_batch_id is null then
      for r in select * from notif_business_recipients(new.org_id) as u(user_id) loop
        if r.user_id is distinct from v_actor then
          perform notif_enqueue(r.user_id, new.org_id, 'business', 'booking_new',
            'New service booking',
            coalesce(new.customer_name, 'Customer') || ': ' || v_text,
            '/complaints', 'complaint', new.id,
            'booking_new:' || new.id || ':' || r.user_id);
        end if;
      end loop;
    end if;

    -- Assigned to a technician (on create, or a change of technician)
    if new.technician_id is not null
       and (tg_op = 'INSERT' or new.technician_id is distinct from old.technician_id)
       and new.status <> 'resolved' then
      select linked_user_id into v_user from technicians where id = new.technician_id;
      if v_user is not null and v_user is distinct from v_actor then
        perform notif_enqueue(v_user, new.org_id, 'technician', 'booking_assigned',
          'New booking assigned',
          case when v_hide then v_text else coalesce(new.customer_name, 'Customer') || ': ' || v_text end,
          '/complaints', 'complaint', new.id,
          'booking_assigned:' || new.id || ':' || new.technician_id);
      end if;
    end if;

    -- Taken away from a technician
    if tg_op = 'UPDATE' and old.technician_id is not null
       and new.technician_id is distinct from old.technician_id and old.status <> 'resolved' then
      select linked_user_id into v_old_user from technicians where id = old.technician_id;
      if v_old_user is not null and v_old_user is distinct from v_actor then
        perform notif_enqueue(v_old_user, old.org_id, 'technician', 'job_cancelled',
          'Booking reassigned',
          case when v_hide then 'A booking' else coalesce(old.customer_name, 'A booking') end || ' was assigned to someone else',
          '/complaints', 'complaint', old.id,
          'booking_unassigned:' || old.id || ':' || old.technician_id);
      end if;
    end if;
  exception when others then
    raise warning 'notif_on_complaint failed: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists notif_complaints on public.complaints;
create trigger notif_complaints
  after insert or update of technician_id on public.complaints
  for each row execute function public.notif_on_complaint();

-- ── 7. Dispatcher support (service role only) ────────────────────────────────

-- Atomically hand a batch of due notifications to one dispatcher run.
-- Concurrent runs never get the same row (skip locked).
create or replace function public.notif_claim_batch(p_limit integer default 100, p_ids uuid[] default null)
returns setof public.notifications
language plpgsql security definer set search_path = public
as $$
begin
  -- A run that died mid-send: make its rows sendable again.
  update notifications set status = 'pending'
  where status = 'sending' and next_attempt_at < now() - interval '10 minutes';

  -- Too old to be useful (e.g. "due today" from yesterday): keep in history, don't push.
  update notifications set status = 'expired', last_error = coalesce(last_error, 'Not delivered within 24 hours')
  where status = 'pending' and created_at < now() - interval '24 hours';

  return query
  update notifications n
  set status = 'sending', attempts = n.attempts + 1, next_attempt_at = now()
  where n.id in (
    select id from notifications
    where status = 'pending' and next_attempt_at <= now()
      and (p_ids is null or id = any (p_ids))
    order by next_attempt_at
    limit p_limit
    for update skip locked
  )
  returning n.*;
end;
$$;

revoke all on function public.notif_claim_batch(integer, uuid[]) from public, anon, authenticated;
revoke all on function public.notif_enqueue(uuid, uuid, text, text, text, text, text, text, uuid, text, interval, jsonb) from public, anon, authenticated;
revoke all on function public.notif_business_recipients(uuid) from public, anon, authenticated;
revoke all on function public.notif_org_active(uuid) from public, anon, authenticated;
revoke all on function public.notif_on_technician_job() from public, anon, authenticated;
revoke all on function public.notif_on_complaint() from public, anon, authenticated;
