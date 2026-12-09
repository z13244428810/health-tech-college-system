// supabase/functions/admin-users/index.ts
// 管理员账号管理：创建、批量导入、改角色、启停、重置密码、首次 bootstrap。
// 部署：supabase functions deploy admin-users

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import {
  requireUser,
  assertActor,
  assertNoAdmin,
  serviceClient,
  type AppRole,
  type Profile,
} from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";

interface UserInput {
  login_no?: string;
  full_name?: string;
  role?: AppRole;
  class_id?: string | null;
  phone?: string;
  password?: string;
  must_change_password?: boolean;
}

const ROLES: AppRole[] = ["admin", "academic", "teacher", "counselor", "student"];
const MAX_BATCH = 500;

function emailFor(loginNo: string): string {
  const domain = Deno.env.get("AUTH_EMAIL_DOMAIN") ?? "health.local";
  return `${loginNo.trim().toLowerCase()}@${domain}`;
}

function normalizePassword(value: unknown): string {
  const v = typeof value === "string" ? value : "";
  assert(v.length >= 8 && v.length <= 72, "密码需为 8-72 位");
  assert(/[A-Za-z]/.test(v) && /[0-9]/.test(v), "密码必须同时包含字母和数字");
  return v;
}

function tempPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const base = btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, "x");
  // 保证包含大小写、数字与符号，满足常见密码策略
  return `Hk${base.slice(0, 8)}!${base.slice(8, 14)}9`;
}

function normalizeLoginNo(value: unknown): string {
  const v = typeof value === "string" ? value.trim() : "";
  assert(/^[A-Za-z0-9_-]{3,32}$/.test(v), "工号/学号需为 3-32 位字母、数字、下划线或短横线");
  return v;
}

function normalizeRole(value: unknown): AppRole {
  const role = value as AppRole;
  assert(ROLES.includes(role), "角色只能是 admin/academic/teacher/counselor/student");
  return role;
}

async function createOne(
  db: ReturnType<typeof serviceClient>,
  input: UserInput,
): Promise<{ login_no: string; user_id: string; temp_password: string }> {
  const loginNo = normalizeLoginNo(input.login_no);
  const fullName = typeof input.full_name === "string" ? input.full_name.trim() : "";
  assert(fullName.length >= 2 && fullName.length <= 40, "姓名需为 2-40 字");
  const role = normalizeRole(input.role ?? "student");
  if (role === "student") assert(input.class_id, "学生账号必须指定班级");

  const { data: existing } = await db.from("profiles").select("id").ilike("login_no", loginNo).maybeSingle();
  if (existing) throw new HttpError(409, "CONFLICT", `工号/学号 ${loginNo} 已存在`);

  const password = input.password ? normalizePassword(input.password) : tempPassword();
  const mustChange = input.must_change_password !== false;
  const { data, error } = await db.auth.admin.createUser({
    email: emailFor(loginNo),
    password,
    email_confirm: true,
    user_metadata: { login_no: loginNo, full_name: fullName, role },
    app_metadata: { role },
  });
  if (error || !data.user) throw new HttpError(400, "VALIDATION_FAILED", error?.message ?? "创建账号失败");

  const { error: profileError } = await db.from("profiles").insert({
    id: data.user.id,
    login_no: loginNo,
    full_name: fullName,
    role,
    class_id: input.class_id ?? null,
    phone: input.phone ?? null,
    email: emailFor(loginNo),
    is_active: true,
    must_change_password: mustChange,
  });

  if (profileError) {
    // 回滚 Auth 用户，避免"有账号无身份"
    await db.auth.admin.deleteUser(data.user.id).catch(() => {});
    throw new HttpError(400, "VALIDATION_FAILED", `身份写入失败：${profileError.message}`);
  }

  return { login_no: loginNo, user_id: data.user.id, temp_password: password };
}

async function updateExistingOne(
  db: ReturnType<typeof serviceClient>,
  existing: { id: string; login_no: string; role: AppRole; full_name: string },
  input: UserInput,
): Promise<{ login_no: string; user_id: string }> {
  const fullName = typeof input.full_name === "string" ? input.full_name.trim() : "";
  assert(fullName.length >= 2 && fullName.length <= 40, "姓名需为 2-40 字");
  const role = normalizeRole(input.role ?? "student");
  if (role === "student") assert(input.class_id, "学生账号必须指定班级");
  if (existing.role === "admin" && role !== "admin") {
    throw new HttpError(422, "BUSINESS_RULE", "管理员账号不能通过更新导入改成其他角色");
  }

  const { error: authError } = await db.auth.admin.updateUserById(existing.id, {
    user_metadata: { login_no: existing.login_no, full_name: fullName, role },
  });
  if (authError) throw new HttpError(400, "VALIDATION_FAILED", authError.message);

  const { error } = await db.from("profiles").update({
    full_name: fullName,
    role,
    class_id: role === "student" ? input.class_id : null,
    updated_at: new Date().toISOString(),
  }).eq("id", existing.id);
  if (error) throw new HttpError(400, "VALIDATION_FAILED", `资料更新失败：${error.message}`);
  return { login_no: existing.login_no, user_id: existing.id };
}

