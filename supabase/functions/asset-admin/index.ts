// supabase/functions/asset-admin/index.ts
// 管理员资产台账：新增单个资产、删除资产。批量导入走 import-assets。

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import { requireUser, assertActor, serviceClient, assertModulePermission } from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";

interface AssetInput {
  code?: string | null;
  name?: string;
  category?: string | null;
  spec?: string | null;
  unit_price?: number | string;
  quantity?: number | string;
  room_id?: string | null;
  owner_id?: string | null;
  purchase_date?: string | null;
  expiry_date?: string | null;
  low_stock_threshold?: number | string;
  status?: string | null;
  note?: string | null;
}

function textOrNull(value: unknown, max = 200): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return v ? v.slice(0, max) : null;
}

async function createAsset(db: ReturnType<typeof serviceClient>, input: AssetInput) {
  const name = String(input.name ?? "").trim();
  assert(name.length >= 1 && name.length <= 120, "品名必填，且不超过 120 字");
  const unitPrice = Number(input.unit_price ?? 0);
  const quantity = Number(input.quantity ?? 0);
  assert(Number.isFinite(unitPrice) && unitPrice >= 0, "单价必须是非负数字");
  assert(Number.isInteger(quantity) && quantity >= 0 && quantity <= 1_000_000, "数量必须是非负整数");

  const code = textOrNull(input.code, 80);
  if (code) {
    const { data: dup } = await db.from("assets").select("id").eq("code", code).maybeSingle();
    if (dup) throw new HttpError(409, "CONFLICT", `资产编号 ${code} 已存在`);
  }

  const roomId = input.room_id ? String(input.room_id) : null;
  if (roomId) {
    const { data: room } = await db.from("rooms").select("id").eq("id", roomId).is("deleted_at", null).maybeSingle();
    if (!room) throw new HttpError(422, "BUSINESS_RULE", "房间不存在或已删除");
  }

  const { data: asset, error } = await db.from("assets").insert({
    code,
    name,
    category: textOrNull(input.category, 60),
    spec: textOrNull(input.spec, 120),
    unit_price: unitPrice,
    quantity,
    room_id: roomId,
    owner_id: input.owner_id || null,
    purchase_date: input.purchase_date || null,
    expiry_date: input.expiry_date || null,
    low_stock_threshold: Number(input.low_stock_threshold ?? 0),
    note: textOrNull(input.note, 500),
  }).select("id, code, name").single();

  if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);

  if (roomId && quantity > 0) {
    const { error: distError } = await db.from("room_assets").insert({
      room_id: roomId,
      asset_id: asset.id,
      qty: quantity,
      reserved_qty: 0,
    });
    if (distError) {
      await db.from("assets").delete().eq("id", asset.id);
      throw new HttpError(400, "VALIDATION_FAILED", `房间分布写入失败：${distError.message}`);
    }
  }

  return asset;
}

