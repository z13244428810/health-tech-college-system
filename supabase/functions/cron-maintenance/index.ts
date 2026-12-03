// supabase/functions/cron-maintenance/index.ts
// 定时任务入口：提醒扫描 / 日志归档 / 冗余文件清理。
// 调用方式：pg_cron + pg_net，携带 x-cron-secret；不接受普通用户 JWT。

import { handle, ok, HttpError, clientIp } from "../_shared/http.ts";
import { requireCronSecret, serviceClient } from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";

async function cleanupBucket(
  db: ReturnType<typeof serviceClient>,
  bucket: "imports" | "exports",
  olderThanDays: number,
): Promise<number> {
  const cutoff = Date.now() - olderThanDays * 24 * 3600_000;
  let removed = 0;

  const { data: folders } = await db.storage.from(bucket).list("", { limit: 200 });
  for (const folder of folders ?? []) {
    // 目录项没有 id；按 uid 目录继续列文件
    if (folder.id) continue;
    const { data: files } = await db.storage.from(bucket).list(folder.name, { limit: 500 });
    const stale = (files ?? [])
      .filter((f) => f.id && f.created_at && new Date(f.created_at).getTime() < cutoff)
      .map((f) => `${folder.name}/${f.name}`);
    if (stale.length > 0) {
      const { error } = await db.storage.from(bucket).remove(stale);
      if (!error) removed += stale.length;
    }
  }
  return removed;
}

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    requireCronSecret(req);
    const db = serviceClient();
    const url = new URL(req.url);
    const job = url.searchParams.get("job") ?? "reminders";
    const result: Record<string, unknown> = { job };

    if (job === "reminders" || job === "all") {
      const [tasks, loans, repairs] = await Promise.all([
        db.rpc("fn_scan_task_reminders"),
        db.rpc("fn_scan_loan_overdue"),
        db.rpc("fn_scan_repair_sla"),
      ]);
      for (const [name, r] of [["tasks", tasks], ["loans", loans], ["repairs", repairs]] as const) {
        if (r.error) console.error(`[cron] ${name} failed`, r.error.message);
        else result[name] = r.data;
      }
    }

    if (job === "archive" || job === "all") {
      const { data, error } = await db.rpc("fn_archive_logs", { p_months: 6 });
      if (error) throw new HttpError(500, "INTERNAL", `归档失败：${error.message}`);
      result.archive = data;
    }

    if (job === "cleanup" || job === "all") {
      result.imports_removed = await cleanupBucket(db, "imports", 90);
      result.exports_removed = await cleanupBucket(db, "exports", 7);
    }

    await writeLog(db, {
      actor: null, action: "cron", module: "system", entity: "maintenance",
      detail: { job, result }, ip: clientIp(req),
    });

    return ok(result, requestId);
  })
);
