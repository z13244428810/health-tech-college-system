// supabase/functions/cert-query/index.ts
// 公开证明查询：按 证明类型 + 姓名 + 身份证号 精确匹配，不展示证明编号。
// 不提供任何列表接口，避免匿名枚举证明库。

import { handle, readJson, assert, ok, HttpError } from "../_shared/http.ts";
import { serviceClient } from "../_shared/auth.ts";

const TYPE_NAMES: Record<string, string> = {
  training_hours: "参训学习证明",
  skill_level: "课程完成证明",
};

Deno.serve((req) =>
  handle(req, async (req, requestId) => {
    if (req.method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "仅支持 POST");
    const body = await readJson<{
      cert_type?: string;
      holder_name?: string;
      id_no?: string;
      cert_no?: string;
    }>(req);

    const type = String(body.cert_type || "").trim();
    const name = String(body.holder_name || "").trim().replace(/\s+/g, " ");
    const idNo = String(body.id_no || "").trim().toUpperCase();
    const certNo = String(body.cert_no || "").trim().toUpperCase();

    assert(type in TYPE_NAMES, "证明类型不正确");
    assert(name.length >= 1 && name.length <= 40, "请输入姓名");
    assert(idNo.length >= 6 && idNo.length <= 30, "请输入正确的身份证号");
    if (certNo) assert(certNo.length >= 3 && certNo.length <= 60, "证明编号格式不正确");

    const db = serviceClient();
    let query = db.from("certificates")
      .select("cert_type,holder_name,id_no,cert_no,title,hours,level,issuer,issue_date,valid_until,remark,status,created_at")
      .eq("cert_type", type)
      .eq("holder_name", name)
      .eq("id_no", idNo);
    if (certNo) query = query.eq("cert_no", certNo);

    const { data, error } = await query
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw new HttpError(500, "INTERNAL", "查询证明失败，请稍后重试");

    if (!data) {
      return ok({ found: false, certificate: null }, requestId);
    }

    return ok({
      found: true,
      certificate: {
        ...data,
        cert_type_name: TYPE_NAMES[type],
      },
    }, requestId);
  })
);
