-- =============================================================================
-- 健康科技学院综合管理系统 · 003 RLS 策略
-- 原则：
--   1) 所有业务表 ENABLE ROW LEVEL SECURITY；
--   2) 读：按 role + 数据范围（全校 / 班级 / 本人）；
--   3) 写：低风险自助操作给 authenticated，管理类敏感写默认不给策略，
--      只能由 service_role（Edge Function）执行；
--   4) 前端只持有 anon key，任何越权读写都会被数据库拒绝。
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 账号与组织
-- -----------------------------------------------------------------------------

alter table public.profiles enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
for select to authenticated
using (
  public.is_active_user()
  and (
    id = auth.uid()
    or public.is_admin()
    or public.is_academic()
    or (
      public.current_role() in ('teacher', 'counselor')
      and role = 'student'
      and class_id in (select public.my_class_ids())
    )
  )
);

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
for update to authenticated
using (id = auth.uid() and public.is_active_user())
with check (id = auth.uid());
-- 提权、改范围、停用等字段由 trg_guard_profile 拦截

alter table public.classes enable row level security;

drop policy if exists classes_select on public.classes;
create policy classes_select on public.classes
for select to authenticated
using (public.is_active_user() and (public.can_view_class(id) or public.is_academic()));

drop policy if exists classes_write on public.classes;
create policy classes_write on public.classes
for insert to authenticated
with check (public.is_academic());

drop policy if exists classes_update on public.classes;
create policy classes_update on public.classes
for update to authenticated
using (public.is_academic())
with check (public.is_academic());

drop policy if exists classes_delete on public.classes;
create policy classes_delete on public.classes
for delete to authenticated
using (public.is_academic());

alter table public.teacher_classes enable row level security;

drop policy if exists teacher_classes_select on public.teacher_classes;
create policy teacher_classes_select on public.teacher_classes
for select to authenticated
using (
  public.is_active_user()
  and (public.is_academic() or teacher_id = auth.uid() or class_id in (select public.my_class_ids()))
);

drop policy if exists teacher_classes_write on public.teacher_classes;
create policy teacher_classes_write on public.teacher_classes
for all to authenticated
using (public.is_academic())
with check (public.is_academic());

alter table public.semesters enable row level security;

drop policy if exists semesters_select on public.semesters;
create policy semesters_select on public.semesters
for select to authenticated
using (public.is_active_user());

drop policy if exists semesters_write on public.semesters;
create policy semesters_write on public.semesters
for all to authenticated
using (public.is_academic())
with check (public.is_academic());

-- -----------------------------------------------------------------------------
-- 站点配置、日志、通知
-- -----------------------------------------------------------------------------

alter table public.site_config enable row level security;

drop policy if exists site_config_read on public.site_config;
create policy site_config_read on public.site_config
for select to anon, authenticated
using (true);
-- 无 UPDATE 策略：标题/Logo 只能由 Edge Function 以 service_role 修改

alter table public.operation_log enable row level security;
alter table public.operation_log_archive enable row level security;

drop policy if exists operation_log_select on public.operation_log;
create policy operation_log_select on public.operation_log
for select to authenticated
using (
  public.is_active_user()
  and (public.is_admin() or actor_id = auth.uid())
);

drop policy if exists operation_log_archive_select on public.operation_log_archive;
create policy operation_log_archive_select on public.operation_log_archive
for select to authenticated
using (public.is_active_user() and public.is_admin());

alter table public.export_log enable row level security;
alter table public.export_log_archive enable row level security;

drop policy if exists export_log_select on public.export_log;
create policy export_log_select on public.export_log
for select to authenticated
using (
  public.is_active_user()
  and (public.is_admin() or actor_id = auth.uid())
);

drop policy if exists export_log_archive_select on public.export_log_archive;
create policy export_log_archive_select on public.export_log_archive
for select to authenticated
using (public.is_active_user() and public.is_admin());

alter table public.export_jobs enable row level security;

