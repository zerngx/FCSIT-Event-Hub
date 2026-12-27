-- Iteration 2, last part: notices and reminders (FDD 6.3, 6.4), certificates (7.3),
-- participation history (7.4) and event search (2.5). Everything here only adds to the schema.

-- ---------- Closed events stay visible to the people who joined them ----------
-- "Closed" stops registration and hides the event from the list. Students who already joined still
-- need the page for their QR ticket, and later for their history and certificate.
create policy events_select_joined on public.events for select to authenticated
  using (exists (select 1 from public.registrations r
                 where r.event_id = events.event_id and r.student_id = (select auth.uid())));

-- ---------- Notices ----------
create type public.notification_type as enum
  ('registered', 'waitlisted', 'promoted', 'applied', 'accepted', 'rejected', 'cancelled', 'reminder', 'certificate');

create table public.notifications (
  notification_id uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.users (user_id) on delete cascade,
  event_id        uuid not null references public.events (event_id) on delete cascade,
  type            public.notification_type not null,
  title           varchar(200) not null,
  body            text not null,
  -- Reminders only: the start time the reminder was about. A rescheduled event gets a new reminder.
  remind_for      timestamptz,
  created_at      timestamptz not null default now(),
  read_at         timestamptz,
  check ((type = 'reminder') = (remind_for is not null)),
  unique (user_id, event_id, remind_for)
);
create index on public.notifications (user_id, created_at desc);
create index on public.notifications (event_id);

alter table public.notifications enable row level security;
create policy notifications_select_own on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy notifications_update_own on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- Students may read their notices and mark them as read. Only the database writes them.
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

-- "Wed, 30 Dec 2026, 7:00 PM" in Malaysia time.
create function public.format_event_time(p_at timestamptz) returns text
language sql stable set search_path = '' as $$
  select to_char(p_at at time zone 'Asia/Kuala_Lumpur', 'Dy, FMDD Mon YYYY, FMHH12:MI AM')
$$;
revoke all on function public.format_event_time(timestamptz) from public, anon, authenticated;

-- One notice for every change of a registration's status, whichever function made the change.
create function public.notify_registration_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_event public.events%rowtype;
  v_old public.registration_status;
  v_type public.notification_type;
  v_title text;
  v_body text;
  v_when text;
begin
  if tg_op = 'UPDATE' then
    if new.status = old.status then return null; end if;
    v_old := old.status;
  end if;

  select * into v_event from public.events where event_id = new.event_id;
  v_when := public.format_event_time(v_event.start_at) || coalesce(' at ' || v_event.venue, '');

  case new.status
    when 'registered', 'accepted' then
      if v_old = 'waitlisted' then
        v_type := 'promoted';
        v_title := 'A seat opened for you';
        v_body := 'You moved off the waitlist for ' || v_event.title || '. Your QR ticket is ready. ' || v_when || '.';
      elsif new.status = 'accepted' then
        v_type := 'accepted';
        v_title := 'Your application was accepted';
        v_body := 'You have a seat at ' || v_event.title || '. Your QR ticket is ready. ' || v_when || '.';
      else
        v_type := 'registered';
        v_title := 'You are registered';
        v_body := 'You have a seat at ' || v_event.title || '. Your QR ticket is ready. ' || v_when || '.';
      end if;
    when 'waitlisted' then
      v_type := 'waitlisted';
      v_title := case when v_old = 'pending' then 'Accepted, but the event is full' else 'You are on the waitlist' end;
      v_body := v_event.title || ' is full. You are number ' || coalesce(new.waitlist_position::text, '?')
                || ' on the waitlist and move in automatically if a seat opens. ' || v_when || '.';
    when 'pending' then
      v_type := 'applied';
      v_title := 'Application received';
      v_body := 'The organiser of ' || v_event.title || ' will review your application. ' || v_when || '.';
    when 'rejected' then
      v_type := 'rejected';
      v_title := 'Application result';
      v_body := 'You were not selected for ' || v_event.title || ' (' || v_when || '). Thank you for applying.';
    when 'cancelled' then
      v_type := 'cancelled';
      v_title := case when v_old = 'pending' then 'Application withdrawn' else 'Registration cancelled' end;
      v_body := 'You are no longer on the list for ' || v_event.title || ' (' || v_when || ').';
  end case;

  insert into public.notifications (user_id, event_id, type, title, body)
  values (new.student_id, new.event_id, v_type, v_title, v_body);
  return null;
end $$;
revoke all on function public.notify_registration_change() from public, anon, authenticated;

