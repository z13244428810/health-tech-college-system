-- 030_schedule_import_upsert.sql
-- 课表导入支持“更新导入”：同一班级 + 星期 + 起止时间视为同一时间槽，
-- 已存在则更新课程/教师/教室/周次，新时间槽才插入，避免重复叠加。
drop function if exists public.fn_schedule_import(uuid, uuid, text, jsonb, boolean);

create or replace function public.fn_schedule_import(
  p_actor uuid, p_semester uuid, p_file_name text, p_rows jsonb,
  p_replace_class boolean default false, p_upsert boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_batch uuid; v_row jsonb; v_i int := 0; v_total int;
  v_ok int := 0; v_conflict int := 0; v_updated int := 0; v_existing uuid;
  v_class uuid; v_class_name text;
  v_teacher uuid; v_teacher_text text;
  v_course text; v_room text;
  v_weekday smallint; v_start time; v_end time; v_ws smallint; v_we smallint;
  v_raw_conflicts jsonb; v_conflicts jsonb; v_type text; v_errors jsonb := '[]'::jsonb;
  v_replace_class uuid; v_replace_name text;
begin
  perform public.fn_assert_actor(p_actor, array['admin','academic']);
  if not exists (select 1 from public.semesters where id = p_semester) then raise exception '学期不存在'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'rows 必须是数组'; end if;

  -- 按班级整表导入：先原子清空该班旧课表，再写新表。
  if p_replace_class then
    perform public.fn_assert_actor(p_actor, array['admin']);
    v_replace_class := nullif(p_rows -> 0 ->> 'class_id', '')::uuid;
    v_replace_name := nullif(trim(coalesce(p_rows -> 0 ->> 'class_name', '')), '');
    if v_replace_class is null and v_replace_name is not null then
      select id into v_replace_class
        from public.classes
       where name = v_replace_name and deleted_at is null
       limit 1;
    end if;
    if v_replace_class is not null then
      perform public.fn_schedule_purge_impl(p_semester, v_replace_class);
    end if;
  end if;

  v_total := jsonb_array_length(p_rows);
  insert into public.schedule_import_batches (file_name, semester_id, total_rows, created_by)
  values (coalesce(p_file_name, '课表导入'), p_semester, v_total, p_actor)
  returning id into v_batch;

  for v_row in select * from jsonb_array_elements(p_rows)
  loop
    v_i := v_i + 1;
    begin
      v_class := nullif(v_row ->> 'class_id', '')::uuid;
      v_class_name := nullif(trim(coalesce(v_row ->> 'class_name', '')), '');
      v_teacher := nullif(v_row ->> 'teacher_id', '')::uuid;
      v_teacher_text := nullif(trim(coalesce(v_row ->> 'teacher_text', '')), '');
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

      if v_class is null then
        if v_class_name is null then raise exception '班级不能为空'; end if;
        select id into v_class
          from public.classes
         where name = v_class_name and deleted_at is null
         limit 1;
        if v_class is null then
          insert into public.classes (name, is_active)
          values (v_class_name, true)
          returning id into v_class;
        end if;
      elsif not exists (
        select 1 from public.classes where id = v_class and deleted_at is null
      ) then
        raise exception '班级不存在';
      end if;

      if v_teacher is not null and not exists (
        select 1 from public.profiles where id = v_teacher and is_active
      ) then
        raise exception '教师不存在';
      end if;

      -- 更新导入：同一班级、星期、开始/结束时间视为同一条课表，更新课程与教师/教室/周次；
      -- 新行才插入，避免同一时间槽重复叠加。
      if p_upsert and not p_replace_class then
        select id into v_existing
          from public.schedules
         where semester_id = p_semester
           and class_id = v_class
           and weekday = v_weekday
           and start_time = v_start
           and end_time = v_end
         order by created_at
         limit 1;
      else
        v_existing := null;
      end if;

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
        into v_raw_conflicts
      from public.fn_schedule_conflicts(p_semester, v_class, v_teacher, v_room, v_weekday,
                                        v_start, v_end, v_ws, v_we, v_existing) c;

      -- 合班课：同课程、同教师、同教室、同星期与同节次，只是班级不同，视为正常合班，不再报冲突。
      select coalesce(jsonb_agg(c), '[]'::jsonb)
        into v_conflicts
      from jsonb_array_elements(v_raw_conflicts) c
      where not (
        c ->> 'type' in ('teacher', 'room')
        and public.fn_schedule_is_combined(
          (c ->> 'schedule_id')::uuid, v_class, v_course, v_teacher, v_teacher_text,
          v_room, v_weekday, v_start, v_end
        )
      );

      if jsonb_array_length(v_conflicts) > 0 then
        v_type := case when jsonb_array_length(v_conflicts) > 1 then 'multi' else v_conflicts -> 0 ->> 'type' end;
        insert into public.schedule_conflicts
          (batch_id, semester_id, class_id, teacher_id, conflict_type, detail)
        values (v_batch, p_semester, v_class, v_teacher, v_type,
                jsonb_build_object('row', v_row, 'row_no', v_i, 'conflicts', v_conflicts));
        v_conflict := v_conflict + 1;
      elsif v_existing is not null then
        update public.schedules
           set course_name = v_course,
               teacher_id = v_teacher,
               teacher_text = v_teacher_text,
               room_text = v_room,
               weeks_start = v_ws,
               weeks_end = v_we,
               note = nullif(v_row ->> 'note', ''),
               override_approved = false,
               updated_at = now()
         where id = v_existing;

        if v_teacher is not null then
          insert into public.teacher_classes (teacher_id, class_id)
          values (v_teacher, v_class) on conflict do nothing;
        end if;

        v_ok := v_ok + 1;
        v_updated := v_updated + 1;
      else
        insert into public.schedules
          (semester_id, class_id, course_name, teacher_id, teacher_text, room_text, weekday,
           start_time, end_time, weeks_start, weeks_end, created_by, note)
        values (p_semester, v_class, v_course, v_teacher, v_teacher_text, v_room, v_weekday,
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
                       'conflict', v_conflict, 'errors', jsonb_array_length(v_errors),
                       'updated', v_updated, 'replace_class', p_replace_class, 'upsert', p_upsert));

  return jsonb_build_object('ok', true, 'batch_id', v_batch, 'total', v_total,
                            'imported', v_ok, 'updated', v_updated, 'conflict', v_conflict, 'errors', v_errors);
end;
$$;

revoke all on function public.fn_schedule_import(uuid, uuid, text, jsonb, boolean, boolean) from public;
grant execute on function public.fn_schedule_import(uuid, uuid, text, jsonb, boolean, boolean) to service_role;
