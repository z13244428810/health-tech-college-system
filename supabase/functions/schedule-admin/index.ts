// supabase/functions/schedule-admin/index.ts
// 课表管理：管理员删除单条课表、清空当前学期或指定班级课表。

import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor } from "../_shared/auth.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req, ["admin", "academic"]);
    const body = await readJson<{
      actor_uid?: string;
      action?: string;
      schedule_id?: string;
      semester_id?: string;
      class_id?: string | null;
      week?: number | string;
    }>(req);
    assertActor(body.actor_uid, profile);

    switch (body.action) {
      case "set-week": {
        assert(body.semester_id, "缺少 semester_id");
        const week = Number(body.week);
        assert(Number.isInteger(week), "周次必须是整数");
        const { data, error } = await db.rpc("fn_semester_set_week", {
          p_actor: profile.id,
          p_semester: body.semester_id,
          p_week: week,
        });
        if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
        return ok(data, requestId);
      }

      case "delete": {
        assert(profile.role === "admin", "仅管理员可删除课表", "FORBIDDEN", 403);
        assert(body.schedule_id, "缺少 schedule_id");
        const { data, error } = await db.rpc("fn_schedule_delete", {
          p_actor: profile.id,
          p_schedule_id: body.schedule_id,
        });
        if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
        return ok(data, requestId);
      }

      case "clear": {
        assert(profile.role === "admin", "仅管理员可清空课表", "FORBIDDEN", 403);
        assert(body.semester_id, "缺少 semester_id");
        const { data, error } = await db.rpc("fn_schedule_clear", {
          p_actor: profile.id,
          p_semester: body.semester_id,
          p_class: body.class_id || null,
        });
        if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
        return ok(data, requestId);
      }

      default:
        throw new HttpError(400, "VALIDATION_FAILED", "未知 action");
    }
  }),
);
