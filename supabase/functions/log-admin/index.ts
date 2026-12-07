// supabase/functions/log-admin/index.ts
// 管理员删除单条或清空操作日志。仅 admin 可用。
// clear 可选 module 过滤，便于按模块清理；不传 module 则清空全部当前日志。

import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor } from "../_shared/auth.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req, ["admin"]);
    const body = await readJson<{
      actor_uid?: string;
      action?: "delete" | "clear";
      log_id?: string;
      module?: string;
    }>(req);
    assertActor(body.actor_uid, profile);

    const action = body.action ?? "delete";

    if (action === "delete") {
      const logId = String(body.log_id || "").trim();
      assert(/^[0-9]+$/.test(logId), "日志 ID 不合法");
      const { data, error } = await db.from("operation_log")
        .delete()
        .eq("id", Number(logId))
        .select("id");
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      assert((data || []).length > 0, "日志不存在或已删除");
      return ok({ deleted: 1, log_id: logId }, requestId);
    }

    if (action === "clear") {
      const moduleName = String(body.module || "").trim();
      let query = db.from("operation_log").delete().lt("created_at", "2100-01-01");
      if (moduleName) query = query.eq("module", moduleName);
      const { data, error } = await query.select("id");
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      return ok({ deleted: (data || []).length, module: moduleName || null }, requestId);
    }

    throw new HttpError(400, "VALIDATION_FAILED", "不支持的操作");
  })
);
