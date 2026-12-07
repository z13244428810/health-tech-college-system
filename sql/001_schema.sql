-- =============================================================================
-- 健康科技学院综合管理系统 · 001 建表
-- 目标环境：Supabase（PostgreSQL 15+）
-- 说明：本文件只负责结构与索引；函数/触发器见 002，RLS 见 003，统计视图见 004。
-- 所有时间字段统一 timestamptz，业务日期使用 date，展示时区固定 Asia/Shanghai。
-- =============================================================================

begin;

create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role as enum ('admin', 'academic', 'teacher', 'counselor', 'student');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.data_scope as enum ('school', 'class', 'self');
exception when duplicate_object then null; end $$;

-- -----------------------------------------------------------------------------
-- 1. 组织与账号
-- -----------------------------------------------------------------------------

create table if not exists public.classes (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  grade           text,
  major           text,
  head_teacher_id uuid,                       -- FK 在 profiles 建表后补
  counselor_id    uuid,                       -- 辅导员，FK 在 profiles 建表后补
  is_active       boolean not null default true,
  deleted_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index if not exists ux_classes_name_active
  on public.classes (name) where deleted_at is null;

create table if not exists public.profiles (
  id                   uuid primary key references auth.users (id) on delete cascade,
  login_no             text not null unique,          -- 工号 / 学号
  full_name            text not null,
  role                 public.app_role not null default 'student',
  data_scope           public.data_scope not null default 'self',
  class_id             uuid references public.classes (id) on delete set null,
  phone                text,
  email                text,
  is_active            boolean not null default true,
  must_change_password boolean not null default true, -- 首次登录强制改密
  last_login_at        timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

do $$ begin
  if not exists (
    select 1 from pg_constraint where conname = 'classes_head_teacher_fk'
  ) then
    alter table public.classes
      add constraint classes_head_teacher_fk
      foreign key (head_teacher_id) references public.profiles (id) on delete set null;
  end if;
end $$;

do $$ begin
  if not exists (
    select 1 from pg_constraint where conname = 'classes_counselor_fk'
  ) then
    alter table public.classes
      add constraint classes_counselor_fk
      foreign key (counselor_id) references public.profiles (id) on delete set null;
  end if;
end $$;

create index if not exists ix_profiles_role on public.profiles (role);
create index if not exists ix_profiles_class on public.profiles (class_id);

-- 教师教学归属（用于数据范围；课表导入时自动维护，管理员也可手工调整）
create table if not exists public.teacher_classes (
  teacher_id uuid not null references public.profiles (id) on delete cascade,
  class_id   uuid not null references public.classes (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (teacher_id, class_id)
);

create table if not exists public.semesters (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,             -- 例：2026-2027-1
  start_date date not null,
  end_date   date not null,
  is_current boolean not null default false,
  current_week smallint check (current_week is null or (current_week >= 1 and current_week <= 20)),
  created_at timestamptz not null default now(),
  check (end_date > start_date)
);

create unique index if not exists ux_semesters_current
  on public.semesters (is_current) where is_current;

-- -----------------------------------------------------------------------------
-- 2. 站点配置、日志、通知
-- -----------------------------------------------------------------------------

create table if not exists public.site_config (
  id                       int primary key default 1 check (id = 1),
  title                    text not null default '健康科技学院',
  subtitle                 text not null default '综合管理系统',
  logo_path                text,
  primary_color            text not null default '#0f766e',
  repair_sla_normal_hours  int not null default 72 check (repair_sla_normal_hours > 0),
  repair_sla_urgent_hours  int not null default 24 check (repair_sla_urgent_hours > 0),
  task_reminder_hours      int not null default 24 check (task_reminder_hours > 0),
  role_permissions         jsonb not null default '{}'::jsonb,
  updated_by               uuid references public.profiles (id),
  updated_at               timestamptz not null default now()
);

create table if not exists public.operation_log (
  id         bigserial primary key,
  actor_id   uuid,
  actor_name text,
  action     text not null,                  -- create / update / approve / import / export / login ...
  module     text not null,                  -- asset / room / loan / repair / schedule / attendance / task / system ...
  entity     text,
  entity_id  text,
  detail     jsonb not null default '{}'::jsonb,
  ip         inet,
  created_at timestamptz not null default now()
);

create table if not exists public.operation_log_archive (
  id          bigint primary key,
  actor_id    uuid,
  actor_name  text,
  action      text not null,
  module      text not null,
  entity      text,
  entity_id   text,
  detail      jsonb not null default '{}'::jsonb,
  ip          inet,
  created_at  timestamptz not null,
  archived_at timestamptz not null default now()
);

create table if not exists public.export_log (
  id         bigserial primary key,
  actor_id   uuid,
  actor_name text,
  module     text not null,
  filters    jsonb not null default '{}'::jsonb,
  row_count  int not null default 0,
  file_name  text,
  file_path  text,
  created_at timestamptz not null default now()
);

create table if not exists public.export_log_archive (
  id          bigint primary key,
  actor_id    uuid,
  actor_name  text,
  module      text not null,
  filters     jsonb not null default '{}'::jsonb,
  row_count   int not null default 0,
  file_name   text,
  file_path   text,
  created_at  timestamptz not null,
  archived_at timestamptz not null default now()
);

-- 异步导出任务：大文件先落任务，Edge 后台生成后用签名 URL 交付
create table if not exists public.export_jobs (
  id          uuid primary key default gen_random_uuid(),
  actor_id    uuid not null references public.profiles (id),
  module      text not null,
  filters     jsonb not null default '{}'::jsonb,
  format      text not null default 'xlsx' check (format in ('csv', 'xlsx')),
  status      text not null default 'queued'
                check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  row_count   int,
  file_name   text,
  file_path   text,
  error       text,
  created_at  timestamptz not null default now(),
  started_at  timestamptz,
  finished_at timestamptz
);

create index if not exists ix_export_jobs_actor on public.export_jobs (actor_id, created_at desc);

create table if not exists public.notifications (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  title           text not null,
  body            text not null,
  category        text not null,             -- task_due / task_overdue / loan_overdue / repair_sla / schedule_change / system
  ref_table       text,
  ref_id          text,
  channel         text not null default 'inapp',   -- inapp / email / sms / wechat（后三者预留）
  delivery_status text not null default 'delivered',
  read_at         timestamptz,
  created_at      timestamptz not null default now()
);

create index if not exists ix_notifications_user on public.notifications (user_id, created_at desc);
create unique index if not exists ux_notifications_dedupe
  on public.notifications (user_id, category, ref_id);

create table if not exists public.name_change_history (
  id          bigserial primary key,
  entity_type text not null,                 -- class / room / asset
  entity_id   uuid not null,
  old_name    text,
  new_name    text,
  actor_id    uuid,
  created_at  timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 3. 房间与资产台账
-- -----------------------------------------------------------------------------

create table if not exists public.rooms (
  id          uuid primary key default gen_random_uuid(),
  code        text not null,
  name        text not null,
  building    text,
  floor       text,
  room_type   text,                          -- 实训室 / 机房 / 仓库 / 办公室 ...
  owner_id    uuid references public.profiles (id) on delete set null,
  note        text,
  is_active   boolean not null default true,
  deleted_at  timestamptz,
  merged_into uuid references public.rooms (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create unique index if not exists ux_rooms_code_active
  on public.rooms (code) where deleted_at is null;

create table if not exists public.assets (
  id                  uuid primary key default gen_random_uuid(),
  code                text,                  -- 资产编号，可空
  name                text not null,         -- 品名
  category            text,                  -- 类型
  spec                text,                  -- 规格型号
  unit_price          numeric(12,2) not null default 0 check (unit_price >= 0),
  quantity            int not null default 0 check (quantity >= 0),
  total_price         numeric(14,2) generated always as (round(unit_price * quantity, 2)) stored,
  room_id             uuid references public.rooms (id) on delete set null, -- 默认/主要存放房间
  owner_id            uuid references public.profiles (id) on delete set null,-- 责任人
  purchase_date       date,
  expiry_date         date,                  -- 保质期/保修到期
  low_stock_threshold int not null default 0 check (low_stock_threshold >= 0),
  status              text not null default 'active'
                        check (status in ('active', 'scrapped', 'lost')),
  note                text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create unique index if not exists ux_assets_code
  on public.assets (code) where code is not null and code <> '';

create index if not exists ix_assets_category on public.assets (category);
create index if not exists ix_assets_room on public.assets (room_id);

-- 房间分布：qty 为实物数量，reserved_qty 为"已提交未审批"的预占数量
create table if not exists public.room_assets (
  id           uuid primary key default gen_random_uuid(),
  room_id      uuid not null references public.rooms (id) on delete restrict,
  asset_id     uuid not null references public.assets (id) on delete cascade,
  qty          int not null default 0 check (qty >= 0),
  reserved_qty int not null default 0 check (reserved_qty >= 0),
  updated_at   timestamptz not null default now(),
  unique (room_id, asset_id),
  check (reserved_qty <= qty)
);

create index if not exists ix_room_assets_asset on public.room_assets (asset_id);

-- -----------------------------------------------------------------------------
-- 4. 借出与归还
-- -----------------------------------------------------------------------------

create table if not exists public.asset_loans (
  id            uuid primary key default gen_random_uuid(),
  loan_no       text not null unique,
  applicant_id  uuid not null references public.profiles (id),
  borrower_name text not null,
  borrower_no   text not null,
  room_id       uuid not null references public.rooms (id),
  borrow_at     timestamptz not null,
  due_at        timestamptz not null,
  purpose       text not null,
  status        text not null default 'pending'
                  check (status in ('pending', 'approved', 'rejected', 'returned', 'cancelled', 'overdue')),
  approver_id   uuid references public.profiles (id),
  approved_at   timestamptz,
  returned_at   timestamptz,
  reject_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (due_at > borrow_at)
);

create index if not exists ix_loans_status_due on public.asset_loans (status, due_at);
create index if not exists ix_loans_applicant on public.asset_loans (applicant_id);

create table if not exists public.asset_loan_items (
  id       uuid primary key default gen_random_uuid(),
  loan_id  uuid not null references public.asset_loans (id) on delete cascade,
  asset_id uuid not null references public.assets (id),
  qty      int not null check (qty > 0),
  unique (loan_id, asset_id)
);

-- 借出审批步骤：管理员可随时指定/改派每一步的审批人，并可在流程中途追加步骤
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

-- -----------------------------------------------------------------------------
-- 5. 报修
-- -----------------------------------------------------------------------------

create table if not exists public.asset_repairs (
  id                uuid primary key default gen_random_uuid(),
  repair_no         text not null unique,
  reporter_id       uuid not null references public.profiles (id),
  room_id           uuid references public.rooms (id) on delete set null,
  asset_id          uuid references public.assets (id) on delete set null,  -- 可空：先报修后补录
  asset_code        text,
  item_name         text not null,
  contact_phone     text,
  fault_type        text,
  description       text,
  urgency           text not null default 'normal' check (urgency in ('normal', 'urgent')),
  expected_at       timestamptz,
  attachments       jsonb not null default '[]'::jsonb,   -- [{path,name,size,mime}]
  status            text not null default 'submitted'
                      check (status in ('submitted', 'accepted', 'assigned', 'repairing',
                                        'pending_confirm', 'closed', 'rejected', 'on_hold')),
  assignee_id       uuid references public.profiles (id),
  cost              numeric(12,2) check (cost >= 0),
  satisfaction      int check (satisfaction between 1 and 5),
  satisfaction_note text,
  sla_due_at        timestamptz,
  accepted_at       timestamptz,
  closed_at         timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists ix_repairs_status on public.asset_repairs (status, created_at desc);
create index if not exists ix_repairs_sla on public.asset_repairs (sla_due_at) where status <> 'closed';
create index if not exists ix_repairs_room on public.asset_repairs (room_id);

create table if not exists public.repair_events (
  id          bigserial primary key,
  repair_id   uuid not null references public.asset_repairs (id) on delete cascade,
  from_status text,
  to_status   text,
  action      text not null,                 -- accept/assign/transfer/hold/resume/start/complete/confirm/reject/comment
  actor_id    uuid references public.profiles (id),
  note        text,
  created_at  timestamptz not null default now()
);

create index if not exists ix_repair_events_repair on public.repair_events (repair_id, created_at);

-- -----------------------------------------------------------------------------
-- 6. 房间调拨与合并
-- -----------------------------------------------------------------------------

create table if not exists public.room_transfers (
  id            uuid primary key default gen_random_uuid(),
  transfer_no   text not null unique,
  from_room_id  uuid not null references public.rooms (id),
  to_room_id    uuid not null references public.rooms (id),
  reason        text not null,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  applicant_id  uuid not null references public.profiles (id),
  approver_id   uuid references public.profiles (id),
  approved_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (from_room_id <> to_room_id)
);

create table if not exists public.room_transfer_items (
  id          uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references public.room_transfers (id) on delete cascade,
  asset_id    uuid not null references public.assets (id),
  qty         int not null check (qty > 0),
  unique (transfer_id, asset_id)
);

-- -----------------------------------------------------------------------------
-- 7. 教学：课表、冲突、冻结、调窜课
-- -----------------------------------------------------------------------------

create table if not exists public.schedules (
  id              uuid primary key default gen_random_uuid(),
  semester_id     uuid not null references public.semesters (id) on delete cascade,
  class_id        uuid not null references public.classes (id) on delete restrict,
  course_name     text not null,
  teacher_id      uuid references public.profiles (id) on delete set null, -- 周课表格可先导入、后补教师
  teacher_text    text,                       -- 导入时保留的教师姓名（账号未建时先显示）
  room_text       text,                       -- 教室/实训室名称（导入时按文本匹配冲突）
  weekday         smallint not null check (weekday between 1 and 7),
  start_time      time not null,
  end_time        time not null,
  weeks_start     smallint not null default 1 check (weeks_start between 1 and 30),
  weeks_end       smallint not null default 18 check (weeks_end between 1 and 30),
  override_approved boolean not null default false, -- 冲突特批放行标记
  note            text,
  created_by      uuid references public.profiles (id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (end_time > start_time),
  check (weeks_end >= weeks_start)
);

create index if not exists ix_schedules_semester on public.schedules (semester_id, weekday, start_time);
create index if not exists ix_schedules_class on public.schedules (class_id);
create index if not exists ix_schedules_teacher on public.schedules (teacher_id);

create table if not exists public.schedule_import_batches (
  id             uuid primary key default gen_random_uuid(),
  file_name      text not null,
  semester_id    uuid not null references public.semesters (id) on delete cascade,
  total_rows     int not null default 0,
  imported_rows  int not null default 0,
  conflict_rows  int not null default 0,
  report_path    text,
  created_by     uuid references public.profiles (id),
  created_at     timestamptz not null default now()
);

create table if not exists public.schedule_conflicts (
  id            uuid primary key default gen_random_uuid(),
  batch_id      uuid references public.schedule_import_batches (id) on delete cascade,
  semester_id   uuid not null references public.semesters (id) on delete cascade,
  class_id      uuid references public.classes (id),
  teacher_id    uuid references public.profiles (id),
  conflict_type text not null,               -- class / teacher / room / freeze / multi
  detail        jsonb not null default '{}'::jsonb, -- {row, conflicts}
  status        text not null default 'pending'
                  check (status in ('pending', 'approved', 'rejected', 'blocked')),
  resolved_by   uuid references public.profiles (id),
  resolved_at   timestamptz,
  note          text,
  created_at    timestamptz not null default now()
);

create index if not exists ix_conflicts_status on public.schedule_conflicts (semester_id, status);

-- 调窜课申请：冻结粒度为 班级 + 教师
create table if not exists public.schedule_changes (
  id                  uuid primary key default gen_random_uuid(),
  semester_id         uuid not null references public.semesters (id) on delete cascade,
  teacher_id          uuid not null references public.profiles (id),
  class_id            uuid not null references public.classes (id),
  course_name         text not null,
  schedule_id         uuid references public.schedules (id),
  original_date       date not null,
  original_start      time,
  original_end        time,
  target_date         date not null,
  target_start        time not null,
  target_end          time not null,
  target_room         text,
  reason              text not null,
  status              text not null default 'pending_academic'
                        check (status in ('pending_academic', 'pending_admin', 'approved', 'rejected', 'cancelled')),
  academic_approver   uuid references public.profiles (id),
  academic_at         timestamptz,
  admin_approver      uuid references public.profiles (id),
  admin_at            timestamptz,
  decision_note       text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (target_end > target_start)
);

create table if not exists public.schedule_freezes (
  id           uuid primary key default gen_random_uuid(),
  semester_id  uuid not null references public.semesters (id) on delete cascade,
  class_id     uuid references public.classes (id),
  teacher_id   uuid references public.profiles (id),
  change_id    uuid references public.schedule_changes (id) on delete cascade,
  starts_at    timestamptz not null default now(),
  ends_at      timestamptz not null default 'infinity',
  is_active    boolean not null default true,
  reason       text,
  created_at   timestamptz not null default now()
);

create index if not exists ix_freezes_active
  on public.schedule_freezes (semester_id, class_id, teacher_id) where is_active;

-- 一次性调课结果（学期模板不变，生效课表 = schedules + 当日 overrides）
create table if not exists public.schedule_overrides (
  id            uuid primary key default gen_random_uuid(),
  change_id     uuid references public.schedule_changes (id) on delete set null,
  semester_id   uuid not null references public.semesters (id) on delete cascade,
  class_id      uuid not null references public.classes (id) on delete cascade,
  course_name   text not null,
  teacher_id    uuid not null references public.profiles (id),
  original_date date not null,
  new_date      date not null,
  new_start     time not null,
  new_end       time not null,
  room_text     text,
  created_at    timestamptz not null default now(),
  check (new_end > new_start)
);

-- -----------------------------------------------------------------------------
-- 8. 教学：出勤、请假、上传授权
-- -----------------------------------------------------------------------------

create table if not exists public.attendance_sessions (
  id          uuid primary key default gen_random_uuid(),
  semester_id uuid not null references public.semesters (id) on delete cascade,
  class_id    uuid not null references public.classes (id) on delete cascade,
  course_name text not null,
  attend_date date not null,
  period      text not null default '全天',
  start_time  time,
  end_time    time,
  source      text not null default 'teacher' check (source in ('teacher', 'granted_student')),
  recorded_by uuid references public.profiles (id),
  note        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (length(trim(period)) between 1 and 20),
  check (end_time is null or start_time is null or end_time > start_time)
);

create unique index if not exists ux_attendance_sessions_key
  on public.attendance_sessions (semester_id, class_id, course_name, attend_date, period);
create index if not exists ix_attendance_sessions_date on public.attendance_sessions (attend_date desc);
create index if not exists ix_attendance_sessions_class on public.attendance_sessions (class_id, attend_date desc);

create table if not exists public.attendance_records (
  id          uuid primary key default gen_random_uuid(),
  semester_id uuid not null references public.semesters (id) on delete cascade,
  class_id    uuid not null references public.classes (id) on delete cascade,
  course_name text not null,
  attend_date date not null,
  period      text not null default '全天',
  session_id  uuid references public.attendance_sessions (id) on delete cascade,
  student_id  uuid not null references public.profiles (id) on delete cascade,
  status      text not null check (status in ('present', 'late', 'early_leave', 'absent', 'excused')),
  source      text not null default 'teacher' check (source in ('teacher', 'granted_student')),
  recorded_by uuid references public.profiles (id),
  note        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (semester_id, class_id, course_name, attend_date, period, student_id)
);

create index if not exists ix_attendance_student_date on public.attendance_records (student_id, attend_date);
create index if not exists ix_attendance_class_date on public.attendance_records (class_id, attend_date);
create index if not exists ix_attendance_session on public.attendance_records (session_id);

create table if not exists public.leave_requests (
  id            uuid primary key default gen_random_uuid(),
  student_id    uuid not null references public.profiles (id) on delete cascade,
  class_id      uuid not null references public.classes (id) on delete cascade,
  start_date    date not null,
  end_date      date not null,
  start_period  smallint not null default 1 check (start_period between 1 and 10),
  end_period    smallint not null default 10 check (end_period between 1 and 10),
  leave_type    text not null default 'personal', -- personal / sick / official / other
  reason        text not null,
  attachment    text,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  approver_id   uuid references public.profiles (id),
  decided_at    timestamptz,
  decision_note text,
  created_at    timestamptz not null default now(),
  check (end_date >= start_date),
  check (end_period >= start_period)
);

create index if not exists ix_leave_status on public.leave_requests (class_id, status);

create table if not exists public.upload_grants (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references public.profiles (id) on delete cascade,
  class_id    uuid not null references public.classes (id) on delete cascade,
  granted_by  uuid references public.profiles (id),
  granted_at  timestamptz not null default now(),
  revoked_by  uuid references public.profiles (id),
  revoked_at  timestamptz,
  is_active   boolean not null default true,
  unique (student_id, class_id)
);

-- -----------------------------------------------------------------------------
-- 9. 教师任务
-- -----------------------------------------------------------------------------

create table if not exists public.task_import_batches (
  id          uuid primary key default gen_random_uuid(),
  file_name   text not null,
  total_rows  int not null default 0,
  success_rows int not null default 0,
  failed_rows  int not null default 0,
  report_path text,
  created_by  uuid references public.profiles (id),
  created_at  timestamptz not null default now()
);

create table if not exists public.teaching_tasks (
  id             uuid primary key default gen_random_uuid(),
  title          text not null,
  description    text,
  assignee_id    uuid not null references public.profiles (id),
  start_at       timestamptz,
  due_at         timestamptz not null,
  priority       text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  class_id       uuid references public.classes (id) on delete set null,
  course_name    text,
  status         text not null default 'pending' check (status in ('pending', 'in_progress', 'completed', 'cancelled')),
  completed_at   timestamptz,
  completion_note text,
  attachments    jsonb not null default '[]'::jsonb,
  batch_id       uuid references public.task_import_batches (id) on delete set null,
  created_by     uuid references public.profiles (id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists ix_tasks_assignee_due on public.teaching_tasks (assignee_id, due_at);
create index if not exists ix_tasks_status on public.teaching_tasks (status, due_at);

-- -----------------------------------------------------------------------------
-- 10. 常用索引
-- -----------------------------------------------------------------------------

create index if not exists ix_operation_log_created on public.operation_log (created_at desc);
create index if not exists ix_operation_log_actor on public.operation_log (actor_id, created_at desc);
create index if not exists ix_operation_log_module on public.operation_log (module, created_at desc);
create index if not exists ix_export_log_created on public.export_log (created_at desc);
create index if not exists ix_export_log_actor on public.export_log (actor_id, created_at desc);

commit;
