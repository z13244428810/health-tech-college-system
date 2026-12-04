// supabase/functions/attendance-save/index.ts
// 出勤上传：教师（授课班级）或管理员白名单学生；实际权限在 fn_attendance_upsert 内二次校验。
import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";

interface RecordRow {
  student_id?: string;
  status?: string;
  note?: string | null;
}

const STATUSES = new Set(["present", "late", "early_leave", "absent", "excused"]);

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "attendance", "operate");
    const body = await readJson<{
      actor_uid?: string;
      class_id?: string;
      semester_id?: string;
      course_name?: string;
      date?: string;
      period?: string;
      records?: RecordRow[];
    }>(req);
    assertActor(body.actor_uid, profile);

    assert(body.class_id, "缺少 class_id");
    assert(body.semester_id, "缺少 semester_id");
    const courseName = String(body.course_name ?? "").trim();
    assert(courseName.length >= 1 && courseName.length <= 80, "课程名称必填，且不超过 80 字");
    const period = String(body.period ?? "全天").trim() || "全天";
    assert(period.length >= 1 && period.length <= 20, "节次必填，且不超过 20 字");
    assert(/^\d{4}-\d{2}-\d{2}$/.test(body.date ?? ""), "日期格式应为 YYYY-MM-DD");

    const records = body.records ?? [];
    assert(Array.isArray(records) && records.length > 0, "出勤记录不能为空");
    assert(records.length <= 200, "单次最多 200 名学生");
    for (const r of records) {
      assert(r.student_id, "记录缺少 student_id");
      assert(STATUSES.has(String(r.status)), `非法出勤状态：${r.status}`);
    }

    const { data, error } = await db.rpc("fn_attendance_upsert", {
      p_actor: profile.id,
      p_class: body.class_id,
      p_semester: body.semester_id,
      p_course: courseName,
      p_date: body.date,
      p_period: period,
      p_records: records,
      p_service: true, // 服务端已校验 JWT 与 actor_uid，函数放行 service 调用
    });
    if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
    return ok(data, requestId);
  })
);
