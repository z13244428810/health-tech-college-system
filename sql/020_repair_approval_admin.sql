-- 020 报修审批流程、指定审批人、管理员删除报修记录
begin;

create table if not exists public.repair_approval_steps (
  id          uuid primary key default gen_random_uuid(),
  repair_id   uuid not null references public.asset_repairs (id) on delete cascade,
  step_no     int not null check (step_no > 0),
  approver_id uuid not null references public.profiles (id),
  status      text not null default 'pending'
                check (status in ('pending', 'approved', 'rejected', 'skipped')),
  note        text,
  created_by  uuid references public.profiles (id),
  decided_at  timestamptz,
  created_at  timestamptz not null default now(),
  unique (repair_id, step_no)
);
create index if not exists ix_repair_steps_repair on public.repair_approval_steps (repair_id, step_no);
create index if not exists ix_repair_steps_approver on public.repair_approval_steps (approver_id, status);

create or replace function public.fn_repair_step_access(p_repair_id uuid)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.repair_approval_steps s
    where s.repair_id = p_repair_id and s.approver_id = auth.uid()
  );
$$;
revoke all on function public.fn_repair_step_access(uuid) from public;
grant execute on function public.fn_repair_step_access(uuid) to authenticated;

alter table public.repair_approval_steps enable row level security;
drop policy if exists repair_steps_select on public.repair_approval_steps;
create policy repair_steps_select on public.repair_approval_steps
for select to authenticated
using (
  public.is_active_user()
  and (public.is_admin() or approver_id = auth.uid() or public.fn_repair_step_access(repair_id))
);

-- 指定审批人可以看到对应报修单与处理记录
drop policy if exists repairs_select on public.asset_repairs;
create policy repairs_select on public.asset_repairs
for select to authenticated
using (
  public.is_active_user()
  and (public.is_admin() or public.is_academic()
       or reporter_id = auth.uid() or assignee_id = auth.uid()
       or public.fn_repair_step_access(id))
);

drop policy if exists repair_events_select on public.repair_events;
create policy repair_events_select on public.repair_events
for select to authenticated
using (
  public.is_active_user()
  and exists (
    select 1 from public.asset_repairs r
    where r.id = repair_id
      and (public.is_admin() or public.is_academic()
           or r.reporter_id = auth.uid() or r.assignee_id = auth.uid()
           or public.fn_repair_step_access(r.id))
  )
);

