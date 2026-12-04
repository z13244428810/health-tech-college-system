// supabase/functions/schedule-change-review/index.ts
// 两级审批：第一次教务/管理员，第二次仅管理员（fn 内部再次校验）。
import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "changes", "operate");
    const body = await readJson<{
      actor_uid?: string;
      change_id?: string;
      decision?: "approve" | "reject";
      note?: string;
    }>(req);
    assertActor(body.actor_uid, profile);
    assert(body.change_id, "缺少 change_id");
    assert(body.decision === "approve" || body.decision === "reject", "decision 只能是 approve/reject");

    const { data, error } = await db.rpc("fn_schedule_change_review", {
      p_actor: profile.id,
      p_change_id: body.change_id,
      p_approve: body.decision === "approve",
      p_note: body.note ?? null,
    });
    if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
    return ok(data, requestId);
  })
);
