# 健康科技学院综合管理系统

面向不足千人规模的学院级综合管理系统：**Supabase 做后端（Auth / Postgres / Storage / Edge Functions），GitHub Pages 做纯静态前端**。覆盖耗材与资产台账、房间分布、借出归还、报修 SLA、课表导入与冲突特批、调窜课、出勤与请假、教师任务、导出统计、审计日志与站点配置。

- 前端：原生 HTML/CSS/JS，无构建步骤，Hash 路由，支持 GitHub Pages 子路径刷新
- 后端：PostgreSQL + RLS 兜底，敏感写操作统一走 Edge Functions
- 角色：`admin`（管理员）、`academic`（教务）、`teacher`（教师）、`counselor`（辅导员）、`student`（学生）
- 数据范围：`school`（全校）、`class`（班级）、`self`（本人）
- 目标规模：< 1000 人；按 Supabase 免费/低配套餐做容量假设

> 当前仓库中的前端默认运行在**演示模式**（未填写 Supabase 地址与 anon key），无需后端即可点击体验全部页面与关键交互。接入真实 Supabase 后自动切换为真实数据模式。

**在线演示：** https://z13244428810.github.io/health-tech-college-system/

## 界面预览

| 登录 | 管理员工作台 |
| --- | --- |
| ![登录](docs/screenshots/01-login.png) | ![管理员工作台](docs/screenshots/02-dashboard-admin.png) |

| 资产台账 | 课表周视图 |
| --- | --- |
| ![资产台账](docs/screenshots/03-assets.png) | ![课表](docs/screenshots/04-schedule.png) |

| 报修看板 | 学生工作台 |
| --- | --- |
| ![报修](docs/screenshots/05-repairs.png) | ![学生工作台](docs/screenshots/06-dashboard-student.png) |

## 快速体验（演示模式）

```bash
cd web
python3 -m http.server 8765
# 浏览器打开 http://127.0.0.1:8765/
```

也可以直接双击 `web/index.html`。登录页提供四个“一键进入”按钮，演示账号：

| 账号 | 姓名 | 角色 | 演示密码 |
| --- | --- | --- | --- |
| `u-admin` | 姜阳 | 管理员 | `demo123` |
| `u-academic` | 李文静 | 教务 | `demo123` |
| `u-teacher` | 王雅琴 | 教师 | `demo123` |
| `u-student` | 陈思远 | 学生 | `demo123` |

演示会话保存在 `localStorage` 的 `hcs_demo_uid`，站点标题等配置保存在 `hcs_site`；清除浏览器存储即可恢复默认。

## 目录结构

```text
.
├── docs/                          # 需求、设计、流程、选型、安全、运维、实施计划
│   ├── 01-需求规格说明书.md
│   ├── 02-数据库设计与RLS.md
│   ├── 03-API与EdgeFunctions清单.md
│   ├── 04-权限矩阵.md
│   ├── 05-页面清单与线框.md
│   ├── 06-关键流程图.md
│   ├── 07-技术选型与理由.md
│   ├── 08-安全方案.md
│   ├── 09-容量预估与运维方案.md
│   ├── 10-分阶段实施计划.md
│   └── screenshots/               # 界面截图
├── sql/
│   ├── 001_schema.sql             # 枚举、表、索引、约束
│   ├── 002_functions.sql          # 库存/审批/课表/日志等数据库函数与触发器
│   ├── 003_rls.sql                # 全表 RLS 策略
│   ├── 004_views.sql              # 统计与业务视图
│   ├── 005_seed.sql               # 站点配置、学期、班级、房间、资产种子
│   ├── 006_storage.sql            # Storage 桶与对象策略
│   ├── 007_grants.sql             # public schema 表/序列/函数 GRANT
│   ├── 008_fix_attendance_jsonb.sql # 已废弃，统一执行 012
│   ├── 009_fix_leave_notify_null.sql # 请假通知空接收人修复
│   ├── 010_role_permissions.sql     # 角色页面权限字段
│   ├── 011_counselor_role.sql       # 辅导员角色、班级辅导员、本班请假审批
│   ├── 012_attendance_sessions.sql  # 每节课场次、节次、全历史导出
│   ├── 013_loan_borrower.sql        # 借出人姓名 / 学号持久化
│   ├── 014_loan_approval_steps.sql  # 借出多级审批：管理员随时指定/改派审批人
│   └── 015_leave_periods.sql        # 请假 1-10 节范围与任课教师可见性
├── supabase/
│   ├── config.toml                # CLI 配置（admin-users 关闭网关 JWT）
│   ├── .env.example               # Edge secrets 模板
│   └── functions/
│       ├── _shared/               # http / auth / log / sheets 公共模块
│       └── */index.ts             # 21 个 Edge Functions
├── web/                           # GitHub Pages 静态站
│   ├── index.html                 # 登录壳 + 主应用 + CSP
│   ├── 404.html                   # 深链接回退
│   └── assets/{config,mock,app,views}.js + app.css
└── .github/workflows/deploy-pages.yml
```

