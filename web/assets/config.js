/* 前端配置（可安全公开）
   1) 未填 Supabase URL/Key 时自动进入演示模式，使用本地 mock 数据；
   2) 生产只填 anon key，绝不能填 service_role；
   3) AUTH_EMAIL_DOMAIN 与 Edge 环境变量保持一致。 */
window.APP_CONFIG = {
  SUPABASE_URL: "https://fufpkpobdrpxbxmjfbka.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_YTfI0UzyhUcf8diszK5Hdw_W_-ETiX-",
  AUTH_EMAIL_DOMAIN: "health.local",
  DEMO: false,
  BRAND_TITLE: "健康科技学院",
  BRAND_SUBTITLE: "综合管理系统",
};