async function updateOne(
  db: ReturnType<typeof serviceClient>,
  userId: string,
  input: UserInput,
): Promise<{ user_id: string; login_no: string; full_name: string }> {
  assert(userId, "缺少 user_id");
  const loginNo = normalizeLoginNo(input.login_no);
  const fullName = typeof input.full_name === "string" ? input.full_name.trim() : "";
  assert(fullName.length >= 2 && fullName.length <= 40, "姓名需为 2-40 字");
  const phone = typeof input.phone === "string" && input.phone.trim() ? input.phone.trim() : null;
  assert(!phone || phone.length <= 20, "手机号过长");

  const { data: current, error: readError } = await db.from("profiles")
    .select("id, login_no, full_name, email, role")
    .eq("id", userId)
    .maybeSingle();
  if (readError) throw new HttpError(500, "INTERNAL", "读取账号失败");
  if (!current) throw new HttpError(404, "NOT_FOUND", "用户不存在");

  const loginChanged = loginNo.toLowerCase() !== String(current.login_no).toLowerCase();
  if (loginChanged) {
    const { data: duplicate } = await db.from("profiles")
      .select("id").neq("id", userId).ilike("login_no", loginNo).maybeSingle();
    if (duplicate) throw new HttpError(409, "CONFLICT", `工号/学号 ${loginNo} 已存在`);
  }

  const email = emailFor(loginNo);
  if (loginChanged || fullName !== current.full_name) {
    const { error: authError } = await db.auth.admin.updateUserById(userId, {
      ...(loginChanged ? { email, email_confirm: true } : {}),
      user_metadata: { login_no: loginNo, full_name: fullName, role: current.role },
    });
    if (authError) throw new HttpError(400, "VALIDATION_FAILED", authError.message);
  }

  const { error: profileError } = await db.from("profiles").update({
    login_no: loginNo,
    full_name: fullName,
    email,
    phone,
  }).eq("id", userId);

  if (profileError) {
    if (loginChanged) {
      await db.auth.admin.updateUserById(userId, {
        email: current.email || emailFor(current.login_no),
        email_confirm: true,
        user_metadata: { login_no: current.login_no, full_name: current.full_name, role: current.role },
      }).catch(() => {});
    }
    throw new HttpError(400, "VALIDATION_FAILED", `资料更新失败：${profileError.message}`);
  }

  return { user_id: userId, login_no: loginNo, full_name: fullName };
}

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const body = await readJson<Record<string, unknown>>(req);
    const action = String(body.action ?? "");

    // 首次部署：系统无 admin 时才允许，不需要 JWT
    if (action === "bootstrap") {
      const expected = Deno.env.get("BOOTSTRAP_SECRET");
      if (!expected || body.bootstrap_secret !== expected) {
        throw new HttpError(401, "UNAUTHENTICATED", "bootstrap 口令无效");
      }
      const db = serviceClient();
      await assertNoAdmin(db);
      const user = body.user as UserInput;
      const created = await createOne(db, { ...user, role: "admin" });
      await writeLog(db, {
        actor: { id: created.user_id, full_name: user.full_name ?? "管理员", role: "admin" } as Profile,
        action: "bootstrap",
        module: "system",
        entity: "profile",
        entityId: created.user_id,
        detail: { login_no: created.login_no },
      });
      return ok({ user: created }, requestId);
    }

    // 本人维护姓名/工号/手机号：任意已改密角色可用
    if (action === "update_self") {
      const { profile, db } = await requireUser(req);
      assertActor(body.actor_uid, profile);
      const updated = await updateOne(db, profile.id, (body.user ?? {}) as UserInput);
      await writeLog(db, {
        actor: profile, action: "update_self", module: "user", entity: "profile",
        entityId: profile.id, detail: { login_no: updated.login_no }, ip: clientIp(req),
      });
      return ok({ user: updated }, requestId);
    }

    const { profile, db } = await requireUser(req, ["admin"]);
    assertActor(body.actor_uid, profile);

    switch (action) {
      case "update_user": {
        const updated = await updateOne(db, String(body.user_id ?? ""), (body.user ?? {}) as UserInput);
        await writeLog(db, {
          actor: profile, action: "update_user", module: "user", entity: "profile",
          entityId: updated.user_id, detail: { login_no: updated.login_no }, ip: clientIp(req),
        });
        return ok({ user: updated }, requestId);
      }

      case "create": {
        const created = await createOne(db, (body.user ?? {}) as UserInput);
        await writeLog(db, {
          actor: profile, action: "create", module: "user", entity: "profile",
          entityId: created.user_id, detail: { login_no: created.login_no }, ip: clientIp(req),
        });
        return ok({ user: created }, requestId);
      }

      case "batch": {
        const rows = Array.isArray(body.rows) ? body.rows as UserInput[] : [];
        const updateExisting = body.update_existing === true;
        assert(rows.length > 0 && rows.length <= MAX_BATCH, `单批需为 1-${MAX_BATCH} 行`);
        const errors: Array<{ row_no: number; login_no?: string; error: string }> = [];
        const created: Array<{ login_no: string; user_id: string; temp_password: string }> = [];
        const updated: Array<{ login_no: string; user_id: string }> = [];

        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          try {
            if (updateExisting && row?.login_no) {
              const { data: existing } = await db.from("profiles")
                .select("id, login_no, role, full_name")
                .ilike("login_no", String(row.login_no).trim())
                .maybeSingle();
              if (existing) {
                updated.push(await updateExistingOne(db, existing as { id: string; login_no: string; role: AppRole; full_name: string }, row));
                continue;
              }
            }
            created.push(await createOne(db, row));
          } catch (err) {
            errors.push({
              row_no: i + 1,
              login_no: row?.login_no,
              error: err instanceof Error ? err.message : "未知错误",
            });
          }
        }

        await writeLog(db, {
          actor: profile, action: "import", module: "user", entity: "profile",
          detail: { total: rows.length, added: created.length, updated: updated.length, failed: errors.length, update_existing: updateExisting },
          ip: clientIp(req),
        });
        return ok({ total: rows.length, success: created.length, updated: updated.length, failed: errors.length, created, updated, errors }, requestId);
      }

      case "update_role": {
        const userId = String(body.user_id ?? "");
        assert(userId, "缺少 user_id");
        const role = normalizeRole(body.role);
        if (role === "student") assert(body.class_id, "学生账号必须指定班级");
        const { data: target } = await db.from("profiles")
          .select("role")
          .eq("id", userId)
          .maybeSingle();
        if (!target) throw new HttpError(404, "NOT_FOUND", "用户不存在");
        if (role !== "admin" && target.role === "admin") {
          const { count } = await db.from("profiles").select("id", { head: true, count: "exact" })
            .eq("role", "admin").eq("is_active", true);
          assert((count ?? 0) > 1, "不能移除最后一个管理员", "BUSINESS_RULE", 422);
        }
        const { error } = await db.from("profiles").update({
          role,
          class_id: body.class_id ?? null,
        }).eq("id", userId);
        if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);
        await writeLog(db, {
          actor: profile, action: "update_role", module: "user", entity: "profile",
          entityId: userId, detail: { role, class_id: body.class_id ?? null }, ip: clientIp(req),
        });
        return ok({ user_id: userId, role }, requestId);
      }

      case "set_active": {
        const userId = String(body.user_id ?? "");
        const active = Boolean(body.is_active);
        assert(userId, "缺少 user_id");
        if (!active && userId === profile.id) throw new HttpError(422, "BUSINESS_RULE", "不能停用自己");
        const { error } = await db.from("profiles").update({ is_active: active }).eq("id", userId);
        if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);
        // 同步 Auth 侧封禁
        await db.auth.admin.updateUserById(userId, { ban_duration: active ? "none" : "876000h" });
        await writeLog(db, {
          actor: profile, action: active ? "activate" : "deactivate", module: "user",
          entity: "profile", entityId: userId, ip: clientIp(req),
        });
        return ok({ user_id: userId, is_active: active }, requestId);
      }

      case "set_password": {
        const userId = String(body.user_id ?? "");
        assert(userId, "缺少 user_id");
        const password = body.password ? normalizePassword(body.password) : tempPassword();
        const mustChange = body.must_change_password !== false;
        const { data: target } = await db.from("profiles")
          .select("id, login_no, full_name").eq("id", userId).maybeSingle();
        if (!target) throw new HttpError(404, "NOT_FOUND", "用户不存在");
        const { error } = await db.auth.admin.updateUserById(userId, { password });
        if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);
        await db.from("profiles").update({ must_change_password: mustChange }).eq("id", userId);
        await writeLog(db, {
          actor: profile, action: "set_password", module: "user", entity: "profile",
          entityId: userId, detail: { login_no: target.login_no, must_change_password: mustChange }, ip: clientIp(req),
        });
        return ok({ user_id: userId, login_no: target.login_no, full_name: target.full_name,
          temp_password: password, must_change_password: mustChange }, requestId);
      }

      case "batch_password": {
        const ids = Array.isArray(body.user_ids) ? body.user_ids.map((x) => String(x)) : [];
        assert(ids.length > 0 && ids.length <= 200, "单次需选择 1-200 个账号");
        const password = body.password ? normalizePassword(body.password) : tempPassword();
        const mustChange = body.must_change_password !== false;
        const { data: targets } = await db.from("profiles")
          .select("id, login_no, full_name").in("id", ids);
        const found = targets ?? [];
        const result: Array<{ user_id: string; login_no: string; full_name: string; temp_password: string }> = [];
        const errors: Array<{ user_id: string; error: string }> = [];
        for (const target of found) {
          const { error } = await db.auth.admin.updateUserById(target.id, { password });
          if (error) { errors.push({ user_id: target.id, error: error.message }); continue; }
          await db.from("profiles").update({ must_change_password: mustChange }).eq("id", target.id);
          result.push({ user_id: target.id, login_no: target.login_no, full_name: target.full_name, temp_password: password });
        }
        await writeLog(db, {
          actor: profile, action: "batch_password", module: "user", entity: "profile",
          detail: { requested: ids.length, success: result.length, failed: errors.length,
            must_change_password: mustChange }, ip: clientIp(req),
        });
        return ok({ total: ids.length, success: result.length, failed: errors.length,
          password, must_change_password: mustChange, users: result, errors }, requestId);
      }

      case "reset_password": {
        const userId = String(body.user_id ?? "");
        assert(userId, "缺少 user_id");
        const password = tempPassword();
        const { error } = await db.auth.admin.updateUserById(userId, { password });
        if (error) throw new HttpError(400, "VALIDATION_FAILED", error.message);
        await db.from("profiles").update({ must_change_password: true }).eq("id", userId);
        await writeLog(db, {
          actor: profile, action: "reset_password", module: "user", entity: "profile",
          entityId: userId, ip: clientIp(req),
        });
        return ok({ user_id: userId, temp_password: password }, requestId);
      }

      case "delete": {
        const userId = String(body.user_id ?? "");
        assert(userId, "缺少 user_id");
        if (userId === profile.id) throw new HttpError(422, "BUSINESS_RULE", "不能删除当前登录账号");
        const { data: target } = await db.from("profiles")
          .select("id, role, full_name, login_no")
          .eq("id", userId)
          .maybeSingle();
        if (!target) throw new HttpError(404, "NOT_FOUND", "用户不存在");
        if (target.role === "admin") {
          const { count } = await db.from("profiles").select("id", { head: true, count: "exact" })
            .eq("role", "admin").eq("is_active", true);
          assert((count ?? 0) > 1, "不能删除最后一个管理员", "BUSINESS_RULE", 422);
        }
        const refs: Array<[string, string]> = [
          ["asset_loans", "applicant_id"],
          ["asset_repairs", "reporter_id"],
          ["schedules", "teacher_id"],
          ["teaching_tasks", "assignee_id"],
          ["schedule_changes", "teacher_id"],
        ];
        for (const [table, column] of refs) {
          const { count } = await db.from(table).select("id", { head: true, count: "exact" }).eq(column, userId);
          if ((count ?? 0) > 0) {
            throw new HttpError(422, "BUSINESS_RULE", `该账号仍有 ${count} 条业务记录（${table}），不能删除；请改用“停用”`);
          }
        }
        const { error: profileError } = await db.from("profiles").delete().eq("id", userId);
        if (profileError) {
          throw new HttpError(422, "BUSINESS_RULE", "该账号仍有借出、报修、课表等业务记录，不能物理删除；请改用“停用”");
        }
        const { error: authError } = await db.auth.admin.deleteUser(userId);
        if (authError) console.error("[delete-user] auth", userId, authError.message);
        await writeLog(db, {
          actor: profile, action: "delete", module: "user", entity: "profile",
          entityId: userId, detail: { login_no: target.login_no, full_name: target.full_name }, ip: clientIp(req),
        });
        return ok({ deleted: true, user_id: userId, auth_deleted: !authError }, requestId);
      }

      default:
        throw new HttpError(400, "VALIDATION_FAILED", `未知 action：${action}`);
    }
  })
);
