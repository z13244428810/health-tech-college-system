-- =============================================================================
-- 健康科技学院综合管理系统 · 004 统计与展示视图
-- 注意：业务视图全部 security_invoker=true，底层表 RLS 继续生效；
--       v_members 是唯一的"目录视图"，只暴露姓名/角色，用于课表等处显示人名。
-- =============================================================================

begin;

-- 目录视图：只暴露 id / 姓名 / 角色 / 班级，避免前端为了显示教师姓名而拿到手机号
create or replace view public.v_members as
select p.id, p.full_name, p.role, p.class_id, p.is_active
from public.profiles p
where p.is_active;

comment on view public.v_members is '人员目录（仅姓名/角色/班级），绕过 profiles 行级策略但最小化字段';
grant select on public.v_members to authenticated;

-- 资产台账（含已分布、未分布、低库存标记）
create or replace view public.v_asset_ledger as
select
  a.id, a.code, a.name, a.category, a.spec,
  a.unit_price, a.quantity, a.total_price,
  coalesce(sum(ra.qty), 0)::int as distributed_qty,
  (a.quantity - coalesce(sum(ra.qty), 0))::int as undistributed_qty,
  a.low_stock_threshold,
  (a.quantity <= a.low_stock_threshold) as low_stock,
  a.room_id, r.name as room_name,
  a.owner_id, m.full_name as owner_name,
  a.purchase_date, a.expiry_date, a.status, a.note
from public.assets a
left join public.room_assets ra on ra.asset_id = a.id
left join public.rooms r on r.id = a.room_id
left join public.v_members m on m.id = a.owner_id
group by a.id, r.name, m.full_name;

alter view public.v_asset_ledger set (security_invoker = true);
grant select on public.v_asset_ledger to authenticated;

-- 房间汇总：物品种类、合计数量、合计金额
create or replace view public.v_room_summary as
select
  r.id, r.code, r.name, r.building, r.floor, r.room_type, r.note, r.is_active,
  r.owner_id, m.full_name as owner_name,
  count(distinct ra.asset_id)::int as asset_kinds,
  coalesce(sum(ra.qty), 0)::int as total_qty,
  coalesce(sum(ra.qty * a.unit_price), 0)::numeric(14,2) as total_value,
  coalesce(sum(ra.reserved_qty), 0)::int as reserved_qty
from public.rooms r
left join public.room_assets ra on ra.room_id = r.id
left join public.assets a on a.id = ra.asset_id
left join public.v_members m on m.id = r.owner_id
where r.deleted_at is null
group by r.id, m.full_name;

alter view public.v_room_summary set (security_invoker = true);
grant select on public.v_room_summary to authenticated;

-- 房间内资产明细（演示/导出的"明细页"）
create or replace view public.v_room_asset_detail as
select
  ra.room_id, r.code as room_code, r.name as room_name,
  ra.asset_id, a.code as asset_code, a.name as asset_name, a.category,
  ra.qty, ra.reserved_qty, (ra.qty - ra.reserved_qty) as available_qty,
  a.unit_price, round(ra.qty * a.unit_price, 2) as subtotal,
  m.full_name as owner_name
from public.room_assets ra
join public.rooms r on r.id = ra.room_id
join public.assets a on a.id = ra.asset_id
left join public.v_members m on m.id = a.owner_id;

alter view public.v_room_asset_detail set (security_invoker = true);
grant select on public.v_room_asset_detail to authenticated;

-- 借出可用量（提交前的实时口径）
create or replace view public.v_loan_available as
select
  ra.id, ra.room_id, r.name as room_name,
  ra.asset_id, a.name as asset_name, a.code as asset_code,
  ra.qty, ra.reserved_qty, (ra.qty - ra.reserved_qty) as available_qty
from public.room_assets ra
join public.rooms r on r.id = ra.room_id
join public.assets a on a.id = ra.asset_id;

alter view public.v_loan_available set (security_invoker = true);
grant select on public.v_loan_available to authenticated;

