# 数据库设计与 RLS 策略

> 配套文件：`sql/001_schema.sql`、`002_functions.sql`、`003_rls.sql`、`004_views.sql`、`005_seed.sql`、`006_storage.sql`、`007_grants.sql`、`008_fix_attendance_jsonb.sql`、`009_fix_leave_notify_null.sql`、`010_role_permissions.sql`、`011_counselor_role.sql`。  
> 本文说明设计意图与约束，字段级定义以 SQL 为准。

## 1. 设计原则

1. **单一事实源**：资产总量在 `assets`，房间分布量在 `room_assets`，任何展示都从这两张表推导，不冗余"合计"字段（`total_price` 除外，它是生成列）。
2. **状态机显式化**：借出、报修、调窜课都用 `status` + 事件表/审批表记录，禁止前端任意改状态。
3. **敏感写服务端化**：审批、授权、导入、任务分配、标题修改只走 Edge Functions；数据库 RLS 不提供对应写策略，服务密钥绕过 RLS 但函数内校验 `p_actor`。
4. **读权限数据范围化**：每个业务表都能回答"全校 / 班级 / 本人"三种可见性。
5. **一切可审计**：关键表带 `created_by`/`recorded_by`/`actor_id`，聚合统计以日志表为事实源。
6. **时区固定**：存储 `timestamptz`，周/月聚合统一 `at time zone 'Asia/Shanghai'`，周起始为周一。

## 2. 实体关系概览

```mermaid
erDiagram
  CLASSES ||--o{ PROFILES : "学生归属"
  CLASSES ||--o{ TEACHER_CLASSES : "教学归属"
  PROFILES ||--o{ TEACHER_CLASSES : "教师"
  SEMESTERS ||--o{ SCHEDULES : "学期隔离"
  CLASSES ||--o{ SCHEDULES : "班级课表"
  PROFILES ||--o{ SCHEDULES : "教师课表"
  SCHEDULES ||--o{ SCHEDULE_CHANGES : "调窜课"
  SCHEDULE_CHANGES ||--o{ SCHEDULE_FREEZES : "冻结"
  SCHEDULE_CHANGES ||--o{ SCHEDULE_OVERRIDES : "一次性生效"
  CLASSES ||--o{ ATTENDANCE_RECORDS : "出勤"
  PROFILES ||--o{ ATTENDANCE_RECORDS : "学生"
  CLASSES ||--o{ LEAVE_REQUESTS : "请假"
  CLASSES ||--o{ UPLOAD_GRANTS : "白名单"
  ROOMS ||--o{ ROOM_ASSETS : "分布"
  ASSETS ||--o{ ROOM_ASSETS : "分布"
  ROOMS ||--o{ ASSET_LOANS : "借出房间"
  ASSET_LOANS ||--o{ ASSET_LOAN_ITEMS : "明细"
  ASSETS ||--o{ ASSET_LOAN_ITEMS : "资产"
  ROOMS ||--o{ ASSET_REPAIRS : "报修房间"
  ASSETS ||--o{ ASSET_REPAIRS : "关联资产"
  ASSET_REPAIRS ||--o{ REPAIR_EVENTS : "处理记录"
  ROOMS ||--o{ ROOM_TRANSFERS : "调拨"
  ROOM_TRANSFERS ||--o{ ROOM_TRANSFER_ITEMS : "明细"
  PROFILES ||--o{ TEACHING_TASKS : "教师任务"
  PROFILES ||--o{ NOTIFICATIONS : "站内信"
```

## 3. 表清单

### 3.1 组织、账号与系统

| 表 | 作用 | 关键字段 / 约束 |
|---|---|---|
| `classes` | 班级主数据 | `name` 活跃态唯一；`deleted_at` 软删除；`head_teacher_id` 班主任 |
| `profiles` | 业务身份（与 `auth.users` 1:1） | `login_no` 唯一；`role`；`data_scope` 由触发器派生；`must_change_password` |
| `teacher_classes` | 教师-班级归属 | 复合主键；课表导入自动维护，用于数据范围 |
| `semesters` | 学期 | `name` 唯一；仅一个 `is_current=true`（部分唯一索引） |
| `site_config` | 站点配置（单行） | 标题、副标题、Logo、主题色、报修 SLA、任务提醒小时 |
| `operation_log` | 操作日志 | `actor_id`、`action`、`module`、`entity`、`detail jsonb` |
| `operation_log_archive` | 6 个月前日志归档 | 同结构 + `archived_at` |
| `export_log` / `export_log_archive` | 导出日志 | `module`、`filters`、`row_count`、`file_name` |
| `notifications` | 站内信 | `(user_id, category, ref_id)` 唯一去重；`channel` 预留多渠道 |
| `name_change_history` | 改名留痕 | 班级/房间/资产通用 |

