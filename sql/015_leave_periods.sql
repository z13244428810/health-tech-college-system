-- 015 请假节次范围（1-10 节，按 1-2 / 3-4 / 5-6 / 7-8 / 9-10 五个大节）
-- 同时限制教师只能看到请假有效期与节次内、且自己在该班有课的假条。
begin;

alter table public.leave_requests add column if not exists start_period smallint not null default 1;
alter table public.leave_requests add column if not exists end_period smallint not null default 10;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'leave_requests_start_period_check') then
    alter table public.leave_requests
      add constraint leave_requests_start_period_check check (start_period between 1 and 10);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'leave_requests_end_period_check') then
    alter table public.leave_requests
      add constraint leave_requests_end_period_check check (end_period between 1 and 10);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'leave_requests_period_order_check') then
    alter table public.leave_requests
      add constraint leave_requests_period_order_check check (end_period >= start_period);
  end if;
end $$;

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
  )
  select exists (
    select 1
    from t
    join generate_series(p_start::timestamp, p_end::timestamp, interval '1 day') g on true
    join public.schedules s
      on s.class_id = p_class and s.teacher_id = auth.uid()
     and s.weekday = extract(isodow from g)::smallint
     and s.start_time < t.te and s.end_time > t.ts
  );
$$;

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

create or replace function public.fn_leave_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.fn_write_log(new.student_id, 'submit', 'leave', 'leave_request', new.id::text,
    jsonb_build_object('start', new.start_date, 'end', new.end_date,
      'start_period', new.start_period, 'end_period', new.end_period));
  perform public.fn_notify(
    coalesce(
      (select counselor_id from public.classes where id = new.class_id),
      (select head_teacher_id from public.classes where id = new.class_id),
      (select id from public.profiles where role = 'admin' and is_active order by created_at limit 1)),
    '新的请假申请', '学生请假待审批', 'leave_submitted', 'leave_requests', new.id::text);
  return new;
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
    or (
      public.current_role() = 'teacher'
      and (
        exists (
          select 1 from public.classes c
          where c.id = leave_requests.class_id and c.head_teacher_id = auth.uid()
        )
        or (
          leave_requests.status = 'approved'
          and public.fn_leave_teacher_visible(
            leave_requests.class_id, leave_requests.start_date, leave_requests.end_date,
            leave_requests.start_period, leave_requests.end_period
          )
        )
      )
    )
  )
);

revoke all on function public.fn_leave_decide(uuid, uuid, boolean, text) from public;
grant execute on function public.fn_leave_decide(uuid, uuid, boolean, text) to service_role;
revoke all on function public.fn_leave_teacher_visible(uuid, date, date, int, int) from public;
grant execute on function public.fn_leave_teacher_visible(uuid, date, date, int, int) to authenticated;

commit;
