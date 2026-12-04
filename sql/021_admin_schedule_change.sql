-- 021 管理员可代任意教师提交调窜课
begin;

drop policy if exists schedule_changes_insert on public.schedule_changes;
create policy schedule_changes_insert on public.schedule_changes
for insert to authenticated
with check (
  public.is_active_user()
  and status = 'pending_academic'
  and (
    (public.current_role() = 'teacher' and teacher_id = auth.uid())
    or (
      public.is_admin()
      and exists (
        select 1 from public.profiles p
        where p.id = teacher_id
          and p.is_active
          and p.role = 'teacher'
      )
    )
  )
);

commit;
