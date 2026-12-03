-- 012_attendance_sessions.sql
-- 目标：每节课（班级 + 课程 + 日期 + 节次）形成一条考勤场次，学生状态作为明细永久落库；
--       网页可查近期场次，导出可读取全历史。
-- 幂等：可重复执行；已有 attendance_records 会回填到场次。

begin;

-- 1. 场次表
create table if not exists public.attendance_sessions (
  id          uuid primary key default gen_random_uuid(),
  semester_id uuid not null references public.semesters (id) on delete cascade,
  class_id    uuid not null references public.classes (id) on delete cascade,
  course_name text not null,
  attend_date date not null,
  period      text not null default '全天',
  start_time  time,
  end_time    time,
  source      text not null default 'teacher' check (source in ('teacher', 'granted_student')),
  recorded_by uuid references public.profiles (id),
  note        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (length(trim(period)) between 1 and 20),
  check (end_time is null or start_time is null or end_time > start_time)
);

drop index if exists public.ux_attendance_sessions_key;
create unique index ux_attendance_sessions_key
  on public.attendance_sessions (semester_id, class_id, course_name, attend_date, period);
create index if not exists ix_attendance_sessions_date on public.attendance_sessions (attend_date desc);
create index if not exists ix_attendance_sessions_class on public.attendance_sessions (class_id, attend_date desc);

-- 2. 明细增加节次与场次关联
alter table public.attendance_records
  add column if not exists period text not null default '全天';
alter table public.attendance_records
  add column if not exists session_id uuid;

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'attendance_records_session_fk'
      and conrelid = 'public.attendance_records'::regclass
  ) then
    alter table public.attendance_records
      add constraint attendance_records_session_fk
      foreign key (session_id) references public.attendance_sessions (id) on delete cascade;
  end if;
end $$;

create index if not exists ix_attendance_session on public.attendance_records (session_id);

-- 旧唯一键改为“学期 + 班级 + 课程 + 日期 + 节次 + 学生”
alter table public.attendance_records
  drop constraint if exists attendance_records_class_id_course_name_attend_date_student_key;
drop index if exists public.ux_attendance_records_period_student;
create unique index ux_attendance_records_period_student
  on public.attendance_records (semester_id, class_id, course_name, attend_date, period, student_id);

-- 3. 历史数据回填：无 session_id 的记录按原唯一键生成场次
do $$
declare
  r record;
  v_session uuid;
begin
  for r in
    select semester_id, class_id, course_name, attend_date, period
    from public.attendance_records
    where session_id is null
    group by semester_id, class_id, course_name, attend_date, period
  loop
    insert into public.attendance_sessions
      (semester_id, class_id, course_name, attend_date, period, source, recorded_by, updated_at)
    values
      (r.semester_id, r.class_id, r.course_name, r.attend_date, r.period,
       'teacher', null, now())
    on conflict (semester_id, class_id, course_name, attend_date, period) do update
      set updated_at = now()
    returning id into v_session;

    update public.attendance_records
      set session_id = v_session
      where session_id is null
        and semester_id = r.semester_id
        and class_id = r.class_id
        and course_name = r.course_name
        and attend_date = r.attend_date
        and period = r.period;
  end loop;
end $$;

-- 4. 保存函数：创建/更新场次，并写入每个学生明细
drop function if exists public.fn_attendance_upsert(uuid, uuid, uuid, text, date, jsonb, boolean);

