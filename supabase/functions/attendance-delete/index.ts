// supabase/functions/attendance-delete/index.ts
// 管理员删除考勤场次或单条学生明细；场次删除会级联删除该场次全部明细。

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "attendance", "operate");
    const body = await readJson<{
      actor_uid?: string;
      session_id?: string;
      record_id?: string;
    }>(req);
    assertActor(body.actor_uid, profile);

    const sessionId = body.session_id ? String(body.session_id) : "";
    const recordId = body.record_id ? String(body.record_id) : "";
    assert(!(sessionId && recordId), "session_id 与 record_id 只能传一个");

    if (sessionId) {
      const { data: session } = await db.from("attendance_sessions")
        .select("id, class_id, course_name, attend_date, period")
        .eq("id", sessionId).maybeSingle();
      if (!session) throw new HttpError(404, "NOT_FOUND", "考勤场次不存在或已删除");

      const { count } = await db.from("attendance_records")
        .select("id", { head: true, count: "exact" })
        .eq("session_id", sessionId);
      const { error } = await db.from("attendance_sessions").delete().eq("id", sessionId);
      if (error) throw new HttpError(500, "INTERNAL", `删除场次失败：${error.message}`);

      await writeLog(db, {
        actor: profile, action: "delete", module: "attendance", entity: "attendance_session",
        entityId: sessionId,
        detail: {
          class_id: session.class_id, course: session.course_name,
          date: session.attend_date, period: session.period, records: count ?? 0,
        },
        ip: clientIp(req),
      });
      return ok({ deleted: true, type: "session", session_id: sessionId, records_deleted: count ?? 0 }, requestId);
    }

    if (recordId) {
      const { data: record } = await db.from("attendance_records")
        .select("id, session_id, class_id, course_name, attend_date, period, student_id, status")
        .eq("id", recordId).maybeSingle();
      if (!record) throw new HttpError(404, "NOT_FOUND", "考勤明细不存在或已删除");

      const { error } = await db.from("attendance_records").delete().eq("id", recordId);
      if (error) throw new HttpError(500, "INTERNAL", `删除明细失败：${error.message}`);

      await writeLog(db, {
        actor: profile, action: "delete", module: "attendance", entity: "attendance_record",
        entityId: recordId,
        detail: {
          session_id: record.session_id, class_id: record.class_id,
          course: record.course_name, date: record.attend_date, period: record.period,
          student_id: record.student_id, status: record.status,
        },
        ip: clientIp(req),
      });
      return ok({ deleted: true, type: "record", record_id: recordId }, requestId);
    }

    throw new HttpError(400, "VALIDATION_FAILED", "缺少 session_id 或 record_id");
  })
);
