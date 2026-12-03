-- 011 辅导员角色：班级可指定辅导员；辅导员审批本班请假、查看本班学生与出勤
alter type public.app_role add value if not exists 'counselor';

alter table public.classes
  add column if not exists counselor_id uuid;

do $$ begin
  if not exists (
    select 1 from pg_constraint where conname = 'classes_counselor_fk'
  ) then
    alter table public.classes
      add constraint classes_counselor_fk
      foreign key (counselor_id) references public.profiles (id) on delete set null;
  end if;
end $$;

create index if not exists ix_classes_counselor on public.classes (counselor_id);

-- 可见班级：授课班级 ∪ 辅导员班级 ∪ 学生本班
create or replace function public.my_class_ids()
returns setof uuid
language sql stable security definer
set search_path = public, pg_temp
as $$
  select tc.class_id from public.teacher_classes tc where tc.teacher_id = auth.uid()
  union
  select s.class_id from public.schedules s where s.teacher_id = auth.uid()
  union
  select c.id from public.classes c where c.counselor_id = auth.uid() and c.deleted_at is null
  union
  select p.class_id from public.profiles p where p.id = auth.uid() and p.class_id is not null
$$;

-- 辅导员数据范围为班级
create or replace function public.fn_derive_scope()
returns trigger
language plpgsql
as $$
begin
  new.data_scope := case new.role
    when 'admin' then 'school'::public.data_scope
    when 'academic' then 'school'::public.data_scope
    when 'teacher' then 'class'::public.data_scope
    when 'counselor' then 'class'::public.data_scope
    else 'self'::public.data_scope
  end;
  return new;
end;
$$;

-- 请假审批：辅导员只能审批自己负责的班级；班主任仍可审批本班；教务/管理员全校
create or replace function public.fn_leave_decide(
  p_actor uuid, p_leave_id uuid, p_approve boolean, p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_l public.leave_requests; v_role public.app_role; v_head uuid; v_counselor uuid;
begin
  v_role := public.fn_assert_actor(p_actor, array['admin','academic','teacher','counselor']);
  select * into v_l from public.leave_requests where id = p_leave_id for update;
  if not found then raise exception '请假单不存在'; end if;
  if v_l.status <> 'pending' then raise exception '当前状态不可审批'; end if;

  select head_teacher_id, counselor_id into v_head, v_counselor from public.classes where id = v_l.class_id;
  if v_role = 'teacher' and p_actor is distinct from v_head then
    raise exception '仅班主任、辅导员或教务可审批该请假';
  end if;
  if v_role = 'counselor' and p_actor is distinct from v_counselor then
    raise exception '仅该班辅导员、班主任或教务可审批该请假';
  end if;

  if p_approve then
    update public.leave_requests
       set status = 'approved', approver_id = p_actor, decided_at = now(), decision_note = p_note
     where id = p_leave_id;

    update public.attendance_records
       set status = 'excused', recorded_by = p_actor, updated_at = now()
     where student_id = v_l.student_id
       and class_id = v_l.class_id
       and attend_date between v_l.start_date and v_l.end_date;
  else
    update public.leave_requests
       set status = 'rejected', approver_id = p_actor, decided_at = now(), decision_note = p_note
     where id = p_leave_id;
  end if;

  perform public.fn_write_log(p_actor, case when p_approve then 'approve' else 'reject' end,
    'leave', 'leave_request', p_leave_id::text, jsonb_build_object('note', p_note));
  perform public.fn_notify(v_l.student_id,
    case when p_approve then '请假申请已通过' else '请假申请被驳回' end,
    coalesce(p_note, ''), 'leave_decision', 'leave_requests', p_leave_id::text);
  return jsonb_build_object('ok', true);
end;
$$;

-- 新请假优先通知辅导员，其次班主任，最后管理员
create or replace function public.fn_leave_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.fn_write_log(new.student_id, 'submit', 'leave', 'leave_request', new.id::text,
    jsonb_build_object('start', new.start_date, 'end', new.end_date));
  perform public.fn_notify(
    coalesce(
      (select counselor_id from public.classes where id = new.class_id),
      (select head_teacher_id from public.classes where id = new.class_id),
      (select id from public.profiles where role = 'admin' and is_active order by created_at limit 1)),
    '新的请假申请', '学生请假待审批', 'leave_submitted', 'leave_requests', new.id::text);
  return new;
end;
$$;

-- 学生名册：辅导员可看本班学生
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
for select to authenticated
using (
  public.is_active_user()
  and (
    id = auth.uid()
    or public.is_admin()
    or public.is_academic()
    or (
      public.current_role() in ('teacher', 'counselor')
      and role = 'student'
      and class_id in (select public.my_class_ids())
    )
  )
);

-- 出勤：辅导员可查看本班
drop policy if exists attendance_select on public.attendance_records;
create policy attendance_select on public.attendance_records
for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_academic()
    or student_id = auth.uid()
    or (public.current_role() in ('teacher', 'counselor') and class_id in (select public.my_class_ids()))
  )
);

-- 请假：辅导员可查看本班
drop policy if exists leave_select on public.leave_requests;
create policy leave_select on public.leave_requests
for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_academic()
    or student_id = auth.uid()
    or (public.current_role() in ('teacher', 'counselor') and class_id in (select public.my_class_ids()))
  )
);
