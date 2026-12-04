// supabase/functions/asset-repair-action/index.ts
// 报修状态流转与补录关联；状态机由 fn_repair_transition / fn_repair_link 保证。

import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";

const ACTIONS = new Set([
  "accept", "reject", "assign", "transfer", "hold", "resume",
  "start", "complete", "confirm", "close", "comment", "link",
]);

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "repairs", "operate");
    const body = await readJson<{
      actor_uid?: string;
      repair_id?: string;
      action?: string;
      payload?: Record<string, unknown>;
    }>(req);
    assertActor(body.actor_uid, profile);
    assert(body.repair_id, "缺少 repair_id");
    assert(body.action && ACTIONS.has(body.action), `未知 action：${body.action}`);

    if (body.action === "link") {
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

    const { data, error } = await db.rpc("fn_repair_transition", {
      p_actor: profile.id,
      p_repair_id: body.repair_id,
      p_action: body.action,
      p_payload: body.payload ?? {},
    });
    if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
    return ok(data, requestId);
  })
);
