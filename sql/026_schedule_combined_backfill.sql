-- 026_schedule_combined_backfill.sql
-- 一次性补录：把此前被误判为教师冲突/教室冲突的合班课写回课表，
-- 并将对应冲突记录标记为 approved。可重复执行，已有记录不会重复插入。

with r as (
  select cf.id, cf.class_id, cf.semester_id, cf.batch_id, (cf.detail -> 'row') rw
    from public.schedule_conflicts cf
   where cf.status = 'pending'
     and cf.detail -> 'row' is not null
), matched as (
  select r.*, s.id schedule_id, b.created_by
    from r
    join public.schedules s
      on s.semester_id = r.semester_id
     and s.class_id <> r.class_id
     and lower(trim(s.course_name)) = lower(trim(r.rw ->> 'course_name'))
     and lower(trim(coalesce(s.room_text, ''))) = lower(trim(coalesce(r.rw ->> 'room_text', '')))
     and s.weekday = (r.rw ->> 'weekday')::smallint
     and s.start_time = (r.rw ->> 'start_time')::time
     and s.end_time = (r.rw ->> 'end_time')::time
     and (
       (nullif(r.rw ->> 'teacher_id', '') is not null and s.teacher_id = (r.rw ->> 'teacher_id')::uuid)
       or (coalesce(trim(r.rw ->> 'teacher_text'), '') <> ''
           and lower(trim(coalesce(s.teacher_text, ''))) = lower(trim(r.rw ->> 'teacher_text')))
       or (coalesce(trim(r.rw ->> 'teacher_text'), '') = ''
           and nullif(r.rw ->> 'teacher_id', '') is null and s.teacher_id is null)
     )
    join public.schedule_import_batches b on b.id = r.batch_id
)
insert into public.schedules
  (semester_id, class_id, course_name, teacher_id, teacher_text, room_text, weekday,
   start_time, end_time, weeks_start, weeks_end, override_approved, created_by, note)
select m.semester_id, m.class_id, m.rw ->> 'course_name',
       nullif(m.rw ->> 'teacher_id', '')::uuid, nullif(m.rw ->> 'teacher_text', ''),
       nullif(m.rw ->> 'room_text', ''), (m.rw ->> 'weekday')::smallint,
       (m.rw ->> 'start_time')::time, (m.rw ->> 'end_time')::time,
       coalesce((m.rw ->> 'weeks_start')::smallint, 1),
       coalesce((m.rw ->> 'weeks_end')::smallint, 18),
       false, m.created_by, null
  from matched m
 where not exists (
   select 1 from public.schedules x
    where x.semester_id = m.semester_id
      and x.class_id = m.class_id
      and lower(trim(x.course_name)) = lower(trim(m.rw ->> 'course_name'))
      and x.weekday = (m.rw ->> 'weekday')::smallint
      and x.start_time = (m.rw ->> 'start_time')::time
      and x.end_time = (m.rw ->> 'end_time')::time
 );

with r as (
  select cf.id, cf.class_id, cf.semester_id, cf.batch_id, (cf.detail -> 'row') rw
    from public.schedule_conflicts cf
   where cf.status = 'pending'
     and cf.detail -> 'row' is not null
), matched as (
  select r.id, b.created_by
    from r
    join public.schedules s
      on s.semester_id = r.semester_id
     and s.class_id <> r.class_id
     and lower(trim(s.course_name)) = lower(trim(r.rw ->> 'course_name'))
     and lower(trim(coalesce(s.room_text, ''))) = lower(trim(coalesce(r.rw ->> 'room_text', '')))
     and s.weekday = (r.rw ->> 'weekday')::smallint
     and s.start_time = (r.rw ->> 'start_time')::time
     and s.end_time = (r.rw ->> 'end_time')::time
     and (
       (nullif(r.rw ->> 'teacher_id', '') is not null and s.teacher_id = (r.rw ->> 'teacher_id')::uuid)
       or (coalesce(trim(r.rw ->> 'teacher_text'), '') <> ''
           and lower(trim(coalesce(s.teacher_text, ''))) = lower(trim(r.rw ->> 'teacher_text')))
       or (coalesce(trim(r.rw ->> 'teacher_text'), '') = ''
           and nullif(r.rw ->> 'teacher_id', '') is null and s.teacher_id is null)
     )
    join public.schedule_import_batches b on b.id = r.batch_id
)
update public.schedule_conflicts cf
   set status = 'approved', resolved_by = m.created_by, resolved_at = now(),
       note = '合班课自动识别，已补齐'
  from matched m
 where cf.id = m.id;
