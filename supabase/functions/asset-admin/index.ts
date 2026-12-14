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
  unit?: string | null;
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
    unit: textOrNull(input.unit, 10),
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
    .select("id, code, name, category, spec, unit, unit_price, quantity, room_id, owner_id, purchase_date, expiry_date, low_stock_threshold, status, note")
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
    unit: input.unit === undefined ? existing.unit : textOrNull(input.unit, 10),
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

async function assignAssetRoom(
  db: ReturnType<typeof serviceClient>,
  id: string,
  fromRoomId: string | null,
  toRoomId: string | null,
) {
  const { data: asset, error: assetError } = await db.from("assets")
    .select("id, code, name, quantity, room_id").eq("id", id).maybeSingle();
  if (assetError) throw new HttpError(500, "INTERNAL", `读取资产失败：${assetError.message}`);
  if (!asset) throw new HttpError(404, "NOT_FOUND", "资产不存在或已删除");

  const { data: distData, error: distError } = await db.from("room_assets")
    .select("room_id, qty, reserved_qty").eq("asset_id", id);
  if (distError) throw new HttpError(500, "INTERNAL", `读取房间库存失败：${distError.message}`);
  const dists = distData ?? [];

  if (toRoomId) {
    const { data: room } = await db.from("rooms").select("id, name")
      .eq("id", toRoomId).is("deleted_at", null).maybeSingle();
    if (!room) throw new HttpError(422, "BUSINESS_RULE", "目标房间不存在或已删除");
  }

  if (fromRoomId) {
    if (String(fromRoomId) === String(toRoomId || "")) {
      return { asset_id: id, from_room_id: fromRoomId, to_room_id: toRoomId, moved_qty: 0 };
    }
    const dist = dists.find((row: any) => String(row.room_id) === String(fromRoomId));
    if (!dist) throw new HttpError(422, "BUSINESS_RULE", "该房间没有对应的资产库存，请刷新后重试");
    const reserved = Number(dist.reserved_qty ?? 0);
    if (reserved > 0) {
      throw new HttpError(422, "BUSINESS_RULE", `该房间有 ${reserved} 件借出预占，请先处理借出再调整房间`);
    }
    const movedQty = Number(dist.qty ?? 0);
    const target = toRoomId ? dists.find((row: any) => String(row.room_id) === String(toRoomId)) : null;

    // 先移除原房间再并入目标房间：room_assets 触发器要求 Σqty ≤ assets.quantity，
    // 若先加目标再删来源，满量资产会在中间状态被触发器拦下。
    const { error: removeError } = await db.from("room_assets").delete()
      .eq("asset_id", id).eq("room_id", fromRoomId);
    if (removeError) throw new HttpError(500, "INTERNAL", `移除原房间库存失败：${removeError.message}`);

    if (toRoomId) {
      const writeError = target
        ? (await db.from("room_assets").update({
          qty: Number(target.qty ?? 0) + movedQty,
          updated_at: new Date().toISOString(),
        }).eq("asset_id", id).eq("room_id", toRoomId)).error
        : (await db.from("room_assets").insert({
          room_id: toRoomId, asset_id: id, qty: movedQty, reserved_qty: 0,
        })).error;
      if (writeError) {
        // 补偿：目标写入失败时把原房间库存放回去，避免资产凭空少一件。
        await db.from("room_assets").insert({
          room_id: fromRoomId, asset_id: id, qty: movedQty, reserved_qty: 0,
        });
        throw new HttpError(500, "INTERNAL", `写入目标房间库存失败：${writeError.message}`);
      }
    }

    if (String(asset.room_id || "") === String(fromRoomId)) {
      await db.from("assets").update({ room_id: toRoomId, updated_at: new Date().toISOString() }).eq("id", id);
    }
    return { asset_id: id, from_room_id: fromRoomId, to_room_id: toRoomId, moved_qty: movedQty };
  }

  if (dists.length > 0) {
    throw new HttpError(422, "BUSINESS_RULE", "该资产已有房间库存，请从对应房间行移动");
  }
  if (!toRoomId) {
    return { asset_id: id, from_room_id: null, to_room_id: null, moved_qty: 0 };
  }
  const quantity = Number(asset.quantity ?? 0);
  if (quantity <= 0) throw new HttpError(422, "BUSINESS_RULE", "资产数量为 0，无法分配房间");
  const { error: insertError } = await db.from("room_assets").insert({
    room_id: toRoomId, asset_id: id, qty: quantity, reserved_qty: 0,
  });
  if (insertError) throw new HttpError(500, "INTERNAL", `写入房间库存失败：${insertError.message}`);
  await db.from("assets").update({ room_id: toRoomId, updated_at: new Date().toISOString() }).eq("id", id);
  return { asset_id: id, from_room_id: null, to_room_id: toRoomId, moved_qty: quantity };
}

