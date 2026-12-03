-- 008_fix_attendance_jsonb.sql
-- 修复 fn_attendance_upsert 遍历 jsonb 数组时的 record ->> 错误。
-- 功能不变：默认出勤由前端写入，异常状态覆盖更新。

create or replace function public.fn_attendance_upsert(
  p_actor uuid, p_class uuid, p_semester uuid, p_course text, p_date date, p_records jsonb,
  p_service boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role public.app_role; v_item jsonb; v_source text := 'teacher'; v_count int := 0; v_status text;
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

  for v_item in select value from jsonb_array_elements(p_records)
  loop
    insert into public.attendance_records
      (semester_id, class_id, course_name, attend_date, student_id, status, source, recorded_by, note)
    values (p_semester, p_class, trim(p_course), p_date, (v_item ->> 'student_id')::uuid,
            v_item ->> 'status', v_source, p_actor, nullif(v_item ->> 'note', ''))
    on conflict (class_id, course_name, attend_date, student_id) do update
      set status = excluded.status, source = excluded.source,
          recorded_by = excluded.recorded_by, note = excluded.note, updated_at = now();
    v_count := v_count + 1;
  end loop;

  perform public.fn_write_log(p_actor, 'upload', 'attendance', 'attendance_record', p_class::text,
    jsonb_build_object('course', p_course, 'date', p_date, 'count', v_count, 'source', v_source));
  return jsonb_build_object('ok', true, 'count', v_count);
end;
$$;
