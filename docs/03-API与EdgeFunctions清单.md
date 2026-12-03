# API 与 Edge Functions 清单

## 1. 总体约定

- 前端：GitHub Pages 静态站，只持 `SUPABASE_ANON_KEY`。
- 读：Supabase PostgREST（`/rest/v1/...`），由 RLS 按角色与数据范围过滤。
- 写：低风险自助操作走 RPC（`fn_loan_submit` 等）；管理类敏感写走 Edge Functions。
- Edge Functions 运行在 Supabase，持有 `SUPABASE_SERVICE_ROLE_KEY`，只从环境变量读取。
- 所有 Edge 请求使用 `Authorization: Bearer <用户 JWT>`；请求体必须携带 `actor_uid`，服务端校验其等于 JWT 的 `sub`。
- 响应统一：`{ ok, data?, error?, request_id }`；HTTP 状态码表达大类，业务错误码在 `error.code`。

### 1.1 错误码

| code | HTTP | 含义 |
|---|---|---|
| `UNAUTHENTICATED` | 401 | 无/无效 JWT |
| `FORBIDDEN` | 403 | 角色或数据范围不足 |
| `VALIDATION_FAILED` | 400 | 字段缺失、格式错误、超行数 |
| `CONFLICT` | 409 | 课表冲突、重复编号、状态不允许 |
| `BUSINESS_RULE` | 422 | 库存不足、冻结期、关联未清 |
| `RATE_LIMITED` | 429 | 触发频控 |
| `INTERNAL` | 500 | 未预期错误（不返回堆栈给前端） |

### 1.2 通用请求头

```http
Authorization: Bearer <JWT>
Content-Type: application/json
X-Request-Id: <uuid>        # 可选，用于日志串联
```

### 1.3 通用请求体

```json
{
  "actor_uid": "9f0c...-uuid",
  "...": "业务字段"
}
```

服务端顺序：验证 JWT → 查 `profiles`（是否停用）→ 校验 `actor_uid` → 校验角色 → 执行 → 写 `operation_log` → 返回。

## 2. Edge Functions 清单

| # | 函数 | 允许角色 | 用途 | 关键入参 | 关键出参 |
|---|---|---|---|---|---|
| 1 | `admin-users` | admin | 创建/删除/停用/改角色/重置密码/批量导入师生/bootstrap 首个管理员 | `action`, `user`, `user_id`, `rows`, `bootstrap_secret` | 成功数、错误行、临时密码（仅创建时） |
| 2 | `import-assets` | admin | 资产台账导入 | `rows`, `file_name`, `mapping` | 批次统计、错误行、报告路径 |
| 3 | `schedule-import` | admin / academic | 课表导入、冲突检测、冲突入队 | `semester_id`, `file_name`, `rows` | `imported/conflict/errors`, `batch_id` |
| 4 | `schedule-conflict-review` | admin | 冲突放行/驳回（冻结期拒绝） | `conflict_id`, `decision`, `note` | 新状态 |
| 5 | `schedule-change-review` | academic / admin | 调窜课两级审批 | `change_id`, `decision`, `note` | 新状态、是否生成 override |
| 6 | `asset-loan-decide` | admin | 借出审批、驳回、整单归还 | `loan_id`, `decision`(approve/reject/return), `reason` | 新状态 |
| 7 | `asset-repair-action` | admin / academic / 负责人 / 报修人 | 受理、派单、转派、挂起、完成、确认、关闭、补录关联 | `repair_id`, `action`, `payload` | 新状态、事件 |
| 8 | `room-admin` | admin / teacher（仅调拨申请） | 房间合并/删除/调拨提交/调拨审批 | `action`, `from_room_id`, `to_room_id`, `items` | 结果 |
| 9 | `attendance-save` | teacher / 白名单学生 | 出勤上传（调用 `fn_attendance_upsert`） | `class_id`, `semester_id`, `course_name`, `date`, `records` | 写入条数 |
| 10 | `leave-review` | 班主任 / academic / admin | 请假审批，仅联动日期与节次内的准假 | `leave_id`, `decision`, `note` | 新状态 |
| 11 | `upload-grant` | admin | 授予/回收学生出勤上传权限 | `student_id`, `class_id`, `grant` | 结果 |
| 12 | `task-assign` | admin | 单条/批量分配教师任务 | `mode`, `tasks`, `file_name` | 成功数、错误行 |
| 13 | `task-update` | teacher（本人任务） | 回填任务状态与说明 | `task_id`, `status`, `note` | 新状态 |
| 14 | `export-job` | 所有登录用户 | 生成 csv/xlsx，写 Storage 与导出日志 | `module`, `filters`, `format` | 下载 URL 或 `job_id` |
| 15 | `site-config` | admin | 修改标题/副标题/Logo/SLA，留痕并清理旧 Logo | `title`, `subtitle`, `logo_path`, `sla` | 新配置 |
| 16 | `cron-maintenance` | 定时任务（`x-cron-secret`） | 临期/逾期/SLA 扫描、日志归档、冗余文件清理 | `job` | 扫描计数 |
| 17 | `asset-admin` | admin | 资产台账新增、删除 | `action`(create/delete), `asset`, `asset_id` | 资产摘要 / 删除结果 |
| 18 | `class-admin` | admin | 班级新增、编辑、删除 | `action`(create/update/delete), `class`, `class_id` | 班级摘要 / 删除结果 |