### 3.2 资产与房间

| 表 | 作用 | 关键约束 |
|---|---|---|
| `rooms` | 房间主数据 | `code` 活跃态唯一；`merged_into` 记录合并去向；软删除 |
| `assets` | 台账 | `total_price` 生成列 = `round(unit_price*quantity,2)`；`code` 非空时唯一；`quantity ≥ 已分布合计` |
| `room_assets` | 房间分布 | `(room_id, asset_id)` 唯一；`qty ≥ 0`；`reserved_qty ≤ qty`；Σqty ≤ asset.quantity |
| `asset_loans` | 借出单 | 状态 pending/approved/rejected/returned/cancelled/overdue；`due_at > borrow_at` |
| `asset_loan_items` | 借出明细 | `(loan_id, asset_id)` 唯一；`qty > 0` |
| `asset_repairs` | 报修单 | `asset_id` 可空；状态机；`sla_due_at`；满意度 1–5 |
| `repair_events` | 报修处理轨迹 | 每次流转记录 from/to/action/actor/note |
| `room_transfers` | 房间调拨 | from ≠ to；状态 pending/approved/rejected |
| `room_transfer_items` | 调拨明细 | `(transfer_id, asset_id)` 唯一 |

### 3.3 教学

| 表 | 作用 | 关键约束 |
|---|---|---|
| `schedules` | 学期课表模板 | 学期+班级+教师+星期+时间+周次；`override_approved` 标记冲突放行 |
| `schedule_import_batches` | 导入批次 | 总数/成功/冲突/报告路径 |
| `schedule_conflicts` | 冲突队列 | `detail` 保存原始行与冲突明细；状态 pending/approved/rejected/blocked |
| `schedule_changes` | 调窜课申请 | 原/目标日期与时间；两级审批字段；状态 pending_academic/pending_admin/approved/rejected |
| `schedule_freezes` | 冻结 | 粒度 = 学期 + 班级或教师；`change_id` 关联申请 |
| `schedule_overrides` | 一次性调课结果 | 指定日期的实际安排；不修改模板 |
| `attendance_records` | 出勤 | `(class_id, course_name, attend_date, student_id)` 唯一；状态五选一 |
| `leave_requests` | 请假 | 起止日期、1-10 节起止节次；审批状态；通过按日期与节次联动出勤 |
| `upload_grants` | 出勤上传白名单 | `(student_id, class_id)` 唯一；`is_active` |

### 3.4 任务与统计

| 表 / 视图 | 作用 |
|---|---|
| `teaching_tasks` | 教师任务；状态 pending/in_progress/completed/cancelled；逾期由时间推导 |
| `task_import_batches` | 批量分配批次与报告 |
| `v_members` | 人员目录（仅姓名/角色/班级），用于课表显示 |
| `v_asset_ledger` | 台账 + 已分布/未分布/低库存 |
| `v_room_summary` | 房间汇总（种类、数量、金额、预占） |
| `v_room_asset_detail` | 房间内明细（导出"明细页"） |
| `v_loan_available` | 借出实时可用量 |
| `v_attendance_stats` / `v_attendance_class_stats` | 出勤率、请假率 |
| `v_task_effective` | 任务有效状态（含逾期） |
| `v_export_stats_weekly` / `monthly` | 导出按周/月聚合 |
| `v_operation_stats_weekly` / `monthly` | 业务操作按周/月聚合 |
| `v_export_module_distribution` | 导出模块分布 |

## 4. 关键约束的实现位置

| 约束 | 实现 |
|---|---|
| Σ `room_assets.qty` ≤ `assets.quantity` | `fn_check_room_asset_sum` 触发器（增删改分布时校验） |
| 下调资产总量不能低于已分布 | `fn_check_asset_quantity` 触发器 |
| 借出并发不能超借 | `fn_loan_submit` 对 `(room_id, asset_id)` 行 `FOR UPDATE`，按 `asset_id` 排序防死锁 |
| 审批通过才扣减 | `fn_loan_decide` 单事务内同时改 `qty` 与 `reserved_qty` |
| 房间有资产禁止删除 | `fn_room_delete` + `room_assets` 的 `ON DELETE RESTRICT` |
| 班级有关联禁止物理删除 | `fn_class_delete_guard` 触发器 |
| 冻结期禁止改课表 | `fn_schedule_freeze_guard` 触发器（导入/特批都受控） |
| 调窜课两级审批 | `fn_schedule_change_review` 按状态推进，终审仅 admin |
| 请假联动出勤 | `fn_leave_decide` 通过后仅把日期与 1-2/3-4/5-6/7-8/9-10 命中节次的出勤改为 `excused` |
| 出勤上传权限 | `fn_attendance_upsert` 校验教师授课关系或白名单 |
| 角色不能被前端篡改 | `fn_guard_profile` 触发器 + 无 profiles 角色写策略 |

