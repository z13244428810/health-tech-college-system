// supabase/functions/asset-repair-action/index.ts
// 报修提交、状态流转、审批流程、补录关联与管理员删除。
// 状态机由 fn_repair_transition / fn_repair_link 保证，审批步骤由 fn_repair_step_* 保证。

import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";

const ACTIONS = new Set([
  "create",
  "accept", "reject", "assign", "transfer", "hold", "resume",
  "start", "complete", "confirm", "close", "comment", "link",
  "step_add", "step_assign", "step_remove", "step_approve", "step_reject",
  "delete",
]);

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    const body = await readJson<{
      actor_uid?: string;
      repair_id?: string;
      action?: string;
      payload?: Record<string, unknown>;
      approver_id?: string;
      step_id?: string;
      note?: string;
    }>(req);
    assertActor(body.actor_uid, profile);
    assert(body.action && ACTIONS.has(body.action), `未知 action：${body.action}`);

    const action = body.action!;

    // 指定审批人可能只有报修“查看”权限，审批当前步骤由数据库校验身份，不要求页面操作权限。
    if (action !== "step_approve" && action !== "step_reject") {
      const level = action === "create" ? "view" : "operate";
      await assertModulePermission(db, profile, "repairs", level);
    }

    if (action === "create") {
      const p = body.payload ?? {};
      assert(typeof p.room_id === "string" && p.room_id, "缺少所在房间");
      assert(typeof p.item_name === "string" && p.item_name.trim(), "缺少报修物品");
      assert(typeof p.description === "string" && p.description.trim(), "缺少故障描述");
      const urgency = p.urgency === "urgent" ? "urgent" : "normal";
      const assetId = typeof p.asset_id === "string" && p.asset_id ? p.asset_id : null;

      const { data: room, error: roomError } = await db.from("rooms")
        .select("id").eq("id", p.room_id).is("deleted_at", null).maybeSingle();
      if (roomError) throw new HttpError(500, "INTERNAL", "读取房间失败");
      if (!room) throw new HttpError(422, "BUSINESS_RULE", "房间不存在或已删除");
      if (assetId) {
        const { data: asset } = await db.from("assets").select("id").eq("id", assetId).is("deleted_at", null).maybeSingle();
        if (!asset) throw new HttpError(422, "BUSINESS_RULE", "资产不存在或已删除");
      }

      const { data, error } = await db.from("asset_repairs").insert({
        reporter_id: profile.id,
        room_id: p.room_id,
        asset_id: assetId,
        asset_code: typeof p.asset_code === "string" ? p.asset_code.trim() || null : null,
        item_name: String(p.item_name).trim(),
        contact_phone: typeof p.contact_phone === "string" ? p.contact_phone.trim() || null : null,
        fault_type: typeof p.fault_type === "string" ? p.fault_type.trim() || null : null,
        description: String(p.description).trim(),
        urgency,
        expected_at: typeof p.expected_at === "string" && p.expected_at ? p.expected_at : null,
        status: "submitted",
      }).select("*").single();
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      return ok(data, requestId);
    }

    if (action === "step_add" || action === "step_assign" || action === "step_remove") {
      if (profile.role !== "admin") throw new HttpError(403, "FORBIDDEN", "仅管理员可设置报修审批流程");
      if (action === "step_add") {
        assert(body.repair_id, "缺少 repair_id");
        assert(body.approver_id, "缺少 approver_id");
        const { data, error } = await db.rpc("fn_repair_step_add", {
          p_actor: profile.id, p_repair_id: body.repair_id,
          p_approver_id: body.approver_id, p_note: body.note ?? null,
        });
        if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
        return ok(data, requestId);
      }
      assert(body.step_id, "缺少 step_id");
      if (action === "step_assign") {
        assert(body.approver_id, "缺少 approver_id");
        const { data, error } = await db.rpc("fn_repair_step_assign", {
          p_actor: profile.id, p_step_id: body.step_id, p_approver_id: body.approver_id,
        });
        if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
        return ok(data, requestId);
      }
      const { data, error } = await db.rpc("fn_repair_step_remove", {
        p_actor: profile.id, p_step_id: body.step_id,
      });
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      return ok(data, requestId);
    }

    if (action === "step_approve" || action === "step_reject") {
      assert(body.step_id, "缺少 step_id");
      const approve = action === "step_approve";
      if (!approve) assert(body.note?.trim(), "驳回必须填写理由");
      const { data, error } = await db.rpc("fn_repair_step_decide", {
        p_actor: profile.id, p_step_id: body.step_id,
        p_approve: approve, p_note: body.note ?? null,
      });
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      return ok(data, requestId);
    }

    assert(body.repair_id, "缺少 repair_id");

    if (action === "delete") {
      if (profile.role !== "admin") throw new HttpError(403, "FORBIDDEN", "仅管理员可删除报修记录");
      const { data, error } = await db.rpc("fn_repair_delete", {
        p_actor: profile.id, p_repair_id: body.repair_id,
      });
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      return ok(data, requestId);
    }

    if (action === "link") {
      const assetId = body.payload?.asset_id;
      assert(typeof assetId === "string" && assetId, "补录关联需要 payload.asset_id");
      const { data, error } = await db.rpc("fn_repair_link", {
        p_actor: profile.id,
        p_repair_id: body.repair_id,
        p_asset_id: assetId,
      });
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      return ok(data, requestId);
    }

    if (action === "complete") {
      const { data: completing, error: completeError } = await db.rpc("fn_repair_complete", {
        p_actor: profile.id,
        p_repair_id: body.repair_id,
        p_note: typeof body.payload?.note === "string" ? body.payload.note : null,
        p_cost: body.payload?.cost ?? null,
      });
      if (completeError) throw new HttpError(422, "BUSINESS_RULE", completeError.message);
      return ok(completing, requestId);
    }

    const { data, error } = await db.rpc("fn_repair_transition", {
      p_actor: profile.id,
      p_repair_id: body.repair_id,
      p_action: action,
      p_payload: body.payload ?? {},
    });
    if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);

    // 管理员直接受理 / 驳回时，尚未处理的指派步骤统一标记为跳过，避免遗留“待审批”。
    if (action === "accept" || action === "reject") {
      await db.rpc("fn_repair_skip_steps", {
        p_repair_id: body.repair_id,
        p_note: action === "accept" ? "管理员直接受理" : "管理员直接驳回",
      });
    }
    return ok(data, requestId);
  })
);
