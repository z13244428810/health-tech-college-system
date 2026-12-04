// supabase/functions/asset-loan-decide/index.ts
import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "loans", "operate");
    const body = await readJson<{
      actor_uid?: string;
      action?: "delete";
      loan_id?: string;
      decision?: "approve" | "reject" | "return";
      reason?: string;
    }>(req);
    assertActor(body.actor_uid, profile);
    assert(body.loan_id, "缺少 loan_id");

    // 管理员可删除已经归还完成的借出记录；未归还、审批中或驳回记录不允许删除。
    if (body.action === "delete") {
      if (profile.role !== "admin") throw new HttpError(403, "FORBIDDEN", "仅管理员可删除已归还借出记录");
      const { data: loan, error: loadError } = await db.from("asset_loans")
        .select("status, loan_no").eq("id", body.loan_id).maybeSingle();
      if (loadError) throw new HttpError(500, "INTERNAL", "读取借出记录失败");
      if (!loan) throw new HttpError(404, "NOT_FOUND", "借出记录不存在");
      if (loan.status !== "returned") {
        throw new HttpError(422, "BUSINESS_RULE", "只能删除已归还完成的借出记录");
      }
      const { error } = await db.from("asset_loans").delete().eq("id", body.loan_id);
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      await writeLog(db, {
        actor: profile, action: "delete", module: "借出", entity: "asset_loan",
        entityId: body.loan_id, detail: { loan_no: loan.loan_no, status: loan.status },
        ip: clientIp(req),
      });
      return ok({ deleted: true, loan_id: body.loan_id }, requestId);
    }

    assert(["approve", "reject", "return"].includes(body.decision ?? ""), "decision 只能是 approve/reject/return");
    if (body.decision === "reject") assert(body.reason?.trim(), "驳回必须填写理由");

    if (body.decision === "return") {
      const { data: returned, error: returnError } = await db.rpc("fn_loan_return", {
        p_actor: profile.id,
        p_loan_id: body.loan_id,
      });
      if (returnError) throw new HttpError(422, "BUSINESS_RULE", returnError.message);
      return ok(returned, requestId);
    }

    if (profile.role !== "admin") throw new HttpError(403, "FORBIDDEN", "仅管理员可直接通过 / 驳回借出申请");
    const { data, error } = await db.rpc("fn_loan_decide", {
      p_actor: profile.id,
      p_loan_id: body.loan_id,
      p_approve: body.decision === "approve",
      p_reason: body.reason ?? null,
    });
    if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);

    return ok(data, requestId);
  })
);