## 5. RLS 总体设计

### 5.1 三个辅助函数

| 函数 | 返回值 | 用途 |
|---|---|---|
| `current_role()` | app_role | 当前用户角色；无 profile 时按 student 处理 |
| `is_active_user()` | boolean | 停用账号一律拒绝 |
| `my_class_ids()` | setof uuid | 教师授课班级 ∪ 学生本班 |

> 全部 `STABLE SECURITY DEFINER` 且固定 `search_path`。只返回"自己的"范围，不泄露他人数据。

### 5.2 策略矩阵（读）

| 表 | 管理员 | 教务 | 教师 | 学生 |
|---|---|---|---|---|
| profiles | 全部 | 全部 | 本班学生 + 自己 | 自己 |
| classes | 全部 | 全部 | 授课班级 | 本班 |
| semesters | 全部 | 全部 | 全部 | 全部 |
| rooms | 全部 | 全部 | 全部 | 全部 |
| assets / room_assets | 全部 | 全部 | 全部（只读） | 无 |
| asset_loans | 全部 | 无 | 本人 | 本人 |
| asset_repairs | 全部 | 全部 | 本人提交/被派单 | 本人提交 |
| schedules | 全部 | 全部 | 本人授课 | 本班 |
| attendance_records | 全部 | 全部 | 授课班级 | 本人 |
| leave_requests | 全部 | 全部 | 本班 | 本人 |
| upload_grants | 全部 | 全部 | 本班 | 本人 |
| teaching_tasks | 全部 | 全部 | 本人 | 无 |
| operation_log / export_log | 全部 | 本人 | 本人 | 本人 |

### 5.3 写策略（关键）

| 操作 | 前端能否直接写 | 实际通道 |
|---|---|---|
| 改角色/班级/启停/重置密码 | 否 | Edge `admin-users`（service_role） |
| 改站点标题/Logo | 否 | Edge `site-config` |
| 批量导入师生/资产/课表/任务 | 否 | 对应 Edge Function |
| 借出提交/归还 | 是（RPC） | `fn_loan_submit` / `fn_loan_return`，校验 `auth.uid = p_actor` |
| 借出审批 | 否 | Edge `asset-loan-decide` → `fn_loan_decide` |
| 报修提交 | 是（insert） | RLS 限定 `reporter_id = auth.uid()`；触发器写日志 |
| 报修流转 | 否 | Edge `asset-repair-action` → `fn_repair_transition` |
| 房间增改 | 是（admin） | 改名有历史触发器；删除/合并走函数 |
| 课表导入/冲突特批 | 否 | Edge → `fn_schedule_import` / `fn_schedule_conflict_review` |
| 调窜课提交 | 是（teacher） | RLS 限定本人且初始状态；触发器建冻结 |
| 调窜课审批 | 否 | Edge `schedule-change-review` |
| 出勤上传 | 是（RPC） | `fn_attendance_upsert` |
| 请假提交 | 是（student） | RLS 限定本人 |
| 请假审批 | 否 | Edge `leave-review` |
| 上传授权/回收 | 否 | Edge `upload-grant` |
| 任务分配/完成 | 否 | Edge `task-assign` / `task-update` |

### 5.4 视图与 RLS

所有业务视图设置 `security_invoker = true`，因此底层表的 RLS 继续生效。唯一例外是 `v_members`：它是"目录视图"，只暴露 `id/full_name/role/class_id`，用于课表等处显示教师与学生姓名，不暴露手机号与邮箱。

### 5.5 常见 RLS 陷阱与规避

