-- 019 站内信管理、公告栏/公示栏与发放人员权限
-- 1) site_config 保存“站内信发放人员”“公告/公示发布人员”
-- 2) notifications 增加 publisher_id，用于按批次编辑/删除
-- 3) notices 公告与公示统一表，按角色/班级/指定人员控制可见，并支持指定不可见人员

alter table public.site_config
  add column if not exists notification_senders uuid[] not null default '{}',
  add column if not exists notice_publishers uuid[] not null default '{}';

alter table public.notifications
  add column if not exists publisher_id uuid references public.profiles (id) on delete set null;

create index if not exists ix_notifications_publisher
  on public.notifications (publisher_id, created_at desc);

create table if not exists public.notices (
  id                 uuid primary key default gen_random_uuid(),
  kind               text not null check (kind in ('notice', 'publicity')),
  title              text not null,
  body               text not null,
  publisher_id       uuid not null references public.profiles (id) on delete restrict,
  status             text not null default 'published' check (status in ('published', 'draft', 'archived')),
  visible_all        boolean not null default true,
  visible_roles      text[] not null default '{}',
  visible_class_ids  uuid[] not null default '{}',
  visible_user_ids   uuid[] not null default '{}',
  hidden_user_ids    uuid[] not null default '{}',
  published_at       timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists ix_notices_kind_time on public.notices (kind, published_at desc);
create index if not exists ix_notices_publisher on public.notices (publisher_id, created_at desc);
create index if not exists ix_notices_visible_roles on public.notices using gin (visible_roles);
create index if not exists ix_notices_visible_classes on public.notices using gin (visible_class_ids);
create index if not exists ix_notices_visible_users on public.notices using gin (visible_user_ids);
create index if not exists ix_notices_hidden_users on public.notices using gin (hidden_user_ids);

alter table public.notices enable row level security;

drop policy if exists notices_select on public.notices;
create policy notices_select on public.notices
for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_admin()
    or publisher_id = auth.uid()
    or (
      status = 'published'
      and not (auth.uid() = any(hidden_user_ids))
      and (
        visible_all
        or public.current_role()::text = any(visible_roles)
        or exists (
          select 1 from public.profiles p
          where p.id = auth.uid() and p.class_id = any(visible_class_ids)
        )
        or auth.uid() = any(visible_user_ids)
      )
    )
  )
);

-- 默认让所有角色都能看到公告/公示页面；具体内容仍受上面的可见范围控制。
update public.site_config
set role_permissions = (
  select jsonb_object_agg(
    key,
    coalesce(value, '{}'::jsonb) || '{"notice":"view","publicity":"view"}'::jsonb
  )
  from jsonb_each(role_permissions)
)
where role_permissions <> '{}'::jsonb;
