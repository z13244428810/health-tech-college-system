// supabase/functions/asset-loan-request/index.ts
// 学生 / 教师 / 辅导员 / 教务 / 管理员提交借出申请，真正写入 asset_loans 并预占 room_assets。
import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "loans", "operate");
    const body = await readJson<{
      actor_uid?: string;
      room_id?: string;
      borrow_at?: string;
      due_at?: string;
      purpose?: string;
      borrower_name?: string;
      borrower_no?: string;
      items?: Array<{ asset_id?: string; qty?: number }>;
    }>(req);
    assertActor(body.actor_uid, profile);
    assert(body.room_id, "缺少 room_id");
    assert(body.due_at, "缺少 due_at");
    assert(body.purpose?.trim(), "用途不能为空");
    assert(body.borrower_name?.trim(), "借出人姓名不能为空");
    assert(body.borrower_no?.trim(), "借出人学号 / 工号不能为空");
    assert(Array.isArray(body.items) && body.items.length > 0, "借出明细不能为空");

    const items = body.items.map((item) => {
      assert(item.asset_id, "借出明细缺少 asset_id");
      const qty = Number(item.qty);
      assert(Number.isInteger(qty) && qty > 0, "借出数量必须为正整数");
      return { asset_id: item.asset_id, qty };
    });

    const borrowAt = body.borrow_at || new Date().toISOString();
    const dueAt = body.due_at.length === 10
      ? `${body.due_at}T18:00:00+08:00`
      : body.due_at;

    const { data, error } = await db.rpc("fn_loan_submit", {
      p_actor: profile.id,
      p_room_id: body.room_id,
      p_borrow_at: borrowAt,
      p_due_at: dueAt,
      p_purpose: body.purpose.trim(),
      p_items: items,
      p_borrower_name: body.borrower_name.trim(),
      p_borrower_no: body.borrower_no.trim(),
      p_service: true,
    });
    if (error) throw new HttpError(422, "BUSINESS_RULE", error.message);

    return ok(data, requestId);
  })
);
