-- 018 功能权限两级化、请假审批收敛、课表单元格多课程/未指定教师
-- 1) 课表教师可空：周课表格只有班级课表、没有教师姓名时也能先导入，之后补教师。
alter table public.schedules alter column teacher_id drop not null;

-- 2) 请假：仅辅导员、管理员可审批；教师、教务只读。
create or replace function public.fn_leave_decide(
  p_actor uuid, p_leave_id uuid, p_approve boolean, p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_l public.leave_requests; v_role public.app_role; v_head uuid; v_counselor uuid;
  v_all_day boolean; v_pairs text[] := '{}'; v_i int;
begin
  v_role := public.fn_assert_actor(p_actor, array['admin','counselor']);
  select * into v_l from public.leave_requests where id = p_leave_id for update;
  if not found then raise exception '请假单不存在'; end if;
  if v_l.status <> 'pending' then raise exception '当前状态不可审批'; end if;

  select head_teacher_id, counselor_id into v_head, v_counselor from public.classes where id = v_l.class_id;
  if v_role = 'counselor' and p_actor is distinct from v_counselor then
    raise exception '仅该班辅导员或管理员可审批该请假';
  end if;

  if p_approve then
    update public.leave_requests
       set status = 'approved', approver_id = p_actor, decided_at = now(), decision_note = p_note
     where id = p_leave_id;

    v_all_day := (coalesce(v_l.start_period, 1) <= 1 and coalesce(v_l.end_period, 10) >= 10);
    for v_i in 1..5 loop
      if coalesce(v_l.start_period, 1) <= 2 * v_i - 1 and coalesce(v_l.end_period, 10) >= 2 * v_i then
        v_pairs := v_pairs || ((2 * v_i - 1)::text || '-' || (2 * v_i)::text);
        v_pairs := v_pairs || ((2 * v_i - 1)::text || '-' || (2 * v_i)::text || '节');
      end if;
    end loop;

    update public.attendance_records
       set status = 'excused', recorded_by = p_actor, updated_at = now()
     where student_id = v_l.student_id
       and class_id = v_l.class_id
       and attend_date between v_l.start_date and v_l.end_date
       and (v_all_day or period = any(v_pairs));
  else
    update public.leave_requests
       set status = 'rejected', approver_id = p_actor, decided_at = now(), decision_note = p_note
     where id = p_leave_id;
  end if;

  perform public.fn_write_log(p_actor, case when p_approve then 'approve' else 'reject' end,
    'leave', 'leave_request', p_leave_id::text, jsonb_build_object('note', p_note,
      'start_period', v_l.start_period, 'end_period', v_l.end_period));
  perform public.fn_notify(v_l.student_id,
    case when p_approve then '请假申请已通过' else '请假申请被驳回' end,
    coalesce(p_note, ''), 'leave_decision', 'leave_requests', p_leave_id::text);
  return jsonb_build_object('ok', true);
end;
$$;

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
    or public.current_role() = 'teacher'
  )
);

