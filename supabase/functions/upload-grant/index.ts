// supabase/functions/upload-grant/index.ts
import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor } from "../_shared/auth.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req, ["admin"]);
    const body = await readJson<{
      actor_uid?: string;
      student_id?: string;
      class_id?: string;
      grant?: boolean;
    }>(req);
    assertActor(body.actor_uid, profile);
    assert(body.student_id, "缺少 student_id");
    assert(body.class_id, "缺少 class_id");
    assert(typeof body.grant === "boolean", "grant 必须是布尔值");

    const { data, error } = await db.rpc("fn_upload_grant", {
      p_actor: profile.id,
      p_student: body.student_id,
      p_class: body.class_id,
      p_grant: body.grant,
    });
    if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
    return ok(data, requestId);
  })
);
