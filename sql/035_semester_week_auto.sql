-- 教学周：手动设定 + 时间锚点自动推进
-- 规则：设置 current_week 时记录 week_set_at；之后每过 7 天自动 +1 周，直到学期总周数上限。
-- 没有手动设置过的学期，按 start_date 推算。

alter table public.semesters add column if not exists week_set_at timestamptz;

-- 已有手动周数的，用当前时间做锚点（保留现有周数，从现在起自动推进）
update public.semesters
   set week_set_at = now()
 where current_week is not null
   and week_set_at is null;

create or replace function public.fn_semester_total_weeks(p_semester uuid)
returns int
language sql
stable
as $$
  select greatest(1, least(20, ceil((coalesce(end_date, start_date + 140) - start_date + 1) / 7.0)::int))
    from public.semesters where id = p_semester;
$$;

create or replace function public.fn_semester_week(p_semester uuid, p_date date default current_date)
returns int
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_sem public.semesters;
  v_total int;
  v_week int;
begin
  select * into v_sem from public.semesters where id = p_semester;
  if not found then return 1; end if;
  v_total := public.fn_semester_total_weeks(p_semester);

  if v_sem.week_set_at is not null and v_sem.current_week is not null then
    v_week := v_sem.current_week + floor((p_date - v_sem.week_set_at::date) / 7.0)::int;
  else
    v_week := floor((p_date - v_sem.start_date) / 7.0)::int + 1;
  end if;

  return least(v_total, greatest(1, v_week));
end;
$$;

-- 设置当前周（管理员 / 教务），写入锚点时间并留痕
create or replace function public.fn_semester_set_week(
  p_actor uuid, p_semester uuid, p_week int
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role public.app_role;
  v_total int;
  v_old int;
begin
  v_role := public.fn_assert_actor(p_actor, array['admin', 'academic']);
  if v_role not in ('admin', 'academic') then
    raise exception '仅管理员或教务可设置教学周';
  end if;

  v_total := public.fn_semester_total_weeks(p_semester);
  if p_week is null or p_week < 1 or p_week > v_total then
    raise exception '当前周需为 1-% 的整数', v_total;
  end if;

  select current_week into v_old from public.semesters where id = p_semester;
  if not found then
    raise exception '学期不存在';
  end if;

  update public.semesters
     set current_week = p_week, week_set_at = now()
   where id = p_semester;

  perform public.fn_write_log(
    p_actor, 'update', 'schedule', 'semester', p_semester::text,
    jsonb_build_object('from_week', v_old, 'to_week', p_week, 'auto_advance', true)
  );

  return jsonb_build_object(
    'ok', true,
    'current_week', p_week,
    'week_set_at', now(),
    'effective_week', public.fn_semester_week(p_semester, current_date),
    'total_weeks', v_total
  );
end;
$$;

revoke all on function public.fn_semester_set_week(uuid, uuid, int) from public;
grant execute on function public.fn_semester_set_week(uuid, uuid, int) to authenticated;
revoke all on function public.fn_semester_week(uuid, date) from public;
grant execute on function public.fn_semester_week(uuid, date) to authenticated;
revoke all on function public.fn_semester_total_weeks(uuid) from public;
grant execute on function public.fn_semester_total_weeks(uuid) to authenticated;
