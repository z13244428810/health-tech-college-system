// supabase/functions/notice-admin/index.ts
// 公告栏 / 公示栏发布、编辑、删除；管理员或管理员指定的发布人员可用。
// 可见范围：全体 / 指定角色 / 指定班级 / 指定人员；并可排除指定人员。

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { requireUser, assertActor, assertSiteActor, type Profile } from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";

const ROLES = ["admin", "academic", "teacher", "counselor", "student"];

function normalizeText(value: unknown, label: string, min: number, max: number): string {
  const text = String(value ?? "").trim();
  assert(text.length >= min && text.length <= max, `${label}需为 ${min}-${max} 字`);
  return text;
}

function ids(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  assert(Array.isArray(value), `${label}格式不正确`);
  const out = [...new Set(value.map((v) => String(v || "").trim()).filter(Boolean))];
  assert(out.length <= 500, `${label}最多 500 项`);
  assert(out.every((id) => /^[0-9a-f-]{36}$/i.test(id)), `${label}含非法 ID`);
  return out;
}

async function assertRowsExist(
  db: SupabaseClient,
  table: "classes" | "profiles",
  list: string[],
  label: string,
): Promise<void> {
  if (!list.length) return;
  const { data, error } = await db.from(table).select("id").in("id", list);
  if (error) throw new HttpError(500, "INTERNAL", `校验${label}失败`);
  assert((data || []).length === list.length, `${label}含不存在的记录`);
}

async function canManage(
  db: SupabaseClient,
  profile: Profile,
  noticeId: string,
): Promise<Record<string, unknown>> {
  const { data, error } = await db.from("notices").select("*").eq("id", noticeId).maybeSingle();
  if (error) throw new HttpError(500, "INTERNAL", "读取公告失败");
  if (!data) throw new HttpError(404, "NOT_FOUND", "公告/公示不存在");
  if (profile.role !== "admin" && data.publisher_id !== profile.id) {
    throw new HttpError(403, "FORBIDDEN", "只能管理自己发布的公告/公示");
  }
  return data;
}

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertSiteActor(db, profile, "notice_publishers");
    const body = await readJson<{
      actor_uid?: string;
      action?: "publish" | "edit" | "delete";
      notice_id?: string;
      kind?: "notice" | "publicity";
      title?: string;
      body?: string;
      visible_all?: boolean;
      visible_roles?: string[];
      visible_class_ids?: string[];
      visible_user_ids?: string[];
      hidden_user_ids?: string[];
    }>(req);
    assertActor(body.actor_uid, profile);

    const action = body.action ?? "publish";
    const noticeId = String(body.notice_id || "").trim();

    if (action === "delete") {
      assert(/^[0-9a-f-]{36}$/i.test(noticeId), "公告 ID 不合法");
      await canManage(db, profile, noticeId);
      const { error } = await db.from("notices").delete().eq("id", noticeId);
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      await writeLog(db, {
        actor: profile, action: "delete", module: "公告", entity: "notice",
        entityId: noticeId, detail: { notice_id: noticeId }, ip: clientIp(req),
      });
      return ok({ deleted: true, notice_id: noticeId }, requestId);
    }

    const kind = body.kind === "publicity" ? "publicity" : "notice";
    const title = normalizeText(body.title, "标题", 2, 80);
    const content = normalizeText(body.body, "正文", 2, 5000);
    const visibleAll = body.visible_all !== false;
    const visibleRoles = Array.isArray(body.visible_roles)
      ? [...new Set(body.visible_roles.map((r) => String(r || "").trim()).filter(Boolean))]
      : [];
    const visibleClassIds = ids(body.visible_class_ids, "可见班级");
    const visibleUserIds = ids(body.visible_user_ids, "可见人员");
    const hiddenUserIds = ids(body.hidden_user_ids, "不可见人员");

    assert(visibleRoles.every((r) => ROLES.includes(r)), "可见角色不合法");
    assert(
      visibleAll || visibleRoles.length || visibleClassIds.length || visibleUserIds.length,
      "未选择全体时，请至少指定一个可见角色、班级或人员",
    );
    await assertRowsExist(db, "classes", visibleClassIds, "可见班级");
    await assertRowsExist(db, "profiles", [...visibleUserIds, ...hiddenUserIds], "可见/不可见人员");

    if (action === "edit") {
      assert(/^[0-9a-f-]{36}$/i.test(noticeId), "公告 ID 不合法");
      await canManage(db, profile, noticeId);
      const { data, error } = await db.from("notices").update({
        kind,
        title,
        body: content,
        visible_all: visibleAll,
        visible_roles: visibleRoles,
        visible_class_ids: visibleClassIds,
        visible_user_ids: visibleUserIds,
        hidden_user_ids: hiddenUserIds,
        updated_at: new Date().toISOString(),
      }).eq("id", noticeId).select("*").single();
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      await writeLog(db, {
        actor: profile, action: "edit", module: kind === "notice" ? "公告" : "公示",
        entity: "notice", entityId: noticeId, detail: { title }, ip: clientIp(req),
      });
      return ok(data, requestId);
    }

    const { data, error } = await db.from("notices").insert({
      kind,
      title,
      body: content,
      publisher_id: profile.id,
      status: "published",
      visible_all: visibleAll,
      visible_roles: visibleRoles,
      visible_class_ids: visibleClassIds,
      visible_user_ids: visibleUserIds,
      hidden_user_ids: hiddenUserIds,
    }).select("*").single();
    if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);

    await writeLog(db, {
      actor: profile, action: "publish", module: kind === "notice" ? "公告" : "公示",
      entity: "notice", entityId: data.id,
      detail: { title, visible_all: visibleAll, roles: visibleRoles, classes: visibleClassIds.length, users: visibleUserIds.length, hidden: hiddenUserIds.length },
      ip: clientIp(req),
    });
    return ok(data, requestId);
  })
);
