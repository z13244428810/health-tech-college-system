-- 009：修复请假通知在班级未指定班主任时写入 NULL user_id 失败
-- 1) fn_notify 对空接收人直接返回，避免任何触发器因 NULL 失败
-- 2) 请假通知优先班主任；没有班主任时通知首位启用管理员

create or replace function public.fn_notify(
  p_user uuid,
  p_title text,
  p_body text,
  p_category text,
  p_ref_table text default null,
  p_ref_id text default null
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_user is null then return; end if;
  insert into public.notifications (user_id, title, body, category, ref_table, ref_id)
  values (p_user, p_title, p_body, p_category, p_ref_table, p_ref_id)
  on conflict (user_id, category, ref_id) do nothing;
end;
$$;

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
      (select head_teacher_id from public.classes where id = new.class_id),
      (select id from public.profiles where role = 'admin' and is_active order by created_at limit 1)),
    '新的请假申请', '学生请假待审批', 'leave_submitted', 'leave_requests', new.id::text);
  return new;
end;
$$;
