-- 022 借出归还审批流程 + 报修维修完成直接归档
begin;

-- 借出增加“归还审批中”状态
alter table public.asset_loans drop constraint if exists asset_loans_status_check;
alter table public.asset_loans add constraint asset_loans_status_check
  check (status in ('pending', 'approved', 'rejected', 'returned', 'cancelled', 'overdue', 'return_pending'));

create table if not exists public.asset_loan_return_steps (
  id          uuid primary key default gen_random_uuid(),
  loan_id     uuid not null references public.asset_loans (id) on delete cascade,
  step_no     int not null check (step_no > 0),
  approver_id uuid not null references public.profiles (id),
  status      text not null default 'pending'
                check (status in ('pending', 'approved', 'rejected', 'skipped')),
  note        text,
  created_by  uuid references public.profiles (id),
  decided_at  timestamptz,
  created_at  timestamptz not null default now(),
  unique (loan_id, step_no)
);
create index if not exists ix_loan_return_steps_loan on public.asset_loan_return_steps (loan_id, step_no);
create index if not exists ix_loan_return_steps_approver on public.asset_loan_return_steps (approver_id, status);

create or replace function public.fn_loan_return_step_access(p_loan_id uuid)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.asset_loan_return_steps s
    where s.loan_id = p_loan_id and s.approver_id = auth.uid()
  );
$$;
revoke all on function public.fn_loan_return_step_access(uuid) from public;
grant execute on function public.fn_loan_return_step_access(uuid) to authenticated;

alter table public.asset_loan_return_steps enable row level security;
drop policy if exists loan_return_steps_select on public.asset_loan_return_steps;
create policy loan_return_steps_select on public.asset_loan_return_steps
for select to authenticated
using (
  public.is_active_user()
  and (public.is_admin() or approver_id = auth.uid() or public.fn_loan_applicant_access(loan_id))
);

drop policy if exists loans_select on public.asset_loans;
create policy loans_select on public.asset_loans
for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_admin()
    or applicant_id = auth.uid()
    or exists (
      select 1 from public.asset_loan_steps s
      where s.loan_id = asset_loans.id
        and s.approver_id = auth.uid()
        and s.status in ('pending', 'approved', 'rejected')
    )
    or public.fn_loan_return_step_access(id)
  )
);

drop policy if exists loan_items_select on public.asset_loan_items;
create policy loan_items_select on public.asset_loan_items
for select to authenticated
using (
  public.is_active_user()
  and exists (
    select 1 from public.asset_loans l
    where l.id = loan_id and (
      public.is_admin()
      or l.applicant_id = auth.uid()
      or exists (
        select 1 from public.asset_loan_steps s
        where s.loan_id = l.id and s.approver_id = auth.uid()
      )
      or public.fn_loan_return_step_access(l.id)
    )
  )
);

