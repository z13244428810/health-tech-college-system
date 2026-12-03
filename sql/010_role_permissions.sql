-- 010 角色页面权限：管理员可在系统内配置教师/教务/学生的页面访问权限
alter table public.site_config
  add column if not exists role_permissions jsonb not null default '{}'::jsonb;

comment on column public.site_config.role_permissions is
  '管理员配置的非管理员页面访问权限，形如 {"teacher":["dashboard","assets"],"academic":[...],"student":[...]}';
