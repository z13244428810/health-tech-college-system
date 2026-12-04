// supabase/functions/room-admin/index.ts
// 房间合并/删除/调拨提交/调拨审批；所有规则在数据库函数内再次校验。

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";

interface Item {
  asset_id?: string;
  qty?: number;
}

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "rooms", "operate");
    const body = await readJson<{
      actor_uid?: string;
      action?: string;
      from_room_id?: string;
      to_room_id?: string;
      reason?: string;
      items?: Item[];
      transfer_id?: string;
      decision?: "approve" | "reject";
      note?: string;
      room_id?: string;
      room?: { code?: string; name?: string; building?: string; floor?: string; room_type?: string; owner_id?: string | null; note?: string | null };
    }>(req);
    assertActor(body.actor_uid, profile);

    switch (body.action) {
      case "create": {
        assert(profile.role === "admin", "仅管理员可新增房间", "FORBIDDEN", 403);
        const room = body.room ?? {};
        const code = String(room.code ?? "").trim();
        const name = String(room.name ?? "").trim();
        assert(code.length >= 1 && code.length <= 40, "房间编号必填，且不超过 40 字");
        assert(name.length >= 1 && name.length <= 80, "房间名称必填，且不超过 80 字");
        const { data: dup } = await db.from("rooms").select("id").eq("code", code).is("deleted_at", null).maybeSingle();
        if (dup) throw new HttpError(409, "CONFLICT", `房间编号 ${code} 已存在`);
        const { data, error } = await db.from("rooms").insert({
          code, name,
          building: room.building ? String(room.building).trim() : null,
          floor: room.floor ? String(room.floor).trim() : null,
          room_type: room.room_type ? String(room.room_type).trim() : null,
          owner_id: room.owner_id || null,
          note: room.note ? String(room.note).trim() : null,
          is_active: true,
        }).select("id, code, name").single();
        if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);
        await writeLog(db, {
          actor: profile, action: "create", module: "room", entity: "room",
          entityId: data.id, detail: { code, name }, ip: clientIp(req),
        });
        return ok({ room: data }, requestId);
      }

      case "update": {
        assert(profile.role === "admin", "仅管理员可编辑房间", "FORBIDDEN", 403);
        assert(body.room_id, "缺少 room_id");
        const room = body.room ?? {};
        const code = String(room.code ?? "").trim();
        const name = String(room.name ?? "").trim();
        assert(code.length >= 1 && code.length <= 40, "房间编号必填，且不超过 40 字");
        assert(name.length >= 1 && name.length <= 80, "房间名称必填，且不超过 80 字");
        const { data: dup } = await db.from("rooms").select("id").eq("code", code).is("deleted_at", null).neq("id", body.room_id).maybeSingle();
        if (dup) throw new HttpError(409, "CONFLICT", `房间编号 ${code} 已存在`);
        const { data, error } = await db.from("rooms").update({
          code, name,
          building: room.building ? String(room.building).trim() : null,
          floor: room.floor ? String(room.floor).trim() : null,
          room_type: room.room_type ? String(room.room_type).trim() : null,
          owner_id: room.owner_id || null,
          note: room.note ? String(room.note).trim() : null,
        }).eq("id", body.room_id).select("id, code, name").single();
        if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);
        await writeLog(db, {
          actor: profile, action: "update", module: "room", entity: "room",
          entityId: body.room_id, detail: { code, name }, ip: clientIp(req),
        });
        return ok({ room: data }, requestId);
      }

      case "merge": {
        assert(profile.role === "admin", "仅管理员可合并房间", "FORBIDDEN", 403);
        assert(body.from_room_id && body.to_room_id, "缺少源/目标房间");
        const { data, error } = await db.rpc("fn_room_merge", {
          p_actor: profile.id,
          p_from: body.from_room_id,
          p_to: body.to_room_id,
        });
        if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
        return ok(data, requestId);
      }

      case "delete": {
        assert(profile.role === "admin", "仅管理员可删除房间", "FORBIDDEN", 403);
        assert(body.from_room_id, "缺少房间 ID");
        const { data, error } = await db.rpc("fn_room_delete", {
          p_actor: profile.id,
          p_room_id: body.from_room_id,
        });
        if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
        return ok(data, requestId);
      }

      case "transfer_submit": {
        assert(body.from_room_id && body.to_room_id, "缺少源/目标房间");
        assert(body.reason?.trim(), "调拨原因必填");
        const items = body.items ?? [];
        assert(items.length > 0, "调拨明细不能为空");
        for (const it of items) {
          assert(it.asset_id, "明细缺少 asset_id");
          assert(Number.isInteger(Number(it.qty)) && Number(it.qty) > 0, "调拨数量必须为正整数");
        }
        const { data, error } = await db.rpc("fn_room_transfer_submit", {
          p_actor: profile.id,
          p_from: body.from_room_id,
          p_to: body.to_room_id,
          p_reason: body.reason,
          p_items: items,
        });
        if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
        return ok(data, requestId);
      }

      case "transfer_decide": {
        assert(profile.role === "admin", "仅管理员可审批调拨", "FORBIDDEN", 403);
        assert(body.transfer_id, "缺少 transfer_id");
        assert(body.decision === "approve" || body.decision === "reject", "decision 只能是 approve/reject");
        const { data, error } = await db.rpc("fn_room_transfer_decide", {
          p_actor: profile.id,
          p_transfer_id: body.transfer_id,
          p_approve: body.decision === "approve",
          p_note: body.note ?? null,
        });
        if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
        return ok(data, requestId);
      }

      default:
        throw new HttpError(400, "VALIDATION_FAILED", `未知 action：${body.action}`);
    }
  })
);