-- 出勤统计（按学生 + 课程）
-- 出勤率 = (出勤 + 迟到 + 早退) / 应记录；请假率 = 准假 / 应记录
create or replace view public.v_attendance_stats as
select
  semester_id, class_id, course_name, student_id,
  count(*)::int as total_sessions,
  count(*) filter (where status = 'present')::int as present_count,
  count(*) filter (where status = 'late')::int as late_count,
  count(*) filter (where status = 'early_leave')::int as early_leave_count,
  count(*) filter (where status = 'absent')::int as absent_count,
  count(*) filter (where status = 'excused')::int as excused_count,
  round(
    (count(*) filter (where status in ('present','late','early_leave')))::numeric
    / nullif(count(*), 0), 4
  ) as attendance_rate,
  round(
    (count(*) filter (where status = 'excused'))::numeric
    / nullif(count(*), 0), 4
  ) as leave_rate
from public.attendance_records
group by semester_id, class_id, course_name, student_id;

alter view public.v_attendance_stats set (security_invoker = true);
grant select on public.v_attendance_stats to authenticated;

-- 班级/课程维度的出勤汇总
create or replace view public.v_attendance_class_stats as
select
  semester_id, class_id, course_name,
  count(*)::int as total_sessions,
  count(distinct student_id)::int as student_count,
  count(*) filter (where status = 'present')::int as present_count,
  count(*) filter (where status = 'excused')::int as excused_count,
  count(*) filter (where status = 'absent')::int as absent_count,
  round(
    (count(*) filter (where status in ('present','late','early_leave')))::numeric
    / nullif(count(*), 0), 4
  ) as attendance_rate,
  round(
    (count(*) filter (where status = 'excused'))::numeric
    / nullif(count(*), 0), 4
  ) as leave_rate
from public.attendance_records
group by semester_id, class_id, course_name;

alter view public.v_attendance_class_stats set (security_invoker = true);
grant select on public.v_attendance_class_stats to authenticated;

-- 每节课一条考勤场次：用于网页“近期考勤记录”
create or replace view public.v_attendance_sessions as
select
  s.id, s.semester_id, s.class_id, c.name as class_name,
  s.course_name, s.attend_date, s.period, s.start_time, s.end_time,
  s.source, s.recorded_by, p.full_name as recorded_by_name, s.note,
  count(r.id)::int as total_count,
  count(r.id) filter (where r.status = 'present')::int as present_count,
  count(r.id) filter (where r.status = 'late')::int as late_count,
  count(r.id) filter (where r.status = 'early_leave')::int as early_leave_count,
  count(r.id) filter (where r.status = 'absent')::int as absent_count,
  count(r.id) filter (where r.status = 'excused')::int as excused_count,
  round(
    (count(r.id) filter (where r.status in ('present','late','early_leave')))::numeric
    / nullif(count(r.id), 0), 4
  ) as attendance_rate,
  min(r.created_at) as first_recorded_at,
  max(r.updated_at) as updated_at
from public.attendance_sessions s
join public.classes c on c.id = s.class_id
left join public.profiles p on p.id = s.recorded_by
left join public.attendance_records r on r.session_id = s.id
group by s.id, s.semester_id, s.class_id, c.name, s.course_name, s.attend_date,
         s.period, s.start_time, s.end_time, s.source, s.recorded_by, p.full_name, s.note;

alter view public.v_attendance_sessions set (security_invoker = true);
grant select on public.v_attendance_sessions to authenticated;

-- 出勤明细 + 姓名/班级/节次：用于场次详情与全历史导出
create or replace view public.v_attendance_detail as
select
  r.id, r.semester_id, r.class_id, c.name as class_name,
  r.course_name, r.attend_date, coalesce(s.period, r.period, '全天') as period,
  r.session_id, r.student_id, st.login_no, st.full_name as student_name,
  r.status, r.source, r.recorded_by, rp.full_name as recorded_by_name,
  r.note, r.created_at, r.updated_at
