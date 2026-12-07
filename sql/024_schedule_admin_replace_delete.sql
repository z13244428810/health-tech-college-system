-- 024_schedule_admin_replace_delete.sql
-- 1) 按班级整表导入时可选择覆盖该班原有课表；
-- 2) 管理员可随时删除单条课表；
-- 3) 管理员可清空当前学期（或指定班级）全部课表。

create or replace function public.fn_schedule_purge_impl(
  p_semester uuid, p_class uuid default null
) returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_count int := 0;
begin
  -- 先把与旧课表关联的调窜/生效记录收口，避免外键阻止删除。
  update public.schedule_changes c
     set schedule_id = null,
         status = case when c.status in ('pending_academic','pending_admin','approved') then 'cancelled' else c.status end,
         decision_note = coalesce(nullif(c.decision_note, ''), '课表已清空或覆盖')
   where c.semester_id = p_semester
     and (p_class is null or c.class_id = p_class);

  delete from public.schedule_overrides o
   where o.semester_id = p_semester
     and (p_class is null or o.class_id = p_class);

  delete from public.schedule_conflicts cf
   where cf.semester_id = p_semester
     and (p_class is null or cf.class_id = p_class);

  delete from public.schedules s
   where s.semester_id = p_semester
     and (p_class is null or s.class_id = p_class);
  get diagnostics v_count = row_count;

  return v_count;
end;
$$;

create or replace function public.fn_schedule_delete(
  p_actor uuid, p_schedule_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_s public.schedules%rowtype; v_count int := 0;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);

  select * into v_s from public.schedules where id = p_schedule_id for update;
  if not found then raise exception '课表记录不存在或已删除'; end if;

  delete from public.schedule_overrides o
   where o.change_id in (
     select c.id from public.schedule_changes c where c.schedule_id = p_schedule_id
   );

  update public.schedule_changes c
     set schedule_id = null,
         status = case when c.status in ('pending_academic','pending_admin','approved') then 'cancelled' else c.status end,
         decision_note = coalesce(nullif(c.decision_note, ''), '关联课表已删除')
   where c.schedule_id = p_schedule_id;

  delete from public.schedules where id = p_schedule_id;
  v_count := 1;

  perform public.fn_write_log(p_actor, 'delete', 'schedule', 'schedule', p_schedule_id::text,
    jsonb_build_object('class_id', v_s.class_id, 'course', v_s.course_name,
                       'weekday', v_s.weekday, 'start', v_s.start_time, 'end', v_s.end_time));

  return jsonb_build_object('ok', true, 'deleted', v_count, 'schedule_id', p_schedule_id);
end;
$$;

create or replace function public.fn_schedule_clear(
  p_actor uuid, p_semester uuid, p_class uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_count int := 0;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  if not exists (select 1 from public.semesters where id = p_semester) then raise exception '学期不存在'; end if;

  v_count := public.fn_schedule_purge_impl(p_semester, p_class);

  perform public.fn_write_log(p_actor, 'clear', 'schedule', 'semester', p_semester::text,
    jsonb_build_object('class_id', p_class, 'deleted', v_count));

  return jsonb_build_object('ok', true, 'deleted', v_count, 'semester_id', p_semester, 'class_id', p_class);
end;
$$;

drop function if exists public.fn_schedule_import(uuid, uuid, text, jsonb);

create or replace function public.fn_schedule_import(
  p_actor uuid, p_semester uuid, p_file_name text, p_rows jsonb,
  p_replace_class boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_batch uuid; v_row jsonb; v_i int := 0; v_total int;
  v_ok int := 0; v_conflict int := 0;
  v_class uuid; v_class_name text;
  v_teacher uuid; v_teacher_text text;
  v_course text; v_room text;
  v_weekday smallint; v_start time; v_end time; v_ws smallint; v_we smallint;
  v_conflicts jsonb; v_type text; v_errors jsonb := '[]'::jsonb;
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
                       'replace_class', p_replace_class));

  return jsonb_build_object('ok', true, 'batch_id', v_batch, 'total', v_total,
                            'imported', v_ok, 'conflict', v_conflict, 'errors', v_errors);
end;
$$;

revoke all on function public.fn_schedule_purge_impl(uuid, uuid) from public;
revoke all on function public.fn_schedule_delete(uuid, uuid) from public;
revoke all on function public.fn_schedule_clear(uuid, uuid, uuid) from public;
revoke all on function public.fn_schedule_import(uuid, uuid, text, jsonb, boolean) from public;

grant execute on function public.fn_schedule_delete(uuid, uuid) to service_role;
grant execute on function public.fn_schedule_clear(uuid, uuid, uuid) to service_role;
grant execute on function public.fn_schedule_import(uuid, uuid, text, jsonb, boolean) to service_role;
