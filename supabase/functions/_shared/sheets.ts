// supabase/functions/_shared/sheets.ts
// CSV 生成、错误报告上传；xlsx 由前端 SheetJS 解析，服务端只处理对象行。

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const RISKY_PREFIX = /^[=+\-@]/;

export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  // 防 Excel 公式注入
  if (RISKY_PREFIX.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(headers: string[], rows: Array<Record<string, unknown>>): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) lines.push(headers.map((h) => csvCell(row[h])).join(","));
  return "\uFEFF" + lines.join("\r\n");
}

export async function uploadCsv(
  db: SupabaseClient,
  bucket: string,
  path: string,
  csv: string,
): Promise<string> {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const { error } = await db.storage.from(bucket).upload(path, blob, {
    contentType: "text/csv;charset=utf-8",
    upsert: true,
  });
  if (error) throw new Error(`报告上传失败：${error.message}`);
  return `${bucket}/${path}`;
}

export function stamp(): string {
  const d = new Date(Date.now() + 8 * 3600_000); // Asia/Shanghai 近似
  return d.toISOString().replace(/[-:T]/g, "").slice(0, 12);
}