## 接入 Supabase

### 1. 创建项目并执行 SQL

新建 Supabase 项目，在 SQL Editor 中**按顺序**执行：

1. `sql/001_schema.sql`
2. `sql/002_functions.sql`
3. `sql/003_rls.sql`
4. `sql/004_views.sql`
5. `sql/005_seed.sql`（初始配置与示例主数据；正式上线前请按实际名单清理）
6. `sql/006_storage.sql`
7. `sql/007_grants.sql`（补齐 `authenticated` / `service_role` 的表级权限；RLS 只控制行，不替代 GRANT）
8. `sql/009_fix_leave_notify_null.sql`（仅已有库需要；新装库的 `002_functions.sql` 已包含修复）
9. `sql/010_role_permissions.sql`（角色页面权限字段；管理员可在“用户与权限 → 权限分配”中配置）
10. `sql/011_counselor_role.sql`（辅导员角色、班级辅导员字段与本班请假审批；已有库执行）
11. `sql/012_attendance_sessions.sql`（每节课一条场次、节次、近期记录与全历史导出；已有库执行；执行后不要再执行 008）
12. `sql/013_loan_borrower.sql`（借出记录增加借出人姓名、学号 / 工号字段并回填；已有库执行）
13. `sql/014_loan_approval_steps.sql`（借出多级审批步骤，管理员可随时指定、改派、追加每一步审批人；已有库执行）
14. `sql/015_leave_periods.sql`（请假保存 1-10 节起止范围，按 1-2 / 3-4 / 5-6 / 7-8 / 9-10 联动出勤；辅导员审批通过后，有效日期与节次内有课的教师可见；已有库执行）

要求 PostgreSQL 15+。脚本按空库设计，请勿在已有同名对象的库上重复执行。`008` 已废弃，仅保留说明，统一使用 `012`。

### 2. Auth 设置

- 关闭公开注册（`enable_signup = false`），账号仅由管理员通过 `admin-users` 创建
- 关闭邮箱确认（账号由服务端创建并 `email_confirm: true`）
- 登录邮箱规则：`工号/学号小写@AUTH_EMAIL_DOMAIN`，默认 `health.local`
- 首次登录由前端强制跳转修改密码；`profiles.must_change_password` 为真时不允许进入业务页

### 3. 部署 Edge Functions

```bash
supabase link --project-ref <project-ref>

# admin-users 的 bootstrap 没有 JWT，必须关闭网关校验
supabase functions deploy admin-users --no-verify-jwt

for fn in import-assets schedule-import schedule-conflict-review schedule-change-review \
  asset-loan-decide asset-repair-action room-admin attendance-save leave-review \
  upload-grant task-assign task-update export-job site-config cron-maintenance; do
  supabase functions deploy "$fn"
done
```

设置服务端密钥（不要提交到仓库）：

```bash
cp supabase/.env.example supabase/.env
# 填入 SUPABASE_SERVICE_ROLE_KEY / BOOTSTRAP_SECRET / CRON_SECRET / ALLOWED_ORIGIN
supabase secrets set --env-file supabase/.env
```

`ALLOWED_ORIGIN` 当前实现为**单一源**，填 GitHub Pages 站点源，例如 `https://<user>.github.io`。本地联调时临时改为 `http://127.0.0.1:8765`；不要在生产环境使用 `*`。

### 4. 创建第一个管理员

```bash
curl -X POST "https://<project-ref>.supabase.co/functions/v1/admin-users" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "bootstrap",
    "bootstrap_secret": "<与 BOOTSTRAP_SECRET 相同>",
    "user": { "login_no": "A0001", "full_name": "姜阳", "role": "admin" }
  }'
```

返回临时密码后，用 `a0001@health.local` 登录并立即改密。系统已有管理员后，bootstrap 会自动拒绝。

### 5. 配置前端

编辑 `web/assets/config.js`：

```js
window.APP_CONFIG = {
  SUPABASE_URL: "https://<project-ref>.supabase.co",
  SUPABASE_ANON_KEY: "<anon-key>",
  AUTH_EMAIL_DOMAIN: "health.local",
  DEMO: false, // 必须同时填 URL/key；DEMO=true 或任一为空都会停留在演示模式
};
```

前端只允许持有 **anon key**。`service_role` 仅存在于 Edge Functions secrets 中，绝不能进入 `web/` 或 GitHub Actions。

### 6. 发布 GitHub Pages

1. 推送到 GitHub 仓库的 `main` 分支
2. 仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**
3. 工作流 `.github/workflows/deploy-pages.yml` 会先做 `node --check`，再上传 `web/` 目录并发布
4. 访问 `https://<user>.github.io/<repo>/`