drop policy if exists export_jobs_select on public.export_jobs;
create policy export_jobs_select on public.export_jobs
for select to authenticated
using (
  public.is_active_user()
  and (public.is_admin() or actor_id = auth.uid())
);
-- 任务由 Edge Function（service_role）创建与更新

alter table public.notifications enable row level security;

drop policy if exists notifications_select on public.notifications;
create policy notifications_select on public.notifications
for select to authenticated
using (user_id = auth.uid() and public.is_active_user());

drop policy if exists notifications_update on public.notifications;
create policy notifications_update on public.notifications
for update to authenticated
using (user_id = auth.uid() and public.is_active_user())
with check (user_id = auth.uid());

drop policy if exists notifications_delete on public.notifications;
create policy notifications_delete on public.notifications
for delete to authenticated
using (user_id = auth.uid());

alter table public.name_change_history enable row level security;

drop policy if exists name_change_select on public.name_change_history;
create policy name_change_select on public.name_change_history
for select to authenticated
using (public.is_active_user() and public.is_admin());

-- -----------------------------------------------------------------------------
-- 房间与资产
-- -----------------------------------------------------------------------------

alter table public.rooms enable row level security;

drop policy if exists rooms_select on public.rooms;
create policy rooms_select on public.rooms
for select to authenticated
using (public.is_active_user());

drop policy if exists rooms_insert on public.rooms;
create policy rooms_insert on public.rooms
for insert to authenticated
with check (public.is_admin());

drop policy if exists rooms_update on public.rooms;
create policy rooms_update on public.rooms
for update to authenticated
using (public.is_admin())
with check (public.is_admin());
-- 删除/合并只能走 fn_room_delete / fn_room_merge

alter table public.assets enable row level security;

drop policy if exists assets_select on public.assets;
create policy assets_select on public.assets
for select to authenticated
using (
  public.is_active_user()
  and (public.is_admin() or public.is_academic() or public.current_role() = 'teacher')
);

drop policy if exists assets_insert on public.assets;
create policy assets_insert on public.assets
for insert to authenticated
with check (public.is_admin());

drop policy if exists assets_update on public.assets;
create policy assets_update on public.assets
for update to authenticated
using (public.is_admin())
with check (public.is_admin());

alter table public.room_assets enable row level security;

drop policy if exists room_assets_select on public.room_assets;
create policy room_assets_select on public.room_assets
for select to authenticated
using (
  public.is_active_user()
  and (public.is_admin() or public.is_academic() or public.current_role() = 'teacher')
);

drop policy if exists room_assets_insert on public.room_assets;
create policy room_assets_insert on public.room_assets
for insert to authenticated
with check (public.is_admin());

drop policy if exists room_assets_update on public.room_assets;
create policy room_assets_update on public.room_assets
for update to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists room_assets_delete on public.room_assets;
create policy room_assets_delete on public.room_assets
for delete to authenticated
using (public.is_admin());

-- -----------------------------------------------------------------------------
-- 借出
-- -----------------------------------------------------------------------------

alter table public.asset_loans enable row level security;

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
-- 无 INSERT/UPDATE：提交走 fn_loan_submit，审批走 Edge → fn_loan_decide

alter table public.asset_loan_items enable row level security;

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

-- 避免 asset_loans 与 asset_loan_steps 的 RLS 相互引用造成无限递归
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
-- 审批步骤只能通过 Edge → fn_loan_step_* 写；不开放 INSERT/UPDATE/DELETE

-- -----------------------------------------------------------------------------
-- 报修
-- -----------------------------------------------------------------------------

alter table public.asset_repairs enable row level security;

drop policy if exists repairs_select on public.asset_repairs;
create policy repairs_select on public.asset_repairs
for select to authenticated
using (
  public.is_active_user()
  and (public.is_admin() or public.is_academic()
       or reporter_id = auth.uid() or assignee_id = auth.uid())
);