1. **SECURITY DEFINER 函数会绕过 RLS**：只把"校验后"的写函数授予 `authenticated`；管理函数只授予 `service_role`。
2. **函数默认对 PUBLIC 开放**：SQL 末尾 `REVOKE ALL ... FROM PUBLIC` 后再按需 `GRANT`，否则匿名可调用。
3. **视图默认绕过 RLS**：必须 `security_invoker=true`；否则教师能看到全校出勤。
4. **JWT 中的 role 不可信**：不从 `auth.jwt()` 读业务角色，统一查 `profiles`。
5. **service_role 没有 `auth.uid()`**：Edge 必须显式传 `p_actor` 并校验其与 JWT 用户一致；只靠 `auth.uid()` 会导致统计失真。
6. **RLS 不做列级保护**：`profiles` 的敏感字段靠触发器 + 不暴露目录视图控制；不要给前端开放整表 `select *` 到公开页面。

## 6. 函数与触发器清单

| 函数 | 调用方 | 说明 |
|---|---|---|
| `fn_loan_submit` | authenticated RPC | 提交借出、预占、日志 |
| `fn_loan_decide` | service_role | 审批扣减/释放 |
| `fn_loan_return` | authenticated RPC | 整借整还 |
| `fn_repair_transition` | service_role | 报修状态机、事件、通知 |
| `fn_repair_link` | service_role | 补录关联资产 |
| `fn_room_merge` / `fn_room_delete` | service_role | 合并/软删除 |
| `fn_room_transfer_submit` / `decide` | service_role | 调拨与审批 |
| `fn_schedule_import` | service_role | 导入 + 冲突入队 + 批次报告 |
| `fn_schedule_conflict_review` | service_role | 冲突放行/驳回（冻结期拒绝） |
| `fn_schedule_change_review` | service_role | 两级审批 + override + 解冻 |
| `fn_attendance_upsert` | authenticated RPC | 出勤上传（教师/白名单） |
| `fn_leave_decide` | service_role | 请假审批 + 按日期与节次联动准假 |
| `fn_leave_teacher_visible` | authenticated | 按教师课表判断请假日期与节次是否重叠 |
| `fn_upload_grant` | service_role | 授予/回收上传权限 |
| `fn_scan_task_reminders` | service_role / cron | 临期与逾期提醒 |
| `fn_scan_loan_overdue` | service_role / cron | 借出逾期 |
| `fn_scan_repair_sla` | service_role / cron | SLA 超时与升级 |
| `fn_archive_logs` | service_role / cron | 6 个月日志归档 |
| `fn_write_log` / `fn_notify` | 内部 / service_role | 统一日志与通知 |

触发器：`updated_at` 自动维护、profile 提权守卫、数据范围派生、改名留痕、库存合计校验、资产总量校验、报修编号/SLA、课表冻结守卫、调窜课建冻结、班级删除保护、报修/请假提交审计。

## 7. 索引与性能

- 高频过滤：`attendance_records(student_id, attend_date)`、`(class_id, attend_date)`；`schedules(semester_id, weekday, start_time)`；`asset_loans(status, due_at)`；`asset_repairs(status, created_at)`。
- 日志按 `created_at desc`、`actor_id`、`module` 建索引，归档时按时间范围删除。
- 千人规模不必上分区表；日志增长到千万级前用归档表控制。
- 统计视图按需查询，不建物化视图；若报表变慢，再对 `v_export_stats_weekly` 做物化 + 每日刷新。

## 8. 迁移与本地验证

```bash
# 在 Supabase SQL Editor 或 psql 中按顺序执行
psql "$DATABASE_URL" -f sql/001_schema.sql
psql "$DATABASE_URL" -f sql/002_functions.sql
psql "$DATABASE_URL" -f sql/003_rls.sql
psql "$DATABASE_URL" -f sql/004_views.sql
psql "$DATABASE_URL" -f sql/005_seed.sql
psql "$DATABASE_URL" -f sql/006_storage.sql
psql "$DATABASE_URL" -f sql/007_grants.sql
psql "$DATABASE_URL" -f sql/008_fix_attendance_jsonb.sql
psql "$DATABASE_URL" -f sql/009_fix_leave_notify_null.sql
psql "$DATABASE_URL" -f sql/010_role_permissions.sql
psql "$DATABASE_URL" -f sql/011_counselor_role.sql
```

验证建议：

1. 用 `anon` key 查询 `profiles`，应返回空（未登录）。
2. 用教师 JWT 查询 `attendance_records`，只能看到授课班级。
3. 用学生 JWT 调 `fn_attendance_upsert` 上传非本班，应报"无权"。
4. 用管理员 JWT 直接 `update site_config`，应被 RLS 拒绝（无 UPDATE 策略）。
5. 两并发调用 `fn_loan_submit` 抢同一库存，后到者应收到"可用数量不足"。