async function updateAsset(db: ReturnType<typeof serviceClient>, id: string, input: AssetInput) {
  const { data: existing, error: loadError } = await db.from("assets")
    .select("id, code, name, category, spec, unit_price, quantity, room_id, owner_id, purchase_date, expiry_date, low_stock_threshold, status, note")
    .eq("id", id).maybeSingle();
  if (loadError) throw new HttpError(500, "INTERNAL", `读取资产失败：${loadError.message}`);
  if (!existing) throw new HttpError(404, "NOT_FOUND", "资产不存在或已删除");

  const name = input.name === undefined ? existing.name : String(input.name ?? "").trim();
  assert(name.length >= 1 && name.length <= 120, "品名必填，且不超过 120 字");
  const unitPrice = input.unit_price === undefined ? Number(existing.unit_price) : Number(input.unit_price);
  const quantity = input.quantity === undefined ? Number(existing.quantity) : Number(input.quantity);
  assert(Number.isFinite(unitPrice) && unitPrice >= 0, "单价必须是非负数字");
  assert(Number.isInteger(quantity) && quantity >= 0 && quantity <= 1_000_000, "数量必须是非负整数");
  const threshold = input.low_stock_threshold === undefined
    ? Number(existing.low_stock_threshold)
    : Number(input.low_stock_threshold);
  assert(Number.isInteger(threshold) && threshold >= 0, "低库存阈值必须是非负整数");
  const status = input.status === undefined || input.status === null
    ? existing.status : String(input.status);
  assert(["active", "scrapped", "lost"].includes(status), "资产状态只能是 active / scrapped / lost");

  const code = input.code === undefined ? existing.code : textOrNull(input.code, 80);
  if (code && code !== existing.code) {
    const { data: dup } = await db.from("assets").select("id").eq("code", code).neq("id", id).maybeSingle();
    if (dup) throw new HttpError(409, "CONFLICT", `资产编号 ${code} 已存在`);
  }

  const roomId = input.room_id === undefined ? existing.room_id : (input.room_id ? String(input.room_id) : null);
  if (roomId && roomId !== existing.room_id) {
    const { data: room } = await db.from("rooms").select("id").eq("id", roomId).is("deleted_at", null).maybeSingle();
    if (!room) throw new HttpError(422, "BUSINESS_RULE", "房间不存在或已删除");
  }
  const ownerId = input.owner_id === undefined ? existing.owner_id : (input.owner_id ? String(input.owner_id) : null);
  if (ownerId && ownerId !== existing.owner_id) {
    const { data: owner } = await db.from("profiles").select("id").eq("id", ownerId).eq("is_active", true).maybeSingle();
    if (!owner) throw new HttpError(422, "BUSINESS_RULE", "责任人不存在或账号已停用");
  }

  const { data: dist } = await db.from("room_assets").select("room_id, qty, reserved_qty").eq("asset_id", id);
  const dists = dist ?? [];
  const distributed = dists.reduce((sum: number, row: { qty?: number }) => sum + Number(row.qty ?? 0), 0);
  const singleRoomSync = Boolean(roomId) && dists.length === 1;
  const reserved = singleRoomSync ? Number(dists[0].reserved_qty ?? 0) : 0;
  if (singleRoomSync) {
    if (quantity < reserved) {
      throw new HttpError(422, "BUSINESS_RULE", `该房间已有 ${reserved} 件借出预占，房间数量不能低于预占数量`);
    }
  } else if (quantity < distributed) {
    throw new HttpError(422, "BUSINESS_RULE", `资产总量不能小于已分布数量 ${distributed}`);
  }

  const patch = {
    code,
    name,
    category: input.category === undefined ? existing.category : textOrNull(input.category, 60),
    spec: input.spec === undefined ? existing.spec : textOrNull(input.spec, 120),
    unit_price: unitPrice,
    quantity,
    room_id: roomId,
    owner_id: ownerId,
    purchase_date: input.purchase_date === undefined ? existing.purchase_date : (input.purchase_date || null),
    expiry_date: input.expiry_date === undefined ? existing.expiry_date : (input.expiry_date || null),
    low_stock_threshold: threshold,
    status,
    note: input.note === undefined ? existing.note : textOrNull(input.note, 500),
    updated_at: new Date().toISOString(),
  };

  const { data: asset, error } = await db.from("assets").update(patch).eq("id", id)
    .select("id, code, name, quantity, unit_price, room_id, status").single();
  if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);

  // 单房间资产：台账数量即该房间库存，编辑时同步 room_assets，避免“总量 3、房间只有 1”。
  if (roomId) {
    if (dists.length === 0) {
      const { error: syncError } = await db.from("room_assets").insert({
        room_id: roomId, asset_id: id, qty: quantity, reserved_qty: 0,
      });
      if (syncError) throw new HttpError(400, "VALIDATION_FAILED", `房间库存同步失败：${syncError.message}`);
    } else if (dists.length === 1) {
      const { error: syncError } = await db.from("room_assets").update({
        room_id: roomId, qty: quantity, updated_at: new Date().toISOString(),
      }).eq("asset_id", id);
      if (syncError) throw new HttpError(400, "VALIDATION_FAILED", `房间库存同步失败：${syncError.message}`);
    }
  }

  return {
    asset,
    before: {
      code: existing.code, name: existing.name, quantity: existing.quantity,
      unit_price: existing.unit_price, room_id: existing.room_id,
      owner_id: existing.owner_id, status: existing.status,
    },
    after: patch,
  };
}

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "assets", "operate");
    const body = await readJson<{
      actor_uid?: string;
      action?: string;
      asset?: AssetInput;
      asset_id?: string;
    }>(req);
    assertActor(body.actor_uid, profile);

    switch (body.action) {
      case "create": {
        const asset = await createAsset(db, body.asset ?? {});
        await writeLog(db, {
          actor: profile, action: "create", module: "asset", entity: "asset",
          entityId: asset.id, detail: { code: asset.code, name: asset.name }, ip: clientIp(req),
        });
        return ok({ asset }, requestId);
      }

      case "update": {
        const id = String(body.asset_id ?? "");
        assert(id, "缺少 asset_id");
        const result = await updateAsset(db, id, body.asset ?? {});
        await writeLog(db, {
          actor: profile, action: "update", module: "asset", entity: "asset",
          entityId: id,
          detail: { before: result.before, after: result.after, changed: Object.keys(body.asset ?? {}) },
          ip: clientIp(req),
        });
        return ok({ asset: result.asset }, requestId);
      }

      case "delete": {
        const id = String(body.asset_id ?? "");
        assert(id, "缺少 asset_id");
        const { data: asset } = await db.from("assets").select("id, code, name").eq("id", id).maybeSingle();
        if (!asset) throw new HttpError(404, "NOT_FOUND", "资产不存在或已删除");

        // 只有未结束的借出会阻止删除；已归还/已驳回/已取消的历史明细在删除时一并清理，
        // 借出单头和审批记录仍保留，避免“已还完却永远删不掉”。
        const { data: loanItems, error: itemsError } = await db.from("asset_loan_items")
          .select("id, loan_id, asset_loans(status, returned_at)")
          .eq("asset_id", id);
        if (itemsError) throw new HttpError(500, "INTERNAL", `读取借出记录失败：${itemsError.message}`);
        const active = (loanItems ?? []).filter((row: any) => {
          const loan = Array.isArray(row.asset_loans) ? row.asset_loans[0] : row.asset_loans;
          const status = loan?.status;
          return !["returned", "rejected", "cancelled"].includes(status);
        });
        if (active.length > 0) {
          throw new HttpError(422, "BUSINESS_RULE", `该资产还有 ${active.length} 条未结束的借出记录，请先归还或驳回后再删除`);
        }
        if ((loanItems ?? []).length > 0) {
          const { error: cleanError } = await db.from("asset_loan_items")
            .delete().eq("asset_id", id);
          if (cleanError) throw new HttpError(500, "INTERNAL", `清理借出历史失败：${cleanError.message}`);
        }

        const { error } = await db.from("assets").delete().eq("id", id);
        if (error) throw new HttpError(422, "BUSINESS_RULE", `删除失败：${error.message}`);
        await writeLog(db, {
          actor: profile, action: "delete", module: "asset", entity: "asset",
          entityId: id, detail: { code: asset.code, name: asset.name }, ip: clientIp(req),
        });
        return ok({ deleted: true, asset_id: id }, requestId);
      }

      default:
        throw new HttpError(400, "VALIDATION_FAILED", `未知 action：${body.action}`);
    }
  })
);
