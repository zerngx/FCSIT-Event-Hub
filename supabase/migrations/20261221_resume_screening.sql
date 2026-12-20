-- Iteration 2: resume screening for application events (diagrams/activity-screening.drawio).
-- The system only ranks applicants and explains why. The organiser always makes the final decision.

-- Applicants enter their CGPA in the form: resumes write it in too many different ways to read reliably.
alter table public.applications add column cgpa numeric(3, 2) check (cgpa between 0 and 4);
alter table public.applications add column submitted_at timestamptz not null default now();

-- ---------- Resume storage ----------
-- Private bucket. A student manages their own folder (<user id>/...); the organiser of an event
-- may read the resumes of people who applied to it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('resumes', 'resumes', false, 4194304, array['application/pdf'])
on conflict (id) do nothing;

create policy resumes_owner_all on storage.objects for all to authenticated
  using (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy resumes_organiser_read on storage.objects for select to authenticated
  using (bucket_id = 'resumes'
         and exists (select 1 from public.applications a
                     join public.registrations r on r.registration_id = a.registration_id
                     join public.events e on e.event_id = r.event_id
                     where a.resume_url = storage.objects.name
                       and e.organiser_id = (select auth.uid())));

-- Applications are written only by submit_application(), which also runs the screening.
drop policy applications_insert on public.applications;
drop policy applications_update_organiser on public.applications;

-- ---------- Screening ----------
-- Checks one application against its event's criteria and stores the matched and missing lists.
--   eligible      every required criterion is met
--   needs_review  nothing required is clearly missing, but something could not be checked
--   not_eligible  a required criterion is clearly not met
-- Nice-to-have criteria never change the outcome; they only raise the applicant's rank.
create function public.screen_application(p_application_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_app public.applications%rowtype;
  v_user public.users%rowtype;
  v_event_id uuid;
  v_text text;
  c record;
  v_label text;
  v_matched text[] := '{}';
  v_missing text[] := '{}';
  v_failed boolean := false;
  v_unknown boolean := false;
  v_programmes text[];
  v_prog_required boolean;
begin
  select * into v_app from public.applications where application_id = p_application_id;
  if not found then return; end if;
  select r.event_id into v_event_id from public.registrations r where r.registration_id = v_app.registration_id;
  select u.* into v_user from public.users u
    join public.registrations r on r.student_id = u.user_id
   where r.registration_id = v_app.registration_id;
  v_text := lower(coalesce(v_app.resume_text, ''));

  for c in select * from public.screening_criteria
            where event_id = v_event_id and criterion_type <> 'programme'
            order by is_required desc, criterion_type, expected_value loop
    v_label := case c.criterion_type
      when 'skill' then 'Skill: ' || c.expected_value
      when 'cgpa'  then 'CGPA ' || c.expected_value || ' or above'
      when 'year'  then 'Year ' || c.expected_value || ' or above'
    end || case when c.is_required then '' else ' (nice to have)' end;

    if c.criterion_type = 'skill' then
      if btrim(v_text) = '' then
        v_missing := v_missing || (v_label || ': resume text could not be read');
        v_unknown := v_unknown or c.is_required;
      -- Whole-word match, so "Java" does not match "JavaScript" but "C++" still works.
      elsif v_text ~ ('(^|[^a-z0-9])'
                      || regexp_replace(lower(c.expected_value), '([.*+?^${}()|\[\]\\])', '\\\1', 'g')
                      || '($|[^a-z0-9])') then
        v_matched := v_matched || v_label;
      else
        v_missing := v_missing || v_label;
        v_failed := v_failed or c.is_required;
      end if;

    elsif c.criterion_type = 'cgpa' then
      if v_app.cgpa is null then
        v_missing := v_missing || (v_label || ': not given');
        v_unknown := v_unknown or c.is_required;
      elsif v_app.cgpa >= c.expected_value::numeric then
        v_matched := v_matched || (v_label || ' (has ' || to_char(v_app.cgpa, 'FM0.00') || ')');
      else
        v_missing := v_missing || (v_label || ' (has ' || to_char(v_app.cgpa, 'FM0.00') || ')');
        v_failed := v_failed or c.is_required;
      end if;

    elsif c.criterion_type = 'year' then
      if v_user.year_of_study is null then
        v_missing := v_missing || (v_label || ': not in profile');
        v_unknown := v_unknown or c.is_required;
      elsif v_user.year_of_study >= c.expected_value::integer then
        v_matched := v_matched || (v_label || ' (Year ' || v_user.year_of_study || ')');
      else
        v_missing := v_missing || (v_label || ' (Year ' || v_user.year_of_study || ')');
        v_failed := v_failed or c.is_required;
      end if;
    end if;
  end loop;

  -- Several programme rows mean "any one of these programmes".
  select array_agg(expected_value order by expected_value), bool_or(is_required)
    into v_programmes, v_prog_required
    from public.screening_criteria where event_id = v_event_id and criterion_type = 'programme';
  if v_programmes is not null then
    v_label := 'Programme: ' || array_to_string(v_programmes, ' or ')
               || case when v_prog_required then '' else ' (nice to have)' end;
    if v_user.programme is null then
      v_missing := v_missing || (v_label || ': not in profile');
      v_unknown := v_unknown or v_prog_required;
    elsif v_user.programme = any (v_programmes) then
      v_matched := v_matched || ('Programme: ' || v_user.programme);
    else
      v_missing := v_missing || (v_label || ' (has ' || v_user.programme || ')');
      v_failed := v_failed or v_prog_required;
    end if;
  end if;

  update public.applications
     set matched_criteria = v_matched,
         missing_criteria = v_missing,
         screening_outcome = case when v_failed then 'not_eligible'
                                  when v_unknown then 'needs_review'
                                  else 'eligible' end::public.screening_outcome
   where application_id = p_application_id;
end $$;

revoke all on function public.screen_application(uuid) from public, anon, authenticated;

-- Student: apply to an application event. Creates (or reopens) the registration as 'pending',
-- stores the resume and its extracted text, and screens it, all in one transaction.
create function public.submit_application(p_event_id uuid, p_resume_path text, p_resume_text text, p_cgpa numeric)
returns public.screening_outcome
language plpgsql security definer set search_path = '' as $$
declare
  v_event public.events%rowtype;
  v_reg_id uuid;
  v_app_id uuid;
  v_outcome public.screening_outcome;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if (select role from public.users where user_id = auth.uid()) <> 'student' then
    raise exception 'Only students can apply';
  end if;
  if p_resume_path is null or split_part(p_resume_path, '/', 1) <> auth.uid()::text then
    raise exception 'Upload your resume first';
  end if;
  if p_cgpa is not null and (p_cgpa < 0 or p_cgpa > 4) then raise exception 'CGPA must be between 0.00 and 4.00'; end if;

  select * into v_event from public.events where event_id = p_event_id for update;
  if not found or v_event.status <> 'published' then raise exception 'Event is not open'; end if;
  if v_event.mode <> 'application' then raise exception 'This event takes direct registration'; end if;
  if now() < v_event.reg_open_at or now() > v_event.reg_close_at then raise exception 'Applications are closed'; end if;
  if exists (select 1 from public.registrations
             where event_id = p_event_id and student_id = auth.uid() and status <> 'cancelled') then
    raise exception 'You have already applied';
  end if;

  insert into public.registrations (event_id, student_id, status)
  values (p_event_id, auth.uid(), 'pending')
  on conflict (event_id, student_id)
  do update set status = 'pending', waitlist_position = null, registered_at = now(), cancelled_at = null
  returning registration_id into v_reg_id;

  insert into public.applications (registration_id, resume_url, resume_text, cgpa, submitted_at,
                                   screening_outcome, matched_criteria, missing_criteria, decided_at)
  values (v_reg_id, p_resume_path, left(p_resume_text, 100000), p_cgpa, now(), null, '{}', '{}', null)
  on conflict (registration_id)
  do update set resume_url = excluded.resume_url, resume_text = excluded.resume_text, cgpa = excluded.cgpa,
                submitted_at = now(), screening_outcome = null, matched_criteria = '{}',
                missing_criteria = '{}', decided_at = null
  returning application_id into v_app_id;

  perform public.screen_application(v_app_id);
  select screening_outcome into v_outcome from public.applications where application_id = v_app_id;
  return v_outcome;
end $$;

revoke all on function public.submit_application(uuid, text, text, numeric) from public, anon;
grant execute on function public.submit_application(uuid, text, text, numeric) to authenticated;

-- Organiser: re-run screening for every undecided applicant after changing the criteria.
create function public.rescreen_event(p_event_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_count integer := 0;
begin
  if not public.owns_event(p_event_id) then raise exception 'Not your event'; end if;
  for v_id in select a.application_id from public.applications a
                join public.registrations r on r.registration_id = a.registration_id
               where r.event_id = p_event_id and r.status = 'pending' loop
    perform public.screen_application(v_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

revoke all on function public.rescreen_event(uuid) from public, anon;
grant execute on function public.rescreen_event(uuid) to authenticated;

-- Organiser: ranked applicants with the reasons, for the review screen.
create function public.event_applicants(p_event_id uuid)
returns table (registration_id uuid, full_name text, matric_no text, programme text, year_of_study smallint,
               status public.registration_status, waitlist_position integer, cgpa numeric,
               screening_outcome public.screening_outcome, matched_criteria text[], missing_criteria text[],
               resume_url text, submitted_at timestamptz, decided_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.owns_event(p_event_id) then raise exception 'Not your event'; end if;
  return query
    select r.registration_id, u.full_name::text, u.matric_no::text, u.programme::text, u.year_of_study,
           r.status, r.waitlist_position, a.cgpa, a.screening_outcome, a.matched_criteria, a.missing_criteria,
           a.resume_url, a.submitted_at, a.decided_at
      from public.registrations r
      join public.applications a on a.registration_id = r.registration_id
      join public.users u on u.user_id = r.student_id
     where r.event_id = p_event_id and r.status <> 'cancelled'
     order by (r.status <> 'pending'), a.screening_outcome nulls last,
              cardinality(a.matched_criteria) desc, a.submitted_at;
end $$;

revoke all on function public.event_applicants(uuid) from public, anon;
grant execute on function public.event_applicants(uuid) to authenticated;

-- Organiser: accept or reject one pending applicant. An accepted applicant gets a seat and a ticket
-- if one is left, otherwise joins the waitlist. Returns the new status.
create function public.decide_application(p_registration_id uuid, p_accept boolean)
returns public.registration_status
language plpgsql security definer set search_path = '' as $$
declare
  v_reg public.registrations%rowtype;
  v_event public.events%rowtype;
  v_taken integer;
  v_status public.registration_status;
  v_pos integer;
begin
  select * into v_reg from public.registrations where registration_id = p_registration_id;
  if not found or not public.owns_event(v_reg.event_id) then raise exception 'Applicant not found'; end if;

  -- Same lock as registering and cancelling, so seat counts cannot race.
  select * into v_event from public.events where event_id = v_reg.event_id for update;
  select * into v_reg from public.registrations where registration_id = p_registration_id for update;
  if v_reg.status <> 'pending' then raise exception 'This applicant has already been decided'; end if;

  if not p_accept then
    v_status := 'rejected';
  else
    select count(*) into v_taken from public.registrations
      where event_id = v_reg.event_id and status in ('registered', 'accepted');
    if v_taken < v_event.capacity then
      v_status := 'accepted';
    else
      v_status := 'waitlisted';
      select coalesce(max(waitlist_position), 0) + 1 into v_pos from public.registrations
        where event_id = v_reg.event_id and status = 'waitlisted';
    end if;
  end if;

  update public.registrations set status = v_status, waitlist_position = v_pos
   where registration_id = p_registration_id;
  update public.applications set decided_at = now() where registration_id = p_registration_id;
  if v_status = 'accepted' then
    insert into public.tickets (registration_id) values (p_registration_id)
      on conflict (registration_id) do update set status = 'active';
  end if;
  return v_status;
end $$;

revoke all on function public.decide_application(uuid, boolean) from public, anon;
grant execute on function public.decide_application(uuid, boolean) to authenticated;

-- ---------- Existing functions updated for application events ----------

-- Application events now take applications only, through submit_application().
create or replace function public.register_for_event(p_event_id uuid) returns public.registration_status
language plpgsql security definer set search_path = '' as $$
declare
  v_event public.events%rowtype;
  v_taken integer;
  v_status public.registration_status;
  v_pos integer;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if (select role from public.users where user_id = auth.uid()) <> 'student' then
    raise exception 'Only students can register';
  end if;

  select * into v_event from public.events where event_id = p_event_id for update;
  if not found or v_event.status <> 'published' then raise exception 'Event is not open'; end if;
  if v_event.mode = 'application' then raise exception 'This event needs an application with your resume'; end if;
  if now() < v_event.reg_open_at or now() > v_event.reg_close_at then
    raise exception 'Registration is closed';
  end if;
  if exists (select 1 from public.registrations
             where event_id = p_event_id and student_id = auth.uid() and status <> 'cancelled') then
    raise exception 'Already registered';
  end if;

  select count(*) into v_taken from public.registrations
    where event_id = p_event_id and status in ('registered', 'accepted');
  if v_taken < v_event.capacity then
    v_status := 'registered';
  else
    v_status := 'waitlisted';
    select coalesce(max(waitlist_position), 0) + 1 into v_pos from public.registrations
      where event_id = p_event_id and status = 'waitlisted';
  end if;

  insert into public.registrations (event_id, student_id, status, waitlist_position)
  values (p_event_id, auth.uid(), v_status, v_pos)
  on conflict (event_id, student_id)
  do update set status = excluded.status, waitlist_position = excluded.waitlist_position,
                registered_at = now(), cancelled_at = null;

  if v_status = 'registered' then
    insert into public.tickets (registration_id)
    select registration_id from public.registrations
      where event_id = p_event_id and student_id = auth.uid()
    on conflict (registration_id) do update set status = 'active';
  end if;
  return v_status;
end $$;

-- Waitlist promotion now covers application events too: there the waitlist holds applicants the
-- organiser already accepted, so they move in as 'accepted' rather than 'registered'.
create or replace function public.promote_waitlist(p_event_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_event public.events%rowtype;
  v_free integer := 0;
  v_promoted integer := 0;
  v_reg_id uuid;
begin
  select * into v_event from public.events where event_id = p_event_id;
  if not found then return 0; end if;

  if v_event.status = 'published' and now() < v_event.start_at then
    select v_event.capacity - count(*) into v_free from public.registrations
      where event_id = p_event_id and status in ('registered', 'accepted');

    while v_free > 0 loop
      select registration_id into v_reg_id from public.registrations
        where event_id = p_event_id and status = 'waitlisted'
        order by waitlist_position nulls last, registered_at
        limit 1;
      exit when not found;

      update public.registrations
         set status = case when v_event.mode = 'application' then 'accepted' else 'registered' end::public.registration_status,
             waitlist_position = null
       where registration_id = v_reg_id;
      insert into public.tickets (registration_id) values (v_reg_id)
        on conflict (registration_id) do update set status = 'active';

      v_free := v_free - 1;
      v_promoted := v_promoted + 1;
    end loop;
  end if;

  update public.registrations r set waitlist_position = q.pos
    from (select registration_id,
                 row_number() over (order by waitlist_position nulls last, registered_at)::integer as pos
            from public.registrations
           where event_id = p_event_id and status = 'waitlisted') q
   where r.registration_id = q.registration_id and r.waitlist_position is distinct from q.pos;

  return v_promoted;
end $$;

revoke all on function public.promote_waitlist(uuid) from public, anon, authenticated;

-- Students see what a published application event is looking for, as plain sentences.
create function public.event_criteria_public(p_event_id uuid) returns table (label text)
language sql stable security definer set search_path = '' as $$
  select l from (
    select 1 as ord, 'Skill: ' || string_agg(expected_value, ', ' order by expected_value) as l
      from public.screening_criteria where event_id = p_event_id and criterion_type = 'skill' and is_required
    union all
    select 2, 'Nice to have: ' || string_agg(expected_value, ', ' order by expected_value)
      from public.screening_criteria where event_id = p_event_id and criterion_type = 'skill' and not is_required
    union all
    select 3, 'CGPA ' || min(expected_value) || ' or above'
      from public.screening_criteria where event_id = p_event_id and criterion_type = 'cgpa'
    union all
    select 4, 'Year ' || min(expected_value) || ' or above'
      from public.screening_criteria where event_id = p_event_id and criterion_type = 'year'
    union all
    select 5, 'Programme: ' || string_agg(expected_value, ' or ' order by expected_value)
      from public.screening_criteria where event_id = p_event_id and criterion_type = 'programme'
  ) x
  where l is not null
    and exists (select 1 from public.events e where e.event_id = p_event_id and e.status = 'published')
  order by ord
$$;

revoke all on function public.event_criteria_public(uuid) from public, anon;
grant execute on function public.event_criteria_public(uuid) to authenticated;
