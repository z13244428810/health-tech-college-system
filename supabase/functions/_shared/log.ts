// supabase/functions/_shared/log.ts
// 统一操作日志与站内信；只允许 Edge（service_role）调用。

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import type { Profile } from "./auth.ts";

export interface LogInput {
  actor: Profile | null;
  action: string;
  module: string;
  entity?: string | null;
  entityId?: string | null;
  detail?: Record<string, unknown>;
  ip?: string | null;
}

export async function writeLog(db: SupabaseClient, input: LogInput): Promise<void> {
  const { error } = await db.from("operation_log").insert({
    actor_id: input.actor?.id ?? null,
    actor_name: input.actor?.full_name ?? "system",
    action: input.action,
    module: input.module,
    entity: input.entity ?? null,
    entity_id: input.entityId ?? null,
    detail: input.detail ?? {},
    ip: input.ip ?? null,
  });
  // 日志失败不应阻断业务，但必须留下服务端错误
  if (error) console.error("[operation_log] insert failed", error.message, input);
}

export async function notify(
  db: SupabaseClient,
  userId: string,
  title: string,
  body: string,
  category: string,
  refTable?: string,
  refId?: string,
): Promise<void> {
  const { error } = await db.from("notifications").upsert(
    {
      user_id: userId,
      title,
      body,
      category,
      ref_table: refTable ?? null,
      ref_id: refId ?? null,
    },
    { onConflict: "user_id,category,ref_id", ignoreDuplicates: true },
  );
  if (error) console.error("[notify] insert failed", error.message);
}

export async function notifyRoles(
  db: SupabaseClient,
  roles: string[],
  title: string,
  body: string,
  category: string,
  refTable?: string,
  refId?: string,
): Promise<void> {
  const { data: users, error } = await db
    .from("profiles")
    .select("id")
    .in("role", roles)
    .eq("is_active", true);
  if (error) {
    console.error("[notifyRoles] load users failed", error.message);
    return;
  }
  for (const u of users ?? []) {
    await notify(db, u.id as string, title, body, category, refTable, refId);
  }
}
