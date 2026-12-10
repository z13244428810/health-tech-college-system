// supabase/functions/asset-loan-step/index.ts
// 管理员指定 / 改派 / 删除借出审批步骤；被指派人或管理员审批当前步骤。
import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    const body = await readJson<{
      actor_uid?: string;
      action?: "add" | "assign" | "remove" | "decide";
      loan_id?: string;
      step_id?: string;
      approver_id?: string;
      approve?: boolean;
      note?: string;
    }>(req);
    assertActor(body.actor_uid, profile);
    assert(["add", "assign", "remove", "decide"].includes(body.action ?? ""), "action 不合法");

    // 被房间责任人指派的审批步骤，即使该角色默认没有借出操作权限，也允许本人审批；
    // 其他操作仍按模块权限校验，管理员不受限制。
    if (profile.role !== "admin") {
      let assignedApprover = false;
      if (body.action === "decide" && body.step_id) {
        const { data: step } = await db.from("asset_loan_steps")
          .select("approver_id").eq("id", body.step_id).maybeSingle();
        assignedApprover = step?.approver_id === profile.id;
      }
      if (!assignedApprover) await assertModulePermission(db, profile, "loans", "operate");
    }

    if (body.action === "add") {
      if (profile.role !== "admin") throw new HttpError(403, "FORBIDDEN", "仅管理员可指定审批人");
      assert(body.loan_id, "缺少 loan_id");
      assert(body.approver_id, "缺少 approver_id");
      const { data, error } = await db.rpc("fn_loan_step_add", {
        p_actor: profile.id,
        p_loan_id: body.loan_id,
        p_approver_id: body.approver_id,
        p_note: body.note ?? null,
      });
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      return ok(data, requestId);
    }

    if (body.action === "assign") {
      if (profile.role !== "admin") throw new HttpError(403, "FORBIDDEN", "仅管理员可改派审批人");
      assert(body.step_id, "缺少 step_id");
      assert(body.approver_id, "缺少 approver_id");
      const { data, error } = await db.rpc("fn_loan_step_assign", {
        p_actor: profile.id,
        p_step_id: body.step_id,
        p_approver_id: body.approver_id,
      });
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      return ok(data, requestId);
    }

    if (body.action === "remove") {
      if (profile.role !== "admin") throw new HttpError(403, "FORBIDDEN", "仅管理员可删除审批步骤");
      assert(body.step_id, "缺少 step_id");
      const { data, error } = await db.rpc("fn_loan_step_remove", {
        p_actor: profile.id,
        p_step_id: body.step_id,
      });
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      return ok(data, requestId);
    }

    assert(body.step_id, "缺少 step_id");
    assert(typeof body.approve === "boolean", "缺少 approve");
    if (!body.approve) assert(body.note?.trim(), "驳回必须填写理由");
    const { data, error } = await db.rpc("fn_loan_step_decide", {
      p_actor: profile.id,
      p_step_id: body.step_id,
      p_approve: body.approve,
      p_note: body.note ?? null,
    });
    if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
    return ok(data, requestId);
  })
);
