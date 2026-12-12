-- Complaint notifications said "booking"; Remindi calls these complaints.
-- Same logic as before, only the wording changes.
create or replace function public.notif_on_complaint()
returns trigger
language plpgsql security definer set search_path = public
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

    -- New complaint → business recipients (not for spreadsheet imports, not to whoever added it)
    if tg_op = 'INSERT' and new.import_batch_id is null then
      for r in select * from notif_business_recipients(new.org_id) as u(user_id) loop
        if r.user_id is distinct from v_actor then
          perform notif_enqueue(r.user_id, new.org_id, 'business', 'booking_new',
            'New complaint',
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
          'New complaint assigned',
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
          'Complaint reassigned',
          case when v_hide then 'A complaint' else coalesce(old.customer_name, 'A complaint') end || ' was assigned to someone else',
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
revoke all on function public.notif_on_complaint() from public, anon, authenticated;

-- Rename the ones already in people's history too.
update public.notifications set title = 'New complaint assigned'
  where type = 'booking_assigned' and title = 'New booking assigned';
update public.notifications set title = 'New complaint'
  where type = 'booking_new' and title = 'New service booking';
update public.notifications
  set title = 'Complaint reassigned',
      body = replace(body, 'A booking was assigned', 'A complaint was assigned')
  where type = 'job_cancelled' and title = 'Booking reassigned';
