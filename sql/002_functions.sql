-- =============================================================================
-- 健康科技学院综合管理系统 · 002 函数与触发器
-- 约定：
--   1) 读权限由 RLS 兜底；写操作分两类：
--      - 用户自助且低风险：SECURITY DEFINER 函数 + auth.uid() 校验，授予 authenticated；
--      - 管理类敏感写：只授予 service_role，由 Edge Function 传入并校验 p_actor。
--   2) 所有敏感函数都显式接收 p_actor，并写入 operation_log。
--   3) search_path 固定，避免 SECURITY DEFINER 被劫持。
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 0. 通用：updated_at、日志、通知、操作人校验
-- -----------------------------------------------------------------------------

create or replace function public.fn_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['profiles','classes','rooms','assets','room_assets','asset_loans',
                           'asset_repairs','room_transfers','schedules','attendance_records',
                           'schedule_changes','teaching_tasks']
  loop
    execute format('drop trigger if exists trg_touch_%1$s on public.%1$s', t);
    execute format(
      'create trigger trg_touch_%1$s before update on public.%1$s
       for each row execute function public.fn_touch_updated_at()', t);
  end loop;
end $$;

create or replace function public.fn_write_log(
  p_actor uuid,
  p_action text,
  p_module text,
  p_entity text default null,
  p_entity_id text default null,
  p_detail jsonb default '{}'::jsonb
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_name text;
begin
  select full_name into v_name from public.profiles where id = p_actor;
  insert into public.operation_log (actor_id, actor_name, action, module, entity, entity_id, detail)
  values (p_actor, v_name, p_action, p_module, p_entity, p_entity_id, coalesce(p_detail, '{}'::jsonb));
end;
$$;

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

create or replace function public.fn_assert_actor(p_actor uuid, p_allowed text[])
returns public.app_role
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_role public.app_role; v_active boolean;
begin
  if p_actor is null then
    raise exception '缺少操作人 actor_uid' using errcode = '28000';
  end if;
  select role, is_active into v_role, v_active from public.profiles where id = p_actor;
  if not found then
    raise exception '操作人不存在' using errcode = '28000';
  end if;
  if not v_active then
    raise exception '操作人已停用' using errcode = '28000';
  end if;
  if p_allowed is not null and not (v_role::text = any (p_allowed)) then
    raise exception '当前角色 % 无此操作权限', v_role using errcode = '42501';
  end if;
  return v_role;
end;
$$;

-- -----------------------------------------------------------------------------
-- 1. RLS 辅助函数（只读、STABLE、SECURITY DEFINER）
-- -----------------------------------------------------------------------------

create or replace function public.current_role()
returns public.app_role
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select p.role from public.profiles p where p.id = auth.uid()),
    'student'::public.app_role
  );
$$;

create or replace function public.is_active_user()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce((select p.is_active from public.profiles p where p.id = auth.uid()), false);
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$ select public.current_role() = 'admin'::public.app_role $$;

-- 教务 = admin + academic（教学域）
create or replace function public.is_academic()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$ select public.current_role() in ('admin'::public.app_role, 'academic'::public.app_role) $$;

-- 当前用户可见的班级集合：教师授课班级 ∪ 学生本班
create or replace function public.my_class_ids()
returns setof uuid
language sql stable security definer
set search_path = public, pg_temp
as $$
  select tc.class_id from public.teacher_classes tc where tc.teacher_id = auth.uid()
  union
  select s.class_id from public.schedules s where s.teacher_id = auth.uid()
  union
  select c.id from public.classes c where c.counselor_id = auth.uid() and c.deleted_at is null
  union
  select p.class_id from public.profiles p where p.id = auth.uid() and p.class_id is not null
$$;

