// supabase/functions/site-config/index.ts
// 修改标题/副标题/Logo/SLA/角色页面权限；写前后值日志；替换 Logo 时清理旧对象。

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import { requireUser, assertActor } from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";

// 可由管理员分配给教师/教务/学生的页面（用户管理与系统设置始终仅管理员）
const PAGE_KEYS = new Set([
  "dashboard", "assets", "rooms", "loans", "repairs", "schedule", "changes",
  "attendance", "leave", "tasks", "stats", "logs", "notifications", "notice", "publicity",
]);
const ROLE_KEYS = ["teacher", "academic", "counselor", "student"] as const;
const DEFAULT_CERT_NAMES = {
  training_hours: "参训学习证明",
  skill_level: "课程完成证明",
} as const;
const CERT_KEYS = Object.keys(DEFAULT_CERT_NAMES) as Array<keyof typeof DEFAULT_CERT_NAMES>;

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req, ["admin"]);
    const body = await readJson<{
      actor_uid?: string;
      title?: string;
      subtitle?: string;
      logo_path?: string | null;
      logo_data_url?: string | null;
      primary_color?: string;
      repair_sla_normal_hours?: number;
      repair_sla_urgent_hours?: number;
      task_reminder_hours?: number;
      role_permissions?: Record<string, Record<string, "view" | "operate"> | string[]>;
      notification_senders?: string[];
      notice_publishers?: string[];
      cert_names?: { training_hours?: string; skill_level?: string };
    }>(req);
    assertActor(body.actor_uid, profile);

    const { data: before, error: loadError } = await db.from("site_config")
      .select("*").eq("id", 1).single();
    if (loadError) throw new HttpError(500, "INTERNAL", "读取站点配置失败");

    const title = body.title === undefined ? before.title : String(body.title).trim();
    const subtitle = body.subtitle === undefined ? before.subtitle : String(body.subtitle).trim();
    assert(title.length >= 2 && title.length <= 80, "标题需为 2-80 字");
    assert(subtitle.length <= 120, "副标题不超过 120 字");

    let logoPath = body.logo_path === undefined ? before.logo_path : body.logo_path;
    if (body.logo_data_url) {
      const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(body.logo_data_url);
      assert(match, "Logo 仅支持 PNG / JPEG / WebP");
      const ext = match[1] === "jpeg" ? "jpg" : match[1];
      let bytes: Uint8Array;
      try {
        bytes = Uint8Array.from(atob(match[2].replace(/\s/g, "")), (c) => c.charCodeAt(0));
      } catch {
        throw new HttpError(400, "VALIDATION_FAILED", "Logo 图片数据不合法");
      }
      assert(bytes.length > 0 && bytes.length <= 2 * 1024 * 1024, "Logo 不得超过 2MB");
      const key = `logo-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
      const { error: uploadError } = await db.storage.from("branding").upload(key, bytes, {
        contentType: `image/${match[1]}`,
        upsert: false,
      });
      if (uploadError) throw new HttpError(500, "UPLOAD_FAILED", `Logo 上传失败：${uploadError.message}`);
      logoPath = `branding/${key}`;
    }
    if (logoPath) {
      assert(/^branding\/[A-Za-z0-9._-]+$/.test(logoPath), "Logo 路径不合法");
      const { data: obj } = await db.storage.from("branding").list("", { search: logoPath.replace("branding/", "") });
      // list 只做存在性提示，不阻断；上传由前端/Edge 完成
      if (!obj?.length) console.warn("[site-config] logo object not found", logoPath);
    }

    let rolePermissions: Record<string, Record<string, "view" | "operate"> | string[]> = before.role_permissions ?? {};
    if (body.role_permissions !== undefined) {
      assert(
        body.role_permissions !== null && typeof body.role_permissions === "object" && !Array.isArray(body.role_permissions),
        "角色权限格式不正确",
      );
      const extra = Object.keys(body.role_permissions).filter((k) => !ROLE_KEYS.includes(k as typeof ROLE_KEYS[number]));
      assert(extra.length === 0, `不支持的角色：${extra.join("、")}`);
      rolePermissions = {};
      for (const role of ROLE_KEYS) {
        const raw = body.role_permissions[role];
        assert(
          raw !== null && typeof raw === "object",
          `${role} 权限格式不正确`,
        );
        const one: Record<string, "view" | "operate"> = {};
        if (Array.isArray(raw)) {
          // 兼容旧配置：数组表示可操作
          const unknown = raw.filter((k) => !PAGE_KEYS.has(String(k)));
          assert(unknown.length === 0, `${role} 含未知页面：${unknown.join("、")}`);
          for (const page of [...new Set(raw.map(String))]) one[page] = "operate";
        } else {
          for (const [page, level] of Object.entries(raw)) {
            assert(PAGE_KEYS.has(page), `${role} 含未知页面：${page}`);
            assert(level === "view" || level === "operate", `${role}·${page} 只能是 view 或 operate`);
            one[page] = level;
          }
        }
        rolePermissions[role] = one;
      }
    }

    let certNames: Record<string, string> = { ...DEFAULT_CERT_NAMES };
    const beforeNames = before.cert_names;
    if (beforeNames && typeof beforeNames === "object" && !Array.isArray(beforeNames)) {
      for (const key of CERT_KEYS) {
        const value = String((beforeNames as Record<string, unknown>)[key] ?? "").trim();
        if (value) certNames[key] = value;
      }
    }
    if (body.cert_names !== undefined) {
      assert(
        body.cert_names !== null && typeof body.cert_names === "object" && !Array.isArray(body.cert_names),
        "证明模块名称格式不正确",
      );
      for (const key of CERT_KEYS) {
        const raw = body.cert_names[key];
        if (raw === undefined) continue;
        const value = String(raw ?? "").trim();
        assert(value.length >= 2 && value.length <= 24, "证明模块名称需为 2-24 个字");
        certNames[key] = value;
      }
    }

    const patch: Record<string, unknown> = {
      title,
      subtitle,
      logo_path: logoPath,
      role_permissions: rolePermissions,
      cert_names: certNames,
      updated_by: profile.id,
      updated_at: new Date().toISOString(),
    };

    const normalizeIds = async (value: unknown, label: string): Promise<string[]> => {
      assert(Array.isArray(value), `${label}格式不正确`);
      const ids = [...new Set(value.map((v) => String(v || "").trim()).filter(Boolean))];
      assert(ids.length <= 200, `${label}最多 200 人`);
      assert(ids.every((id) => /^[0-9a-f-]{36}$/i.test(id)), `${label}含非法用户 ID`);
      if (ids.length) {
        const { data, error } = await db.from("profiles").select("id").in("id", ids);
        if (error) throw new HttpError(500, "INTERNAL", "校验发放人员失败");
        assert((data || []).length === ids.length, `${label}含不存在的用户`);
      }
      return ids;
    };
    if (body.notification_senders !== undefined) {
      patch.notification_senders = await normalizeIds(body.notification_senders, "站内信发放人员");
    }
    if (body.notice_publishers !== undefined) {
      patch.notice_publishers = await normalizeIds(body.notice_publishers, "公告发布人员");
    }
    if (body.primary_color) {
      assert(/^#[0-9a-fA-F]{6}$/.test(body.primary_color), "主题色需为 #RRGGBB");
      patch.primary_color = body.primary_color;
    }
    for (const [key, max] of [
      ["repair_sla_normal_hours", 720],
      ["repair_sla_urgent_hours", 240],
      ["task_reminder_hours", 168],
    ] as const) {
      if (body[key] !== undefined) {
        const value = Number(body[key]);
        assert(Number.isInteger(value) && value > 0 && value <= max, `${key} 需为 1-${max} 的整数`);
        patch[key] = value;
      }
    }

    const { data: after, error } = await db.from("site_config").update(patch).eq("id", 1).select("*").single();
    if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);

    // 替换 Logo：删除旧对象（失败只告警，不回滚配置）
    if (before.logo_path && before.logo_path !== logoPath) {
      const oldKey = String(before.logo_path).replace(/^branding\//, "");
      const { error: removeError } = await db.storage.from("branding").remove([oldKey]);
      if (removeError) console.warn("[site-config] old logo remove failed", removeError.message);
    }

    await writeLog(db, {
      actor: profile, action: "update", module: "system", entity: "site_config",
      entityId: "1",
      detail: {
        before: {
          title: before.title, subtitle: before.subtitle, logo_path: before.logo_path,
          repair_sla_normal_hours: before.repair_sla_normal_hours,
          repair_sla_urgent_hours: before.repair_sla_urgent_hours,
          task_reminder_hours: before.task_reminder_hours,
          role_permissions: before.role_permissions,
          notification_senders: before.notification_senders,
          notice_publishers: before.notice_publishers,
          cert_names: before.cert_names,
        },
        after: {
          title: after.title, subtitle: after.subtitle, logo_path: after.logo_path,
          repair_sla_normal_hours: after.repair_sla_normal_hours,
          repair_sla_urgent_hours: after.repair_sla_urgent_hours,
          task_reminder_hours: after.task_reminder_hours,
          role_permissions: after.role_permissions,
          notification_senders: after.notification_senders,
          notice_publishers: after.notice_publishers,
          cert_names: after.cert_names,
        },
      },
      ip: clientIp(req),
    });

    return ok(after, requestId);
  })
);
