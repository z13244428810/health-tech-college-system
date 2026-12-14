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
  unit?: string | null;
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
    const body = await readJson<{ actor_uid?: string; rows?: AssetRow[]; file_name?: string; update_existing?: boolean }>(req);
    assertActor(body.actor_uid, profile);

    const rows = body.rows ?? [];
    assert(Array.isArray(rows) && rows.length > 0, "导入行不能为空");
    assert(rows.length <= MAX_ROWS, `单次最多 ${MAX_ROWS} 行，请拆分导入`);

    const errors: Array<Record<string, unknown>> = [];
    const reportRows: Array<Record<string, unknown>> = [];
    let success = 0;
    let updated = 0;
    const updateExisting = body.update_existing === true;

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
        let existingAsset: { id: string; quantity: number; room_id: string | null; owner_id: string | null } | null = null;
        if (code) {
          const { data: dup } = await db.from("assets")
            .select("id, quantity, room_id, owner_id").eq("code", code).maybeSingle();
          if (dup) {
            if (!updateExisting) throw new HttpError(409, "CONFLICT", `资产编号 ${code} 已存在`);
            existingAsset = dup as typeof existingAsset;
          }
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

        const patch: Record<string, unknown> = {
          code,
          name,
          category: row.category ? String(row.category).trim() : null,
          spec: row.spec ? String(row.spec).trim() : null,
          unit: row.unit ? String(row.unit).trim().slice(0, 10) : null,
          unit_price: unitPrice,
          quantity,
          owner_id: row.owner_id ?? existingAsset?.owner_id ?? null,
          purchase_date: row.purchase_date || null,
          expiry_date: row.expiry_date || null,
          low_stock_threshold: Number(row.low_stock_threshold ?? 0),
          note: row.note ? String(row.note).trim() : null,
          updated_at: new Date().toISOString(),
        };
        // 更新导入时，只有文件里明确给了房间才改房间；留空则保留原房间分布。
        if (roomId) patch.room_id = roomId;
        else if (!existingAsset) patch.room_id = null;

        if (existingAsset) {
          const { error: updateError } = await db.from("assets").update(patch).eq("id", existingAsset.id);
          if (updateError) throw new Error(updateError.message);
          if (roomId) {
            const { data: dists, error: distReadError } = await db.from("room_assets")
              .select("room_id, qty, reserved_qty").eq("asset_id", existingAsset.id);
            if (distReadError) throw new Error(`读取房间分布失败：${distReadError.message}`);
            const rows = dists ?? [];
            if (rows.length === 0) {
              const { error: distError } = await db.from("room_assets").insert({
                room_id: roomId, asset_id: existingAsset.id, qty: quantity, reserved_qty: 0,
              });
              if (distError) throw new Error(`房间分布写入失败：${distError.message}`);
            } else if (rows.length === 1) {
              const reserved = Number(rows[0].reserved_qty ?? 0);
              if (quantity < reserved) throw new Error(`该房间已有 ${reserved} 件借出预占，数量不能低于预占数量`);
              const { error: distError } = await db.from("room_assets").update({
                room_id: roomId, qty: quantity, updated_at: new Date().toISOString(),
              }).eq("asset_id", existingAsset.id);
              if (distError) throw new Error(`房间分布更新失败：${distError.message}`);
            }
          }
          updated++;
        } else {
          const { data: asset, error } = await db.from("assets").insert(patch).select("id").single();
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
        }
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
      updated,
      failed: errors.length,
      errors,
      report_path: reportPath,
    }, requestId);
  })
);