> 命名与目录一致：`supabase/functions/<name>/index.ts`。共享代码在 `supabase/functions/_shared/`。

## 3. 各函数行为说明

### 3.1 `admin-users`

```json
// 创建单个
{ "actor_uid": "...", "action": "create",
  "user": { "login_no": "T2026001", "full_name": "王老师", "role": "teacher", "class_id": null } }

// 批量导入（rows 由前端解析表格后上传，最多 500 行/批）
{ "actor_uid": "...", "action": "batch",
  "rows": [ { "login_no": "S2026001", "full_name": "张三", "role": "student", "class_id": "..." } ] }

// 首次部署：仅当系统没有 admin 时可用
{ "action": "bootstrap", "bootstrap_secret": "<BOOTSTRAP_SECRET>",
  "user": { "login_no": "A0001", "full_name": "系统管理员" } }
```

- 账号邮箱规则：`login_no + '@' + AUTH_EMAIL_DOMAIN`（默认 `health.local`）。
- 创建时生成 12 位临时密码，返回一次；`profiles.must_change_password=true`。
- 批量导入逐行处理，失败行返回 `row_no + error`；成功行写 `operation_log`，批次汇总写日志。
- 改角色/停用/重置密码均校验 `actor_uid`，并写前后值。

### 3.2 `import-assets`

- 入参 `rows`（对象数组）、`mapping`（表头→字段）、`file_name`。
- 校验：品名必填、单价/数量为非负数、资产编号重复、房间编号存在、类型长度。
- 同一资产编号在库内已存在时默认拒绝（可选 `mode=upsert` 更新数量）。
- 成功后写 `assets`、`room_assets`（若给了房间与分布数量）；`Σ分布 ≤ 总量` 由触发器兜底。
- 返回错误行，前端生成"错误行.csv"；批次报告上传 `imports/{uid}/report-*.csv`。
- 每次导入写 `operation_log`，不写 `export_log`。

### 3.3 `schedule-import`

- 前端用 SheetJS 解析 xlsx/csv → 字段映射 → 预览 → 提交 `rows`。
- 服务端调用 `fn_schedule_import`：逐行校验、冻结判断、冲突检测，冲突行进入 `schedule_conflicts`，非冲突行直接入库。
- 返回 `{batch_id,total,imported,conflict,errors[]}`；冲突由管理员在"冲突审核"页逐条处理。
- 单次最多 2000 行；超过建议拆学期/年级导入。

### 3.4 `schedule-conflict-review`

- `decision=approve|reject`；仅 admin。
- 放行前二次检查冻结；冻结中直接 `BUSINESS_RULE`，不写课表。
- 放行写 `schedules.override_approved=true`，日志记录冲突 ID 与审批人。

### 3.5 `schedule-change-review`

- 第一次调用：状态 `pending_academic → pending_admin`（教务或管理员）；驳回则 `rejected` 并解冻。
- 第二次调用：`pending_admin → approved/rejected`，仅 admin。
- 通过时写 `schedule_overrides`（一次性生效），释放冻结，通知教师。
- 冻结期从提交开始，直到终审/驳回；期间导入与特批都被数据库触发器拒绝。

### 3.6 `asset-loan-decide`

- 仅 admin；`decision=approve|reject` 调用 `fn_loan_decide`，`decision=return` 调用 `fn_loan_return`。
- 通过：`qty -= n`、`reserved_qty -= n`；驳回：只释放 `reserved_qty`；归还：整单回补 `room_assets.qty`，不联动 `assets.quantity`。
- 已审批/已归还的重复请求返回 `CONFLICT`，不重复扣减。

### 3.7 `asset-repair-action`

`action` 取值：`accept`、`reject`、`assign`、`transfer`、`hold`、`resume`、`start`、`complete`、`confirm`、`close`、`comment`、`link`。

