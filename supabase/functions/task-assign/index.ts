// supabase/functions/task-assign/index.ts
// 教师任务单条/批量分配：按工号匹配，逐行校验，生成批次与错误报告。

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";
import { toCsv, uploadCsv, stamp } from "../_shared/sheets.ts";

interface TaskInput {
  title?: string;
  description?: string | null;
  assignee_id?: string | null;
  assignee_login_no?: string | null;
  start_at?: string | null;
  due_at?: string;
  priority?: "low" | "normal" | "high" | "urgent";
  class_id?: string | null;
  course_name?: string | null;
  attachments?: unknown[];
}

const PRIORITIES = new Set(["low", "normal", "high", "urgent"]);
const MAX_TASKS = 200;

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "tasks", "operate");
    const body = await readJson<{
      actor_uid?: string;
      mode?: "single" | "batch";
      file_name?: string;
      tasks?: TaskInput[];
    }>(req);
    assertActor(body.actor_uid, profile);

    const tasks = body.tasks ?? [];
    assert(Array.isArray(tasks) && tasks.length > 0, "任务不能为空");
    assert(tasks.length <= MAX_TASKS, `单次最多 ${MAX_TASKS} 条`);

    const errors: Array<Record<string, unknown>> = [];
    const insertedIds: string[] = [];
    let success = 0;

    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      try {
        const title = String(t.title ?? "").trim();
        assert(title.length >= 2 && title.length <= 120, "任务名称需为 2-120 字");
        assert(t.due_at, "截止时间必填");
        const due = new Date(t.due_at);
        assert(!Number.isNaN(due.getTime()), "截止时间格式不合法");
        const priority = (t.priority ?? "normal") as TaskInput["priority"];
        assert(PRIORITIES.has(priority ?? ""), "优先级非法");

        let assigneeId = t.assignee_id ?? null;
        if (!assigneeId) {
          const loginNo = String(t.assignee_login_no ?? "").trim();
          assert(loginNo, "需要 assignee_id 或 assignee_login_no");
          const { data: teacher } = await db.from("profiles")
            .select("id, role, is_active")
            .eq("login_no", loginNo)
            .maybeSingle();
          if (!teacher) throw new HttpError(422, "BUSINESS_RULE", `教师工号 ${loginNo} 不存在`);
          if (teacher.role !== "teacher" || !teacher.is_active) {
            throw new HttpError(422, "BUSINESS_RULE", `${loginNo} 不是在职教师`);
          }
          assigneeId = teacher.id as string;
        }

        const { data, error } = await db.from("teaching_tasks").insert({
          title,
          description: t.description ?? null,
          assignee_id: assigneeId,
          start_at: t.start_at || null,
          due_at: t.due_at,
          priority,
          class_id: t.class_id ?? null,
          course_name: t.course_name ?? null,
          attachments: t.attachments ?? [],
          status: "pending",
          created_by: profile.id,
        }).select("id").single();
        if (error) throw new Error(error.message);

        insertedIds.push(data.id as string);
        success++;
      } catch (err) {
        errors.push({
          row_no: i + 1,
          title: t.title ?? "",
          assignee: t.assignee_login_no ?? t.assignee_id ?? "",
          error: err instanceof Error ? err.message : "未知错误",
        });
      }
    }

    let batchId: string | null = null;
    let reportPath: string | null = null;

    if (body.mode === "batch") {
      const { data: batch } = await db.from("task_import_batches").insert({
        file_name: body.file_name ?? "任务批量导入",
        total_rows: tasks.length,
        success_rows: success,
        failed_rows: errors.length,
        created_by: profile.id,
      }).select("id").single();
      batchId = batch?.id ?? null;

      if (errors.length > 0) {
        reportPath = await uploadCsv(
          db, "imports", `${profile.id}/task-report-${stamp()}.csv`,
          toCsv(["row_no", "title", "assignee", "error"], errors),
        ).catch(() => null);
      }

      if (batchId) {
        await db.from("teaching_tasks").update({ batch_id: batchId })
          .in("id", insertedIds);
      }
    }

    await writeLog(db, {
      actor: profile, action: "assign", module: "task", entity: "teaching_task",
      detail: {
        mode: body.mode ?? "single",
        total: tasks.length,
        success,
        failed: errors.length,
        batch_id: batchId,
        report: reportPath,
      },
      ip: clientIp(req),
    });

    return ok({
      total: tasks.length,
      success,
      failed: errors.length,
      errors,
      batch_id: batchId,
      report_path: reportPath,
    }, requestId);
  })
);
