/* 证明查询系统 · 公开查询脚本 */
(function () {
  "use strict";

  const CFG = window.APP_CONFIG || {};
  const META = {
    training_hours: {
      name: "参训学习证明",
      desc: "查询参加项目、学习时段、学习内容与学时完成情况。",
      kicker: "TRAINING PARTICIPATION PROOF",
    },
    skill_level: {
      name: "课程完成证明",
      desc: "查询课程完成情况、完成时间与出具信息。",
      kicker: "COURSE COMPLETION PROOF",
    },
  };

  let currentType = "training_hours";
  const $ = (id) => document.getElementById(id);
  const form = $("query-form");
  const result = $("result");
  const msg = $("msg");
  const btn = $("query-btn");

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  async function loadNames() {
    if (!CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY) return;
    try {
      const res = await fetch(`${CFG.SUPABASE_URL.replace(/\/$/, "")}/functions/v1/cert-config`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "apikey": CFG.SUPABASE_ANON_KEY },
        body: "{}",
      });
      const body = await res.json().catch(() => null);
      const names = body?.data?.names;
      if (!res.ok || !names) return;
      for (const key of ["training_hours", "skill_level"]) {
        if (names[key]) META[key].name = String(names[key]);
      }
      document.querySelectorAll(".tab").forEach((tab) => {
        if (META[tab.dataset.type]) tab.textContent = META[tab.dataset.type].name;
      });
      $("panel-title").textContent = `${META[currentType].name}查询`;
      $("panel-desc").textContent = META[currentType].desc;
    } catch (_) { /* 保留默认名称 */ }
  }

  function setType(type) {
    if (!META[type]) return;
    currentType = type;
    document.querySelectorAll(".tab").forEach((tab) => {
      const on = tab.dataset.type === type;
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", on ? "true" : "false");
    });
    $("panel-title").textContent = `${META[type].name}查询`;
    $("panel-desc").textContent = META[type].desc;
    msg.textContent = "";
    renderEmpty("等待查询", "请填写姓名、身份证号和证明编号后查询。");
  }

  function renderEmpty(title, text, icon = "▣") {
    result.replaceChildren();
    const box = el("div", "empty");
    box.appendChild(el("div", "ico", icon));
    box.appendChild(el("b", null, title));
    box.appendChild(el("span", null, text));
    result.appendChild(box);
  }

  function fmtDate(v) {
    const text = String(v || "");
    if (!text) return "—";
    return text.slice(0, 10);
  }

  function maskId(v) {
    const text = String(v || "");
    return text.length > 8 ? `${text.slice(0, 4)}**********${text.slice(-4)}` : text;
  }

  function item(label, value) {
    const box = el("div", "cert-item");
    box.appendChild(el("span", null, label));
    box.appendChild(el("b", null, value == null || value === "" ? "—" : String(value)));
    return box;
  }

  function renderCertificate(cert) {
    result.replaceChildren();
    const card = el("div", "certificate");
    const head = el("div", "cert-head");
    const left = el("div");
    left.appendChild(el("div", "cert-kicker", META[cert.cert_type]?.kicker || ""));
    left.appendChild(el("h2", "cert-title", cert.title || "证明"));
    left.appendChild(el("div", "cert-name", `持有人：${cert.holder_name || "—"}`));
    head.appendChild(left);
    const status = el("span", `status-pill ${cert.status === "revoked" ? "revoked" : ""}`, cert.status === "revoked" ? "已撤销" : "证明有效");
    head.appendChild(status);
    card.appendChild(head);

    const grid = el("div", "cert-grid");
    grid.appendChild(item("证明类型", META[cert.cert_type]?.name || cert.cert_type_name || ""));
    grid.appendChild(item("证明编号", cert.cert_no));
    grid.appendChild(item("身份证号", maskId(cert.id_no)));
    if (cert.cert_type === "training_hours") {
      grid.appendChild(item("培训学时", cert.hours != null ? `${cert.hours} 学时` : "—"));
    } else {
      grid.appendChild(item("完成情况", cert.level || "—"));
    }
    grid.appendChild(item("发证机构", cert.issuer || "—"));
    grid.appendChild(item("发证日期", fmtDate(cert.issue_date)));
    grid.appendChild(item("有效期至", fmtDate(cert.valid_until)));
    card.appendChild(grid);

    if (cert.remark) {
      const note = el("div", "note", `${cert.cert_type === "training_hours" ? "学习情况" : "完成说明"}：${cert.remark}`);
      card.appendChild(note);
    }

    const seal = el("div", "seal");
    seal.appendChild(el("span", null, "长春健康职业学院 · 健康科技学院"));
    const ring = el("div", "ring");
    ring.appendChild(document.createTextNode("证明核验"));
    seal.appendChild(ring);
    card.appendChild(seal);

    result.appendChild(card);
  }

  async function query(event) {
    event.preventDefault();
    msg.textContent = "";
    const name = $("holder-name").value.trim();
    const idNo = $("id-no").value.trim().toUpperCase();
    const certNo = $("cert-no").value.trim().toUpperCase();

    if (!name) return showError("请输入姓名");
    if (!/^[0-9A-Za-z]{6,30}$/.test(idNo)) return showError("请输入正确的身份证号");
    if (!/^[0-9A-Za-z-]{3,60}$/.test(certNo)) return showError("请输入正确的证明编号");
    if (!CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY) return showError("查询服务未配置，请联系管理员");

    btn.disabled = true;
    btn.textContent = "查询中…";
    try {
      const res = await fetch(`${CFG.SUPABASE_URL.replace(/\/$/, "")}/functions/v1/cert-query`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": CFG.SUPABASE_ANON_KEY,
        },
        body: JSON.stringify({
          cert_type: currentType,
          holder_name: name,
          id_no: idNo,
          cert_no: certNo,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body || body.ok === false) {
        throw new Error(body?.error?.message || "查询服务暂时不可用，请稍后再试");
      }
      if (!body.data?.found) {
        renderEmpty("未查询到证明记录", "证明库中没有与这三项信息完全匹配的记录。请核对姓名、身份证号和证明编号；如确认无误，请联系学院确认证明是否已录入。", "×");
        return;
      }
      renderCertificate(body.data.certificate);
    } catch (err) {
      renderEmpty("查询失败", "请稍后再试；如持续失败，请联系学院管理员。", "!");
      showError(err?.message || "查询失败");
    } finally {
      btn.disabled = false;
      btn.textContent = "查询证明";
    }
  }

  function showError(text) {
    msg.textContent = text;
  }

  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => setType(tab.dataset.type));
  });
  form.addEventListener("submit", query);
  $("reset-btn").addEventListener("click", () => {
    form.reset();
    msg.textContent = "";
    renderEmpty("等待查询", "请填写姓名、身份证号和证明编号后查询。");
  });

  setType("training_hours");
  loadNames();
})();