drop policy if exists repairs_insert on public.asset_repairs;
create policy repairs_insert on public.asset_repairs
for insert to authenticated
with check (public.is_active_user() and reporter_id = auth.uid());
-- 状态流转只能由 Edge → fn_repair_transition

alter table public.repair_events enable row level security;

drop policy if exists repair_events_select on public.repair_events;
create policy repair_events_select on public.repair_events
for select to authenticated
using (
  public.is_active_user()
  and exists (
    select 1 from public.asset_repairs r
    where r.id = repair_id
      and (public.is_admin() or public.is_academic()
           or r.reporter_id = auth.uid() or r.assignee_id = auth.uid())
  )
);

-- -----------------------------------------------------------------------------
-- 房间调拨
-- -----------------------------------------------------------------------------

alter table public.room_transfers enable row level security;

drop policy if exists room_transfers_select on public.room_transfers;
create policy room_transfers_select on public.room_transfers
for select to authenticated
using (
  public.is_active_user()
  and (public.is_admin() or public.is_academic() or applicant_id = auth.uid())
);

alter table public.room_transfer_items enable row level security;

drop policy if exists room_transfer_items_select on public.room_transfer_items;
create policy room_transfer_items_select on public.room_transfer_items
for select to authenticated
using (
  public.is_active_user()
  and exists (
    select 1 from public.room_transfers t
    where t.id = transfer_id
      and (public.is_admin() or public.is_academic() or t.applicant_id = auth.uid())
  )
);

-- -----------------------------------------------------------------------------
-- 课表与调窜课
-- -----------------------------------------------------------------------------

alter table public.schedules enable row level security;

drop policy if exists schedules_select on public.schedules;
create policy schedules_select on public.schedules
for select to authenticated
using (
  public.is_active_user()
  and (public.is_academic() or teacher_id = auth.uid()
       or class_id in (select public.my_class_ids()))
);

drop policy if exists schedules_write on public.schedules;
create policy schedules_write on public.schedules
for all to authenticated
using (public.is_academic())
with check (public.is_academic());

alter table public.schedule_import_batches enable row level security;

drop policy if exists schedule_batches_select on public.schedule_import_batches;
create policy schedule_batches_select on public.schedule_import_batches
for select to authenticated
using (public.is_active_user() and public.is_academic());

alter table public.schedule_conflicts enable row level security;

drop policy if exists schedule_conflicts_select on public.schedule_conflicts;
create policy schedule_conflicts_select on public.schedule_conflicts
for select to authenticated
using (public.is_active_user() and public.is_academic());

alter table public.schedule_changes enable row level security;

drop policy if exists schedule_changes_select on public.schedule_changes;
create policy schedule_changes_select on public.schedule_changes
for select to authenticated
using (
  public.is_active_user()
  and (public.is_admin() or public.is_academic() or teacher_id = auth.uid())
);

drop policy if exists schedule_changes_insert on public.schedule_changes;
create policy schedule_changes_insert on public.schedule_changes
for insert to authenticated
with check (
  public.is_active_user()
  and public.current_role() = 'teacher'
  and teacher_id = auth.uid()
  and status = 'pending_academic'
);
-- 审批只能走 Edge → fn_schedule_change_review

alter table public.schedule_freezes enable row level security;

drop policy if exists schedule_freezes_select on public.schedule_freezes;
create policy schedule_freezes_select on public.schedule_freezes
for select to authenticated
using (
  public.is_active_user()
  and (public.is_academic() or teacher_id = auth.uid()
       or class_id in (select public.my_class_ids()))
);

alter table public.schedule_overrides enable row level security;

drop policy if exists schedule_overrides_select on public.schedule_overrides;
create policy schedule_overrides_select on public.schedule_overrides
for select to authenticated
using (
  public.is_active_user()
  and (public.is_academic() or teacher_id = auth.uid()
       or class_id in (select public.my_class_ids()))
);

-- -----------------------------------------------------------------------------
-- 出勤、请假、上传授权
-- -----------------------------------------------------------------------------

