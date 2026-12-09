// supabase/functions/schedule-import/index.ts
// 课表导入：校验请求 → 调用 fn_schedule_import（事务内完成冲突检测、入队、写日志）。

import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";

const MAX_ROWS = 2000;

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "schedule", "operate");
    const body = await readJson<{
      actor_uid?: string;
      semester_id?: string;
      file_name?: string;
      rows?: Record<string, unknown>[];
      replace_class?: boolean;
      upsert_existing?: boolean;
    }>(req);
    assertActor(body.actor_uid, profile);

    const semesterId = String(body.semester_id ?? "");
    assert(semesterId, "缺少 semester_id");
    const rows = body.rows ?? [];
    assert(Array.isArray(rows) && rows.length > 0, "导入行不能为空");
    assert(rows.length <= MAX_ROWS, `单次最多 ${MAX_ROWS} 行`);

    const { data: semester } = await db.from("semesters").select("id").eq("id", semesterId).maybeSingle();
    if (!semester) throw new HttpError(422, "BUSINESS_RULE", "学期不存在");

    const { data, error } = await db.rpc("fn_schedule_import", {
      p_actor: profile.id,
      p_semester: semesterId,
      p_file_name: body.file_name ?? "课表导入",
      p_rows: rows,
      p_replace_class: body.replace_class === true,
      p_upsert: body.upsert_existing === true,
    });

    if (error) {
      // 业务异常（冻结、权限、格式）统一转 422；不让 SQL 细节直达前端
      throw new HttpError(422, "BUSINESS_RULE", error.message);
    }

    return ok(data, requestId);
  })
);
