-- =============================================================================
-- 健康科技学院综合管理系统 · 006 Storage 桶与策略
-- 说明：业务文件全部私有，通过 Edge Function 生成短期签名 URL；
--       仅 Logo 桶公开读，前端可直接显示。
-- =============================================================================

begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('branding', 'branding', true, 2097152,
   array['image/png','image/jpeg','image/webp']),
  ('attachments', 'attachments', false, null,
   array['image/png','image/jpeg','image/webp','image/heic','video/mp4','application/pdf']),
  ('imports', 'imports', false, null,
   array['text/csv','application/vnd.ms-excel',
         'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  ('exports', 'exports', false, null,
   array['text/csv','application/vnd.ms-excel',
         'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do nothing;

-- 公开读：仅品牌 Logo
drop policy if exists branding_public_read on storage.objects;
create policy branding_public_read on storage.objects
for select to anon, authenticated
using (bucket_id = 'branding');

-- 附件：登录用户只能上传到自己的 uid 目录
drop policy if exists attachments_insert_own on storage.objects;
create policy attachments_insert_own on storage.objects
for insert to authenticated
with check (
  bucket_id = 'attachments'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- 附件：本人可读、可改、可删
drop policy if exists attachments_select_own on storage.objects;
create policy attachments_select_own on storage.objects
for select to authenticated
using (bucket_id = 'attachments' and owner_id = auth.uid()::text);

drop policy if exists attachments_update_own on storage.objects;
create policy attachments_update_own on storage.objects
for update to authenticated
using (bucket_id = 'attachments' and owner_id = auth.uid()::text)
with check (bucket_id = 'attachments' and owner_id = auth.uid()::text);

drop policy if exists attachments_delete_own on storage.objects;
create policy attachments_delete_own on storage.objects
for delete to authenticated
using (bucket_id = 'attachments' and owner_id = auth.uid()::text);

-- 管理员可读取全部附件元数据（实际下载仍建议走签名 URL）
drop policy if exists attachments_select_admin on storage.objects;
create policy attachments_select_admin on storage.objects
for select to authenticated
using (bucket_id = 'attachments' and public.is_admin());

-- imports / exports / branding 不开放前端写，只能由 Edge Function（service_role）写入

commit;
