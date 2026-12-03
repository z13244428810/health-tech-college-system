// supabase/functions/asset-admin/index.ts
// 管理员资产台账：新增单个资产、删除资产。批量导入走 import-assets。

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import { requireUser, assertActor, serviceClient } from "../_shared/auth.ts";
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

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req, ["admin"]);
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

      case "delete": {
        const id = String(body.asset_id ?? "");
        assert(id, "缺少 asset_id");
        const { data: asset } = await db.from("assets").select("id, code, name").eq("id", id).maybeSingle();
        if (!asset) throw new HttpError(404, "NOT_FOUND", "资产不存在或已删除");

        const { count } = await db.from("asset_loan_items")
          .select("id", { head: true, count: "exact" })
          .eq("asset_id", id);
        if ((count ?? 0) > 0) {
          throw new HttpError(422, "BUSINESS_RULE", "该资产存在借出记录，不能删除；请先归还并清理借出历史");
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