create or replace function public.fn_attendance_upsert(
  p_actor uuid, p_class uuid, p_semester uuid, p_course text, p_date date, p_records jsonb,
  p_period text default '全天', p_service boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role public.app_role; v_item jsonb; v_source text := 'teacher'; v_count int := 0; v_status text;
  v_period text; v_session uuid;
begin
  if auth.uid() is null then
    if not p_service then
      raise exception '未登录' using errcode = '42501';
    end if;
  elsif auth.uid() <> p_actor then
    raise exception 'actor_uid 与登录用户不一致' using errcode = '42501';
  end if;
  v_role := public.fn_assert_actor(p_actor, array['admin','academic','teacher','student']);

  if coalesce(trim(p_course), '') = '' then raise exception '课程名称不能为空'; end if;
  v_period := coalesce(nullif(trim(p_period), ''), '全天');
  if length(v_period) > 20 then raise exception '节次不能超过 20 字'; end if;
  if jsonb_array_length(p_records) = 0 then raise exception '出勤记录不能为空'; end if;
  if not exists (select 1 from public.classes where id = p_class and deleted_at is null) then raise exception '班级不存在'; end if;

  if v_role = 'teacher' then
    if p_class not in (select public.my_class_ids()) then raise exception '无权上传该班级出勤'; end if;
    v_source := 'teacher';
  elsif v_role = 'student' then
    if not exists (select 1 from public.upload_grants
                   where student_id = p_actor and class_id = p_class and is_active) then
      raise exception '未被授予该班级出勤上传权限' using errcode = '42501';
    end if;
    v_source := 'granted_student';
  end if;

  for v_item in select value from jsonb_array_elements(p_records)
  loop
    v_status := v_item ->> 'status';
    if v_status not in ('present','late','early_leave','absent','excused') then
      raise exception '非法出勤状态 %', v_status;
    end if;
    if not exists (select 1 from public.profiles
                   where id = (v_item ->> 'student_id')::uuid and class_id = p_class and is_active) then
      raise exception '学生 % 不属于班级 %', v_item ->> 'student_id', p_class;
    end if;
  end loop;

  insert into public.attendance_sessions
    (semester_id, class_id, course_name, attend_date, period, source, recorded_by, updated_at)
  values (p_semester, p_class, trim(p_course), p_date, v_period, v_source, p_actor, now())
  on conflict (semester_id, class_id, course_name, attend_date, period) do update
    set semester_id = excluded.semester_id,
        source = excluded.source,
        recorded_by = excluded.recorded_by,
        updated_at = now()
  returning id into v_session;

  for v_item in select value from jsonb_array_elements(p_records)
  loop
    insert into public.attendance_records
      (semester_id, class_id, course_name, attend_date, period, session_id, student_id,
       status, source, recorded_by, note)
    values (p_semester, p_class, trim(p_course), p_date, v_period, v_session,
            (v_item ->> 'student_id')::uuid, v_item ->> 'status', v_source, p_actor,
            nullif(v_item ->> 'note', ''))
    on conflict (semester_id, class_id, course_name, attend_date, period, student_id) do update
      set session_id = excluded.session_id, status = excluded.status, source = excluded.source,
          recorded_by = excluded.recorded_by, note = excluded.note, updated_at = now();
    v_count := v_count + 1;
  end loop;

  perform public.fn_write_log(p_actor, 'upload', 'attendance', 'attendance_session', v_session::text,
    jsonb_build_object('course', p_course, 'date', p_date, 'period', v_period,
                       'count', v_count, 'source', v_source));
  return jsonb_build_object('ok', true, 'count', v_count, 'session_id', v_session);
end;
$$;

grant execute on function public.fn_attendance_upsert(uuid, uuid, uuid, text, date, jsonb, text, boolean) to authenticated;

-- 5. 场次 RLS
alter table public.attendance_sessions enable row level security;

drop policy if exists attendance_sessions_select on public.attendance_sessions;
create policy attendance_sessions_select on public.attendance_sessions
for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_academic()
    or class_id in (select public.my_class_ids())
  )
);
-- 无写策略：场次由 fn_attendance_upsert 服务端创建/更新

grant select on public.attendance_sessions to authenticated;
grant all privileges on public.attendance_sessions to service_role;

-- 6. 场次汇总视图与明细视图
create or replace view public.v_attendance_sessions as
select
  s.id, s.semester_id, s.class_id, c.name as class_name,
  s.course_name, s.attend_date, s.period, s.start_time, s.end_time,
  s.source, s.recorded_by, p.full_name as recorded_by_name, s.note,
  count(r.id)::int as total_count,
  count(r.id) filter (where r.status = 'present')::int as present_count,
  count(r.id) filter (where r.status = 'late')::int as late_count,
  count(r.id) filter (where r.status = 'early_leave')::int as early_leave_count,
  count(r.id) filter (where r.status = 'absent')::int as absent_count,
  count(r.id) filter (where r.status = 'excused')::int as excused_count,
  round(
    (count(r.id) filter (where r.status in ('present','late','early_leave')))::numeric
    / nullif(count(r.id), 0), 4
  ) as attendance_rate,
  min(r.created_at) as first_recorded_at,
  max(r.updated_at) as updated_at
from public.attendance_sessions s
join public.classes c on c.id = s.class_id
left join public.profiles p on p.id = s.recorded_by
left join public.attendance_records r on r.session_id = s.id
group by s.id, s.semester_id, s.class_id, c.name, s.course_name, s.attend_date,
         s.period, s.start_time, s.end_time, s.source, s.recorded_by, p.full_name, s.note;

alter view public.v_attendance_sessions set (security_invoker = true);
grant select on public.v_attendance_sessions to authenticated;

create or replace view public.v_attendance_detail as
select
  r.id, r.semester_id, r.class_id, c.name as class_name,
  r.course_name, r.attend_date, coalesce(s.period, r.period, '全天') as period,
  r.session_id, r.student_id, st.login_no, st.full_name as student_name,
  r.status, r.source, r.recorded_by, rp.full_name as recorded_by_name,
  r.note, r.created_at, r.updated_at
from public.attendance_records r
join public.classes c on c.id = r.class_id
join public.profiles st on st.id = r.student_id
left join public.attendance_sessions s on s.id = r.session_id
left join public.profiles rp on rp.id = r.recorded_by;

alter view public.v_attendance_detail set (security_invoker = true);
grant select on public.v_attendance_detail to authenticated;

commit;
