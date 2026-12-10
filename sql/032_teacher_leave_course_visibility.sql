-- 任课教师可查看本人授课时段内的学生请假（待审批/已通过）
-- 兼容课表先导入、教师账号后补：teacher_id 为空时按 teacher_text 与教师姓名匹配。

-- 1. 先把能唯一匹配到在职教师账号的无主课表补上 teacher_id
update public.schedules s
set teacher_id = p.id,
    updated_at = now()
from public.profiles p
where s.teacher_id is null
  and p.role = 'teacher'
  and p.is_active
  and s.teacher_text = p.full_name
  and (
    select count(*)
    from public.profiles p2
    where p2.role = 'teacher'
      and p2.is_active
      and p2.full_name = s.teacher_text
  ) = 1;

-- 2. 教师可见判断：按教师账号或课表上的教师姓名匹配，且上课时间与请假区间有交集
create or replace function public.fn_leave_teacher_visible(
  p_class uuid, p_start date, p_end date, p_start_period int, p_end_period int
) returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with t as (
    select
      case when coalesce(p_start_period, 1) <= 2 then time '08:00'
           when coalesce(p_start_period, 1) <= 4 then time '10:00'
           when coalesce(p_start_period, 1) <= 6 then time '13:30'
           when coalesce(p_start_period, 1) <= 8 then time '15:30'
           else time '18:00' end as ts,
      case when coalesce(p_end_period, 10) <= 2 then time '09:40'
           when coalesce(p_end_period, 10) <= 4 then time '11:40'
           when coalesce(p_end_period, 10) <= 6 then time '15:10'
           when coalesce(p_end_period, 10) <= 8 then time '17:10'
           else time '19:40' end as te
  ),
  me as (
    select full_name from public.profiles where id = auth.uid()
  )
  select exists (
    select 1
    from t
    join generate_series(p_start::timestamp, p_end::timestamp, interval '1 day') g on true
    join public.schedules s
      on s.class_id = p_class
     and (
       s.teacher_id = auth.uid()
       or (s.teacher_id is null and s.teacher_text = (select full_name from me))
     )
     and s.weekday = extract(isodow from g)::smallint
     and s.start_time < t.te and s.end_time > t.ts
    join public.semesters sem on sem.id = s.semester_id
    where floor((g::date - sem.start_date) / 7.0) + 1
          between s.weeks_start and s.weeks_end
  );
$$;
revoke all on function public.fn_leave_teacher_visible(uuid, date, date, int, int) from public;
grant execute on function public.fn_leave_teacher_visible(uuid, date, date, int, int) to authenticated;

-- 3. 请假可见范围：管理员/教务/本人/本班辅导员/班主任全量；
--    任课教师仅能看自己授课时段内、待审批或已通过的请假。
drop policy if exists leave_select on public.leave_requests;
create policy leave_select on public.leave_requests
for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_admin()
    or public.is_academic()
    or student_id = auth.uid()
    or (public.current_role() = 'counselor' and class_id in (select public.my_class_ids()))
    or (
      public.current_role() = 'teacher'
      and (
        exists (
          select 1 from public.classes c
          where c.id = leave_requests.class_id and c.head_teacher_id = auth.uid()
        )
        or (
          leave_requests.status in ('pending', 'approved')
          and public.fn_leave_teacher_visible(
            leave_requests.class_id, leave_requests.start_date, leave_requests.end_date,
            leave_requests.start_period, leave_requests.end_period
          )
        )
      )
    )
  )
);

-- 4. 课表读取也允许教师按姓名认领尚未绑定账号的课，保证前端能展示“涉及我的课程”
drop policy if exists schedules_select on public.schedules;
create policy schedules_select on public.schedules
for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_academic()
    or teacher_id = auth.uid()
    or (
      teacher_id is null
      and teacher_text = (select p.full_name from public.profiles p where p.id = auth.uid())
    )
    or class_id in (select public.my_class_ids())
  )
);