create or replace function public.fn_repair_step_add(
  p_actor uuid,
  p_repair_id uuid,
  p_approver_id uuid,
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_repair public.asset_repairs; v_step uuid; v_no int; v_count int; v_name text; v_role public.app_role;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  select * into v_repair from public.asset_repairs where id = p_repair_id for update;
  if not found then raise exception '报修单不存在'; end if;
  if v_repair.status <> 'submitted' then raise exception '仅待受理报修单可添加审批步骤'; end if;
  if p_approver_id is null then raise exception '必须指定审批人'; end if;

  select count(*) into v_count from public.repair_approval_steps where repair_id = p_repair_id;
  if v_count >= 10 then raise exception '审批步骤最多 10 步'; end if;
  select full_name, role into v_name, v_role from public.profiles
   where id = p_approver_id and is_active and role in ('admin','academic','teacher');
  if not found then raise exception '审批人不存在、已停用或角色不支持审批'; end if;
  select coalesce(max(step_no), 0) + 1 into v_no from public.repair_approval_steps where repair_id = p_repair_id;

  insert into public.repair_approval_steps (repair_id, step_no, approver_id, status, note, created_by)
  values (p_repair_id, v_no, p_approver_id, 'pending', nullif(trim(p_note), ''), p_actor)
  returning id into v_step;

  if not exists (
    select 1 from public.repair_approval_steps s
    where s.repair_id = p_repair_id and s.status = 'pending' and s.step_no < v_no
  ) then
    perform public.fn_notify(p_approver_id, '报修审批待处理',
      '报修单 ' || v_repair.repair_no || ' 第 ' || v_no || ' 步等待您审批',
      'repair_step', 'asset_repairs', v_repair.id::text);
  end if;

  perform public.fn_write_log(p_actor, 'add_step', 'repair', 'asset_repair', p_repair_id::text,
    jsonb_build_object('step_id', v_step, 'step_no', v_no, 'approver_id', p_approver_id, 'approver_name', v_name));
  return jsonb_build_object('ok', true, 'step_id', v_step, 'step_no', v_no, 'approver_name', v_name);
end;
$$;

create or replace function public.fn_repair_step_assign(
  p_actor uuid,
  p_step_id uuid,
  p_approver_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_step public.repair_approval_steps; v_repair public.asset_repairs; v_name text;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  select * into v_step from public.repair_approval_steps where id = p_step_id for update;
  if not found then raise exception '审批步骤不存在'; end if;
  if v_step.status <> 'pending' then raise exception '已处理步骤不可改派'; end if;
  select * into v_repair from public.asset_repairs where id = v_step.repair_id for update;
  if v_repair.status <> 'submitted' then raise exception '报修单已结束，不可改派'; end if;
  if p_approver_id is null then raise exception '必须指定审批人'; end if;
  select full_name into v_name from public.profiles
   where id = p_approver_id and is_active and role in ('admin','academic','teacher');
  if not found then raise exception '审批人不存在、已停用或角色不支持审批'; end if;

  update public.repair_approval_steps set approver_id = p_approver_id where id = p_step_id;
  perform public.fn_write_log(p_actor, 'assign_step', 'repair', 'asset_repair', v_step.repair_id::text,
    jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no, 'approver_id', p_approver_id, 'approver_name', v_name));
  return jsonb_build_object('ok', true, 'step_id', p_step_id, 'approver_name', v_name);
end;
$$;

create or replace function public.fn_repair_step_remove(
  p_actor uuid,
  p_step_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_step public.repair_approval_steps; v_repair public.asset_repairs;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  select * into v_step from public.repair_approval_steps where id = p_step_id for update;
  if not found then raise exception '审批步骤不存在'; end if;
  if v_step.status <> 'pending' then raise exception '已处理步骤不可删除'; end if;
  select * into v_repair from public.asset_repairs where id = v_step.repair_id for update;
  if v_repair.status <> 'submitted' then raise exception '报修单已结束，不可删除步骤'; end if;

  delete from public.repair_approval_steps where id = p_step_id;
  perform public.fn_write_log(p_actor, 'remove_step', 'repair', 'asset_repair', v_step.repair_id::text,
    jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.fn_repair_step_decide(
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
  v_step public.repair_approval_steps; v_repair public.asset_repairs;
  v_next public.repair_approval_steps; v_role public.app_role; v_note text;
begin
  v_role := public.fn_assert_actor(p_actor, array['admin','academic','teacher']);
  select * into v_step from public.repair_approval_steps where id = p_step_id for update;
  if not found then raise exception '审批步骤不存在'; end if;
  select * into v_repair from public.asset_repairs where id = v_step.repair_id for update;
  if v_repair.status <> 'submitted' then raise exception '报修单已结束，不可审批'; end if;
  if v_step.status <> 'pending' then raise exception '该步骤已处理'; end if;
  if v_role <> 'admin' and v_step.approver_id <> p_actor then
    raise exception '您不是该步骤指定的审批人' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.repair_approval_steps s
    where s.repair_id = v_step.repair_id and s.status = 'pending' and s.step_no < v_step.step_no
  ) then
    raise exception '请先完成前面的审批步骤';
  end if;

  v_note := nullif(trim(coalesce(p_note, '')), '');
  if not p_approve and v_note is null then raise exception '驳回必须填写理由'; end if;

  if p_approve then
    update public.repair_approval_steps
       set status = 'approved', decided_at = now(), note = v_note
     where id = p_step_id;

    select * into v_next from public.repair_approval_steps
    where repair_id = v_step.repair_id and status = 'pending' and step_no > v_step.step_no
    order by step_no limit 1;

    if found then
      perform public.fn_notify(v_next.approver_id, '报修审批待处理',
        '报修单 ' || v_repair.repair_no || ' 第 ' || v_next.step_no || ' 步等待您审批',
        'repair_step', 'asset_repairs', v_repair.id::text);
      perform public.fn_notify(v_repair.reporter_id, '报修审批进度',
        '报修单 ' || v_repair.repair_no || ' 已通过第 ' || v_step.step_no || ' 步审批',
        'repair_step', 'asset_repairs', v_repair.id::text);
      perform public.fn_write_log(p_actor, 'approve_step', 'repair', 'asset_repair', v_repair.id::text,
        jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no, 'next_step_no', v_next.step_no));
      return jsonb_build_object('ok', true, 'status', 'submitted', 'next_step_no', v_next.step_no);
    end if;

    update public.asset_repairs
       set status = 'accepted', accepted_at = now()
     where id = v_repair.id;
    insert into public.repair_events (repair_id, from_status, to_status, action, actor_id, note)
    values (v_repair.id, 'submitted', 'accepted', 'approve', p_actor, v_note);
    perform public.fn_notify(v_repair.reporter_id, '报修已受理',
      '报修单 ' || v_repair.repair_no || ' 已通过审批并受理', 'repair_step', 'asset_repairs', v_repair.id::text);
    perform public.fn_write_log(p_actor, 'approve', 'repair', 'asset_repair', v_repair.id::text,
      jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no, 'final', true));
    return jsonb_build_object('ok', true, 'status', 'accepted');
  else
    update public.repair_approval_steps
       set status = 'rejected', decided_at = now(), note = v_note
     where id = p_step_id;
    update public.repair_approval_steps
       set status = 'skipped', decided_at = now(), note = '流程已驳回'
     where repair_id = v_repair.id and status = 'pending';
    update public.asset_repairs
       set status = 'rejected', closed_at = now()
     where id = v_repair.id;
    insert into public.repair_events (repair_id, from_status, to_status, action, actor_id, note)
    values (v_repair.id, 'submitted', 'rejected', 'reject', p_actor, v_note);
    perform public.fn_notify(v_repair.reporter_id, '报修申请被驳回',
      '报修单 ' || v_repair.repair_no || '：' || v_note, 'repair_step', 'asset_repairs', v_repair.id::text);
    perform public.fn_write_log(p_actor, 'reject', 'repair', 'asset_repair', v_repair.id::text,
      jsonb_build_object('step_id', p_step_id, 'step_no', v_step.step_no, 'reason', v_note));
    return jsonb_build_object('ok', true, 'status', 'rejected');
  end if;
end;
$$;


create or replace function public.fn_repair_skip_steps(
  p_repair_id uuid,
  p_note text default '管理员直接处理'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.repair_approval_steps
     set status = 'skipped', decided_at = now(), note = coalesce(nullif(trim(p_note), ''), '管理员直接处理')
   where repair_id = p_repair_id and status = 'pending';
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.fn_repair_delete(p_actor uuid, p_repair_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_repair public.asset_repairs;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  select * into v_repair from public.asset_repairs where id = p_repair_id for update;
  if not found then raise exception '报修单不存在'; end if;

  delete from public.asset_repairs where id = p_repair_id;
  perform public.fn_write_log(p_actor, 'delete', 'repair', 'asset_repair', p_repair_id::text,
    jsonb_build_object('repair_no', v_repair.repair_no, 'item_name', v_repair.item_name, 'status', v_repair.status));
  return jsonb_build_object('ok', true, 'deleted', true);
end;
$$;

revoke all on function public.fn_repair_step_add(uuid, uuid, uuid, text) from public;
revoke all on function public.fn_repair_step_assign(uuid, uuid, uuid) from public;
revoke all on function public.fn_repair_step_remove(uuid, uuid) from public;
revoke all on function public.fn_repair_step_decide(uuid, uuid, boolean, text) from public;
revoke all on function public.fn_repair_skip_steps(uuid, text) from public;
revoke all on function public.fn_repair_delete(uuid, uuid) from public;
grant execute on function public.fn_repair_step_add(uuid, uuid, uuid, text) to service_role;
grant execute on function public.fn_repair_step_assign(uuid, uuid, uuid) to service_role;
grant execute on function public.fn_repair_step_remove(uuid, uuid) to service_role;
grant execute on function public.fn_repair_step_decide(uuid, uuid, boolean, text) to service_role;
grant execute on function public.fn_repair_skip_steps(uuid, text) to service_role;
grant execute on function public.fn_repair_delete(uuid, uuid) to service_role;

commit;