create or replace function public.fn_loan_return_step_add(
  p_actor uuid,
  p_loan_id uuid,
  p_approver_id uuid,
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_loan public.asset_loans; v_step uuid; v_no int; v_count int; v_name text;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  select * into v_loan from public.asset_loans where id = p_loan_id for update;
  if not found then raise exception '借出单不存在'; end if;
  if v_loan.status not in ('approved','overdue','return_pending') then
    raise exception '仅借用中、已逾期或归还审批中的借出单可设置归还审批';
  end if;
  if p_approver_id is null then raise exception '必须指定审批人'; end if;

  select count(*) into v_count from public.asset_loan_return_steps where loan_id = p_loan_id;
  if v_count >= 10 then raise exception '归还审批步骤最多 10 步'; end if;
  select full_name into v_name from public.profiles
   where id = p_approver_id and is_active and role in ('admin','academic','teacher');
  if not found then raise exception '审批人不存在、已停用或角色不支持审批'; end if;
  select coalesce(max(step_no), 0) + 1 into v_no from public.asset_loan_return_steps where loan_id = p_loan_id;

  insert into public.asset_loan_return_steps (loan_id, step_no, approver_id, status, note, created_by)
  values (p_loan_id, v_no, p_approver_id, 'pending', nullif(trim(p_note), ''), p_actor)
  returning id into v_step;

  if v_loan.status = 'return_pending' and not exists (
    select 1 from public.asset_loan_return_steps s
    where s.loan_id = p_loan_id and s.status = 'pending' and s.step_no < v_no
  ) then
    perform public.fn_notify(p_approver_id, '归还审批待处理',
      '借出单 ' || v_loan.loan_no || ' 第 ' || v_no || ' 步等待您审批归还',
      'loan_return_step', 'asset_loans', v_loan.id::text);
  end if;

  perform public.fn_write_log(p_actor, 'add_return_step', 'loan', 'asset_loan', p_loan_id::text,
    jsonb_build_object('step_id', v_step, 'step_no', v_no, 'approver_id', p_approver_id, 'approver_name', v_name));
  return jsonb_build_object('ok', true, 'step_id', v_step, 'step_no', v_no, 'approver_name', v_name);
end;
$$;

create or replace function public.fn_loan_return_step_assign(
  p_actor uuid,
  p_step_id uuid,
  p_approver_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_step public.asset_loan_return_steps; v_loan public.asset_loans; v_name text;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  select * into v_step from public.asset_loan_return_steps where id = p_step_id for update;
  if not found then raise exception '归还审批步骤不存在'; end if;
  if v_step.status <> 'pending' then raise exception '已处理步骤不可改派'; end if;
  select * into v_loan from public.asset_loans where id = v_step.loan_id for update;
  if v_loan.status not in ('approved','overdue','return_pending') then raise exception '借出单已结束，不可改派'; end if;
  if p_approver_id is null then raise exception '必须指定审批人'; end if;
  select full_name into v_name from public.profiles
   where id = p_approver_id and is_active and role in ('admin','academic','teacher');
  if not found then raise exception '审批人不存在、已停用或角色不支持审批'; end if;

  update public.asset_loan_return_steps set approver_id = p_approver_id where id = p_step_id;
  perform public.fn_write_log(p_actor, 'assign_return_step', 'loan', 'asset_loan', v_step.loan_id::text,
    jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no, 'approver_id', p_approver_id, 'approver_name', v_name));
  return jsonb_build_object('ok', true, 'step_id', p_step_id, 'approver_name', v_name);
end;
$$;

create or replace function public.fn_loan_return_step_remove(
  p_actor uuid,
  p_step_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_step public.asset_loan_return_steps; v_loan public.asset_loans; v_next public.asset_loan_return_steps;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  select * into v_step from public.asset_loan_return_steps where id = p_step_id for update;
  if not found then raise exception '归还审批步骤不存在'; end if;
  if v_step.status <> 'pending' then raise exception '已处理步骤不可删除'; end if;
  select * into v_loan from public.asset_loans where id = v_step.loan_id for update;
  if v_loan.status not in ('approved','overdue','return_pending') then raise exception '借出单已结束，不可删除步骤'; end if;

  delete from public.asset_loan_return_steps where id = p_step_id;
  select * into v_next from public.asset_loan_return_steps
   where loan_id = v_step.loan_id and status = 'pending' order by step_no limit 1;
  if v_loan.status = 'return_pending' and found then
    perform public.fn_notify(v_next.approver_id, '归还审批待处理',
      '借出单 ' || v_loan.loan_no || ' 第 ' || v_next.step_no || ' 步等待您审批归还',
      'loan_return_step', 'asset_loans', v_loan.id::text);
  end if;

  perform public.fn_write_log(p_actor, 'remove_return_step', 'loan', 'asset_loan', v_step.loan_id::text,
    jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.fn_loan_return_step_decide(
  p_actor uuid,
  p_step_id uuid,
  p_approve boolean,
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_step public.asset_loan_return_steps; v_loan public.asset_loans;
  v_next public.asset_loan_return_steps; v_role public.app_role; v_note text;
  v_item record; v_ra public.room_assets;
  v_target_status text;
begin
  v_role := public.fn_assert_actor(p_actor, array['admin','academic','teacher']);
  select * into v_step from public.asset_loan_return_steps where id = p_step_id for update;
  if not found then raise exception '归还审批步骤不存在'; end if;
  select * into v_loan from public.asset_loans where id = v_step.loan_id for update;
  if v_loan.status <> 'return_pending' then raise exception '借出单不在归还审批中'; end if;
  if v_step.status <> 'pending' then raise exception '该步骤已处理'; end if;
  if v_role <> 'admin' and v_step.approver_id <> p_actor then
    raise exception '您不是该步骤指定的归还审批人' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.asset_loan_return_steps s
    where s.loan_id = v_step.loan_id and s.status = 'pending' and s.step_no < v_step.step_no
  ) then
    raise exception '请先完成前面的归还审批步骤';
  end if;

  v_note := nullif(trim(coalesce(p_note, '')), '');
  if not p_approve and v_note is null then raise exception '驳回必须填写理由'; end if;

  if p_approve then
    update public.asset_loan_return_steps
       set status = 'approved', decided_at = now(), note = v_note
     where id = p_step_id;
    select * into v_next from public.asset_loan_return_steps
     where loan_id = v_step.loan_id and status = 'pending' and step_no > v_step.step_no
     order by step_no limit 1;
    if found then
      perform public.fn_notify(v_next.approver_id, '归还审批待处理',
        '借出单 ' || v_loan.loan_no || ' 第 ' || v_next.step_no || ' 步等待您审批归还',
        'loan_return_step', 'asset_loans', v_loan.id::text);
      perform public.fn_notify(v_loan.applicant_id, '归还审批进度',
        '借出单 ' || v_loan.loan_no || ' 已通过第 ' || v_step.step_no || ' 步归还审批',
        'loan_return_step', 'asset_loans', v_loan.id::text);
      perform public.fn_write_log(p_actor, 'approve_return_step', 'loan', 'asset_loan', v_loan.id::text,
        jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no, 'next_step_no', v_next.step_no));
      return jsonb_build_object('ok', true, 'status', 'return_pending', 'next_step_no', v_next.step_no);
    end if;

    for v_item in select asset_id, qty from public.asset_loan_items where loan_id = v_loan.id order by asset_id loop
      select * into v_ra from public.room_assets
       where room_id = v_loan.room_id and asset_id = v_item.asset_id for update;
      if not found then raise exception '房间分布记录丢失'; end if;
      update public.room_assets set qty = qty + v_item.qty, updated_at = now() where id = v_ra.id;
    end loop;

    update public.asset_loans set status = 'returned', returned_at = now() where id = v_loan.id;
    perform public.fn_notify(v_loan.applicant_id, '归还已完成',
      '借出单 ' || v_loan.loan_no || ' 已完成归还审批并入库', 'loan_return', 'asset_loans', v_loan.id::text);
    perform public.fn_write_log(p_actor, 'return', 'loan', 'asset_loan', v_loan.id::text,
      jsonb_build_object('step_id', p_step_id, 'final', true));
    return jsonb_build_object('ok', true, 'status', 'returned');
  else
    update public.asset_loan_return_steps
       set status = 'rejected', decided_at = now(), note = v_note where id = p_step_id;
    update public.asset_loan_return_steps
       set status = 'skipped', decided_at = now(), note = '流程已驳回'
     where loan_id = v_loan.id and status = 'pending';
    v_target_status := case when v_loan.due_at < now() then 'overdue' else 'approved' end;
    update public.asset_loans set status = v_target_status where id = v_loan.id;
    perform public.fn_notify(v_loan.applicant_id, '归还申请被驳回',
      '借出单 ' || v_loan.loan_no || '：' || v_note, 'loan_return', 'asset_loans', v_loan.id::text);
    perform public.fn_write_log(p_actor, 'reject_return', 'loan', 'asset_loan', v_loan.id::text,
      jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no, 'reason', v_note));
    return jsonb_build_object('ok', true, 'status', v_target_status);
  end if;
end;
$$;

create or replace function public.fn_loan_return(p_actor uuid, p_loan_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_loan public.asset_loans; v_item record; v_ra public.room_assets;
  v_uid uuid := coalesce(auth.uid(), p_actor); v_role public.app_role;
  v_first public.asset_loan_return_steps;
begin
  if v_uid is null then raise exception '未登录'; end if;
  v_role := public.fn_assert_actor(v_uid, array['admin','academic','teacher','counselor','student']);

  select * into v_loan from public.asset_loans where id = p_loan_id for update;
  if not found then raise exception '借出单不存在'; end if;
  if not (v_uid = v_loan.applicant_id or v_role = 'admin') then
    raise exception '无权归还该借出单' using errcode = '42501';
  end if;
  if v_loan.status = 'return_pending' then
    return jsonb_build_object('ok', true, 'status', 'return_pending');
  end if;
  if v_loan.status not in ('approved', 'overdue') then
    raise exception '状态 % 不可归还', v_loan.status;
  end if;

  select * into v_first from public.asset_loan_return_steps
   where loan_id = p_loan_id and status = 'pending' order by step_no limit 1;
  if found then
    update public.asset_loans set status = 'return_pending' where id = p_loan_id;
    perform public.fn_notify(v_first.approver_id, '归还审批待处理',
      '借出单 ' || v_loan.loan_no || ' 第 ' || v_first.step_no || ' 步等待您审批归还',
      'loan_return_step', 'asset_loans', p_loan_id::text);
    perform public.fn_write_log(v_uid, 'return_request', 'loan', 'asset_loan', p_loan_id::text,
      jsonb_build_object('step_no', v_first.step_no, 'approver_id', v_first.approver_id));
    return jsonb_build_object('ok', true, 'status', 'return_pending', 'step_no', v_first.step_no);
  elsif exists (select 1 from public.asset_loan_return_steps where loan_id = p_loan_id) then
    raise exception '归还审批步骤已结束，请联系管理员重新设置归还审批人';
  end if;

  for v_item in select asset_id, qty from public.asset_loan_items where loan_id = p_loan_id order by asset_id loop
    select * into v_ra from public.room_assets
     where room_id = v_loan.room_id and asset_id = v_item.asset_id for update;
    if not found then raise exception '房间分布记录丢失'; end if;
    update public.room_assets set qty = qty + v_item.qty, updated_at = now() where id = v_ra.id;
  end loop;

  update public.asset_loans set status = 'returned', returned_at = now() where id = p_loan_id;
  perform public.fn_write_log(v_uid, 'return', 'loan', 'asset_loan', p_loan_id::text, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'status', 'returned');
end;
$$;

-- 报修维修完成直接归档为 closed，不再等待报修人二次确认
create or replace function public.fn_repair_complete(
  p_actor uuid,
  p_repair_id uuid,
  p_note text default null,
  p_cost numeric default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_r public.asset_repairs; v_role public.app_role; v_note text; v_prev text;
begin
  v_role := public.fn_assert_actor(p_actor, array['admin','academic','teacher']);
  select * into v_r from public.asset_repairs where id = p_repair_id for update;
  if not found then raise exception '报修单不存在'; end if;
  if v_r.status not in ('accepted','assigned','repairing') then
    raise exception '当前状态 % 不可标记维修完成', v_r.status;
  end if;
  if not (v_role in ('admin','academic') or p_actor = v_r.assignee_id or p_actor = v_r.reporter_id) then
    raise exception '无权完成该报修单' using errcode = '42501';
  end if;

  v_prev := v_r.status;
  v_note := nullif(trim(coalesce(p_note, '')), '');
  update public.asset_repairs
     set status = 'closed', closed_at = now(), cost = coalesce(p_cost, cost)
   where id = p_repair_id;
  insert into public.repair_events (repair_id, from_status, to_status, action, actor_id, note)
  values (p_repair_id, v_prev, 'closed', 'complete', p_actor, v_note);
  perform public.fn_notify(v_r.reporter_id, '报修已维修完成',
    '报修单 ' || v_r.repair_no || ' 已完成维修并归档', 'repair_closed', 'asset_repairs', p_repair_id::text);
  perform public.fn_write_log(p_actor, 'complete', 'repair', 'asset_repair', p_repair_id::text,
    jsonb_build_object('from', v_prev, 'to', 'closed', 'cost', p_cost));
  return jsonb_build_object('ok', true, 'status', 'closed');
end;
$$;

revoke all on function public.fn_loan_return_step_add(uuid, uuid, uuid, text) from public;
revoke all on function public.fn_loan_return_step_assign(uuid, uuid, uuid) from public;
revoke all on function public.fn_loan_return_step_remove(uuid, uuid) from public;
revoke all on function public.fn_loan_return_step_decide(uuid, uuid, boolean, text) from public;
grant execute on function public.fn_loan_return_step_add(uuid, uuid, uuid, text) to service_role;
grant execute on function public.fn_loan_return_step_assign(uuid, uuid, uuid) to service_role;
grant execute on function public.fn_loan_return_step_remove(uuid, uuid) to service_role;
grant execute on function public.fn_loan_return_step_decide(uuid, uuid, boolean, text) to service_role;
revoke all on function public.fn_repair_complete(uuid, uuid, text, numeric) from public;
grant execute on function public.fn_repair_complete(uuid, uuid, text, numeric) to service_role;

commit;
