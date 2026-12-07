-- 029_cert_proof_names.sql
-- 两个证明模块名称：参训学习证明 / 课程完成证明。
-- 管理端仍可在“证明管理 → 修改模块名称”随时调整。

alter table public.site_config
  alter column cert_names set default
  '{"training_hours":"参训学习证明","skill_level":"课程完成证明"}'::jsonb;

update public.site_config
set cert_names = '{"training_hours":"参训学习证明","skill_level":"课程完成证明"}'::jsonb
where id = 1;

comment on column public.site_config.cert_names is
  '证明模块名称：training_hours=参训学习证明 / skill_level=课程完成证明，管理员可随时修改';
