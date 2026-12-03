// supabase/functions/_shared/http.ts
// 统一 CORS、JSON 响应、错误封装与请求入口。

export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

export class HttpError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

export function ok(data: unknown = null, requestId = ""): Response {
  return json({ ok: true, data, request_id: requestId });
}

export function fail(
  code: string,
  message: string,
  status = 400,
  details?: unknown,
  requestId = "",
): Response {
  return json({ ok: false, error: { code, message, details }, request_id: requestId }, status);
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    return await req.json() as T;
  } catch {
    throw new HttpError(400, "VALIDATION_FAILED", "请求体不是合法 JSON");
  }
}

export function assert(
  condition: unknown,
  message: string,
  code = "VALIDATION_FAILED",
  status = 400,
): asserts condition {
  if (!condition) throw new HttpError(status, code, message);
}

export async function handle(
  req: Request,
  fn: (req: Request, requestId: string) => Promise<Response>,
): Promise<Response> {
  const requestId = req.headers.get("x-request-id") ?? crypto.randomUUID();

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const res = await fn(req, requestId);
    res.headers.set("x-request-id", requestId);
    return res;
  } catch (err) {
    if (err instanceof HttpError) {
      return fail(err.code, err.message, err.status, err.details, requestId);
    }
    // 服务端日志保留细节，返回给前端只给 request_id
    console.error("[edge-error]", requestId, err);
    return fail("INTERNAL", "服务内部错误，请凭 request_id 联系管理员", 500, undefined, requestId);
  }
}

export function clientIp(req: Request): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? req.headers.get("cf-connecting-ip")
    ?? null;
}