```json
{ "actor_uid": "...", "repair_id": "...", "action": "assign",
  "payload": { "assignee_id": "...", "note": "请今日处理" } }
```

- `link` 额外传 `asset_id`，调用 `fn_repair_link`。
- `confirm` 必须带 `satisfaction`（1–5）。
- 每次流转写 `repair_events` 与 `operation_log`；派单/完成/关闭发站内信。
- 状态机不合法返回 `CONFLICT`。

### 3.8 `room-admin`

`action`：

| action | 角色 | 说明 |
|---|---|---|
| `create` | admin | 新增房间；编号在用唯一 |
| `update` | admin | 编辑房间资料；编号在用唯一 |
| `merge` | admin | 源房间资产并入目标房间，源房间软删除 |
| `delete` | admin | 有资产/预占时拒绝 |
| `transfer_submit` | admin / academic / teacher | 发起调拨，进入待审批 |
| `transfer_decide` | admin | 通过则移动数量 |

- 合并前检查源房间无预占；调拨数量不能侵占预占量。
- 全部写日志；房间改名由数据库触发器写 `name_change_history`。

### 3.9 `attendance-save`

```json
{ "actor_uid": "...", "class_id": "...", "semester_id": "...",
  "course_name": "基础护理学", "date": "2026-12-03",
  "records": [ { "student_id": "...", "status": "present" } ] }
```

- 服务端调用 `fn_attendance_upsert(..., p_service => true)`：校验教师授课关系或学生白名单；校验学生属于该班；课程名非空。
- 函数内部仍要求 `auth.uid() = p_actor`；仅无 JWT 的 service 调用可凭 `p_service` 放行，普通登录用户无法伪造操作人。
- 同一键覆盖更新；成功后写 `operation_log`（含条数与来源）。
- 前端必须把"班级"做成下拉、课程名做历史建议，但服务端仍做必填校验。

### 3.10 `leave-review`

- 审批人：班主任、教务、管理员。
- 通过后更新该生请假区间内出勤为 `excused`；返回受影响条数。
- 写日志并通知学生。

### 3.11 `upload-grant`

- 仅 admin；授予/回收 `upload_grants`，校验学生属于该班。
- 写日志；被授权学生可立即上传。

### 3.12 `task-assign`

```json
{ "actor_uid": "...", "mode": "batch", "file_name": "12月任务.xlsx",
  "tasks": [ { "title": "...", "assignee_login_no": "T2026001",
               "start_at": "2026-12-05T08:00:00+08:00",
               "due_at": "2026-12-12T18:00:00+08:00",
               "priority": "high", "class_id": "...", "course_name": "..." } ] }
```

- 单个/批量共用；批量按工号匹配教师，找不到则错误行。
- 写 `teaching_tasks`、批次统计与 `operation_log`；附件路径写入 `attachments`。
- 提醒由 `cron-maintenance` 扫描，不在分配时发送。

### 3.13 `task-update`

- 仅任务负责人；`status` 只允许 `in_progress|completed`（管理员可 `cancelled`）。
- 完成时写 `completed_at`、`completion_note`；不要求附件。
- 写日志。

### 3.14 `export-job`

请求：

```json
{ "actor_uid": "...", "module": "assets", "format": "xlsx",
  "filters": { "category": "教学模型", "room_id": "..." } }
```

支持的 `module`：`assets`、`rooms`、`attendance`、`tasks`、`loans`、`repairs`、`stats`、`operation_logs`、`export_logs`。

- 小数据（≤ 5000 行）同步生成，直接返回签名 URL（15 分钟有效）。
- 大数据创建 `export_jobs`，`EdgeRuntime.waitUntil` 后台生成，前端轮询 `export_jobs.status`；完成后返回 `file_path` 并生成新签名 URL。
- 每次导出写 `export_log`（条数、筛选、文件名、路径）；`stats` 模块导出同样写。
- 文件名：`模块_YYYYMMDD_HHmm_操作人.csv/xlsx`。
- 导出遵循调用者 RLS（教师只导出本人数据；管理员全量）。

### 3.15 `site-config`

```json
{ "actor_uid": "...", "title": "健康科技学院", "subtitle": "综合管理系统",
  "logo_path": "branding/logo-20261203.png", "repair_sla_normal_hours": 72 }
```

- 标题 2–40 字，副标题 ≤ 60 字；Logo 仅 png/jpeg/webp 且 ≤ 2MB。
- 更新后写 `operation_log`，`detail` 含 `before/after`。
- 替换 Logo 时删除旧对象（忽略删除失败但记录告警）。

### 3.16 `cron-maintenance`