create trigger registrations_notify
  after insert or update of status on public.registrations
  for each row execute function public.notify_registration_change();

-- ---------- Reminders ----------
-- Reminds everyone who holds a seat once, in the 24 hours before the event starts.
create function public.send_event_reminders() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  insert into public.notifications (user_id, event_id, type, title, body, remind_for)
  select r.student_id, e.event_id, 'reminder', 'Your event is coming up',
         e.title || ' starts ' || public.format_event_time(e.start_at) || coalesce(' at ' || e.venue, '')
           || '. Have your QR ticket ready at the door.',
         e.start_at
    from public.events e
    join public.registrations r on r.event_id = e.event_id and r.status in ('registered', 'accepted')
   where e.status in ('published', 'closed')
     and e.start_at > now() and e.start_at <= now() + interval '24 hours'
  on conflict (user_id, event_id, remind_for) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function public.send_event_reminders() from public, anon, authenticated;

-- ---------- Certificates ----------
-- The organiser releases certificates after the event. Each one is worked out from the attendance
-- record, so an absent student can never have one.
alter table public.events add column certificates_released_at timestamptz;

create function public.release_certificates(p_event_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_event public.events%rowtype;
  v_count integer;
begin
  select * into v_event from public.events
    where event_id = p_event_id and organiser_id = auth.uid() for update;
  if not found then raise exception 'Not your event'; end if;
  if now() < v_event.end_at then raise exception 'Certificates can be generated after the event ends'; end if;
  if v_event.certificates_released_at is not null then raise exception 'Certificates were already generated'; end if;

  insert into public.notifications (user_id, event_id, type, title, body)
  select r.student_id, r.event_id, 'certificate', 'Your certificate is ready',
         'Thank you for attending ' || v_event.title || '. Download your certificate of participation from your history.'
    from public.registrations r
    join public.tickets t on t.registration_id = r.registration_id
    join public.attendance a on a.ticket_id = t.ticket_id
   where r.event_id = p_event_id;
  get diagnostics v_count = row_count;
  if v_count = 0 then raise exception 'Nobody was checked in at this event'; end if;

  update public.events set certificates_released_at = now() where event_id = p_event_id;
  return v_count;
end $$;
revoke all on function public.release_certificates(uuid) from public, anon;
grant execute on function public.release_certificates(uuid) to authenticated;

-- Student: the details printed on their own certificate. No row = no certificate.
create function public.my_certificate(p_event_id uuid)
returns table (certificate_no text, full_name text, matric_no text, event_title text, venue text,
               start_at timestamptz, organiser_name text, issued_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select 'FEH-' || upper(left(replace(a.attendance_id::text, '-', ''), 12)),
         u.full_name::text, u.matric_no::text, e.title::text, e.venue::text, e.start_at,
         o.full_name::text, e.certificates_released_at
    from public.registrations r
    join public.events e on e.event_id = r.event_id
    join public.tickets t on t.registration_id = r.registration_id
    join public.attendance a on a.ticket_id = t.ticket_id
    join public.users u on u.user_id = r.student_id
    join public.users o on o.user_id = e.organiser_id
   where r.event_id = p_event_id and r.student_id = auth.uid()
     and e.certificates_released_at is not null and e.end_at <= now()
$$;
revoke all on function public.my_certificate(uuid) from public, anon;
grant execute on function public.my_certificate(uuid) to authenticated;

-- ---------- Search ----------
-- Published events that have not ended. Every word must appear in the title, venue or description.
create function public.search_events(p_query text default '', p_mode public.event_mode default null)
returns table (event_id uuid, title text, venue text, start_at timestamptz, mode public.event_mode,
               poster_url text, capacity integer, seats_left integer)
language sql stable security definer set search_path = '' as $$
  select e.event_id, e.title::text, e.venue::text, e.start_at, e.mode, e.poster_url, e.capacity,
         greatest(e.capacity - (select count(*) from public.registrations r
                                where r.event_id = e.event_id and r.status in ('registered', 'accepted')), 0)::integer
    from public.events e
   where e.status = 'published' and e.end_at > now()
     and (p_mode is null or e.mode = p_mode)
     and not exists (
       select 1 from regexp_split_to_table(lower(left(coalesce(p_query, ''), 100)), '\s+') as w(word)
        where position(w.word in lower(e.title || ' ' || coalesce(e.venue, '') || ' ' || e.description)) = 0)
   order by e.start_at
$$;
revoke all on function public.search_events(text, public.event_mode) from public, anon;
grant execute on function public.search_events(text, public.event_mode) to authenticated;