create or replace function public.can_view_class(p_class uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select public.is_academic() or p_class in (select public.my_class_ids());
$$;

-- -----------------------------------------------------------------------------
-- 2. 账号守卫：禁止前端直接提权 / 改范围 / 改工号
-- -----------------------------------------------------------------------------

create or replace function public.fn_guard_profile()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- 服务端（Edge Function / service_role）可写
  if coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.role is distinct from old.role
       or new.data_scope is distinct from old.data_scope
       or new.class_id is distinct from old.class_id
       or new.is_active is distinct from old.is_active
       or new.login_no is distinct from old.login_no then
      raise exception '敏感字段仅允许管理员通过 Edge Function 修改' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_profile on public.profiles;
create trigger trg_guard_profile
before insert or update on public.profiles
for each row execute function public.fn_guard_profile();

create or replace function public.fn_derive_scope()
returns trigger
language plpgsql
as $$
begin
  new.data_scope := case new.role
    when 'admin' then 'school'::public.data_scope
    when 'academic' then 'school'::public.data_scope
    when 'teacher' then 'class'::public.data_scope
    when 'counselor' then 'class'::public.data_scope
    else 'self'::public.data_scope
  end;
  return new;
end;
$$;

drop trigger if exists trg_derive_scope on public.profiles;
create trigger trg_derive_scope
before insert or update of role on public.profiles
for each row execute function public.fn_derive_scope();

-- 姓名/名称变更留痕
create or replace function public.fn_log_name_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.name is distinct from old.name then
    insert into public.name_change_history (entity_type, entity_id, old_name, new_name, actor_id)
    values (
      case tg_table_name when 'classes' then 'class' when 'rooms' then 'room' else 'asset' end,
      new.id, old.name, new.name, auth.uid()
    );
  end if;
  return new;
end;
$$;

drop trigger if exists trg_name_history_classes on public.classes;
create trigger trg_name_history_classes
after update of name on public.classes
for each row execute function public.fn_log_name_change();

drop trigger if exists trg_name_history_rooms on public.rooms;
create trigger trg_name_history_rooms
after update of name on public.rooms
for each row execute function public.fn_log_name_change();

drop trigger if exists trg_name_history_assets on public.assets;
create trigger trg_name_history_assets
after update of name on public.assets
for each row execute function public.fn_log_name_change();

-- -----------------------------------------------------------------------------
-- 3. 库存口径：Σ room_assets.qty ≤ asset.quantity
-- -----------------------------------------------------------------------------

create or replace function public.fn_check_room_asset_sum()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_asset uuid; v_total int; v_limit int;
begin
  v_asset := coalesce(new.asset_id, old.asset_id);
  select coalesce(sum(qty), 0) into v_total from public.room_assets where asset_id = v_asset;
  select quantity into v_limit from public.assets where id = v_asset;
  if v_total > coalesce(v_limit, 0) then
    raise exception '房间分布合计 % 超过资产总量 %（资产 %）', v_total, v_limit, v_asset
      using errcode = '23514';
  end if;
  return null;
end;
$$;

drop trigger if exists trg_room_asset_sum_ins on public.room_assets;
create trigger trg_room_asset_sum_ins
after insert or update of qty, asset_id on public.room_assets
for each row execute function public.fn_check_room_asset_sum();

drop trigger if exists trg_room_asset_sum_del on public.room_assets;
create trigger trg_room_asset_sum_del
after delete on public.room_assets
for each row execute function public.fn_check_room_asset_sum();

create or replace function public.fn_check_asset_quantity()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_total int;
begin
  select coalesce(sum(qty), 0) into v_total from public.room_assets where asset_id = new.id;
  if new.quantity < v_total then
    raise exception '资产总量 % 不能小于已分布数量 %', new.quantity, v_total using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_check_asset_quantity on public.assets;
create trigger trg_check_asset_quantity
before update of quantity on public.assets
for each row execute function public.fn_check_asset_quantity();

-- -----------------------------------------------------------------------------
-- 4. 借出：提交预占 → 审批扣减 → 整借整还
-- -----------------------------------------------------------------------------

create sequence if not exists public.seq_loan_no;
create sequence if not exists public.seq_repair_no;
create sequence if not exists public.seq_transfer_no;

create or replace function public.fn_loan_submit(
  p_actor uuid,
  p_room_id uuid,
  p_borrow_at timestamptz,
  p_due_at timestamptz,
  p_purpose text,
  p_items jsonb,
  p_borrower_name text default null,
  p_borrower_no text default null,
  p_service boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_loan uuid; v_item record; v_ra public.room_assets; v_no text; v_total int := 0;
  v_profile record; v_borrower_name text; v_borrower_no text;
begin
  if not p_service then
    if auth.uid() is null or auth.uid() <> p_actor then
      raise exception 'actor_uid 与登录用户不一致' using errcode = '42501';
    end if;
  end if;
  perform public.fn_assert_actor(p_actor, array['admin','academic','teacher','student','counselor']);

  select full_name, login_no into v_profile from public.profiles where id = p_actor;
  v_borrower_name := coalesce(nullif(trim(p_borrower_name), ''), v_profile.full_name);
  v_borrower_no := coalesce(nullif(trim(p_borrower_no), ''), v_profile.login_no);
  if coalesce(v_borrower_name, '') = '' then raise exception '借出人姓名不能为空'; end if;
  if coalesce(v_borrower_no, '') = '' then raise exception '借出人学号 / 工号不能为空'; end if;
  if length(v_borrower_name) > 120 then raise exception '借出人姓名不能超过 120 字'; end if;
  if length(v_borrower_no) > 40 then raise exception '借出人学号 / 工号不能超过 40 字'; end if;

  if p_due_at <= p_borrow_at then raise exception '预计归还时间必须晚于借出时间'; end if;
  if coalesce(trim(p_purpose), '') = '' then raise exception '用途不能为空'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception '借出明细不能为空';
  end if;
  if not exists (select 1 from public.rooms where id = p_room_id and deleted_at is null) then
    raise exception '房间不存在或已停用';
  end if;

  v_no := 'J' || to_char(now(), 'YYYYMMDD') || lpad(nextval('public.seq_loan_no')::text, 4, '0');

  insert into public.asset_loans (loan_no, applicant_id, borrower_name, borrower_no, room_id, borrow_at, due_at, purpose, status)
  values (v_no, p_actor, v_borrower_name, v_borrower_no, p_room_id, p_borrow_at, p_due_at, trim(p_purpose), 'pending')
  returning id into v_loan;

  -- 同一资产多行先合并，并按 asset_id 排序加锁，避免死锁
  for v_item in
    select (x ->> 'asset_id')::uuid as asset_id, sum((x ->> 'qty')::int) as qty
    from jsonb_array_elements(p_items) x
    group by 1 order by 1
  loop
    if v_item.qty is null or v_item.qty <= 0 then raise exception '借出数量必须为正整数'; end if;

    select * into v_ra from public.room_assets
    where room_id = p_room_id and asset_id = v_item.asset_id
    for update;

    if not found then raise exception '房间内不存在该资产（asset_id=%）', v_item.asset_id; end if;
    if v_ra.qty - v_ra.reserved_qty < v_item.qty then
      raise exception '可用数量不足：资产 % 可用 %，申请 %',
        v_item.asset_id, v_ra.qty - v_ra.reserved_qty, v_item.qty using errcode = '23514';
    end if;

    update public.room_assets
       set reserved_qty = reserved_qty + v_item.qty, updated_at = now()
     where id = v_ra.id;

    insert into public.asset_loan_items (loan_id, asset_id, qty)
    values (v_loan, v_item.asset_id, v_item.qty);

    v_total := v_total + v_item.qty;
  end loop;

  perform public.fn_write_log(p_actor, 'submit', 'loan', 'asset_loan', v_loan::text,
    jsonb_build_object('loan_no', v_no, 'room_id', p_room_id, 'total_qty', v_total,
                       'borrower_name', v_borrower_name, 'borrower_no', v_borrower_no));

  return jsonb_build_object('ok', true, 'loan_id', v_loan, 'loan_no', v_no);
exception
  when others then
    raise;
end;
$$;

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

create or replace function public.fn_loan_return(p_actor uuid, p_loan_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_loan public.asset_loans; v_item record; v_ra public.room_assets; v_uid uuid := coalesce(auth.uid(), p_actor);
begin
  if v_uid is null then raise exception '未登录'; end if;

  select * into v_loan from public.asset_loans where id = p_loan_id for update;
  if not found then raise exception '借出单不存在'; end if;
  if not (v_uid = v_loan.applicant_id or public.fn_assert_actor(v_uid, array['admin']) = 'admin') then
    raise exception '无权归还该借出单' using errcode = '42501';
  end if;
  if v_loan.status not in ('approved', 'overdue') then
    raise exception '状态 % 不可归还', v_loan.status;
  end if;

  for v_item in
    select asset_id, qty from public.asset_loan_items where loan_id = p_loan_id order by asset_id
  loop
    select * into v_ra from public.room_assets
    where room_id = v_loan.room_id and asset_id = v_item.asset_id
    for update;
    if not found then raise exception '房间分布记录丢失'; end if;
    update public.room_assets
       set qty = qty + v_item.qty, updated_at = now()
     where id = v_ra.id;
  end loop;

  update public.asset_loans
     set status = 'returned', returned_at = now()
   where id = p_loan_id;

  perform public.fn_write_log(v_uid, 'return', 'loan', 'asset_loan', p_loan_id::text, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'status', 'returned');
end;
$$;

-- -----------------------------------------------------------------------------
-- 4.1 借出审批步骤：管理员可随时指定、改派、追加每一步审批人
-- -----------------------------------------------------------------------------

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

-- -----------------------------------------------------------------------------
-- 5. 报修：编号、SLA、状态机
-- -----------------------------------------------------------------------------

create or replace function public.fn_repair_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_hours int;
begin
  if new.repair_no is null or new.repair_no = '' then
    new.repair_no := 'W' || to_char(now(), 'YYYYMMDD') || lpad(nextval('public.seq_repair_no')::text, 4, '0');
  end if;
  if new.sla_due_at is null then
    select case when new.urgency = 'urgent' then repair_sla_urgent_hours else repair_sla_normal_hours end
      into v_hours from public.site_config where id = 1;
    new.sla_due_at := coalesce(new.created_at, now()) + make_interval(hours => coalesce(v_hours, 72));
  end if;
  return new;
end;
$$;

drop trigger if exists trg_repair_before_insert on public.asset_repairs;
create trigger trg_repair_before_insert
before insert on public.asset_repairs
for each row execute function public.fn_repair_before_insert();

create or replace function public.fn_repair_transition(
  p_actor uuid,
  p_repair_id uuid,
  p_action text,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_r public.asset_repairs; v_role public.app_role; v_prev text;
  v_assignee uuid; v_note text; v_cost numeric(12,2); v_sat int;
begin
  v_role := public.fn_assert_actor(p_actor, array['admin','academic','teacher']);
  select * into v_r from public.asset_repairs where id = p_repair_id for update;
  if not found then raise exception '报修单不存在'; end if;

  -- 处理人校验：管理员/教务可全部操作；维修负责人可 start/complete/hold/resume/comment
  if not (v_role in ('admin','academic') or p_actor = v_r.assignee_id or p_actor = v_r.reporter_id) then
    raise exception '无权处理该报修单' using errcode = '42501';
  end if;

  v_prev := v_r.status;
  v_note := nullif(trim(coalesce(p_payload ->> 'note', '')), '');
  v_assignee := nullif(p_payload ->> 'assignee_id', '')::uuid;
  v_cost := nullif(p_payload ->> 'cost', '')::numeric;
  v_sat := nullif(p_payload ->> 'satisfaction', '')::int;

  case p_action
    when 'accept' then
      if v_r.status <> 'submitted' then raise exception '仅待受理单可受理'; end if;
      update public.asset_repairs set status = 'accepted', accepted_at = now() where id = p_repair_id;
    when 'reject' then
      if v_r.status not in ('submitted','accepted','assigned') then raise exception '当前状态不可驳回'; end if;
      update public.asset_repairs set status = 'rejected', closed_at = now() where id = p_repair_id;
    when 'assign', 'transfer' then
      if v_role not in ('admin','academic') then raise exception '仅管理员可派单/转派'; end if;
      if v_assignee is null then raise exception '必须指定维修负责人'; end if;
      if not exists (select 1 from public.profiles where id = v_assignee and is_active) then
        raise exception '维修负责人不存在或已停用';
      end if;
      update public.asset_repairs
         set status = 'assigned', assignee_id = v_assignee
       where id = p_repair_id;
      perform public.fn_notify(v_assignee, '收到新的维修派单',
        coalesce(v_note, '请及时处理'), 'repair_assign', 'asset_repairs', p_repair_id::text);
    when 'hold' then
      if v_r.status not in ('accepted','assigned','repairing') then raise exception '当前状态不可挂起'; end if;
      update public.asset_repairs set status = 'on_hold' where id = p_repair_id;
    when 'resume' then
      if v_r.status <> 'on_hold' then raise exception '仅挂起状态可恢复'; end if;
      update public.asset_repairs set status = 'assigned' where id = p_repair_id;
    when 'start' then
      if v_r.status <> 'assigned' then raise exception '仅已派单可开始维修'; end if;
      update public.asset_repairs set status = 'repairing' where id = p_repair_id;
    when 'complete' then
      if v_r.status <> 'repairing' then raise exception '仅维修中可提交完成'; end if;
      update public.asset_repairs
         set status = 'pending_confirm', cost = coalesce(v_cost, cost)
       where id = p_repair_id;
      perform public.fn_notify(v_r.reporter_id, '报修已完成，请确认',
        coalesce(v_note, '请查看维修结果并评价'), 'repair_confirm', 'asset_repairs', p_repair_id::text);
    when 'confirm' then
      if v_r.status <> 'pending_confirm' then raise exception '当前状态不可确认'; end if;
      if p_actor <> v_r.reporter_id and v_role <> 'admin' then raise exception '仅报修人可确认'; end if;
      if v_sat is null or v_sat not between 1 and 5 then raise exception '满意度需为 1-5'; end if;
      update public.asset_repairs
         set status = 'closed', satisfaction = v_sat, satisfaction_note = v_note, closed_at = now()
       where id = p_repair_id;
    when 'close' then
      if v_role <> 'admin' then raise exception '仅管理员可强制关闭'; end if;
      update public.asset_repairs set status = 'closed', closed_at = now() where id = p_repair_id;
    when 'comment' then
      null; -- 仅记录事件
    else
      raise exception '未知操作 %', p_action;
  end case;

  insert into public.repair_events (repair_id, from_status, to_status, action, actor_id, note)
  select p_repair_id, v_prev, r.status, p_action, p_actor, v_note
  from public.asset_repairs r where r.id = p_repair_id;

  perform public.fn_write_log(p_actor, p_action, 'repair', 'asset_repair', p_repair_id::text,
    jsonb_build_object('from', v_prev, 'payload', p_payload));

  return jsonb_build_object('ok', true, 'status', (select status from public.asset_repairs where id = p_repair_id));
end;
$$;

create or replace function public.fn_repair_link(p_actor uuid, p_repair_id uuid, p_asset_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_r public.asset_repairs; v_a public.assets;
begin
  perform public.fn_assert_actor(p_actor, array['admin','academic']);
  select * into v_r from public.asset_repairs where id = p_repair_id for update;
  if not found then raise exception '报修单不存在'; end if;
  select * into v_a from public.assets where id = p_asset_id;
  if not found then raise exception '资产不存在'; end if;
  if v_r.asset_id is not null then raise exception '该报修单已关联资产'; end if;

  update public.asset_repairs
     set asset_id = p_asset_id, asset_code = coalesce(asset_code, v_a.code)
   where id = p_repair_id;

  insert into public.repair_events (repair_id, from_status, to_status, action, actor_id, note)
  values (p_repair_id, v_r.status, v_r.status, 'link_asset', p_actor, '补录关联资产 ' || coalesce(v_a.code, v_a.name));
  perform public.fn_write_log(p_actor, 'link', 'repair', 'asset_repair', p_repair_id::text,
    jsonb_build_object('asset_id', p_asset_id));
  return jsonb_build_object('ok', true, 'asset_id', p_asset_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. 房间：合并 / 删除 / 调拨
-- -----------------------------------------------------------------------------

create or replace function public.fn_room_merge(p_actor uuid, p_from uuid, p_to uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_ra record;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  if p_from = p_to then raise exception '源房间与目标房间不能相同'; end if;
  if not exists (select 1 from public.rooms where id = p_from and deleted_at is null) then raise exception '源房间不存在'; end if;
  if not exists (select 1 from public.rooms where id = p_to and deleted_at is null) then raise exception '目标房间不存在'; end if;
  if exists (select 1 from public.room_assets where room_id = p_from and reserved_qty > 0) then
    raise exception '源房间存在预占中的借出申请，不能合并';
  end if;

  for v_ra in select asset_id, qty from public.room_assets where room_id = p_from and qty > 0 order by asset_id
  loop
    insert into public.room_assets (room_id, asset_id, qty, reserved_qty)
    values (p_to, v_ra.asset_id, v_ra.qty, 0)
    on conflict (room_id, asset_id) do update
      set qty = public.room_assets.qty + excluded.qty, updated_at = now();
  end loop;

  delete from public.room_assets where room_id = p_from;

  update public.rooms
     set deleted_at = now(), is_active = false, merged_into = p_to
   where id = p_from;

  perform public.fn_write_log(p_actor, 'merge', 'room', 'room', p_from::text,
    jsonb_build_object('to', p_to));
  return jsonb_build_object('ok', true, 'merged_into', p_to);
end;
$$;

create or replace function public.fn_room_delete(p_actor uuid, p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  if exists (select 1 from public.room_assets where room_id = p_room_id and (qty > 0 or reserved_qty > 0)) then
    raise exception '房间内仍有资产或预占，禁止删除；请先调拨或合并';
  end if;
  update public.rooms set deleted_at = now(), is_active = false where id = p_room_id;
  perform public.fn_write_log(p_actor, 'delete', 'room', 'room', p_room_id::text, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.fn_room_transfer_submit(
  p_actor uuid, p_from uuid, p_to uuid, p_reason text, p_items jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_no text; v_id uuid; v_item record; v_ra public.room_assets;
begin
  perform public.fn_assert_actor(p_actor, array['admin','academic','teacher']);
  if p_from = p_to then raise exception '源房间与目标房间不能相同'; end if;
  if not exists (select 1 from public.rooms where id = p_from and deleted_at is null) then raise exception '源房间不存在'; end if;
  if not exists (select 1 from public.rooms where id = p_to and deleted_at is null) then raise exception '目标房间不存在'; end if;
  if jsonb_array_length(p_items) = 0 then raise exception '调拨明细不能为空'; end if;

  v_no := 'T' || to_char(now(), 'YYYYMMDD') || lpad(nextval('public.seq_transfer_no')::text, 4, '0');
  insert into public.room_transfers (transfer_no, from_room_id, to_room_id, reason, applicant_id)
  values (v_no, p_from, p_to, trim(p_reason), p_actor) returning id into v_id;

  for v_item in
    select (x ->> 'asset_id')::uuid asset_id, sum((x ->> 'qty')::int) qty
    from jsonb_array_elements(p_items) x group by 1 order by 1
  loop
    select * into v_ra from public.room_assets where room_id = p_from and asset_id = v_item.asset_id for update;
    if not found then raise exception '源房间无该资产'; end if;
    if v_ra.qty - v_ra.reserved_qty < v_item.qty then
      raise exception '可调拨数量不足（预占中数量不可调拨）';
    end if;
    insert into public.room_transfer_items (transfer_id, asset_id, qty) values (v_id, v_item.asset_id, v_item.qty);
  end loop;

  perform public.fn_write_log(p_actor, 'submit', 'room', 'room_transfer', v_id::text,
    jsonb_build_object('from', p_from, 'to', p_to, 'no', v_no));
  return jsonb_build_object('ok', true, 'transfer_id', v_id, 'transfer_no', v_no);
end;
$$;

create or replace function public.fn_room_transfer_decide(
  p_actor uuid, p_transfer_id uuid, p_approve boolean, p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_t public.room_transfers; v_item record; v_ra public.room_assets;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  select * into v_t from public.room_transfers where id = p_transfer_id for update;
  if not found then raise exception '调拨单不存在'; end if;
  if v_t.status <> 'pending' then raise exception '当前状态不可审批'; end if;

  if p_approve then
    for v_item in select asset_id, qty from public.room_transfer_items where transfer_id = p_transfer_id order by asset_id
    loop
      select * into v_ra from public.room_assets where room_id = v_t.from_room_id and asset_id = v_item.asset_id for update;
      if not found or v_ra.qty < v_item.qty then raise exception '源房间实物不足'; end if;

      update public.room_assets set qty = qty - v_item.qty, updated_at = now() where id = v_ra.id;

      insert into public.room_assets (room_id, asset_id, qty, reserved_qty)
      values (v_t.to_room_id, v_item.asset_id, v_item.qty, 0)
      on conflict (room_id, asset_id) do update
        set qty = public.room_assets.qty + excluded.qty, updated_at = now();
    end loop;
    update public.room_transfers set status = 'approved', approver_id = p_actor, approved_at = now() where id = p_transfer_id;
  else
    update public.room_transfers set status = 'rejected', approver_id = p_actor, approved_at = now() where id = p_transfer_id;
  end if;

  delete from public.room_assets where qty = 0 and reserved_qty = 0;

  perform public.fn_write_log(p_actor, case when p_approve then 'approve' else 'reject' end,
    'room', 'room_transfer', p_transfer_id::text, jsonb_build_object('note', p_note));
  return jsonb_build_object('ok', true, 'status', case when p_approve then 'approved' else 'rejected' end);
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. 课表：冻结、冲突检测、导入、特批、调窜课
-- -----------------------------------------------------------------------------

create or replace function public.fn_is_frozen(p_semester uuid, p_class uuid, p_teacher uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.schedule_freezes f
    where f.is_active
      and f.semester_id = p_semester
      and (f.class_id = p_class or f.teacher_id = p_teacher)
      and now() between f.starts_at and f.ends_at
  );
$$;

create or replace function public.fn_schedule_conflicts(
  p_semester uuid,
  p_class uuid,
  p_teacher uuid,
  p_room text,
  p_weekday smallint,
  p_start time,
  p_end time,
  p_weeks_start int,
  p_weeks_end int,
  p_exclude uuid default null
) returns table (conflict_type text, schedule_id uuid, detail jsonb)
language sql stable
as $$
  select 'class'::text, s.id,
         jsonb_build_object('course', s.course_name, 'weekday', s.weekday,
                            'start', s.start_time, 'end', s.end_time,
                            'weeks_start', s.weeks_start, 'weeks_end', s.weeks_end)
  from public.schedules s
  where s.semester_id = p_semester
    and (p_exclude is null or s.id <> p_exclude)
    and s.class_id = p_class
    and s.weekday = p_weekday
    and s.start_time < p_end and s.end_time > p_start
    and s.weeks_start <= p_weeks_end and s.weeks_end >= p_weeks_start
  union all
  select 'teacher'::text, s.id,
         jsonb_build_object('course', s.course_name, 'class_id', s.class_id,
                            'weekday', s.weekday, 'start', s.start_time, 'end', s.end_time)
  from public.schedules s
  where s.semester_id = p_semester
    and (p_exclude is null or s.id <> p_exclude)
    and s.teacher_id = p_teacher
    and s.weekday = p_weekday
    and s.start_time < p_end and s.end_time > p_start
    and s.weeks_start <= p_weeks_end and s.weeks_end >= p_weeks_start
  union all
  select 'room'::text, s.id,
         jsonb_build_object('course', s.course_name, 'class_id', s.class_id, 'teacher_id', s.teacher_id,
                            'weekday', s.weekday, 'start', s.start_time, 'end', s.end_time)
  from public.schedules s
  where coalesce(trim(p_room), '') <> ''
    and s.semester_id = p_semester
    and (p_exclude is null or s.id <> p_exclude)
    and lower(trim(coalesce(s.room_text, ''))) = lower(trim(p_room))
    and s.weekday = p_weekday
    and s.start_time < p_end and s.end_time > p_start
    and s.weeks_start <= p_weeks_end and s.weeks_end >= p_weeks_start
$$;

create or replace function public.fn_schedule_import(
  p_actor uuid, p_semester uuid, p_file_name text, p_rows jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_batch uuid; v_row jsonb; v_i int := 0; v_total int;
  v_ok int := 0; v_conflict int := 0;
  v_class uuid; v_teacher uuid; v_course text; v_room text;
  v_weekday smallint; v_start time; v_end time; v_ws smallint; v_we smallint;
  v_conflicts jsonb; v_type text; v_errors jsonb := '[]'::jsonb;
begin
  perform public.fn_assert_actor(p_actor, array['admin','academic']);
  if not exists (select 1 from public.semesters where id = p_semester) then raise exception '学期不存在'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'rows 必须是数组'; end if;

  v_total := jsonb_array_length(p_rows);
  insert into public.schedule_import_batches (file_name, semester_id, total_rows, created_by)
  values (coalesce(p_file_name, '课表导入'), p_semester, v_total, p_actor)
  returning id into v_batch;

  for v_row in select * from jsonb_array_elements(p_rows)
  loop
    v_i := v_i + 1;
    begin
      v_class := (v_row ->> 'class_id')::uuid;
      v_teacher := (v_row ->> 'teacher_id')::uuid;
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
      if not exists (select 1 from public.classes where id = v_class and deleted_at is null) then raise exception '班级不存在'; end if;
      if not exists (select 1 from public.profiles where id = v_teacher and is_active) then raise exception '教师不存在'; end if;

      -- 冻结优先级最高：冻结期内一律不导入，管理员也不能特批绕过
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
          (semester_id, class_id, course_name, teacher_id, room_text, weekday,
           start_time, end_time, weeks_start, weeks_end, created_by, note)
        values (p_semester, v_class, v_course, v_teacher, v_room, v_weekday,
                v_start, v_end, v_ws, v_we, p_actor, nullif(v_row ->> 'note', ''));

        insert into public.teacher_classes (teacher_id, class_id)
        values (v_teacher, v_class) on conflict do nothing;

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
                       'conflict', v_conflict, 'errors', jsonb_array_length(v_errors)));

  return jsonb_build_object('ok', true, 'batch_id', v_batch, 'total', v_total,
                            'imported', v_ok, 'conflict', v_conflict, 'errors', v_errors);
end;
$$;

create or replace function public.fn_schedule_conflict_review(
  p_actor uuid, p_conflict_id uuid, p_approve boolean, p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_c public.schedule_conflicts; v_row jsonb;
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  select * into v_c from public.schedule_conflicts where id = p_conflict_id for update;
  if not found then raise exception '冲突记录不存在'; end if;
  if v_c.status = 'blocked' then raise exception '冻结期冲突不可放行，也不可驳回'; end if;
  if v_c.status <> 'pending' then raise exception '当前冲突状态 % 不可处理', v_c.status; end if;

  if p_approve then
    if public.fn_is_frozen(v_c.semester_id, v_c.class_id, v_c.teacher_id) then
      raise exception '课表仍处于冻结期，禁止特批放行';
    end if;
    v_row := v_c.detail -> 'row';
    if v_row is null then raise exception '冲突详情缺少原始行'; end if;

    insert into public.schedules
      (semester_id, class_id, course_name, teacher_id, room_text, weekday,
       start_time, end_time, weeks_start, weeks_end, override_approved, created_by, note)
    values (
      v_c.semester_id, v_c.class_id, v_row ->> 'course_name', v_c.teacher_id,
      nullif(v_row ->> 'room_text', ''), (v_row ->> 'weekday')::smallint,
      (v_row ->> 'start_time')::time, (v_row ->> 'end_time')::time,
      coalesce((v_row ->> 'weeks_start')::smallint, 1),
      coalesce((v_row ->> 'weeks_end')::smallint, 18),
      true, p_actor, '冲突特批：' || coalesce(p_note, ''));

    insert into public.teacher_classes (teacher_id, class_id)
    values (v_c.teacher_id, v_c.class_id) on conflict do nothing;

    update public.schedule_conflicts
       set status = 'approved', resolved_by = p_actor, resolved_at = now(), note = p_note
     where id = p_conflict_id;
  else
    update public.schedule_conflicts
       set status = 'rejected', resolved_by = p_actor, resolved_at = now(), note = p_note
     where id = p_conflict_id;
  end if;

  perform public.fn_write_log(p_actor, case when p_approve then 'approve' else 'reject' end,
    'schedule', 'schedule_conflict', p_conflict_id::text, jsonb_build_object('note', p_note));
  return jsonb_build_object('ok', true);
end;
$$;

-- 冻结期内禁止写入课表（导入与特批都受此守卫）
create or replace function public.fn_schedule_freeze_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if public.fn_is_frozen(new.semester_id, new.class_id, new.teacher_id) then
    raise exception '课表冻结中（班级 % / 教师 %），禁止新增或调整课表', new.class_id, new.teacher_id
      using errcode = '55000';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_schedule_freeze_guard on public.schedules;
create trigger trg_schedule_freeze_guard
before insert or update on public.schedules
for each row execute function public.fn_schedule_freeze_guard();

-- 调窜课提交：自动冻结 班级 + 教师
create or replace function public.fn_schedule_change_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.schedule_freezes (semester_id, class_id, teacher_id, change_id, reason)
  values (new.semester_id, new.class_id, new.teacher_id, new.id, '调窜课审批冻结');
  perform public.fn_write_log(coalesce(auth.uid(), new.teacher_id), 'submit', 'schedule_change', 'schedule_change', new.id::text,
    jsonb_build_object('class_id', new.class_id, 'course', new.course_name, 'target_date', new.target_date));
  return new;
end;
$$;

drop trigger if exists trg_schedule_change_insert on public.schedule_changes;
create trigger trg_schedule_change_insert
after insert on public.schedule_changes
for each row execute function public.fn_schedule_change_after_insert();

create or replace function public.fn_schedule_change_review(
  p_actor uuid, p_change_id uuid, p_approve boolean, p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_c public.schedule_changes; v_role public.app_role;
begin
  v_role := public.fn_assert_actor(p_actor, array['admin','academic']);
  select * into v_c from public.schedule_changes where id = p_change_id for update;
  if not found then raise exception '调窜课申请不存在'; end if;

  if v_c.status = 'pending_academic' then
    if not p_approve then
      update public.schedule_changes
         set status = 'rejected', academic_approver = p_actor, academic_at = now(), decision_note = p_note
       where id = p_change_id;
      update public.schedule_freezes set is_active = false where change_id = p_change_id;
    else
      update public.schedule_changes
         set status = 'pending_admin', academic_approver = p_actor, academic_at = now(), decision_note = p_note
       where id = p_change_id;
    end if;
    perform public.fn_notify(v_c.teacher_id,
      case when p_approve then '调窜课已通过教务审核' else '调窜课被教务驳回' end,
      coalesce(p_note, ''), 'schedule_change', 'schedule_changes', p_change_id::text);
  elsif v_c.status = 'pending_admin' then
    if v_role <> 'admin' then raise exception '终审仅管理员可操作'; end if;
    if not p_approve then
      update public.schedule_changes
         set status = 'rejected', admin_approver = p_actor, admin_at = now(), decision_note = p_note
       where id = p_change_id;
      update public.schedule_freezes set is_active = false where change_id = p_change_id;
    else
      insert into public.schedule_overrides
        (change_id, semester_id, class_id, course_name, teacher_id,
         original_date, new_date, new_start, new_end, room_text)
      values (v_c.id, v_c.semester_id, v_c.class_id, v_c.course_name, v_c.teacher_id,
              v_c.original_date, v_c.target_date, v_c.target_start, v_c.target_end, v_c.target_room);

      update public.schedule_changes
         set status = 'approved', admin_approver = p_actor, admin_at = now(), decision_note = p_note
       where id = p_change_id;
      update public.schedule_freezes set is_active = false where change_id = p_change_id;
    end if;
    perform public.fn_notify(v_c.teacher_id,
      case when p_approve then '调窜课已终审通过' else '调窜课被管理员驳回' end,
      coalesce(p_note, ''), 'schedule_change', 'schedule_changes', p_change_id::text);
  else
    raise exception '当前状态 % 不可审批', v_c.status;
  end if;

  perform public.fn_write_log(p_actor, case when p_approve then 'approve' else 'reject' end,
    'schedule_change', 'schedule_change', p_change_id::text,
    jsonb_build_object('stage', v_c.status, 'note', p_note));
  return jsonb_build_object('ok', true, 'status',
    (select status from public.schedule_changes where id = p_change_id));
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. 出勤、请假、上传授权
-- -----------------------------------------------------------------------------

create or replace function public.fn_attendance_upsert(
  p_actor uuid, p_class uuid, p_semester uuid, p_course text, p_date date, p_records jsonb,
  p_period text default '全天', p_service boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role public.app_role; v_item jsonb; v_source text := 'teacher'; v_count int := 0; v_status text;
  v_period text; v_session uuid;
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
  v_period := coalesce(nullif(trim(p_period), ''), '全天');
  if length(v_period) > 20 then raise exception '节次不能超过 20 字'; end if;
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

  insert into public.attendance_sessions
    (semester_id, class_id, course_name, attend_date, period, source, recorded_by, updated_at)
  values (p_semester, p_class, trim(p_course), p_date, v_period, v_source, p_actor, now())
  on conflict (semester_id, class_id, course_name, attend_date, period) do update
    set semester_id = excluded.semester_id,
        source = excluded.source,
        recorded_by = excluded.recorded_by,
        updated_at = now()
  returning id into v_session;

  for v_item in select value from jsonb_array_elements(p_records)
  loop
    insert into public.attendance_records
      (semester_id, class_id, course_name, attend_date, period, session_id, student_id,
       status, source, recorded_by, note)
    values (p_semester, p_class, trim(p_course), p_date, v_period, v_session,
            (v_item ->> 'student_id')::uuid, v_item ->> 'status', v_source, p_actor,
            nullif(v_item ->> 'note', ''))
    on conflict (semester_id, class_id, course_name, attend_date, period, student_id) do update
      set session_id = excluded.session_id, status = excluded.status, source = excluded.source,
          recorded_by = excluded.recorded_by, note = excluded.note, updated_at = now();
    v_count := v_count + 1;
  end loop;

  perform public.fn_write_log(p_actor, 'upload', 'attendance', 'attendance_session', v_session::text,
    jsonb_build_object('course', p_course, 'date', p_date, 'period', v_period,
                       'count', v_count, 'source', v_source));
  return jsonb_build_object('ok', true, 'count', v_count, 'session_id', v_session);
end;
$$;

create or replace function public.fn_leave_decide(
  p_actor uuid, p_leave_id uuid, p_approve boolean, p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_l public.leave_requests; v_role public.app_role; v_head uuid; v_counselor uuid;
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

    -- 联动出勤：请假区间内该生记录统一记为"准假"
    update public.attendance_records
       set status = 'excused', recorded_by = p_actor, updated_at = now()
     where student_id = v_l.student_id
       and class_id = v_l.class_id
       and attend_date between v_l.start_date and v_l.end_date;
  else
    update public.leave_requests
       set status = 'rejected', approver_id = p_actor, decided_at = now(), decision_note = p_note
     where id = p_leave_id;
  end if;

  perform public.fn_write_log(p_actor, case when p_approve then 'approve' else 'reject' end,
    'leave', 'leave_request', p_leave_id::text, jsonb_build_object('note', p_note));
  perform public.fn_notify(v_l.student_id,
    case when p_approve then '请假申请已通过' else '请假申请被驳回' end,
    coalesce(p_note, ''), 'leave_decision', 'leave_requests', p_leave_id::text);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.fn_upload_grant(
  p_actor uuid, p_student uuid, p_class uuid, p_grant boolean
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.fn_assert_actor(p_actor, array['admin']);
  if not exists (select 1 from public.profiles where id = p_student and role = 'student' and class_id = p_class) then
    raise exception '该学生不属于目标班级';
  end if;

  if p_grant then
    insert into public.upload_grants (student_id, class_id, granted_by, is_active, granted_at, revoked_at, revoked_by)
    values (p_student, p_class, p_actor, true, now(), null, null)
    on conflict (student_id, class_id) do update
      set is_active = true, granted_by = p_actor, granted_at = now(), revoked_at = null, revoked_by = null;
  else
    update public.upload_grants
       set is_active = false, revoked_by = p_actor, revoked_at = now()
     where student_id = p_student and class_id = p_class;
  end if;

  perform public.fn_write_log(p_actor, case when p_grant then 'grant' else 'revoke' end,
    'attendance', 'upload_grant', p_student::text, jsonb_build_object('class_id', p_class));
  return jsonb_build_object('ok', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- 9. 定时扫描：任务、借出逾期、报修 SLA
-- -----------------------------------------------------------------------------

create or replace function public.fn_scan_task_reminders()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_hours int; v_due int; v_over int;
begin
  select task_reminder_hours into v_hours from public.site_config where id = 1;
  v_hours := coalesce(v_hours, 24);

  insert into public.notifications (user_id, title, body, category, ref_table, ref_id)
  select t.assignee_id, '任务即将截止：' || t.title,
         '截止时间 ' || to_char(t.due_at at time zone 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI'),
         'task_due', 'teaching_tasks', t.id::text
  from public.teaching_tasks t
  where t.status <> 'completed' and t.status <> 'cancelled'
    and t.due_at between now() and now() + make_interval(hours => v_hours)
  on conflict (user_id, category, ref_id) do nothing;

  insert into public.notifications (user_id, title, body, category, ref_table, ref_id)
  select t.assignee_id, '任务已逾期：' || t.title,
         '截止时间 ' || to_char(t.due_at at time zone 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI'),
         'task_overdue', 'teaching_tasks', t.id::text
  from public.teaching_tasks t
  where t.status <> 'completed' and t.status <> 'cancelled' and t.due_at < now()
  on conflict (user_id, category, ref_id) do nothing;

  select count(*) into v_due from public.notifications where category = 'task_due'
    and created_at > now() - interval '10 minutes';
  select count(*) into v_over from public.notifications where category = 'task_overdue'
    and created_at > now() - interval '10 minutes';
  return jsonb_build_object('due', v_due, 'overdue', v_over);
end;
$$;

create or replace function public.fn_scan_loan_overdue()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_count int := 0; v record;
begin
  for v in select * from public.asset_loans where status = 'approved' and due_at < now()
  loop
    update public.asset_loans set status = 'overdue' where id = v.id;
    perform public.fn_notify(v.applicant_id, '借出已逾期', '借出单 ' || v.loan_no || ' 已超过预计归还时间',
      'loan_overdue', 'asset_loans', v.id::text);
    v_count := v_count + 1;
  end loop;
  return jsonb_build_object('overdue', v_count);
end;
$$;

create or replace function public.fn_scan_repair_sla()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_count int := 0; v record;
begin
  for v in select * from public.asset_repairs
           where status not in ('closed', 'rejected') and sla_due_at < now()
  loop
    if v.assignee_id is not null then
      perform public.fn_notify(v.assignee_id, '报修 SLA 超时：' || v.item_name,
        '工单 ' || v.repair_no || ' 已超时，请立即处理', 'repair_sla', 'asset_repairs', v.id::text);
    end if;
    -- 升级对象：管理员（按用户维度去重）
    insert into public.notifications (user_id, title, body, category, ref_table, ref_id)
    select p.id, '报修 SLA 超时升级：' || v.item_name,
           '工单 ' || v.repair_no || ' 已超时', 'repair_sla', 'asset_repairs', v.id::text
    from public.profiles p
    where p.role = 'admin' and p.is_active
    on conflict (user_id, category, ref_id) do nothing;
    v_count := v_count + 1;
  end loop;
  return jsonb_build_object('sla_breached', v_count);
end;
$$;

-- -----------------------------------------------------------------------------
-- 10. 直接写入的轻量审计与删除保护
-- -----------------------------------------------------------------------------

create or replace function public.fn_class_delete_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.schedules where class_id = old.id)
     or exists (select 1 from public.attendance_records where class_id = old.id)
     or exists (select 1 from public.upload_grants where class_id = old.id)
     or exists (select 1 from public.teaching_tasks where class_id = old.id) then
    raise exception '班级存在课表/出勤/上传权限/任务关联，禁止物理删除，请改用软删除';
  end if;
  return old;
end;
$$;

drop trigger if exists trg_class_delete_guard on public.classes;
create trigger trg_class_delete_guard
before delete on public.classes
for each row execute function public.fn_class_delete_guard();

create or replace function public.fn_repair_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.fn_write_log(new.reporter_id, 'submit', 'repair', 'asset_repair', new.id::text,
    jsonb_build_object('repair_no', new.repair_no, 'urgency', new.urgency, 'room_id', new.room_id));
  return new;
end;
$$;

drop trigger if exists trg_repair_after_insert on public.asset_repairs;
create trigger trg_repair_after_insert
after insert on public.asset_repairs
for each row execute function public.fn_repair_after_insert();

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

drop trigger if exists trg_leave_after_insert on public.leave_requests;
create trigger trg_leave_after_insert
after insert on public.leave_requests
for each row execute function public.fn_leave_after_insert();

-- -----------------------------------------------------------------------------
-- 11. 日志归档（保留 6 个月，归档表保留全量）
-- -----------------------------------------------------------------------------

create or replace function public.fn_archive_logs(p_months int default 6)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_cutoff timestamptz; v_op int; v_ex int;
begin
  v_cutoff := now() - make_interval(months => greatest(p_months, 1));

  with moved as (
    delete from public.operation_log where created_at < v_cutoff returning *
  )
  insert into public.operation_log_archive
  select id, actor_id, actor_name, action, module, entity, entity_id, detail, ip, created_at, now()
  from moved;
  get diagnostics v_op = row_count;

  with moved as (
    delete from public.export_log where created_at < v_cutoff returning *
  )
  insert into public.export_log_archive
  select id, actor_id, actor_name, module, filters, row_count, file_name, file_path, created_at, now()
  from moved;
  get diagnostics v_ex = row_count;

  return jsonb_build_object('cutoff', v_cutoff, 'operation_log', v_op, 'export_log', v_ex);
end;
$$;

-- -----------------------------------------------------------------------------
-- 11. 权限收敛：函数默认对 PUBLIC 开放，必须显式收回
-- -----------------------------------------------------------------------------

revoke all on function public.fn_write_log(uuid, text, text, text, text, jsonb) from public;
revoke all on function public.fn_notify(uuid, text, text, text, text, text) from public;
revoke all on function public.fn_assert_actor(uuid, text[]) from public;
revoke all on function public.fn_loan_decide(uuid, uuid, boolean, text) from public;
revoke all on function public.fn_loan_step_add(uuid, uuid, uuid, text) from public;
revoke all on function public.fn_loan_step_assign(uuid, uuid, uuid) from public;
revoke all on function public.fn_loan_step_remove(uuid, uuid) from public;
revoke all on function public.fn_loan_step_decide(uuid, uuid, boolean, text) from public;
revoke all on function public.fn_repair_transition(uuid, uuid, text, jsonb) from public;
revoke all on function public.fn_repair_link(uuid, uuid, uuid) from public;
revoke all on function public.fn_room_merge(uuid, uuid, uuid) from public;
revoke all on function public.fn_room_delete(uuid, uuid) from public;
revoke all on function public.fn_room_transfer_submit(uuid, uuid, uuid, text, jsonb) from public;
revoke all on function public.fn_room_transfer_decide(uuid, uuid, boolean, text) from public;
revoke all on function public.fn_schedule_import(uuid, uuid, text, jsonb) from public;
revoke all on function public.fn_schedule_conflict_review(uuid, uuid, boolean, text) from public;
revoke all on function public.fn_schedule_change_review(uuid, uuid, boolean, text) from public;
revoke all on function public.fn_leave_decide(uuid, uuid, boolean, text) from public;
revoke all on function public.fn_upload_grant(uuid, uuid, uuid, boolean) from public;
revoke all on function public.fn_scan_task_reminders() from public;
revoke all on function public.fn_scan_loan_overdue() from public;
revoke all on function public.fn_scan_repair_sla() from public;
revoke all on function public.fn_archive_logs(int) from public;

grant execute on function public.fn_write_log(uuid, text, text, text, text, jsonb) to service_role;
grant execute on function public.fn_notify(uuid, text, text, text, text, text) to service_role;
grant execute on function public.fn_loan_decide(uuid, uuid, boolean, text) to service_role;
grant execute on function public.fn_loan_step_add(uuid, uuid, uuid, text) to service_role;
grant execute on function public.fn_loan_step_assign(uuid, uuid, uuid) to service_role;
grant execute on function public.fn_loan_step_remove(uuid, uuid) to service_role;
grant execute on function public.fn_loan_step_decide(uuid, uuid, boolean, text) to service_role;
grant execute on function public.fn_repair_transition(uuid, uuid, text, jsonb) to service_role;
grant execute on function public.fn_repair_link(uuid, uuid, uuid) to service_role;
grant execute on function public.fn_room_merge(uuid, uuid, uuid) to service_role;
grant execute on function public.fn_room_delete(uuid, uuid) to service_role;
grant execute on function public.fn_room_transfer_submit(uuid, uuid, uuid, text, jsonb) to service_role;
grant execute on function public.fn_room_transfer_decide(uuid, uuid, boolean, text) to service_role;
grant execute on function public.fn_schedule_import(uuid, uuid, text, jsonb) to service_role;
grant execute on function public.fn_schedule_conflict_review(uuid, uuid, boolean, text) to service_role;
grant execute on function public.fn_schedule_change_review(uuid, uuid, boolean, text) to service_role;
grant execute on function public.fn_leave_decide(uuid, uuid, boolean, text) to service_role;
grant execute on function public.fn_upload_grant(uuid, uuid, uuid, boolean) to service_role;
grant execute on function public.fn_scan_task_reminders() to service_role;
grant execute on function public.fn_scan_loan_overdue() to service_role;
grant execute on function public.fn_scan_repair_sla() to service_role;
grant execute on function public.fn_archive_logs(int) to service_role;

-- 自助操作：允许登录用户调用，函数内部校验 auth.uid() = p_actor
revoke all on function public.fn_loan_submit(uuid, uuid, timestamptz, timestamptz, text, jsonb, text, text, boolean) from public, authenticated;
grant execute on function public.fn_loan_submit(uuid, uuid, timestamptz, timestamptz, text, jsonb, text, text, boolean) to service_role;
grant execute on function public.fn_loan_return(uuid, uuid) to authenticated;
grant execute on function public.fn_attendance_upsert(uuid, uuid, uuid, text, date, jsonb, text, boolean) to authenticated;

-- RLS 辅助函数
grant execute on function public.current_role() to authenticated, anon;
grant execute on function public.is_active_user() to authenticated, anon;
grant execute on function public.is_admin() to authenticated, anon;
grant execute on function public.is_academic() to authenticated, anon;
grant execute on function public.my_class_ids() to authenticated;
grant execute on function public.can_view_class(uuid) to authenticated;
grant execute on function public.fn_is_frozen(uuid, uuid, uuid) to authenticated, service_role;

commit;