- 通过 `x-cron-secret` 校验，不接受普通用户 JWT。
- `job=reminders`：任务临期/逾期、借出逾期、报修 SLA。
- `job=archive`：`fn_archive_logs(6)`。
- `job=cleanup`：删除 `imports` 桶中 90 天前且已生成报告的原始文件；保留结构化数据与报告。
- 建议 `pg_cron` 每 15 分钟跑 reminders，每月 1 日跑 archive/cleanup。

### 3.17 `asset-admin`

- `create`：校验品名、编号唯一、房间存在；写 `assets`，指定房间时同步写 `room_assets`；分布写入失败回滚资产。
- `delete`：存在借出记录（`asset_loan_items`）时拒绝；否则删除资产（`room_assets` 级联），写日志。

### 3.18 `class-admin`

- `create` / `update`：校验班级名称在用唯一，写入 `classes`，可指定班主任。
- `delete`：若仍有学生、课表、出勤、请假或教师授课关联则拒绝；否则软删除并写日志。

## 4. PostgREST 读接口（示例）

### 4.1 台账

```http
GET /rest/v1/v_asset_ledger?select=*&category=eq.教学模型&order=name.asc&limit=50&offset=0
apikey: <ANON_KEY>
Authorization: Bearer <JWT>
```

### 4.2 房间明细

```http
GET /rest/v1/v_room_asset_detail?room_id=eq.<uuid>&select=asset_name,qty,available_qty,subtotal
```

### 4.3 我的课表

```http
GET /rest/v1/schedules?semester_id=eq.<uuid>&select=id,course_name,weekday,start_time,end_time,room_text,teacher_id,class_id&order=weekday.asc,start_time.asc
```

姓名通过 `v_members` 二次查询（`?id=in.(...)`），避免前端持有敏感字段。

### 4.4 出勤统计

```http
GET /rest/v1/v_attendance_class_stats?semester_id=eq.<uuid>&class_id=eq.<uuid>&select=*
```

### 4.5 通知

```http
GET /rest/v1/notifications?select=*&order=created_at.desc&limit=20
```

`user_id` 过滤不是必须的，RLS 已限定本人。

### 4.6 借出提交（RPC）

```http
POST /rest/v1/rpc/fn_loan_submit
{ "p_actor": "<uid>", "p_room_id": "<uuid>", "p_borrow_at": "2026-12-04T09:00:00+08:00",
  "p_due_at": "2026-12-06T18:00:00+08:00", "p_purpose": "实训课使用",
  "p_items": [ { "asset_id": "<uuid>", "qty": 2 } ] }
```

### 4.7 出勤上传（RPC，供 Edge 内部或受控前端）

`POST /rest/v1/rpc/fn_attendance_upsert`，参数见 3.9。

## 5. 导出任务状态

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: Edge 取任务
  running --> succeeded: 文件写入 exports 桶
  running --> failed: 异常/超时
  queued --> cancelled: 用户取消
  succeeded --> [*]
  failed --> [*]
```

- `export_jobs` 只允许本人/管理员读；创建与更新由 service_role。
- 失败保留 `error` 摘要，前端提供"重试"（新建任务）。

## 6. 频控与限额建议

| 接口 | 限制 |
|---|---|
| 所有 Edge 写接口 | 30 次/分钟/用户 |
| `schedule-import` / `import-assets` / `task-assign(batch)` | 5 次/分钟/用户，单次 ≤ 2000 行 |
| `admin-users(batch)` | 5 次/分钟，单次 ≤ 500 行 |
| `export-job` | 10 次/分钟；同日同模块 ≤ 200 次 |
| 登录 | 由 Supabase Auth 自带限流；失败 5 次后提示稍后再试 |

频控可用 Edge 内存 + `operation_log` 近 1 分钟计数实现；千人规模无需引入 Redis。

## 7. 通知与外部渠道预留

- 站内信写 `notifications`；`channel` 默认 `inapp`。
- 预留 `channel=email|sms|wechat` 与 `delivery_status`，由 `cron-maintenance` 或独立 `notify-dispatch` 消费；本期不实发。
- 任何提醒都写 `operation_log`（`module=notify`），避免"提醒是否发过"争议。

## 8. 幂等与并发

- 审批类：状态机 + `FOR UPDATE`，重复请求返回 `CONFLICT`，不会重复扣减。
- 导入类：以 `file_name + 行内容 hash` 作为 `detail.batch_key` 写入日志；前端可用"最近批次"提示重复导入。
- 导出类：每次导出都算一次（业务要求统计真实），不做幂等合并。
- 借出并发：数据库行锁是最终防线，前端按钮防抖只是体验优化。