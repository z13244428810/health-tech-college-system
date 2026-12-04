// supabase/functions/asset-loan-return-step/index.ts
// 管理员设置 / 改派 / 删除归还审批步骤；被指派人按顺序审批归还。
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

    // 指定归还审批人可能只有借出“查看”权限，审批由数据库校验身份。
    if (body.action !== "decide") {
      await assertModulePermission(db, profile, "loans", "operate");
      if (profile.role !== "admin") throw new HttpError(403, "FORBIDDEN", "仅管理员可设置归还审批流程");
    }

    if (body.action === "add") {
      assert(body.loan_id, "缺少 loan_id");
      assert(body.approver_id, "缺少 approver_id");
      const { data, error } = await db.rpc("fn_loan_return_step_add", {
        p_actor: profile.id, p_loan_id: body.loan_id,
        p_approver_id: body.approver_id, p_note: body.note ?? null,
      });
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      return ok(data, requestId);
    }

    assert(body.step_id, "缺少 step_id");
    if (body.action === "assign") {
      assert(body.approver_id, "缺少 approver_id");
      const { data, error } = await db.rpc("fn_loan_return_step_assign", {
        p_actor: profile.id, p_step_id: body.step_id, p_approver_id: body.approver_id,
      });
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      return ok(data, requestId);
    }
    if (body.action === "remove") {
      const { data, error } = await db.rpc("fn_loan_return_step_remove", {
        p_actor: profile.id, p_step_id: body.step_id,
      });
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      return ok(data, requestId);
    }

    assert(typeof body.approve === "boolean", "缺少 approve");
    if (!body.approve) assert(body.note?.trim(), "驳回必须填写理由");
    const { data, error } = await db.rpc("fn_loan_return_step_decide", {
      p_actor: profile.id, p_step_id: body.step_id,
      p_approve: body.approve, p_note: body.note ?? null,
    });
    if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
    return ok(data, requestId);
  })
);
