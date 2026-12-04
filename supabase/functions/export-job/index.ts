// supabase/functions/export-job/index.ts
// 导出：按调用者数据范围查询 → csv/xlsx → exports 桶 → 签名 URL → export_log。
// 大数据可传 filters.async=true，先落 export_jobs，再后台生成。

import * as XLSX from "https://esm.sh/xlsx@0.18.5";
import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor, serviceClient, assertModulePermission } from "../_shared/auth.ts";
import { toCsv, stamp } from "../_shared/sheets.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import type { Profile } from "../_shared/auth.ts";

type Filters = Record<string, unknown>;
type Row = Record<string, unknown>;

const MAX_ROWS = 10_000;

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

async function teacherClassIds(db: SupabaseClient, uid: string): Promise<string[]> {
  const [{ data: a }, { data: b }, { data: c }] = await Promise.all([
    db.from("teacher_classes").select("class_id").eq("teacher_id", uid),
    db.from("schedules").select("class_id").eq("teacher_id", uid),
    db.from("classes").select("id").eq("counselor_id", uid).is("deleted_at", null),
  ]);
  return [...new Set([...(a ?? []), ...(b ?? []), ...(c ?? [])].map((r) => r.class_id ?? r.id as string))];
}

// 出勤导出必须返回“全部历史”，按 1000 条分页直到取完；返回姓名、班级、节次等可读字段。
async function loadAttendanceRows(
  db: SupabaseClient,
  profile: Profile,
  filters: Filters,
): Promise<Row[]> {
  const isAcademic = profile.role === "admin" || profile.role === "academic";
  let scopedClasses: string[] | null = null;
  if (!isAcademic) {
    if (profile.role === "teacher" || profile.role === "counselor") {
      scopedClasses = await teacherClassIds(db, profile.id);
      if (scopedClasses.length === 0) return [];
    } else if (profile.role !== "student") {
      throw new HttpError(403, "FORBIDDEN", "当前角色无权导出出勤");
    }
  }

  const pageSize = 1000;
  let offset = 0;
  const rows: Row[] = [];
  while (true) {
    let query = db.from("v_attendance_detail")
      .select("*")
      .order("attend_date", { ascending: true })
      .order("class_name", { ascending: true })
      .order("course_name", { ascending: true })
      .order("period", { ascending: true })
      .order("login_no", { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (profile.role === "student") query = query.eq("student_id", profile.id);
    if (scopedClasses) query = query.in("class_id", scopedClasses);
    if (str(filters.class_id)) query = query.eq("class_id", filters.class_id);
    if (str(filters.course_name)) query = query.eq("course_name", filters.course_name);
    if (str(filters.period)) query = query.eq("period", filters.period);
    if (str(filters.status)) query = query.eq("status", filters.status);
    if (str(filters.date_from)) query = query.gte("attend_date", filters.date_from);
    if (str(filters.date_to)) query = query.lte("attend_date", filters.date_to);

    const { data, error } = await query;
    if (error) throw new HttpError(500, "INTERNAL", `查询出勤失败：${error.message}`);
    const batch = (data ?? []) as Row[];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }
  return rows;
}

async function loadRows(
  db: SupabaseClient,
  profile: Profile,
  module: string,
  filters: Filters,
): Promise<Row[]> {
  let query: any;
  const isAdmin = profile.role === "admin";
  const isAcademic = profile.role === "academic";

  switch (module) {
    case "assets": {
      if (profile.role === "student") throw new HttpError(403, "FORBIDDEN", "学生无权导出台账");
      query = db.from("v_asset_ledger").select("*");
      if (str(filters.category)) query = query.eq("category", filters.category);
      if (str(filters.room_id)) query = query.eq("room_id", filters.room_id);
      if (filters.low_stock === true) query = query.eq("low_stock", true);
      break;
    }
    case "rooms": {
      if (profile.role === "student") throw new HttpError(403, "FORBIDDEN", "学生无权导出房间");
      query = str(filters.room_id)
        ? db.from("v_room_asset_detail").select("*").eq("room_id", filters.room_id)
        : db.from("v_room_summary").select("*");
      break;
    }
    case "attendance":
      return await loadAttendanceRows(db, profile, filters);
    case "tasks": {
      query = db.from("v_task_effective").select("*");
      if (!isAdmin && !isAcademic) query = query.eq("assignee_id", profile.id);
      if (str(filters.assignee_id) && (isAdmin || isAcademic)) {
        query = query.eq("assignee_id", filters.assignee_id);
      }
      if (str(filters.status)) query = query.eq("effective_status", filters.status);
      if (str(filters.due_from)) query = query.gte("due_at", filters.due_from);
      if (str(filters.due_to)) query = query.lte("due_at", filters.due_to);
      break;
    }
    case "loans": {
      query = db.from("asset_loans").select("*");
      if (!isAdmin) query = query.eq("applicant_id", profile.id);
      if (str(filters.status)) query = query.eq("status", filters.status);
      if (str(filters.room_id)) query = query.eq("room_id", filters.room_id);
      break;
    }
    case "repairs": {
      query = db.from("v_repair_sla").select("*");
      if (!isAdmin && !isAcademic) {
        if (profile.role === "teacher") {
          query = query.or(`reporter_id.eq.${profile.id},assignee_id.eq.${profile.id}`);
        } else {
          query = query.eq("reporter_id", profile.id);
        }
      }
      if (str(filters.status)) query = query.eq("status", filters.status);
      if (str(filters.room_id)) query = query.eq("room_id", filters.room_id);
      break;
    }
    case "stats": {
      const kind = str(filters.kind) ?? "export";
      query = kind === "operation"
        ? db.from("v_operation_stats_weekly").select("*")
        : db.from("v_export_stats_weekly").select("*");
      if (!isAdmin && !isAcademic) query = query.eq("actor_id", profile.id);
      if (str(filters.week_from)) {
        const col = "week_start";
        query = query.gte(col, filters.week_from);
      }
      break;
    }
    case "operation_logs": {
      query = db.from("operation_log").select("*");
      if (!isAdmin) query = query.eq("actor_id", profile.id);
      if (str(filters.module)) query = query.eq("module", filters.module);
      if (str(filters.date_from)) query = query.gte("created_at", filters.date_from);
      if (str(filters.date_to)) query = query.lte("created_at", filters.date_to);
      break;
    }
    case "export_logs": {
      query = db.from("export_log").select("*");
      if (!isAdmin) query = query.eq("actor_id", profile.id);
      if (str(filters.module)) query = query.eq("module", filters.module);
      break;
    }
    default:
      throw new HttpError(400, "VALIDATION_FAILED", `不支持的导出模块：${module}`);
  }

  const { data, error } = await query.limit(MAX_ROWS);
  if (error) throw new HttpError(500, "INTERNAL", `查询失败：${error.message}`);
  return (data ?? []) as Row[];
}

async function buildFile(
  rows: Row[],
  module: string,
  format: "csv" | "xlsx",
): Promise<{ blob: Blob; contentType: string; ext: string }> {
  if (format === "csv") {
    const headers = rows.length > 0 ? Object.keys(rows[0]) : ["result"];
    return {
      blob: new Blob([toCsv(headers, rows)], { type: "text/csv;charset=utf-8" }),
      contentType: "text/csv;charset=utf-8",
      ext: "csv",
    };
  }

  const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ result: "无数据" }]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, module.slice(0, 28));
  const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return {
    blob: new Blob([buf], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ext: "xlsx",
  };
}

