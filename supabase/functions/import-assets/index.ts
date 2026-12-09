// supabase/functions/import-assets/index.ts
// 资产台账导入：逐行校验、写 assets + room_assets、生成错误报告。
// 前端负责 xlsx/csv 解析与字段映射，本函数只接收对象行。

import { handle, readJson, assert, ok, HttpError, clientIp } from "../_shared/http.ts";
import { requireUser, assertActor, assertModulePermission } from "../_shared/auth.ts";
import { writeLog } from "../_shared/log.ts";
import { toCsv, uploadCsv, stamp } from "../_shared/sheets.ts";

interface AssetRow {
  code?: string;
  name?: string;
  category?: string;
  spec?: string;
  unit_price?: number | string;
  quantity?: number | string;
  room_id?: string | null;
  room_code?: string | null;
  distributed_qty?: number | string | null;
  owner_id?: string | null;
  purchase_date?: string | null;
  expiry_date?: string | null;
  low_stock_threshold?: number | string | null;
  note?: string | null;
}

const MAX_ROWS = 2000;

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    const { profile, db } = await requireUser(req);
    await assertModulePermission(db, profile, "assets", "operate");
    const body = await readJson<{ actor_uid?: string; rows?: AssetRow[]; file_name?: string }>(req);
    assertActor(body.actor_uid, profile);

    const rows = body.rows ?? [];
    assert(Array.isArray(rows) && rows.length > 0, "导入行不能为空");
    assert(rows.length <= MAX_ROWS, `单次最多 ${MAX_ROWS} 行，请拆分导入`);

    const errors: Array<Record<string, unknown>> = [];
    const reportRows: Array<Record<string, unknown>> = [];
    let success = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowNo = i + 1;
      try {
        const name = String(row.name ?? "").trim();
        assert(name.length >= 1 && name.length <= 120, "品名必填，且不超过 120 字");

        const unitPrice = Number(row.unit_price ?? 0);
        const quantity = Number(row.quantity ?? 0);
        assert(Number.isFinite(unitPrice) && unitPrice >= 0, "单价必须是非负数字");
        assert(Number.isInteger(quantity) && quantity >= 0, "数量必须是非负整数");
        assert(quantity <= 1_000_000, "数量过大");

        const code = row.code ? String(row.code).trim() : null;
        if (code) {
          const { data: dup } = await db.from("assets").select("id").eq("code", code).maybeSingle();
          if (dup) throw new HttpError(409, "CONFLICT", `资产编号 ${code} 已存在`);
        }

        let roomId: string | null = row.room_id ?? null;
        if (!roomId && row.room_code) {
          const roomCode = String(row.room_code).trim();
          const { data: roomByCode } = await db.from("rooms")
            .select("id").eq("code", roomCode).is("deleted_at", null).maybeSingle();
          if (!roomByCode) throw new HttpError(422, "BUSINESS_RULE", `房间编号 ${roomCode} 不存在或已停用`);
          roomId = roomByCode.id;
        }
        const distributed = row.distributed_qty === null || row.distributed_qty === undefined
          ? (roomId ? quantity : 0)
          : Number(row.distributed_qty);

        assert(Number.isInteger(distributed) && distributed >= 0, "分布数量必须是非负整数");
        assert(distributed <= quantity, "分布数量不能超过总量");

        if (roomId) {
          const { data: room } = await db.from("rooms").select("id").eq("id", roomId).is("deleted_at", null).maybeSingle();
          if (!room) throw new HttpError(422, "BUSINESS_RULE", "房间不存在或已停用");
        }

        const { data: asset, error } = await db.from("assets").insert({
          code,
          name,
          category: row.category ? String(row.category).trim() : null,
          spec: row.spec ? String(row.spec).trim() : null,
          unit_price: unitPrice,
          quantity,
          room_id: roomId,
          owner_id: row.owner_id ?? null,
          purchase_date: row.purchase_date || null,
          expiry_date: row.expiry_date || null,
          low_stock_threshold: Number(row.low_stock_threshold ?? 0),
          note: row.note ? String(row.note).trim() : null,
        }).select("id").single();

        if (error) throw new Error(error.message);

        if (roomId && distributed > 0) {
          const { error: distError } = await db.from("room_assets").insert({
            room_id: roomId,
            asset_id: asset.id,
            qty: distributed,
            reserved_qty: 0,
          });
          if (distError) {
            // 单行补偿：避免留下"有总量、无分布"的异常台账
            await db.from("assets").delete().eq("id", asset.id);
            throw new Error(`房间分布写入失败：${distError.message}`);
          }
        }

        success++;
      } catch (err) {
        const message = err instanceof Error ? err.message : "未知错误";
        errors.push({ row_no: rowNo, name: row.name ?? "", code: row.code ?? "", error: message });
        reportRows.push({
          row_no: rowNo,
          name: row.name ?? "",
          code: row.code ?? "",
          error: message,
        });
      }
    }

    let reportPath: string | null = null;
    if (reportRows.length > 0) {
      const csv = toCsv(["row_no", "name", "code", "error"], reportRows);
      reportPath = await uploadCsv(
        db, "imports", `${profile.id}/asset-report-${stamp()}.csv`, csv,
      ).catch((err) => {
        console.error("[import-assets] report upload failed", err);
        return null;
      });
    }

    await writeLog(db, {
      actor: profile, action: "import", module: "asset", entity: "assets",
      detail: {
        file: body.file_name ?? "资产导入",
        total: rows.length,
        success,
        failed: errors.length,
        report: reportPath,
      },
      ip: clientIp(req),
    });

    return ok({
      total: rows.length,
      success,
      failed: errors.length,
      errors,
      report_path: reportPath,
    }, requestId);
  })
);
