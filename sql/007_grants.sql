-- 007_grants.sql
-- 作用：为 PostgREST / Edge Functions 补齐 public schema 的表、序列与函数权限。
-- 背景：RLS 只负责“行级可见性”，不代表角色自动拥有表级 SELECT/INSERT 权限；
--       Supabase 新项目不会自动为 public 表授予 authenticated / service_role 权限。
-- 幂等：可重复执行。

grant usage on schema public to anon, authenticated, service_role;

-- 登录用户：表级读写交给 RLS 策略做行级裁决
grant select, insert, update, delete on all tables in schema public to authenticated;

-- 服务端：Edge Functions 需要完整读写（仍不绕过显式 GRANT）
grant all privileges on all tables in schema public to service_role;

-- 匿名访问：仅站点配置需要公开读取
grant select on public.site_config to anon;

grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;

-- 未来新增表/序列时保持同样授权
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public
  grant all privileges on tables to service_role;
alter default privileges in schema public
  grant usage, select on sequences to authenticated, service_role;
alter default privileges in schema public
  grant execute on functions to authenticated, service_role;