async function generate(
  db: SupabaseClient,
  profile: Profile,
  module: string,
  filters: Filters,
  format: "csv" | "xlsx",
): Promise<{ filePath: string; fileName: string; rowCount: number; url: string }> {
  const rows = await loadRows(db, profile, module, filters);
  const { blob, contentType, ext } = await buildFile(rows, module, format);

  const fileName = `${module}_${stamp()}_${profile.login_no}.${ext}`;
  const filePath = `${profile.id}/${fileName}`;
  const { error: uploadError } = await db.storage.from("exports").upload(filePath, blob, {
    contentType,
    upsert: true,
  });
  if (uploadError) throw new HttpError(500, "INTERNAL", `文件上传失败：${uploadError.message}`);

  const { data: signed, error: signError } = await db.storage
    .from("exports").createSignedUrl(filePath, 900);
  if (signError) throw new HttpError(500, "INTERNAL", `签名 URL 生成失败：${signError.message}`);

  const { error: logError } = await db.from("export_log").insert({
    actor_id: profile.id,
    actor_name: profile.full_name,
    module,
    filters,
    row_count: rows.length,
    file_name: fileName,
    file_path: `exports/${filePath}`,
  });
  if (logError) console.error("[export] log failed", logError.message);

  return { filePath, fileName, rowCount: rows.length, url: signed.signedUrl };
}

