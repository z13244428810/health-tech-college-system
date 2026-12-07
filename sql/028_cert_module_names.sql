-- 028_cert_module_names.sql
-- 证书模块名称由管理员自行设定，保存在 site_config.cert_names。
-- 默认名称：培训学时结业证书 / 培训技能等级证书。

alter table public.site_config
  add column if not exists cert_names jsonb not null
  default '{"training_hours":"培训学时结业证书","skill_level":"培训技能等级证书"}'::jsonb;

comment on column public.site_config.cert_names is '证书模块名称：training_hours / skill_level，管理员可随时修改';
