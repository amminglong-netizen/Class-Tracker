-- =============================================================================
-- Student Lesson Tracker – database schema (Supabase / PostgreSQL 15+)
--
-- Design notes
--  * Every row belongs to one teacher (user_id = auth.uid()); Row Level Security
--    makes each teacher see only their own data.
--  * Weekly schedules are VERSIONED (schedule_versions). Changing a schedule
--    adds a version effective from today, so past months never change.
--  * One row in `lessons` per recurring lesson, unique on (student_id,
--    original_date). Re-opening a month can therefore never create duplicates.
--  * A make-up is the SAME lesson moved to another day (actual_date ≠
--    original_date). It is never a new row, so it can never be counted twice
--    and the original date is always kept.
--  * Every change to a lesson's status / date / note is written to
--    lesson_events by a trigger (cannot be skipped or forged by the client).
-- =============================================================================

create type public.student_status as enum ('active', 'paused', 'completed');
create type public.lesson_status  as enum ('pending', 'done', 'makeup', 'cancelled', 'absent');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.students (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name               text not null check (length(btrim(name)) between 1 and 200),
  phone              text,
  course             text,
  start_date         date not null,
  end_date           date,
  total_paid_lessons integer not null default 0 check (total_paid_lessons between 0 and 10000),
  lessons_per_cycle  integer not null default 8 check (lessons_per_cycle between 1 and 100), -- buổi / tháng học
  payments           jsonb not null default '[]'::jsonb check (jsonb_typeof(payments) = 'array'), -- [{cycle, paid_at, amount, note}]
  notes              text,
  status             public.student_status not null default 'active',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint students_period_valid check (end_date is null or end_date >= start_date),
  constraint students_id_user_unique unique (id, user_id)
);
create index students_user_idx on public.students (user_id, name);

create table public.schedule_versions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid(),
  student_id     uuid not null,
  weekdays       smallint[] not null,          -- 0 = Sunday … 6 = Saturday
  effective_from date not null,
  created_at     timestamptz not null default now(),
  constraint schedule_versions_student_fk foreign key (student_id, user_id)
    references public.students (id, user_id) on delete cascade,
  constraint schedule_weekdays_valid check (
    cardinality(weekdays) between 1 and 7
    and weekdays <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]
  ),
  constraint schedule_versions_unique unique (student_id, effective_from)
);
create index schedule_versions_user_idx on public.schedule_versions (user_id, student_id);

create table public.lessons (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid(),
  student_id    uuid not null,
  original_date date not null,                 -- Original Scheduled Date (immutable)
  actual_date   date not null,                 -- Actual Lesson Date (make-up date if moved)
  status        public.lesson_status not null default 'pending',
  note          text,
  completed_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint lessons_student_fk foreign key (student_id, user_id)
    references public.students (id, user_id) on delete cascade,
  -- one lesson per student per scheduled day → no duplicates, ever
  constraint lessons_unique_original unique (student_id, original_date),
  constraint lessons_pending_on_original check (status <> 'pending' or actual_date = original_date),
  constraint lessons_makeup_moved       check (status <> 'makeup'  or actual_date <> original_date),
  constraint lessons_completed_at       check ((status = 'done') = (completed_at is not null))
);
create index lessons_user_actual_idx   on public.lessons (user_id, actual_date);
create index lessons_user_original_idx on public.lessons (user_id, original_date);

create table public.lesson_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null,
  lesson_id   uuid not null references public.lessons (id) on delete cascade,
  student_id  uuid not null,
  old_status  public.lesson_status,
  new_status  public.lesson_status,
  old_date    date,
  new_date    date,
  old_note    text,
  new_note    text,
  created_at  timestamptz not null default now()
);
create index lesson_events_lesson_idx on public.lesson_events (lesson_id, created_at);
create index lesson_events_user_idx   on public.lesson_events (user_id, created_at desc);

