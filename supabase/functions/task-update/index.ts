// supabase/functions/task-update/index.ts
// 教师回填任务状态；不要求佐证材料，只记录完成时间与说明。

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "tasks", "operate");
    const body = await readJson<{
      actor_uid?: string;
      task_id?: string;
      status?: "in_progress" | "completed";
      note?: string;
    }>(req);
    assertActor(body.actor_uid, profile);
    assert(body.task_id, "缺少 task_id");
    assert(body.status === "in_progress" || body.status === "completed", "status 只能是 in_progress/completed");

    const { data: task, error: loadError } = await db.from("teaching_tasks")
      .select("id, assignee_id, status, title")
      .eq("id", body.task_id)
      .maybeSingle();
    if (loadError) throw new HttpError(500, "INTERNAL", "读取任务失败");
    if (!task) throw new HttpError(404, "NOT_FOUND", "任务不存在");
    if (task.assignee_id !== profile.id) throw new HttpError(403, "FORBIDDEN", "只能回填自己的任务");
    if (task.status === "cancelled") throw new HttpError(409, "CONFLICT", "任务已取消");

    const patch: Record<string, unknown> = {
      status: body.status,
      completion_note: body.note ?? null,
    };
    if (body.status === "completed") patch.completed_at = new Date().toISOString();
    if (body.status === "in_progress") patch.completed_at = null;

    const { error } = await db.from("teaching_tasks").update(patch).eq("id", body.task_id);
    if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);

    await writeLog(db, {
      actor: profile, action: "update", module: "task", entity: "teaching_task",
      entityId: body.task_id,
      detail: { status: body.status, title: task.title },
      ip: clientIp(req),
    });

    return ok({ task_id: body.task_id, status: body.status }, requestId);
  })
);
