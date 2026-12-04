// supabase/functions/leave-review/index.ts
import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "leave", "operate");
    const body = await readJson<{
      actor_uid?: string;
      leave_id?: string;
      decision?: "approve" | "reject";
      note?: string;
    }>(req);
    assertActor(body.actor_uid, profile);
    assert(body.leave_id, "缺少 leave_id");
    assert(body.decision === "approve" || body.decision === "reject", "decision 只能是 approve/reject");

    const { data, error } = await db.rpc("fn_leave_decide", {
      p_actor: profile.id,
      p_leave_id: body.leave_id,
      p_approve: body.decision === "approve",
      p_note: body.note ?? null,
    });
    if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
    return ok(data, requestId);
  })
);
