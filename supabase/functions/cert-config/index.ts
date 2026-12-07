// supabase/functions/cert-config/index.ts
// 公开读取证书模块名称，供证书查询页与平台入口动态显示。
// 只返回两个模块标题，不暴露证书数据。

import { handle, ok } from "../_shared/http.ts";
import { serviceClient } from "../_shared/auth.ts";

const DEFAULT_NAMES: Record<string, string> = {
  training_hours: "培训学时结业证书",
  skill_level: "培训技能等级证书",
};

Deno.serve((req) =>
  handle(req, async (_req, requestId) => {
    const names = { ...DEFAULT_NAMES };
    try {
      const db = serviceClient();
      const { data, error } = await db.from("site_config").select("cert_names").eq("id", 1).maybeSingle();
      if (!error && data?.cert_names && typeof data.cert_names === "object" && !Array.isArray(data.cert_names)) {
        for (const key of Object.keys(DEFAULT_NAMES)) {
          const value = String((data.cert_names as Record<string, unknown>)[key] ?? "").trim();
          if (value) names[key] = value;
        }
      } else if (error) {
        console.warn("[cert-config] load site_config failed", error.message);
      }
    } catch (err) {
      console.warn("[cert-config] fallback to defaults", err);
    }
    return ok({ names }, requestId);
  })
);
