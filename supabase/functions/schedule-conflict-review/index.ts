// supabase/functions/schedule-conflict-review/index.ts
import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "schedule", "operate");
    const body = await readJson<{
      actor_uid?: string;
      conflict_id?: string;
      decision?: "approve" | "reject";
      note?: string;
    }>(req);
    assertActor(body.actor_uid, profile);
    assert(body.conflict_id, "缺少 conflict_id");
    assert(body.decision === "approve" || body.decision === "reject", "decision 只能是 approve/reject");

    const { data, error } = await db.rpc("fn_schedule_conflict_review", {
      p_actor: profile.id,
      p_conflict_id: body.conflict_id,
      p_approve: body.decision === "approve",
      p_note: body.note ?? null,
    });
    if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
    return ok(data, requestId);
  })
);
