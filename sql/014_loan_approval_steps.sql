-- 014 借出多级审批：管理员可随时指定 / 改派 / 追加每一步审批人
begin;

create table if not exists public.asset_loan_steps (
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
create index if not exists ix_loan_steps_loan on public.asset_loan_steps (loan_id, step_no);
create index if not exists ix_loan_steps_approver on public.asset_loan_steps (approver_id, status);

create or replace function public.fn_loan_applicant_access(p_loan_id uuid)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.asset_loans
    where id = p_loan_id and applicant_id = auth.uid()
  );
$$;
revoke all on function public.fn_loan_applicant_access(uuid) from public;
grant execute on function public.fn_loan_applicant_access(uuid) to authenticated;

alter table public.asset_loan_steps enable row level security;
drop policy if exists loan_steps_select on public.asset_loan_steps;
create policy loan_steps_select on public.asset_loan_steps
for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_admin()
    or approver_id = auth.uid()
    or public.fn_loan_applicant_access(loan_id)
  )
);

-- 被指派的审批人必须能看到对应借出单与明细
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
    )
  )
);

create or replace function public.fn_loan_decide(
  p_actor uuid,
  p_loan_id uuid,
  p_approve boolean,
  p_reason text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_loan public.asset_loans; v_item record; v_ra public.room_assets; v_role public.app_role;
begin
  v_role := public.fn_assert_actor(p_actor, array['admin']);

  select * into v_loan from public.asset_loans where id = p_loan_id for update;
  if not found then raise exception '借出单不存在'; end if;
  if v_loan.status <> 'pending' then raise exception '当前状态 % 不可审批', v_loan.status; end if;

  for v_item in
    select asset_id, qty from public.asset_loan_items where loan_id = p_loan_id order by asset_id
  loop
    select * into v_ra from public.room_assets
    where room_id = v_loan.room_id and asset_id = v_item.asset_id
    for update;

    if not found then raise exception '房间分布记录丢失'; end if;

    if p_approve then
      if v_ra.qty < v_item.qty then
        raise exception '实物数量不足，无法通过审批';
      end if;
      update public.room_assets
         set qty = qty - v_item.qty,
             reserved_qty = reserved_qty - v_item.qty,
             updated_at = now()
       where id = v_ra.id;
    else
      update public.room_assets
         set reserved_qty = greatest(reserved_qty - v_item.qty, 0),
             updated_at = now()
       where id = v_ra.id;
    end if;
  end loop;

  update public.asset_loans
     set status = case when p_approve then 'approved' else 'rejected' end,
         approver_id = p_actor,
         approved_at = now(),
         reject_reason = case when p_approve then null else p_reason end
   where id = p_loan_id;

  -- 管理员直接审批时，未执行的指派步骤统一标记为跳过，保持流程留痕一致
  update public.asset_loan_steps
     set status = 'skipped', decided_at = now(),
         note = coalesce(note, '管理员直接审批')
   where loan_id = p_loan_id and status = 'pending';

  perform public.fn_write_log(p_actor, case when p_approve then 'approve' else 'reject' end,
    'loan', 'asset_loan', p_loan_id::text, jsonb_build_object('reason', p_reason));
  perform public.fn_notify(v_loan.applicant_id,
    case when p_approve then '借出申请已通过' else '借出申请被驳回' end,
    coalesce(p_reason, '请到借出记录查看详情'),
    'loan_decision', 'asset_loans', p_loan_id::text);

  return jsonb_build_object('ok', true, 'status', case when p_approve then 'approved' else 'rejected' end);
end;
$$;

create or replace function public.fn_loan_step_add(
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
  if v_loan.status <> 'pending' then raise exception '仅待审批借出单可添加审批步骤'; end if;
  if p_approver_id is null then raise exception '必须指定审批人'; end if;

  select count(*) into v_count from public.asset_loan_steps where loan_id = p_loan_id;
  if v_count >= 10 then raise exception '审批步骤最多 10 步'; end if;
  select full_name into v_name from public.profiles where id = p_approver_id and is_active;
  if not found then raise exception '审批人不存在或已停用'; end if;
  select coalesce(max(step_no), 0) + 1 into v_no from public.asset_loan_steps where loan_id = p_loan_id;

  insert into public.asset_loan_steps (loan_id, step_no, approver_id, status, note, created_by)
  values (p_loan_id, v_no, p_approver_id, 'pending', nullif(trim(p_note), ''), p_actor)
  returning id into v_step;

  perform public.fn_write_log(p_actor, 'add_step', 'loan', 'asset_loan', p_loan_id::text,
    jsonb_build_object('step_id', v_step, 'step_no', v_no, 'approver_id', p_approver_id, 'approver_name', v_name));
  return jsonb_build_object('ok', true, 'step_id', v_step, 'step_no', v_no, 'approver_name', v_name);
end;
$$;

create or replace function public.fn_loan_step_assign(
  p_actor uuid,
  p_step_id uuid,
  p_approver_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_step public.asset_loan_steps; v_loan public.asset_loans; v_name text;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  select * into v_step from public.asset_loan_steps where id = p_step_id for update;
  if not found then raise exception '审批步骤不存在'; end if;
  if v_step.status <> 'pending' then raise exception '已处理步骤不可改派'; end if;
  select * into v_loan from public.asset_loans where id = v_step.loan_id for update;
  if v_loan.status <> 'pending' then raise exception '借出单已结束，不可改派'; end if;
  if p_approver_id is null then raise exception '必须指定审批人'; end if;
  select full_name into v_name from public.profiles where id = p_approver_id and is_active;
  if not found then raise exception '审批人不存在或已停用'; end if;

  update public.asset_loan_steps set approver_id = p_approver_id where id = p_step_id;
  perform public.fn_write_log(p_actor, 'assign_step', 'loan', 'asset_loan', v_step.loan_id::text,
    jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no, 'approver_id', p_approver_id, 'approver_name', v_name));
  return jsonb_build_object('ok', true, 'step_id', p_step_id, 'approver_name', v_name);
end;
$$;

create or replace function public.fn_loan_step_remove(
  p_actor uuid,
  p_step_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_step public.asset_loan_steps; v_loan public.asset_loans;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  select * into v_step from public.asset_loan_steps where id = p_step_id for update;
  if not found then raise exception '审批步骤不存在'; end if;
  if v_step.status <> 'pending' then raise exception '已处理步骤不可删除'; end if;
  select * into v_loan from public.asset_loans where id = v_step.loan_id for update;
  if v_loan.status <> 'pending' then raise exception '借出单已结束，不可删除步骤'; end if;

  delete from public.asset_loan_steps where id = p_step_id;
  perform public.fn_write_log(p_actor, 'remove_step', 'loan', 'asset_loan', v_step.loan_id::text,
    jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.fn_loan_step_decide(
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
  v_step public.asset_loan_steps; v_loan public.asset_loans;
  v_item record; v_ra public.room_assets; v_role public.app_role;
  v_next public.asset_loan_steps;
begin
  v_role := public.fn_assert_actor(p_actor, array['admin','academic','teacher','counselor','student']);
  select * into v_step from public.asset_loan_steps where id = p_step_id for update;
  if not found then raise exception '审批步骤不存在'; end if;
  select * into v_loan from public.asset_loans where id = v_step.loan_id for update;
  if v_loan.status <> 'pending' then raise exception '借出单已结束，不可审批'; end if;
  if v_step.status <> 'pending' then raise exception '该步骤已处理'; end if;
  if v_role <> 'admin' and v_step.approver_id <> p_actor then
    raise exception '您不是该步骤指定的审批人' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.asset_loan_steps s
    where s.loan_id = v_step.loan_id and s.status = 'pending' and s.step_no < v_step.step_no
  ) then
    raise exception '请先完成前面的审批步骤';
  end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then
    raise exception '驳回必须填写理由';
  end if;

  if p_approve then
    update public.asset_loan_steps
       set status = 'approved', decided_at = now(), note = nullif(trim(p_note), '')
     where id = p_step_id;

    select * into v_next from public.asset_loan_steps
    where loan_id = v_step.loan_id and status = 'pending' and step_no > v_step.step_no
    order by step_no limit 1;

    if found then
      perform public.fn_notify(v_next.approver_id, '借出审批待处理',
        '借出单 ' || v_loan.loan_no || ' 第 ' || v_next.step_no || ' 步等待您审批',
        'loan_step', 'asset_loans', v_loan.id::text);
      perform public.fn_notify(v_loan.applicant_id, '借出审批进度',
        '借出单 ' || v_loan.loan_no || ' 已通过第 ' || v_step.step_no || ' 步审批',
        'loan_step', 'asset_loans', v_loan.id::text);
      perform public.fn_write_log(p_actor, 'approve_step', 'loan', 'asset_loan', v_loan.id::text,
        jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no, 'next_step_no', v_next.step_no));
      return jsonb_build_object('ok', true, 'status', 'pending', 'next_step_no', v_next.step_no);
    end if;

    for v_item in
      select asset_id, qty from public.asset_loan_items where loan_id = v_loan.id order by asset_id
    loop
      select * into v_ra from public.room_assets
      where room_id = v_loan.room_id and asset_id = v_item.asset_id for update;
      if not found then raise exception '房间分布记录丢失'; end if;
      if v_ra.qty < v_item.qty then raise exception '实物数量不足，无法通过审批'; end if;
      update public.room_assets
         set qty = qty - v_item.qty, reserved_qty = reserved_qty - v_item.qty, updated_at = now()
       where id = v_ra.id;
    end loop;

    update public.asset_loans
       set status = 'approved', approver_id = p_actor, approved_at = now(), reject_reason = null
     where id = v_loan.id;
    perform public.fn_notify(v_loan.applicant_id, '借出申请已通过',
      '借出单 ' || v_loan.loan_no || ' 已完成全部审批', 'loan_decision', 'asset_loans', v_loan.id::text);
    perform public.fn_write_log(p_actor, 'approve', 'loan', 'asset_loan', v_loan.id::text,
      jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no, 'final', true));
    return jsonb_build_object('ok', true, 'status', 'approved');
  else
    update public.asset_loan_steps
       set status = 'rejected', decided_at = now(), note = trim(p_note)
     where id = p_step_id;
    for v_item in
      select asset_id, qty from public.asset_loan_items where loan_id = v_loan.id order by asset_id
    loop
      select * into v_ra from public.room_assets
      where room_id = v_loan.room_id and asset_id = v_item.asset_id for update;
      if found then
        update public.room_assets
           set reserved_qty = greatest(reserved_qty - v_item.qty, 0), updated_at = now()
         where id = v_ra.id;
      end if;
    end loop;
    update public.asset_loans
       set status = 'rejected', approver_id = p_actor, approved_at = now(), reject_reason = trim(p_note)
     where id = v_loan.id;
    update public.asset_loan_steps
       set status = 'skipped', decided_at = now(), note = '流程已驳回'
     where loan_id = v_loan.id and status = 'pending';
    perform public.fn_notify(v_loan.applicant_id, '借出申请被驳回',
      '借出单 ' || v_loan.loan_no || '：' || trim(p_note), 'loan_decision', 'asset_loans', v_loan.id::text);
    perform public.fn_write_log(p_actor, 'reject', 'loan', 'asset_loan', v_loan.id::text,
      jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no, 'reason', trim(p_note)));
    return jsonb_build_object('ok', true, 'status', 'rejected');
  end if;
end;
$$;


revoke all on function public.fn_loan_decide(uuid, uuid, boolean, text) from public;
revoke all on function public.fn_loan_step_add(uuid, uuid, uuid, text) from public;
revoke all on function public.fn_loan_step_assign(uuid, uuid, uuid) from public;
revoke all on function public.fn_loan_step_remove(uuid, uuid) from public;
revoke all on function public.fn_loan_step_decide(uuid, uuid, boolean, text) from public;
grant execute on function public.fn_loan_decide(uuid, uuid, boolean, text) to service_role;
grant execute on function public.fn_loan_step_add(uuid, uuid, uuid, text) to service_role;
grant execute on function public.fn_loan_step_assign(uuid, uuid, uuid) to service_role;
grant execute on function public.fn_loan_step_remove(uuid, uuid) to service_role;
grant execute on function public.fn_loan_step_decide(uuid, uuid, boolean, text) to service_role;

commit;
