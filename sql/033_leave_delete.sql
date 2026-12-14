-- 管理员删除学生请假记录
-- 删除时：撤销该请假单关联的站内通知；若请假已通过，则把审批时联动标记为“准假”的出勤记录恢复为“出勤”。
-- 仅回收 recorded_by = 该请假单审批人 且 status = 'excused' 的记录，避免误改教师手工标注的准假。

create or replace function public.fn_leave_delete(
  p_actor uuid, p_leave_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role public.app_role;
  v_l public.leave_requests;
  v_reverted int := 0;
begin
  v_role := public.fn_assert_actor(p_actor, array['admin']);
  if v_role <> 'admin' then
    raise exception '仅管理员可删除请假记录';
  end if;

  select * into v_l from public.leave_requests where id = p_leave_id for update;
  if not found then
    raise exception '请假记录不存在或已被删除';
  end if;

  if v_l.status = 'approved' and v_l.approver_id is not null then
    update public.attendance_records
       set status = 'present', recorded_by = p_actor, updated_at = now()
     where student_id = v_l.student_id
       and class_id = v_l.class_id
       and attend_date between v_l.start_date and v_l.end_date
       and status = 'excused'
       and recorded_by = v_l.approver_id;
    get diagnostics v_reverted = row_count;
  end if;

  delete from public.notifications
   where ref_table = 'leave_requests'
     and ref_id = p_leave_id::text;

  delete from public.leave_requests where id = p_leave_id;

  perform public.fn_write_log(
    p_actor, 'delete', 'leave', 'leave_request', p_leave_id::text,
    jsonb_build_object(
      'student_id', v_l.student_id,
      'student_name', (select full_name from public.profiles where id = v_l.student_id),
      'start_date', v_l.start_date,
      'end_date', v_l.end_date,
      'leave_type', v_l.leave_type,
      'status', v_l.status,
      'reverted_attendance', v_reverted
    )
  );

  return jsonb_build_object('ok', true, 'reverted_attendance', v_reverted);
end;
$$;

revoke all on function public.fn_leave_delete(uuid, uuid) from public;
grant execute on function public.fn_leave_delete(uuid, uuid) to authenticated;
