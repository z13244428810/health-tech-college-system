// supabase/functions/site-config/index.ts
// 修改标题/副标题/Logo/SLA；写前后值日志；替换 Logo 时清理旧对象。

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import { requireUser, assertActor } from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req, ["admin"]);
    const body = await readJson<{
      actor_uid?: string;
      title?: string;
      subtitle?: string;
      logo_path?: string | null;
      primary_color?: string;
      repair_sla_normal_hours?: number;
      repair_sla_urgent_hours?: number;
      task_reminder_hours?: number;
    }>(req);
    assertActor(body.actor_uid, profile);

    const { data: before, error: loadError } = await db.from("site_config")
      .select("*").eq("id", 1).single();
    if (loadError) throw new HttpError(500, "INTERNAL", "读取站点配置失败");

    const title = body.title === undefined ? before.title : String(body.title).trim();
    const subtitle = body.subtitle === undefined ? before.subtitle : String(body.subtitle).trim();
    assert(title.length >= 2 && title.length <= 40, "标题需为 2-40 字");
    assert(subtitle.length <= 60, "副标题不超过 60 字");

    const logoPath = body.logo_path === undefined ? before.logo_path : body.logo_path;
    if (logoPath) {
      assert(/^branding\/[A-Za-z0-9._-]+$/.test(logoPath), "Logo 路径不合法");
      const { data: obj } = await db.storage.from("branding").list("", { search: logoPath.replace("branding/", "") });
      // list 只做存在性提示，不阻断；上传由前端/Edge 完成
      if (!obj?.length) console.warn("[site-config] logo object not found", logoPath);
    }

    const patch: Record<string, unknown> = {
      title,
      subtitle,
      logo_path: logoPath,
      updated_by: profile.id,
      updated_at: new Date().toISOString(),
    };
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
      const { error: removeError } = await db.storage.from("branding").remove([before.logo_path]);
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
        },
        after: {
          title: after.title, subtitle: after.subtitle, logo_path: after.logo_path,
          repair_sla_normal_hours: after.repair_sla_normal_hours,
          repair_sla_urgent_hours: after.repair_sla_urgent_hours,
          task_reminder_hours: after.task_reminder_hours,
        },
      },
      ip: clientIp(req),
    });

    return ok(after, requestId);
  })
);