async function deleteAssets(
  db: ReturnType<typeof serviceClient>,
  ids: string[],
) {
  const { data: assets, error: loadError } = await db.from("assets")
    .select("id, code, name").in("id", ids);
  if (loadError) throw new HttpError(500, "INTERNAL", `读取资产失败：${loadError.message}`);
  if (!assets?.length) throw new HttpError(404, "NOT_FOUND", "选中的资产不存在或已删除");

  const { data: loanItems, error: itemsError } = await db.from("asset_loan_items")
    .select("id, asset_id, asset_loans(status, returned_at)").in("asset_id", ids);
  if (itemsError) throw new HttpError(500, "INTERNAL", `读取借出记录失败：${itemsError.message}`);
  const active = (loanItems ?? []).filter((row: any) => {
    const loan = Array.isArray(row.asset_loans) ? row.asset_loans[0] : row.asset_loans;
    return !["returned", "rejected", "cancelled"].includes(loan?.status);
  });
  if (active.length > 0) {
    throw new HttpError(422, "BUSINESS_RULE", `选中的资产还有 ${active.length} 条未结束的借出记录，请先归还或驳回后再删除`);
  }
  if ((loanItems ?? []).length > 0) {
    const { error: cleanError } = await db.from("asset_loan_items").delete().in("asset_id", ids);
    if (cleanError) throw new HttpError(500, "INTERNAL", `清理借出历史失败：${cleanError.message}`);
  }
  const { error: deleteError } = await db.from("assets").delete().in("id", ids);
  if (deleteError) throw new HttpError(422, "BUSINESS_RULE", `批量删除失败：${deleteError.message}`);
  return assets;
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
      asset_ids?: string[];
      from_room_id?: string | null;
      to_room_id?: string | null;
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

      case "assign_room": {
        const id = String(body.asset_id ?? "");
        assert(id, "缺少 asset_id");
        const fromRoomId = body.from_room_id ? String(body.from_room_id) : null;
        const toRoomId = body.to_room_id ? String(body.to_room_id) : null;
        const result = await assignAssetRoom(db, id, fromRoomId, toRoomId);
        await writeLog(db, {
          actor: profile, action: "move", module: "asset", entity: "asset",
          entityId: id, detail: result, ip: clientIp(req),
        });
        return ok(result, requestId);
      }

      case "delete_batch": {
        const ids = [...new Set((body.asset_ids ?? []).map((x) => String(x || "")).filter(Boolean))];
        assert(ids.length > 0, "请选择要删除的资产");
        assert(ids.length <= 500, "单次最多批量删除 500 项资产");
        const assets = await deleteAssets(db, ids);
        await writeLog(db, {
          actor: profile, action: "delete", module: "asset", entity: "assets",
          detail: { count: assets.length, assets: assets.map((a: any) => ({ id: a.id, code: a.code, name: a.name })) },
          ip: clientIp(req),
        });
        return ok({ deleted: assets.length, assets }, requestId);
      }

      default:
        throw new HttpError(400, "VALIDATION_FAILED", `未知 action：${body.action}`);
    }
  })
);
