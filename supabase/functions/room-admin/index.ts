// supabase/functions/room-admin/index.ts
// 房间合并/删除/调拨提交/调拨审批；所有规则在数据库函数内再次校验。

import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor } from "../_shared/auth.ts";

interface Item {
  asset_id?: string;
  qty?: number;
}

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req, ["admin", "academic", "teacher"]);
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
    }>(req);
    assertActor(body.actor_uid, profile);

    switch (body.action) {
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