alter table public.attendance_sessions enable row level security;

drop policy if exists attendance_sessions_select on public.attendance_sessions;
create policy attendance_sessions_select on public.attendance_sessions
for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_academic()
    or class_id in (select public.my_class_ids())
  )
);
-- 无写策略：场次由 fn_attendance_upsert 在服务端创建/更新

alter table public.attendance_records enable row level security;

drop policy if exists attendance_select on public.attendance_records;
create policy attendance_select on public.attendance_records
for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_academic()
    or student_id = auth.uid()
    or (public.current_role() in ('teacher', 'counselor') and class_id in (select public.my_class_ids()))
  )
);
-- 无写策略：上传走 fn_attendance_upsert（校验教师/白名单学生）

-- 教师只能在请假有效日期 + 节次内看到对应班级假条（按课表时间重叠判断）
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
      case
        when coalesce(p_start_period, 1) <= 2 then time '08:00'
        when coalesce(p_start_period, 1) <= 4 then time '10:00'
        when coalesce(p_start_period, 1) <= 6 then time '13:30'
        when coalesce(p_start_period, 1) <= 8 then time '15:30'
        else time '18:00'
      end as ts,
      case
        when coalesce(p_end_period, 10) <= 2 then time '09:40'
        when coalesce(p_end_period, 10) <= 4 then time '11:40'
        when coalesce(p_end_period, 10) <= 6 then time '15:10'
        when coalesce(p_end_period, 10) <= 8 then time '17:10'
        else time '19:40'
      end as te
  )
  select exists (
    select 1
    from t
    join generate_series(p_start::timestamp, p_end::timestamp, interval '1 day') g on true
    join public.schedules s
      on s.class_id = p_class
     and s.teacher_id = auth.uid()
     and s.weekday = extract(isodow from g)::smallint
     and s.start_time < t.te
     and s.end_time > t.ts
  );
$$;
revoke all on function public.fn_leave_teacher_visible(uuid, date, date, int, int) from public;
grant execute on function public.fn_leave_teacher_visible(uuid, date, date, int, int) to authenticated;

alter table public.leave_requests enable row level security;

drop policy if exists leave_select on public.leave_requests;
create policy leave_select on public.leave_requests
for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_admin()
    or public.is_academic()
    or student_id = auth.uid()
    or (
      public.current_role() = 'counselor'
      and class_id in (select public.my_class_ids())
    )
    or (
      public.current_role() = 'teacher'
      and (
        exists (
          select 1 from public.classes c
          where c.id = leave_requests.class_id
            and c.head_teacher_id = auth.uid()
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

drop policy if exists leave_insert on public.leave_requests;
create policy leave_insert on public.leave_requests
for insert to authenticated
with check (
  public.is_active_user()
  and student_id = auth.uid()
  and public.current_role() = 'student'
  and status = 'pending'
);

alter table public.upload_grants enable row level security;

drop policy if exists upload_grants_select on public.upload_grants;
create policy upload_grants_select on public.upload_grants
for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_admin()
    or public.is_academic()
    or student_id = auth.uid()
    or (public.current_role() = 'teacher' and class_id in (select public.my_class_ids()))
  )
);
-- 授权/回收只能走 Edge → fn_upload_grant

-- -----------------------------------------------------------------------------
-- 教师任务
-- -----------------------------------------------------------------------------

alter table public.teaching_tasks enable row level security;

drop policy if exists tasks_select on public.teaching_tasks;
create policy tasks_select on public.teaching_tasks
for select to authenticated
using (
  public.is_active_user()
  and (public.is_admin() or public.is_academic() or assignee_id = auth.uid())
);
-- 分配/批量导入/完成回填都走 Edge Function

alter table public.task_import_batches enable row level security;

drop policy if exists task_batches_select on public.task_import_batches;
create policy task_batches_select on public.task_import_batches
for select to authenticated
using (public.is_active_user() and public.is_academic());

commit;