from public.attendance_records r
join public.classes c on c.id = r.class_id
join public.profiles st on st.id = r.student_id
left join public.attendance_sessions s on s.id = r.session_id
left join public.profiles rp on rp.id = r.recorded_by;

alter view public.v_attendance_detail set (security_invoker = true);
grant select on public.v_attendance_detail to authenticated;

-- 报修 SLA 视图
create or replace view public.v_repair_sla as
select
  r.*,
  (r.status not in ('closed', 'rejected') and r.sla_due_at < now()) as sla_breached,
  case
    when r.status in ('closed', 'rejected') then null
    else round(extract(epoch from (r.sla_due_at - now())) / 3600, 1)
  end as hours_to_sla
from public.asset_repairs r;

alter view public.v_repair_sla set (security_invoker = true);
grant select on public.v_repair_sla to authenticated;

-- 任务有效状态（逾期由时间推导，不依赖人工改状态）
create or replace view public.v_task_effective as
select
  t.*,
  case
    when t.status in ('completed', 'cancelled') then t.status
    when t.due_at < now() then 'overdue'
    else t.status
  end as effective_status,
  round(extract(epoch from (t.due_at - now())) / 3600, 1) as hours_left
from public.teaching_tasks t;

alter view public.v_task_effective set (security_invoker = true);
grant select on public.v_task_effective to authenticated;

-- 导出统计（周起始为周一，Asia/Shanghai）
create or replace view public.v_export_stats_weekly as
select
  e.actor_id,
  max(e.actor_name) as actor_name,
  date_trunc('week', e.created_at at time zone 'Asia/Shanghai')::date as week_start,
  e.module,
  count(*)::int as export_count,
  coalesce(sum(e.row_count), 0)::int as total_rows
from public.export_log e
group by e.actor_id, date_trunc('week', e.created_at at time zone 'Asia/Shanghai')::date, e.module;

alter view public.v_export_stats_weekly set (security_invoker = true);
grant select on public.v_export_stats_weekly to authenticated;

create or replace view public.v_export_stats_monthly as
select
  e.actor_id,
  max(e.actor_name) as actor_name,
  date_trunc('month', e.created_at at time zone 'Asia/Shanghai')::date as month_start,
  count(*)::int as export_count,
  coalesce(sum(e.row_count), 0)::int as total_rows,
  count(distinct e.module)::int as module_count
from public.export_log e
group by e.actor_id, date_trunc('month', e.created_at at time zone 'Asia/Shanghai')::date;

alter view public.v_export_stats_monthly set (security_invoker = true);
grant select on public.v_export_stats_monthly to authenticated;

-- 业务操作统计
create or replace view public.v_operation_stats_weekly as
select
  o.actor_id,
  max(o.actor_name) as actor_name,
  date_trunc('week', o.created_at at time zone 'Asia/Shanghai')::date as week_start,
  o.module,
  o.action,
  count(*)::int as action_count
from public.operation_log o
group by o.actor_id,
         date_trunc('week', o.created_at at time zone 'Asia/Shanghai')::date,
         o.module, o.action;

alter view public.v_operation_stats_weekly set (security_invoker = true);
grant select on public.v_operation_stats_weekly to authenticated;

create or replace view public.v_operation_stats_monthly as
select
  o.actor_id,
  max(o.actor_name) as actor_name,
  date_trunc('month', o.created_at at time zone 'Asia/Shanghai')::date as month_start,
  o.module,
  count(*)::int as action_count
from public.operation_log o
group by o.actor_id, date_trunc('month', o.created_at at time zone 'Asia/Shanghai')::date, o.module;

alter view public.v_operation_stats_monthly set (security_invoker = true);
grant select on public.v_operation_stats_monthly to authenticated;

-- 导出模块分布（管理员看全局；普通用户因 RLS 只能看到自己的行）
create or replace view public.v_export_module_distribution as
select module, count(*)::int as export_count, coalesce(sum(row_count), 0)::int as total_rows
from public.export_log
group by module;

alter view public.v_export_module_distribution set (security_invoker = true);
grant select on public.v_export_module_distribution to authenticated;

commit;