create table public.user_settings (
  user_id               uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  absent_counts_as_used boolean not null default false,
  week_starts_on        smallint not null default 1 check (week_starts_on in (0, 1)),
  updated_at            timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create or replace function public.tg_set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger students_updated_at before update on public.students
  for each row execute function public.tg_set_updated_at();
create trigger user_settings_updated_at before update on public.user_settings
  for each row execute function public.tg_set_updated_at();

-- lessons: protect identity columns, maintain completed_at / updated_at
create or replace function public.tg_lessons_before_write() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.original_date is distinct from old.original_date
       or new.student_id is distinct from old.student_id
       or new.user_id    is distinct from old.user_id then
      raise exception 'original_date, student_id and user_id of a lesson cannot be changed'
        using errcode = 'check_violation';
    end if;
    new.updated_at := now();
    if new.status = 'done' and old.status <> 'done' then
      new.completed_at := now();
    elsif new.status <> 'done' then
      new.completed_at := null;
    end if;
  else -- INSERT
    if new.status = 'done' and new.completed_at is null then new.completed_at := now(); end if;
    if new.status <> 'done' then new.completed_at := null; end if;
  end if;
  return new;
end $$;

create trigger lessons_before_write before insert or update on public.lessons
  for each row execute function public.tg_lessons_before_write();

-- lessons: audit log of every meaningful change
create or replace function public.tg_lessons_log_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status      is distinct from old.status
     or new.actual_date is distinct from old.actual_date
     or new.note        is distinct from old.note then
    insert into public.lesson_events
      (user_id, lesson_id, student_id, old_status, new_status, old_date, new_date, old_note, new_note)
    values
      (new.user_id, new.id, new.student_id, old.status, new.status, old.actual_date, new.actual_date, old.note, new.note);
  end if;
  return null;
end $$;

create trigger lessons_log_change after update on public.lessons
  for each row execute function public.tg_lessons_log_change();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.students          enable row level security;
alter table public.schedule_versions enable row level security;
alter table public.lessons           enable row level security;
alter table public.lesson_events     enable row level security;
alter table public.user_settings     enable row level security;

create policy "own students" on public.students
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own schedules" on public.schedule_versions
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own lessons" on public.lessons
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
-- history is read-only for clients; rows are written by the trigger only
create policy "read own history" on public.lesson_events
  for select to authenticated using (user_id = auth.uid());
create policy "own settings" on public.user_settings
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Business functions (called via supabase.rpc). SECURITY INVOKER → RLS applies.
-- ---------------------------------------------------------------------------

-- Weekdays that apply on a given date: latest version effective on/before it,
-- falling back to the earliest version. Mirrors weekdaysOn() in src/lib/schedule.ts.
create or replace function public.weekdays_on(p_student uuid, p_date date) returns smallint[]
language sql stable as $$
  select v.weekdays
  from public.schedule_versions v
  where v.student_id = p_student
  order by (v.effective_from <= p_date) desc,
           case when v.effective_from <= p_date then v.effective_from end desc nulls last,
           v.effective_from asc
  limit 1
$$;

-- Remove lessons the teacher never touched that no longer match the student
-- (paused/completed: lessons after today; outside start/end; weekday no longer
-- scheduled). Touched lessons and history are always kept.
-- Mirrors lessonsToPrune() in src/lib/schedule.ts.
create or replace function public.sync_student_lessons(p_student uuid, p_today date) returns integer
language plpgsql as $$
declare
  v_deleted integer;
begin
  delete from public.lessons l
  using public.students s
  where s.id = p_student
    and l.student_id = s.id
    and l.status = 'pending'
    and l.actual_date = l.original_date
    and coalesce(btrim(l.note), '') = ''
    and not exists (select 1 from public.lesson_events e where e.lesson_id = l.id)
    and (
         (s.status <> 'active' and l.original_date > p_today)
      or l.original_date < s.start_date
      or (s.end_date is not null and l.original_date > s.end_date)
      or not (extract(dow from l.original_date)::smallint = any (coalesce(public.weekdays_on(s.id, l.original_date), '{}')))
    );
  get diagnostics v_deleted = row_count;
  return v_deleted;
end $$;

-- Create or update a student and their weekly schedule atomically.
-- A changed schedule becomes effective from max(tomorrow, start_date) – only
-- future lessons change; today and the past keep their schedule. Versions
-- planned after that date are replaced.
create or replace function public.save_student(p_student jsonb, p_weekdays smallint[], p_today date)
returns public.students
language plpgsql as $$
declare
  v_row       public.students;
  v_id        uuid := nullif(p_student ->> 'id', '')::uuid;
  v_weekdays  smallint[] := (select array_agg(distinct d order by d) from unnest(p_weekdays) d);
  v_effective date;
  v_current   smallint[];
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if v_weekdays is null or cardinality(v_weekdays) = 0 then
    raise exception 'Weekly schedule must contain at least one day' using errcode = 'check_violation';
  end if;

  if v_id is null then
    insert into public.students (name, phone, course, start_date, end_date, total_paid_lessons, lessons_per_cycle, notes, status)
    values (
      btrim(p_student ->> 'name'),
      nullif(btrim(p_student ->> 'phone'), ''),
      nullif(btrim(p_student ->> 'course'), ''),
      (p_student ->> 'start_date')::date,
      nullif(p_student ->> 'end_date', '')::date,
      coalesce((p_student ->> 'total_paid_lessons')::int, 0),
      coalesce((p_student ->> 'lessons_per_cycle')::int, 8),
      nullif(p_student ->> 'notes', ''),
      coalesce((p_student ->> 'status')::public.student_status, 'active')
    ) returning * into v_row;

    insert into public.schedule_versions (student_id, weekdays, effective_from)
    values (v_row.id, v_weekdays, v_row.start_date);
  else
    update public.students set
      name               = btrim(p_student ->> 'name'),
      phone              = nullif(btrim(p_student ->> 'phone'), ''),
      course             = nullif(btrim(p_student ->> 'course'), ''),
      start_date         = (p_student ->> 'start_date')::date,
      end_date           = nullif(p_student ->> 'end_date', '')::date,
      total_paid_lessons = coalesce((p_student ->> 'total_paid_lessons')::int, 0),
      lessons_per_cycle  = coalesce((p_student ->> 'lessons_per_cycle')::int, 8),
      notes              = nullif(p_student ->> 'notes', ''),
      status             = coalesce((p_student ->> 'status')::public.student_status, 'active')
    where id = v_id
    returning * into v_row;
    if not found then raise exception 'Student not found' using errcode = 'no_data_found'; end if;

    v_effective := greatest(p_today + 1, v_row.start_date);
    -- the schedule currently planned from v_effective on (latest version)
    select weekdays into v_current from public.schedule_versions
      where student_id = v_id order by effective_from desc limit 1;
    if v_current is distinct from v_weekdays then
      delete from public.schedule_versions where student_id = v_id and effective_from > v_effective;
      insert into public.schedule_versions (student_id, weekdays, effective_from)
      values (v_id, v_weekdays, v_effective)
      on conflict (student_id, effective_from) do update set weekdays = excluded.weekdays, created_at = now();
    end if;
  end if;

  perform public.sync_student_lessons(v_row.id, p_today);
  return v_row;
end $$;

-- Replace all of the caller's data with a backup (single transaction).
-- SECURITY DEFINER because history rows are not writable by clients; every
-- statement is pinned to auth.uid().
create or replace function public.restore_backup(p_backup jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_students int; v_lessons int; v_events int;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  if coalesce(p_backup ->> 'app', '') <> 'student-lesson-tracker' then
    raise exception 'Not a Student Lesson Tracker backup';
  end if;

  delete from public.students where user_id = v_uid; -- cascades to schedules, lessons, history

  insert into public.students (id, user_id, name, phone, course, start_date, end_date, total_paid_lessons, lessons_per_cycle, payments, notes, status, created_at, updated_at)
  select r.id, v_uid, r.name, r.phone, r.course, r.start_date, r.end_date, r.total_paid_lessons, coalesce(r.lessons_per_cycle, 8), coalesce(r.payments, '[]'), r.notes, r.status,
         coalesce(r.created_at, now()), coalesce(r.updated_at, now())
  from jsonb_to_recordset(coalesce(p_backup -> 'students', '[]')) as r(
    id uuid, name text, phone text, course text, start_date date, end_date date,
    total_paid_lessons int, lessons_per_cycle int, payments jsonb, notes text, status public.student_status, created_at timestamptz, updated_at timestamptz);
  get diagnostics v_students = row_count;

  insert into public.schedule_versions (id, user_id, student_id, weekdays, effective_from, created_at)
  select r.id, v_uid, r.student_id, r.weekdays, r.effective_from, coalesce(r.created_at, now())
  from jsonb_to_recordset(coalesce(p_backup -> 'schedule_versions', '[]')) as r(
    id uuid, student_id uuid, weekdays smallint[], effective_from date, created_at timestamptz);

  insert into public.lessons (id, user_id, student_id, original_date, actual_date, status, note, completed_at, created_at, updated_at)
  select r.id, v_uid, r.student_id, r.original_date, r.actual_date, r.status, r.note,
         case when r.status = 'done' then coalesce(r.completed_at, r.updated_at, now()) end,
         coalesce(r.created_at, now()), coalesce(r.updated_at, now())
  from jsonb_to_recordset(coalesce(p_backup -> 'lessons', '[]')) as r(
    id uuid, student_id uuid, original_date date, actual_date date, status public.lesson_status, note text,
    completed_at timestamptz, created_at timestamptz, updated_at timestamptz);
  get diagnostics v_lessons = row_count;

  insert into public.lesson_events (id, user_id, lesson_id, student_id, old_status, new_status, old_date, new_date, old_note, new_note, created_at)
  select r.id, v_uid, r.lesson_id, r.student_id, r.old_status, r.new_status, r.old_date, r.new_date, r.old_note, r.new_note, coalesce(r.created_at, now())
  from jsonb_to_recordset(coalesce(p_backup -> 'lesson_events', '[]')) as r(
    id uuid, lesson_id uuid, student_id uuid, old_status public.lesson_status, new_status public.lesson_status,
    old_date date, new_date date, old_note text, new_note text, created_at timestamptz)
  where exists (select 1 from public.lessons l where l.id = r.lesson_id and l.user_id = v_uid);
  get diagnostics v_events = row_count;

  if p_backup ? 'settings' then
    insert into public.user_settings (user_id, absent_counts_as_used, week_starts_on)
    values (v_uid,
            coalesce((p_backup -> 'settings' ->> 'absent_counts_as_used')::boolean, false),
            coalesce((p_backup -> 'settings' ->> 'week_starts_on')::smallint, 1))
    on conflict (user_id) do update set
      absent_counts_as_used = excluded.absent_counts_as_used,
      week_starts_on        = excluded.week_starts_on;
  end if;

  return jsonb_build_object('students', v_students, 'lessons', v_lessons, 'events', v_events);
end $$;

revoke all on function public.restore_backup(jsonb) from public, anon;
grant execute on function public.restore_backup(jsonb) to authenticated;
grant execute on function public.save_student(jsonb, smallint[], date) to authenticated;
grant execute on function public.sync_student_lessons(uuid, date) to authenticated;
grant execute on function public.weekdays_on(uuid, date) to authenticated;
