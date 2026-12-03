-- 013 借出申请人姓名 / 学号持久化
-- 说明：借出记录必须保存借出人姓名与学号 / 工号，不能只依赖 applicant_id 关联。
begin;

alter table public.asset_loans add column if not exists borrower_name text;
alter table public.asset_loans add column if not exists borrower_no text;

update public.asset_loans l
   set borrower_name = coalesce(nullif(trim(l.borrower_name), ''), p.full_name),
       borrower_no = coalesce(nullif(trim(l.borrower_no), ''), p.login_no)
  from public.profiles p
 where p.id = l.applicant_id
   and (l.borrower_name is null or trim(l.borrower_name) = ''
        or l.borrower_no is null or trim(l.borrower_no) = '');

alter table public.asset_loans alter column borrower_name set not null;
alter table public.asset_loans alter column borrower_no set not null;

-- 旧 6 参数版本与新的 9 参数版本并存会留下可被 authenticated 调用的旧入口，先移除。
drop function if exists public.fn_loan_submit(uuid, uuid, timestamptz, timestamptz, text, jsonb);

create or replace function public.fn_loan_submit(
  p_actor uuid,
  p_room_id uuid,
  p_borrow_at timestamptz,
  p_due_at timestamptz,
  p_purpose text,
  p_items jsonb,
  p_borrower_name text default null,
  p_borrower_no text default null,
  p_service boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_loan uuid; v_item record; v_ra public.room_assets; v_no text; v_total int := 0;
  v_profile record; v_borrower_name text; v_borrower_no text;
begin
  if not p_service then
    if auth.uid() is null or auth.uid() <> p_actor then
      raise exception 'actor_uid 与登录用户不一致' using errcode = '42501';
    end if;
  end if;
  perform public.fn_assert_actor(p_actor, array['admin','academic','teacher','student','counselor']);

  select full_name, login_no into v_profile from public.profiles where id = p_actor;
  v_borrower_name := coalesce(nullif(trim(p_borrower_name), ''), v_profile.full_name);
  v_borrower_no := coalesce(nullif(trim(p_borrower_no), ''), v_profile.login_no);
  if coalesce(v_borrower_name, '') = '' then raise exception '借出人姓名不能为空'; end if;
  if coalesce(v_borrower_no, '') = '' then raise exception '借出人学号 / 工号不能为空'; end if;
  if length(v_borrower_name) > 120 then raise exception '借出人姓名不能超过 120 字'; end if;
  if length(v_borrower_no) > 40 then raise exception '借出人学号 / 工号不能超过 40 字'; end if;

  if p_due_at <= p_borrow_at then raise exception '预计归还时间必须晚于借出时间'; end if;
  if coalesce(trim(p_purpose), '') = '' then raise exception '用途不能为空'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception '借出明细不能为空';
  end if;
  if not exists (select 1 from public.rooms where id = p_room_id and deleted_at is null) then
    raise exception '房间不存在或已停用';
  end if;

  v_no := 'J' || to_char(now(), 'YYYYMMDD') || lpad(nextval('public.seq_loan_no')::text, 4, '0');

  insert into public.asset_loans (loan_no, applicant_id, borrower_name, borrower_no, room_id, borrow_at, due_at, purpose, status)
  values (v_no, p_actor, v_borrower_name, v_borrower_no, p_room_id, p_borrow_at, p_due_at, trim(p_purpose), 'pending')
  returning id into v_loan;

  -- 同一资产多行先合并，并按 asset_id 排序加锁，避免死锁
  for v_item in
    select (x ->> 'asset_id')::uuid as asset_id, sum((x ->> 'qty')::int) as qty
    from jsonb_array_elements(p_items) x
    group by 1 order by 1
  loop
    if v_item.qty is null or v_item.qty <= 0 then raise exception '借出数量必须为正整数'; end if;

    select * into v_ra from public.room_assets
    where room_id = p_room_id and asset_id = v_item.asset_id
    for update;

    if not found then raise exception '房间内不存在该资产（asset_id=%）', v_item.asset_id; end if;
    if v_ra.qty - v_ra.reserved_qty < v_item.qty then
      raise exception '可用数量不足：资产 % 可用 %，申请 %',
        v_item.asset_id, v_ra.qty - v_ra.reserved_qty, v_item.qty using errcode = '23514';
    end if;

    update public.room_assets
       set reserved_qty = reserved_qty + v_item.qty, updated_at = now()
     where id = v_ra.id;

    insert into public.asset_loan_items (loan_id, asset_id, qty)
    values (v_loan, v_item.asset_id, v_item.qty);

    v_total := v_total + v_item.qty;
  end loop;

  perform public.fn_write_log(p_actor, 'submit', 'loan', 'asset_loan', v_loan::text,
    jsonb_build_object('loan_no', v_no, 'room_id', p_room_id, 'total_qty', v_total,
                       'borrower_name', v_borrower_name, 'borrower_no', v_borrower_no));

  return jsonb_build_object('ok', true, 'loan_id', v_loan, 'loan_no', v_no);
exception
  when others then
    raise;
end;
$$;

revoke all on function public.fn_loan_submit(uuid, uuid, timestamptz, timestamptz, text, jsonb, text, text, boolean) from public, authenticated;
grant execute on function public.fn_loan_submit(uuid, uuid, timestamptz, timestamptz, text, jsonb, text, text, boolean) to service_role;

commit;
