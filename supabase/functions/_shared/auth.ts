// supabase/functions/_shared/auth.ts
// JWT 校验、业务身份加载、actor_uid 一致性校验。

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { HttpError } from "./http.ts";

export type AppRole = "admin" | "academic" | "teacher" | "counselor" | "student";

export interface Profile {
  id: string;
  login_no: string;
  full_name: string;
  role: AppRole;
  class_id: string | null;
  is_active: boolean;
  must_change_password: boolean;
}

export function serviceClient(): SupabaseClient {
  const url = Deno.env.get("APP_SUPABASE_URL") ?? Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("APP_SERVICE_ROLE_KEY")
    ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
    ?? Deno.env.get("SUPABASE_SECRET_KEY");
  if (!url || !key) throw new HttpError(500, "INTERNAL", "缺少 Supabase 服务端环境变量");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { "x-application-name": "health-college-sys" } },
  });
}

function bearer(req: Request): string {
  const header = req.headers.get("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) throw new HttpError(401, "UNAUTHENTICATED", "缺少登录凭证");
  return token;
}

export async function requireUser(
  req: Request,
  allowedRoles?: AppRole[],
): Promise<{ user: { id: string; email?: string }; profile: Profile; db: SupabaseClient }> {
  const db = serviceClient();
  const token = bearer(req);

  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) {
    throw new HttpError(401, "UNAUTHENTICATED", "登录已失效，请重新登录");
  }

  const { data: profile, error: profileError } = await db
    .from("profiles")
    .select("id, login_no, full_name, role, class_id, is_active, must_change_password")
    .eq("id", data.user.id)
    .maybeSingle<Profile>();

  if (profileError) throw new HttpError(500, "INTERNAL", "读取账号信息失败");
  if (!profile) throw new HttpError(403, "FORBIDDEN", "账号尚未开通业务身份，请联系管理员");
  if (!profile.is_active) throw new HttpError(403, "FORBIDDEN", "账号已停用");

  // 初始密码未修改时，除改密外不允许任何业务写
  if (profile.must_change_password) {
    throw new HttpError(403, "FORBIDDEN", "请先修改初始密码后再操作");
  }

  if (allowedRoles && !allowedRoles.includes(profile.role)) {
    throw new HttpError(403, "FORBIDDEN", `当前角色 ${profile.role} 无此操作权限`);
  }

  return { user: { id: data.user.id, email: data.user.email }, profile, db };
}

// 功能权限只有 view / operate 两级，管理员不受限。
// page 使用页面键：assets / rooms / loans / repairs / schedule / changes /
// attendance / leave / tasks / stats / logs / notifications。
export async function assertModulePermission(
  db: SupabaseClient,
  profile: Profile,
  page: string,
  action: "view" | "operate" = "operate",
): Promise<void> {
  if (profile.role === "admin") return;
  const { data, error } = await db.from("site_config")
    .select("role_permissions").eq("id", 1).maybeSingle();
  if (error) throw new HttpError(500, "INTERNAL", "读取功能权限失败");
  const rolePerms = (data?.role_permissions as Record<string, unknown> | null)?.[profile.role];
  let level: string | undefined;
  if (Array.isArray(rolePerms)) {
    level = rolePerms.includes(page) ? "operate" : undefined;
  } else if (rolePerms && typeof rolePerms === "object") {
    const v = (rolePerms as Record<string, unknown>)[page];
    level = v === "view" || v === "operate" ? String(v) : undefined;
  }
  if (!level || (action === "operate" && level !== "operate")) {
    throw new HttpError(403, "FORBIDDEN", `当前角色没有该功能的${action === "operate" ? "操作" : "查看"}权限`);
  }
}

// 站内信发放、公告/公示发布属于管理员单独授权的能力，不受角色页面权限限制。
export async function assertSiteActor(
  db: SupabaseClient,
  profile: Profile,
  field: "notification_senders" | "notice_publishers",
): Promise<void> {
  if (profile.role === "admin") return;
  const { data, error } = await db.from("site_config")
    .select(field).eq("id", 1).maybeSingle();
  if (error) throw new HttpError(500, "INTERNAL", "读取发布权限失败");
  const ids = (data?.[field] as string[] | null) ?? [];
  if (!ids.includes(profile.id)) {
    throw new HttpError(403, "FORBIDDEN", "管理员尚未授予该功能的发放/发布权限");
  }
}

// 敏感写必须显式传 actor_uid，且与 JWT 的 sub 一致
export function assertActor(bodyActor: unknown, profile: Profile): void {
  if (typeof bodyActor !== "string" || !bodyActor) {
    throw new HttpError(400, "VALIDATION_FAILED", "缺少 actor_uid（操作人 UID）");
  }
  if (bodyActor !== profile.id) {
    throw new HttpError(400, "VALIDATION_FAILED", "actor_uid 与登录用户不一致");
  }
}

export function requireCronSecret(req: Request): void {
  const expected = Deno.env.get("CRON_SECRET");
  const actual = req.headers.get("x-cron-secret");
  if (!expected || !actual || actual !== expected) {
    throw new HttpError(401, "UNAUTHENTICATED", "定时任务口令无效");
  }
}

// 仅用于 bootstrap：系统还没有任何 admin 时才允许
export async function assertNoAdmin(db: SupabaseClient): Promise<void> {
  const { count, error } = await db
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", "admin");
  if (error) {
    console.error("[assertNoAdmin]", error);
    throw new HttpError(500, "INTERNAL", "检查管理员状态失败");
  }
  if ((count ?? 0) > 0) throw new HttpError(409, "CONFLICT", "系统已存在管理员，bootstrap 已关闭");
}
