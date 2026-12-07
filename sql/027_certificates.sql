-- 027_certificates.sql
-- 证书库：培训学时证书、技能等级培训证书。
-- 公开查询走 cert-query Edge Function（service_role 精确匹配），
-- 前端与管理端只允许管理员读写，防止匿名枚举。

create table if not exists public.certificates (
  id uuid primary key default gen_random_uuid(),
  cert_type text not null check (cert_type in ('training_hours', 'skill_level')),
  holder_name text not null,
  id_no text not null,
  cert_no text not null,
  title text not null,
  hours numeric(6,1),
  level text,
  issuer text,
  issue_date date,
  valid_until date,
  remark text,
  status text not null default 'valid' check (status in ('valid', 'revoked')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists certificates_type_no_key
  on public.certificates (cert_type, cert_no);
create index if not exists certificates_query_idx
  on public.certificates (cert_type, holder_name, id_no, cert_no);
create index if not exists certificates_created_idx
  on public.certificates (created_at desc);

alter table public.certificates enable row level security;

drop policy if exists certificates_admin_all on public.certificates;
create policy certificates_admin_all on public.certificates
  for all to authenticated
  using (is_admin())
  with check (is_admin());

comment on table public.certificates is '证书库：培训学时证书、技能等级培训证书；公开查询只走 cert-query 精确匹配';