-- 3) 课表导入允许 teacher_id 为空；未指定教师的课时进入冲突队列时不按教师去重。
create or replace function public.fn_schedule_import(
  p_actor uuid, p_semester uuid, p_file_name text, p_rows jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_batch uuid; v_row jsonb; v_i int := 0; v_total int;
  v_ok int := 0; v_conflict int := 0;
  v_class uuid; v_teacher uuid; v_course text; v_room text;
  v_weekday smallint; v_start time; v_end time; v_ws smallint; v_we smallint;
  v_conflicts jsonb; v_type text; v_errors jsonb := '[]'::jsonb;
begin
  perform public.fn_assert_actor(p_actor, array['admin','academic']);
  if not exists (select 1 from public.semesters where id = p_semester) then raise exception '学期不存在'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'rows 必须是数组'; end if;

  v_total := jsonb_array_length(p_rows);
  insert into public.schedule_import_batches (file_name, semester_id, total_rows, created_by)
  values (coalesce(p_file_name, '课表导入'), p_semester, v_total, p_actor)
  returning id into v_batch;

  for v_row in select * from jsonb_array_elements(p_rows)
  loop
    v_i := v_i + 1;
    begin
      v_class := (v_row ->> 'class_id')::uuid;
      v_teacher := nullif(v_row ->> 'teacher_id', '')::uuid;
      v_course := trim(coalesce(v_row ->> 'course_name', ''));
      v_room := nullif(trim(coalesce(v_row ->> 'room_text', '')), '');
      v_weekday := (v_row ->> 'weekday')::smallint;
      v_start := (v_row ->> 'start_time')::time;
      v_end := (v_row ->> 'end_time')::time;
      v_ws := coalesce((v_row ->> 'weeks_start')::smallint, 1);
      v_we := coalesce((v_row ->> 'weeks_end')::smallint, 18);

      if v_course = '' then raise exception '课程名称不能为空'; end if;
      if v_weekday not between 1 and 7 then raise exception '星期取值需为 1-7'; end if;
      if v_end <= v_start then raise exception '下课时间需晚于上课时间'; end if;
      if v_we < v_ws then raise exception '周次范围不合法'; end if;
      if not exists (select 1 from public.classes where id = v_class and deleted_at is null) then raise exception '班级不存在'; end if;
      if v_teacher is not null and not exists (select 1 from public.profiles where id = v_teacher and is_active) then
        raise exception '教师不存在';
      end if;

      -- 冻结优先级最高：冻结期内一律不导入，管理员也不能特批绕过
      if public.fn_is_frozen(p_semester, v_class, v_teacher) then
        insert into public.schedule_conflicts
          (batch_id, semester_id, class_id, teacher_id, conflict_type, detail, status)
        values (v_batch, p_semester, v_class, v_teacher, 'freeze',
                jsonb_build_object('row', v_row, 'row_no', v_i, 'reason', '课表处于冻结期'), 'blocked');
        v_conflict := v_conflict + 1;
        continue;
      end if;

      select coalesce(jsonb_agg(jsonb_build_object(
               'type', c.conflict_type, 'schedule_id', c.schedule_id, 'detail', c.detail)), '[]'::jsonb)
        into v_conflicts
      from public.fn_schedule_conflicts(p_semester, v_class, v_teacher, v_room, v_weekday,
                                        v_start, v_end, v_ws, v_we, null) c;

      if jsonb_array_length(v_conflicts) > 0 then
        v_type := case when jsonb_array_length(v_conflicts) > 1 then 'multi' else v_conflicts -> 0 ->> 'type' end;
        insert into public.schedule_conflicts
          (batch_id, semester_id, class_id, teacher_id, conflict_type, detail)
        values (v_batch, p_semester, v_class, v_teacher, v_type,
                jsonb_build_object('row', v_row, 'row_no', v_i, 'conflicts', v_conflicts));
        v_conflict := v_conflict + 1;
      else
        insert into public.schedules
          (semester_id, class_id, course_name, teacher_id, room_text, weekday,
           start_time, end_time, weeks_start, weeks_end, created_by, note)
        values (p_semester, v_class, v_course, v_teacher, v_room, v_weekday,
                v_start, v_end, v_ws, v_we, p_actor, nullif(v_row ->> 'note', ''));

        if v_teacher is not null then
          insert into public.teacher_classes (teacher_id, class_id)
          values (v_teacher, v_class) on conflict do nothing;
        end if;

        v_ok := v_ok + 1;
      end if;
    exception when others then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object(
        'row_no', v_i, 'row', v_row, 'error', sqlerrm));
    end;
  end loop;

  update public.schedule_import_batches
     set imported_rows = v_ok, conflict_rows = v_conflict
   where id = v_batch;

  perform public.fn_write_log(p_actor, 'import', 'schedule', 'schedule_batch', v_batch::text,
    jsonb_build_object('file', p_file_name, 'total', v_total, 'imported', v_ok,
                       'conflict', v_conflict, 'errors', jsonb_array_length(v_errors)));

  return jsonb_build_object('ok', true, 'batch_id', v_batch, 'total', v_total,
                            'imported', v_ok, 'conflict', v_conflict, 'errors', v_errors);
end;
$$;

revoke all on function public.fn_schedule_import(uuid, uuid, text, jsonb) from public;
grant execute on function public.fn_schedule_import(uuid, uuid, text, jsonb) to service_role;

commit;
