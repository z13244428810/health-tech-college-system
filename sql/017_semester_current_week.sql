-- 教学周上限 20 周；管理员可在课表页设置“当前周”
alter table public.semesters
  add column if not exists current_week smallint
  check (current_week is null or (current_week >= 1 and current_week <= 20));

-- 真实库已有当前学期：若未设置过，按开学日期回填一次，避免上线后显示第 1 周
update public.semesters
   set current_week = least(20, greatest(1, floor((current_date - start_date) / 7) + 1))
 where is_current
   and current_week is null;
