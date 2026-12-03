-- 016 房间库存与台账总量同步
-- 单房间资产：房间库存 qty 应等于台账 quantity；历史上“总量 3、房间 1”的异常一次校正。
begin;

update public.room_assets ra
set qty = a.quantity, updated_at = now()
from public.assets a
where ra.asset_id = a.id
  and a.room_id = ra.room_id
  and ra.reserved_qty <= a.quantity
  and (select count(*) from public.room_assets ra2 where ra2.asset_id = a.id) = 1
  and ra.qty <> a.quantity;

insert into public.room_assets (room_id, asset_id, qty, reserved_qty)
select a.room_id, a.id, a.quantity, 0
from public.assets a
where a.room_id is not null
  and a.quantity > 0
  and not exists (select 1 from public.room_assets ra where ra.asset_id = a.id)
on conflict (room_id, asset_id) do nothing;

commit;
