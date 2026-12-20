-- Iteration 2: cancellation and automatic waitlist promotion.
-- Students cancel only through cancel_registration(), so in one transaction their ticket is revoked
-- and the freed seat goes to the first person on the waitlist, who gets a ticket straight away.

-- The old policy let a student flip their own row to 'cancelled' directly, which skipped the
-- ticket revocation and the promotion. All cancellations now go through the function below.
drop policy registrations_cancel_self on public.registrations;

-- Internal: fill free seats from the waitlist in order, then renumber the rest of the waitlist 1, 2, 3...
-- Callers must already hold the event row lock (select ... for update, or an update of the event row).
create function public.promote_waitlist(p_event_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_event public.events%rowtype;
  v_free integer := 0;
  v_promoted integer := 0;
  v_reg_id uuid;
begin
  select * into v_event from public.events where event_id = p_event_id;
  if not found then return 0; end if;

  -- Promote only while the event is live and has not started.
  if v_event.mode = 'open' and v_event.status = 'published' and now() < v_event.start_at then
    select v_event.capacity - count(*) into v_free from public.registrations
      where event_id = p_event_id and status in ('registered', 'accepted');

    while v_free > 0 loop
      select registration_id into v_reg_id from public.registrations
        where event_id = p_event_id and status = 'waitlisted'
        order by waitlist_position nulls last, registered_at
        limit 1;
      exit when not found;

      update public.registrations set status = 'registered', waitlist_position = null
        where registration_id = v_reg_id;
      insert into public.tickets (registration_id) values (v_reg_id)
        on conflict (registration_id) do update set status = 'active';

      v_free := v_free - 1;
      v_promoted := v_promoted + 1;
    end loop;
  end if;

  -- Close the gaps left by people who left the waitlist.
  update public.registrations r set waitlist_position = q.pos
    from (select registration_id,
                 row_number() over (order by waitlist_position nulls last, registered_at)::integer as pos
            from public.registrations
           where event_id = p_event_id and status = 'waitlisted') q
   where r.registration_id = q.registration_id and r.waitlist_position is distinct from q.pos;

  return v_promoted;
end $$;

revoke all on function public.promote_waitlist(uuid) from public, anon, authenticated;

-- Student: cancel their own registration, application or waitlist place.
-- Returns how many waitlisted students were promoted into the freed seat (0 or 1).
create function public.cancel_registration(p_event_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_event public.events%rowtype;
  v_reg public.registrations%rowtype;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;

  -- Same lock as register_for_event(), so a cancel and a register cannot race for the seat.
  select * into v_event from public.events where event_id = p_event_id for update;
  if not found then raise exception 'Event not found'; end if;

  select * into v_reg from public.registrations
    where event_id = p_event_id and student_id = auth.uid() for update;
  if not found or v_reg.status in ('cancelled', 'rejected') then
    raise exception 'You have no registration to cancel';
  end if;
  if now() > coalesce(v_event.cancel_deadline, v_event.start_at) then
    raise exception 'The cancellation deadline has passed';
  end if;
  if exists (select 1 from public.tickets t join public.attendance a on a.ticket_id = t.ticket_id
             where t.registration_id = v_reg.registration_id) then
    raise exception 'You have already checked in';
  end if;

  update public.registrations
     set status = 'cancelled', cancelled_at = now(), waitlist_position = null
   where registration_id = v_reg.registration_id;
  update public.tickets set status = 'revoked' where registration_id = v_reg.registration_id;

  return public.promote_waitlist(p_event_id);
end $$;

revoke all on function public.cancel_registration(uuid) from public, anon;
grant execute on function public.cancel_registration(uuid) to authenticated;

-- When an organiser adds seats or reopens an event, move waitlisted students in straight away.
create function public.promote_after_event_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.capacity > old.capacity or (new.status = 'published' and old.status <> 'published') then
    perform public.promote_waitlist(new.event_id);
  end if;
  return null;
end $$;

revoke all on function public.promote_after_event_change() from public, anon, authenticated;

create trigger events_promote_waitlist
  after update of capacity, status on public.events
  for each row execute function public.promote_after_event_change();

-- Organiser attendance list now also returns the waitlist position.
drop function public.event_attendance(uuid);
create function public.event_attendance(p_event_id uuid)
returns table (registration_id uuid, full_name text, matric_no text, programme text,
               status public.registration_status, waitlist_position integer,
               attended boolean, checked_in_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.owns_event(p_event_id) then raise exception 'Not your event'; end if;
  return query
    select r.registration_id, u.full_name::text, u.matric_no::text, u.programme::text, r.status,
           r.waitlist_position, (a.attendance_id is not null), a.checked_in_at
      from public.registrations r
      join public.users u on u.user_id = r.student_id
      left join public.tickets t on t.registration_id = r.registration_id
      left join public.attendance a on a.ticket_id = t.ticket_id
     where r.event_id = p_event_id and r.status <> 'cancelled'
     order by (r.status = 'waitlisted'), (a.attendance_id is not null) desc,
              r.waitlist_position nulls first, u.full_name;
end $$;

revoke all on function public.event_attendance(uuid) from public, anon;
grant execute on function public.event_attendance(uuid) to authenticated;
