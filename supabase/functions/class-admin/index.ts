// supabase/functions/class-admin/index.ts
// 班级主数据：管理员新增、编辑、删除；删除前校验关联。

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import { requireUser, assertActor } from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";

interface ClassInput {
  name?: string;
  grade?: string | null;
  major?: string | null;
  head_teacher_id?: string | null;
}

function normalize(input: ClassInput) {
  const name = String(input.name ?? "").trim();
  assert(name.length >= 2 && name.length <= 60, "班级名称需为 2-60 字");
  return {
    name,
    grade: input.grade ? String(input.grade).trim().slice(0, 20) : null,
    major: input.major ? String(input.major).trim().slice(0, 60) : null,
    head_teacher_id: input.head_teacher_id || null,
    is_active: true,
  };
}

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req, ["admin"]);
    const body = await readJson<{
      actor_uid?: string;
      action?: string;
      class_id?: string;
      class?: ClassInput;
    }>(req);
    assertActor(body.actor_uid, profile);

    switch (body.action) {
      case "create": {
        const data = normalize(body.class ?? {});
        const { data: dup } = await db.from("classes").select("id")
          .ilike("name", data.name).is("deleted_at", null).maybeSingle();
        if (dup) throw new HttpError(409, "CONFLICT", `班级「${data.name}」已存在`);
        const { data: created, error } = await db.from("classes").insert(data)
          .select("id, name, grade, major, head_teacher_id").single();
        if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);
        await writeLog(db, {
          actor: profile, action: "create", module: "class", entity: "class",
          entityId: created.id, detail: { name: created.name }, ip: clientIp(req),
        });
        return ok({ class: created }, requestId);
      }

      case "update": {
        assert(body.class_id, "缺少 class_id");
        const data = normalize(body.class ?? {});
        const { data: dup } = await db.from("classes").select("id")
          .ilike("name", data.name).is("deleted_at", null).neq("id", body.class_id).maybeSingle();
        if (dup) throw new HttpError(409, "CONFLICT", `班级「${data.name}」已存在`);
        const { data: updated, error } = await db.from("classes").update(data)
          .eq("id", body.class_id).select("id, name, grade, major, head_teacher_id").single();
        if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);
        await writeLog(db, {
          actor: profile, action: "update", module: "class", entity: "class",
          entityId: body.class_id, detail: { name: updated.name }, ip: clientIp(req),
        });
        return ok({ class: updated }, requestId);
      }

      case "delete": {
        assert(body.class_id, "缺少 class_id");
        const checks: Array<[string, string]> = [
          ["profiles", "class_id"],
          ["schedules", "class_id"],
          ["attendance_records", "class_id"],
          ["leave_requests", "class_id"],
          ["teacher_classes", "class_id"],
        ];
        for (const [table, column] of checks) {
          const { count } = await db.from(table).select("id", { head: true, count: "exact" }).eq(column, body.class_id);
          if ((count ?? 0) > 0) {
            throw new HttpError(422, "BUSINESS_RULE", `该班级仍有 ${count} 条关联数据（${table}），请先删除学生或相关记录`);
          }
        }
        const { error } = await db.from("classes").update({
          deleted_at: new Date().toISOString(),
          is_active: false,
        }).eq("id", body.class_id);
        if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);
        await writeLog(db, {
          actor: profile, action: "delete", module: "class", entity: "class",
          entityId: body.class_id, ip: clientIp(req),
        });
        return ok({ deleted: true, class_id: body.class_id }, requestId);
      }

      default:
        throw new HttpError(400, "VALIDATION_FAILED", `未知 action：${body.action}`);
    }
  }),
);