async function runAsyncJob(jobId: string): Promise<void> {
  const db = serviceClient();
  const { data: job } = await db.from("export_jobs").select("*").eq("id", jobId).single();
  if (!job) return;

  await db.from("export_jobs").update({ status: "running", started_at: new Date().toISOString() }).eq("id", jobId);

  try {
    const { data: profile } = await db.from("profiles")
      .select("id, login_no, full_name, role, class_id, is_active, must_change_password")
      .eq("id", job.actor_id).single<Profile>();
    if (!profile) throw new Error("操作人不存在");

    const result = await generate(db, profile, job.module, job.filters ?? {}, job.format);
    await db.from("export_jobs").update({
      status: "succeeded",
      row_count: result.rowCount,
      file_name: result.fileName,
      file_path: `exports/${result.filePath}`,
      finished_at: new Date().toISOString(),
    }).eq("id", jobId);
  } catch (err) {
    await db.from("export_jobs").update({
      status: "failed",
      error: err instanceof Error ? err.message.slice(0, 500) : "未知错误",
      finished_at: new Date().toISOString(),
    }).eq("id", jobId);
  }
}

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    const body = await readJson<{
      actor_uid?: string;
      module?: string;
      format?: "csv" | "xlsx";
      filters?: Filters;
    }>(req);
    assertActor(body.actor_uid, profile);
    assert(body.module, "缺少 module");
    assert(body.format === "csv" || body.format === "xlsx", "format 只能是 csv/xlsx");
    const PAGE_OF: Record<string, string> = {
      attendance: "attendance", asset: "assets", assets: "assets", room: "rooms", rooms: "rooms",
      loan: "loans", loans: "loans", repair: "repairs", repairs: "repairs",
      schedule: "schedule", leave: "leave", task: "tasks", tasks: "tasks",
      stats: "stats", logs: "logs",
    };
    await assertModulePermission(db, profile, PAGE_OF[String(body.module)] || "stats", "view");

    const filters = body.filters ?? {};
    const asyncMode = filters.async === true;

    if (asyncMode) {
      const { data: job, error } = await db.from("export_jobs").insert({
        actor_id: profile.id,
        module: body.module,
        filters,
        format: body.format,
        status: "queued",
      }).select("id").single();
      if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);
      // Supabase Edge 的后台任务；不支持时前端可轮询并重试
      (globalThis as any).EdgeRuntime?.waitUntil(runAsyncJob(job.id));
      return ok({ job_id: job.id, status: "queued" }, requestId);
    }

    const result = await generate(db, profile, body.module, filters, body.format);
    return ok({
      download_url: result.url,
      file_name: result.fileName,
      file_path: `exports/${result.filePath}`,
      row_count: result.rowCount,
      expires_in: 900,
    }, requestId);
  })
);
