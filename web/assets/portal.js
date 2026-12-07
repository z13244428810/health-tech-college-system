/* 平台入口：证明模块名称从 site_config 动态读取 */
(function () {
  "use strict";
  const CFG = window.APP_CONFIG || {};
  const DEFAULTS = { training_hours: "参训学习证明", skill_level: "课程完成证明" };
  const $ = (id) => document.getElementById(id);

  function apply(names) {
    const one = names?.training_hours || DEFAULTS.training_hours;
    const two = names?.skill_level || DEFAULTS.skill_level;
    const desc = $("cert-module-desc");
    if (desc) desc.textContent = `面向证明持有人和用人单位。分为${one}、${two}两个查询模块，只显示证明库中已录入且姓名、身份证号完全匹配的记录。`;
    const a = $("cert-module-1");
    const b = $("cert-module-2");
    if (a) a.textContent = one;
    if (b) b.textContent = two;
  }

  async function load() {
    if (!CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY) return;
    try {
      const res = await fetch(`${CFG.SUPABASE_URL.replace(/\/$/, "")}/functions/v1/cert-config`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "apikey": CFG.SUPABASE_ANON_KEY },
        body: "{}",
      });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.data?.names) apply(body.data.names);
    } catch (_) { /* 保留默认名称 */ }
  }

  apply(DEFAULTS);
  load();
})();
