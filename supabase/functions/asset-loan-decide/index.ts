// supabase/functions/asset-loan-decide/index.ts
import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "loans", "operate");
    const body = await readJson<{
      actor_uid?: string;
      loan_id?: string;
      decision?: "approve" | "reject" | "return";
      reason?: string;
    }>(req);
    assertActor(body.actor_uid, profile);
    assert(body.loan_id, "缺少 loan_id");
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
