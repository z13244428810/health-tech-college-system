// supabase/functions/notify-admin/index.ts
// 站内信批量发放与已发批次管理；管理员或管理员指定的发放人员可用。
// 管理员可编辑/删除全部批次，其他发放人员只能管理自己发出的批次。

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
  requireUser,
  assertActor,
  assertSiteActor,
  type Profile,
} from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";

const ROLES = ["admin", "academic", "teacher", "counselor", "student"];
const MAX_RECIPIENTS = 5000;

interface Audience {
  all?: boolean;
  roles?: string[];
  class_ids?: string[];
  user_ids?: string[];
}

function normalizeText(value: unknown, label: string, min: number, max: number): string {
  const text = String(value ?? "").trim();
  assert(text.length >= min && text.length <= max, `${label}需为 ${min}-${max} 字`);
  return text;
}

function isAdmin(profile: Profile): boolean {
  return profile.role === "admin";
}

async function canManageBatch(
  db: SupabaseClient,
  profile: Profile,
  batchId: string,
): Promise<void> {
  if (isAdmin(profile)) return;
  const { data, error } = await db.from("notifications")
    .select("publisher_id")
    .eq("category", "broadcast")
    .eq("ref_id", batchId)
    .limit(1)
    .maybeSingle();
  if (error) throw new HttpError(500, "INTERNAL", "读取站内信批次失败");
  if (!data) throw new HttpError(404, "NOT_FOUND", "站内信批次不存在");
  if (data.publisher_id !== profile.id) {
    throw new HttpError(403, "FORBIDDEN", "只能管理自己发出的站内信");
  }
}

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertSiteActor(db, profile, "notification_senders");
    const body = await readJson<{
      actor_uid?: string;
      action?: "send" | "edit" | "delete" | "list";
      batch_id?: string;
      title?: string;
      body?: string;
      audience?: Audience;
    }>(req);
    assertActor(body.actor_uid, profile);

    const action = body.action ?? "send";

    if (action === "list") {
      const { data, error } = await db.from("notifications")
        .select("id, user_id, title, body, publisher_id, ref_id, read_at, created_at")
        .eq("category", "broadcast")
        .order("created_at", { ascending: false })
        .limit(3000);
      if (error) throw new HttpError(500, "INTERNAL", "读取已发站内信失败");

      const visible = (data || []).filter((row) => isAdmin(profile) || row.publisher_id === profile.id);
      const groups = new Map<string, Record<string, unknown>>();
      for (const row of visible) {
        const key = String(row.ref_id || row.id);
        let one = groups.get(key);
        if (!one) {
          one = {
            batch_id: key,
            title: row.title,
            body: row.body,
            publisher_id: row.publisher_id,
            created_at: row.created_at,
            recipients: 0,
            read_count: 0,
          };
          groups.set(key, one);
        }
        one.recipients = Number(one.recipients) + 1;
        if (row.read_at) one.read_count = Number(one.read_count) + 1;
      }
      const publisherIds = [...new Set(visible.map((r) => r.publisher_id).filter(Boolean))];
      let names: Record<string, string> = {};
      if (publisherIds.length) {
        const { data: profiles } = await db.from("profiles").select("id, full_name").in("id", publisherIds);
        names = Object.fromEntries((profiles || []).map((p) => [p.id, p.full_name]));
      }
      return ok([...groups.values()].map((x) => ({
        ...x,
        publisher_name: names[String(x.publisher_id)] || "—",
      })), requestId);
    }

    const batchId = String(body.batch_id || "").trim();
    if (action === "edit" || action === "delete") {
      assert(/^[0-9a-f-]{36}$/i.test(batchId), "批次 ID 不合法");
      await canManageBatch(db, profile, batchId);
    }

    if (action === "delete") {
      const { error } = await db.from("notifications")
        .delete()
        .eq("category", "broadcast")
        .eq("ref_id", batchId);
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      await writeLog(db, {
        actor: profile, action: "delete", module: "站内信", entity: "notification_batch",
        entityId: batchId, detail: { batch_id: batchId }, ip: clientIp(req),
      });
      return ok({ deleted: true, batch_id: batchId }, requestId);
    }

    if (action === "edit") {
      const title = normalizeText(body.title, "标题", 2, 80);
      const content = normalizeText(body.body, "正文", 2, 2000);
      const { error } = await db.from("notifications")
        .update({ title, body: content })
        .eq("category", "broadcast")
        .eq("ref_id", batchId);
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
      await writeLog(db, {
        actor: profile, action: "edit", module: "站内信", entity: "notification_batch",
        entityId: batchId, detail: { batch_id: batchId, title }, ip: clientIp(req),
      });
      return ok({ updated: true, batch_id: batchId, title }, requestId);
    }

    // 发放新站内信
    const title = normalizeText(body.title, "标题", 2, 80);
    const content = normalizeText(body.body, "正文", 2, 2000);
    const audience = body.audience || { all: true };
    const roles = Array.isArray(audience.roles) ? [...new Set(audience.roles.map(String))] : [];
    const classIds = Array.isArray(audience.class_ids) ? [...new Set(audience.class_ids.map(String))] : [];
    const userIds = Array.isArray(audience.user_ids) ? [...new Set(audience.user_ids.map(String))] : [];
    const all = Boolean(audience.all);

    assert(
      all || roles.length || classIds.length || userIds.length,
      "请选择接收范围：全体、角色、班级或指定人员",
    );
    assert(roles.every((r) => ROLES.includes(r)), "接收角色不合法");
    assert(classIds.every((id) => /^[0-9a-f-]{36}$/i.test(id)), "班级 ID 不合法");
    assert(userIds.every((id) => /^[0-9a-f-]{36}$/i.test(id)), "用户 ID 不合法");

    const { data: profiles, error: pErr } = await db.from("profiles")
      .select("id, role, class_id, is_active")
      .eq("is_active", true)
      .limit(MAX_RECIPIENTS);
    if (pErr) throw new HttpError(500, "INTERNAL", "读取接收人失败");

    const recipients = (profiles || []).filter((p) => {
      if (all) return true;
      if (roles.includes(p.role)) return true;
      if (classIds.includes(p.class_id)) return true;
      if (userIds.includes(p.id)) return true;
      return false;
    });
    assert(recipients.length > 0, "所选范围内没有在职接收人");
    assert(recipients.length <= MAX_RECIPIENTS, `单次最多发送 ${MAX_RECIPIENTS} 人`);

    const newBatch = crypto.randomUUID();
    const rows = recipients.map((p) => ({
      user_id: p.id,
      title,
      body: content,
      category: "broadcast",
      ref_table: "notifications",
      ref_id: newBatch,
      publisher_id: profile.id,
      channel: "inapp",
      delivery_status: "delivered",
    }));

    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await db.from("notifications").insert(rows.slice(i, i + 500));
      if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);
    }

    await writeLog(db, {
      actor: profile, action: "send", module: "站内信", entity: "notification_batch",
      entityId: newBatch,
      detail: { batch_id: newBatch, title, recipients: recipients.length, audience },
      ip: clientIp(req),
    });
    return ok({ batch_id: newBatch, recipients: recipients.length, title }, requestId);
  })
);