站点使用 Hash 路由（`#/dashboard`）且提供 `404.html` 回退，因此在项目子路径下刷新不会 404。所有资源均为相对路径。

## Edge Functions 清单

| 函数 | 职责 | 关键校验 |
| --- | --- | --- |
| `admin-users` | bootstrap、建号、批量导入、改角色、启停、删除、重置密码 | 仅 admin；最后一个管理员不可移除；有业务记录的账号拒绝物理删除 |
| `import-assets` | 资产表格导入、字段映射、错误行、导入报告 | admin/academic；分布写入失败补偿删除 |
| `class-admin` | 班级新增、编辑、删除 | 仅 admin；名称唯一；有学生/课表/出勤关联时拒绝删除 |
| `asset-admin` | 资产台账新增、修改、删除 | 仅 admin；编号唯一；全字段可改；数量不得低于已分布；有借出记录拒绝删除；写日志 |
| `schedule-import` | 课表导入、冲突入队 | 同学期/星期/时间/周次重叠；班级、教师、教室三类冲突 |
| `schedule-conflict-review` | 冲突放行/驳回 | 仅 admin；冻结优先，冻结期不得放行 |
| `schedule-change-review` | 调窜课两级审批 | academic → admin；通过后写 override 并更新课表 |
| `asset-loan-request` | 学生/教师/辅导员/教务提交借出申请 | 姓名+学号必填；真实写入 `asset_loans` 并预占 `room_assets` |
| `asset-loan-step` | 管理员指定/改派/删除审批步骤；被指派人审批当前步骤 | 管理员可随时调整；指定人或管理员可审批；按步骤顺序流转 |
| `asset-loan-decide` | 管理员直接审批 / 驳回，申请人或管理员归还 | 管理员直审会跳过未处理步骤；归还前校验申请人或管理员权限 |
| `asset-repair-action` | 报修状态机、派单、转派、挂起、关联台账 | 合法状态迁移、SLA、处理留痕 |
| `room-admin` | 房间新增、编辑、合并、删除、调拨审批 | 仅 admin 增改删；有资产禁止直接删除；调拨需审批 |
| `attendance-delete` | 管理员删除考勤场次或单条明细 | 仅 admin；场次级联删除明细；写日志 |
| `attendance-save` | 每节课考勤场次 + 学生明细 | 教师授课班级或白名单学生；班级+课程+节次必填；同场次覆盖、换节次新增 |
| `leave-review` | 请假审批与出勤联动 | 通过后仅把有效日期与节次内的出勤改为 `excused` |
| `upload-grant` | 学生上传白名单授予/回收 | 仅 admin；范围限该生所在班 |
| `task-assign` | 单条/批量任务分配 | 仅 admin；时间与优先级校验 |
| `task-update` | 教师回填任务状态 | 仅本人任务；状态机校验 |
| `export-job` | 异步导出、临时链接 | 权限内筛选；出勤按 1000 条分页读全历史；写 `export_log` |
| `site-config` | 标题/副标题/Logo/SLA 配置 | 仅 admin；写 `operation_log`；替换 Logo 清理旧文件 |
| `cron-maintenance` | 逾期/SLA/任务提醒、日志归档 | `CRON_SECRET`；分批归档，避免长事务 |

## 关键设计口径

- **库存**：`assets.quantity` 为总量，`room_assets.qty` 为房间分布，`reserved_qty` 为借出预占；任意时刻 `Σ room_assets.qty ≤ assets.quantity`。借出提交只预占，审批通过才实际扣减；整借整还，不支持部分归还/续借。
- **借出审批**：借出记录必须保存借出人姓名与学号 / 工号。管理员可对每张待审批借出单随时指定、改派、删除审批步骤；被指派人按顺序审批，管理员本人始终可以直接通过或驳回，直审会跳过未处理步骤。
- **报修**：允许先报修后补台账；补录后按资产编号/房间/报修人匹配回填；SLA 普通 72h、紧急 24h，可配置。
- **课表**：按学期隔离；冲突判定为同学期 + 同星期 + 时间重叠 + 周次重叠，分别检查班级、教师、教室；冲突行进队列，管理员放行后才写正式课表。
- **调窜课**：按“具体日期一次性 override”，不改学期模板；提交即冻结“班级+教师”；两级审批（教务 → 管理员）；冻结优先级高于课表导入与冲突特批。
- **出勤/请假**：一节课 = 学期 + 班级 + 课程 + 日期 + 节次，对应一条 `attendance_sessions` 场次；每个学生状态是一条 `attendance_records` 明细。页面展示最近 40 条场次，导出读取全部历史。请假保存 1-10 节起止范围，按 1-2 / 3-4 / 5-6 / 7-8 / 9-10 五个大节联动出勤，审批通过后只把有效日期与节次内的出勤改为 `excused`；学生上传仅限出勤状态，不能替代请假审批。辅导员审批通过后，有效日期与节次内在该班有课的教师可看到假条。
- **审计**：敏感写由数据库函数在事务内写 `operation_log`，Edge 只在其直接执行的写操作中补写，避免同一操作双写导致统计翻倍；日志保留 6 个月后归档。
- **导出统计**：以 `export_log` 为唯一事实源；周统计以周一为起点，时区 `Asia/Shanghai`；管理员看全部、教师看本人、学生看本人。

