-- 资产增加「计量单位」字段，并同步到台账视图

alter table public.assets add column if not exists unit text;

comment on column public.assets.unit is '计量单位，如 个/台/套/把/卷';

-- 台账视图带出单位（保持原排序与聚合口径）
create or replace view public.v_asset_ledger as
select
  a.id, a.code, a.name, a.category, a.spec, a.unit, a.unit_price, a.quantity, a.total_price,
  coalesce(sum(ra.qty), 0)::int as distributed_qty,
  (a.quantity - coalesce(sum(ra.qty), 0))::int as undistributed_qty,
  a.low_stock_threshold,
  (a.quantity <= a.low_stock_threshold) as low_stock,
  a.room_id, r.name as room_name,
  a.owner_id, m.full_name as owner_name,
  a.purchase_date, a.expiry_date, a.status, a.note
from public.assets a
left join public.room_assets ra on ra.asset_id = a.id
left join public.rooms r on r.id = a.room_id
left join public.v_members m on m.id = a.owner_id
group by a.id, r.name, m.full_name;

alter view public.v_asset_ledger set (security_invoker = true);
grant select on public.v_asset_ledger to authenticated;