## 本地校验

```bash
# 前端脚本语法
node --check web/assets/config.js
node --check web/assets/mock.js
node --check web/assets/app.js
node --check web/assets/views.js

# SQL 语法解析（可选，需 pip install pglast）
python3 - <<'PY'
from pglast import parse_sql
from pathlib import Path
for f in sorted(Path('sql').glob('*.sql')):
    print(f.name, len(parse_sql(f.read_text())))
PY

# Edge Functions 语法解析（需 TypeScript）
tsc --noEmit --noCheck --target es2022 --module esnext \
  --moduleResolution bundler --allowImportingTsExtensions --skipLibCheck \
  supabase/functions/_shared/*.ts supabase/functions/*/*.ts
```

## 当前验证状态与限制

已验证：

- `001`–`006` 已在真实 Supabase SQL Editor 执行成功；`006` 首次执行发现 `owner_id`（text）与 `auth.uid()`（uuid）类型不匹配，已改为显式 `::text`
- `007_grants.sql` 已在真实项目执行；补齐表级 GRANT 后，`authenticated` 与 `service_role` 的 PostgREST 请求均正常
- `008_fix_attendance_jsonb.sql` 已废弃；`012_attendance_sessions.sql` 已在真实项目执行，场次保存、同场次覆盖、近期记录与全历史导出已验证
- `009_fix_leave_notify_null.sql` 已在真实项目执行；学生提交请假、管理员收到待审批通知已通过线上验收
- `010_role_permissions.sql` 已在真实项目执行；教师/教务/学生页面权限由管理员在系统内配置
- `015_leave_periods.sql` 已在真实项目执行；节次联动与教师按课表可见性已验证
- 14 个 SQL 文件同时通过 PostgreSQL 语法解析（`pglast`）
- 21 个 Edge Functions 与 4 个共享模块通过 TypeScript 语法解析（`tsc --noCheck`，非类型检查）
- 前端 4 个 JS 文件通过 `node --check`
- Playwright 遍历管理员 15 个页面、教师 13 个页面、学生 5 个页面，无 console/page error
- 关键交互已验证：借出审批、设置标题保存、权限矩阵弹窗、课表冲突特批、教师调窜课、学生差异化页面；管理员新增/删除房间与房内资产已线上验收

尚未完成/需在真实环境联调：

- 数据库函数、RLS 策略与并发扣减仍需补充集成测试；当前已完成管理员真实登录与主要页面读取验证
- 前端真实模式（登录、`hydrate()` 字段映射、Edge 调用）尚未联调，当前以演示模式验收
- 表格导入前端目前以 CSV 粘贴解析为主，xlsx 需接 SheetJS（后端导入已按表格行处理）
- 设置页 Logo 目前为本地预览 + `logo_path`，Storage 直传与旧文件清理需联调
- `notify-dispatch` 为邮件/短信/微信预留接口，当前只落站内信

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [01-需求规格说明书](docs/01-需求规格说明书.md) | 角色、业务规则、验收标准、边界条件 |
| [02-数据库设计与RLS](docs/02-数据库设计与RLS.md) | ER 关系、表字段、约束、RLS 设计 |
| [03-API与EdgeFunctions清单](docs/03-API与EdgeFunctions清单.md) | 函数入参/出参、错误码、调用示例 |
| [04-权限矩阵](docs/04-权限矩阵.md) | 功能权限 × 数据范围 × 角色 |
| [05-页面清单与线框](docs/05-页面清单与线框.md) | 页面路由、组件、线框与状态 |
| [06-关键流程图](docs/06-关键流程图.md) | 导入、借出、报修、调窜课、冲突特批、调拨、任务 |
| [07-技术选型与理由](docs/07-技术选型与理由.md) | 前后端、部署、成本与替代方案 |
| [08-安全方案](docs/08-安全方案.md) | 认证、授权、RLS、Edge 校验、文件与审计 |
| [09-容量预估与运维方案](docs/09-容量预估与运维方案.md) | 容量表、告警、备份恢复、日志归档、清理 |
| [10-分阶段实施计划](docs/10-分阶段实施计划.md) | MVP → 迭代 → 上线 → 运维 |

## 许可

内部教学管理项目，未附开源许可证；使用前请确认学院数据与账号管理规范。
