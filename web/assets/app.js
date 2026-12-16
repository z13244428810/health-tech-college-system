/* 健康科技学院综合管理系统 · 前端骨架
   原生 ES Module 风格（无构建步骤），Hash 路由，Supabase 直连 + Edge Functions。
   演示模式不依赖网络，可在 GitHub Pages 直接运行。 */
(function () {
  "use strict";

  const CFG = Object.assign({
    SUPABASE_URL: "",
    SUPABASE_ANON_KEY: "",
    AUTH_EMAIL_DOMAIN: "health.local",
    DEMO: true,
    BRAND_TITLE: "健康科技学院",
    BRAND_SUBTITLE: "综合管理系统",
  }, window.APP_CONFIG || {});

  const clone = (v) => (typeof structuredClone === "function" ? structuredClone(v) : JSON.parse(JSON.stringify(v)));

  const ROLE_NAMES = { admin: "管理员", academic: "教务", teacher: "教师", counselor: "辅导员", student: "学生" };
  const ROLE_TONES = { admin: "brand", academic: "info", teacher: "ok", counselor: "warn", student: "gray" };

  const ASSIGNABLE_PAGES = ["dashboard", "assets", "rooms", "loans", "repairs", "schedule", "changes", "attendance", "leave", "tasks", "stats", "logs", "notifications", "notice", "publicity"];
  const ACCESS = {
    admin: ["dashboard", "assets", "rooms", "loans", "repairs", "schedule", "changes", "attendance", "leave", "tasks", "users", "certificates", "stats", "logs", "notifications", "notice", "publicity", "settings"],
    academic: ["dashboard", "assets", "rooms", "loans", "repairs", "schedule", "changes", "attendance", "leave", "tasks", "stats", "logs", "notifications", "notice", "publicity"],
    teacher: ["dashboard", "assets", "rooms", "loans", "repairs", "schedule", "changes", "attendance", "leave", "tasks", "stats", "notifications", "notice", "publicity"],
    counselor: ["dashboard", "leave", "attendance", "loans", "notifications", "notice", "publicity"],
    student: ["dashboard", "schedule", "attendance", "leave", "loans", "notifications", "notice", "publicity"],
  };

  // 功能权限只有两级：查看 view / 操作 operate；管理员始终拥有全部操作权。
  // 默认值沿用旧角色可见范围，但教师/教务的请假只读，辅导员/管理员可审批。
  const DEFAULT_PERMS = {
    admin: Object.fromEntries(ASSIGNABLE_PAGES.map((k) => [k, "operate"])),
    academic: Object.fromEntries(ACCESS.academic.map((k) => [k, ["leave", "notice", "publicity"].includes(k) ? "view" : "operate"])),
    teacher: Object.fromEntries(ACCESS.teacher.map((k) => [k, ["assets", "rooms", "schedule", "stats", "leave", "notice", "publicity"].includes(k) ? "view" : "operate"])),
    counselor: { dashboard: "view", leave: "operate", attendance: "view", loans: "view", notifications: "view", notice: "view", publicity: "view" },
    student: { dashboard: "view", schedule: "view", attendance: "view", leave: "operate", loans: "operate", notifications: "view", notice: "view", publicity: "view" },
  };

  const NAV = [
    { title: "概览", items: [{ id: "dashboard", label: "工作台", icon: "⌂" }] },
    {
      title: "资产与耗材", items: [
        { id: "assets", label: "房间资产", icon: "▦" },
        { id: "rooms", label: "房间视图", icon: "⬡" },
        { id: "loans", label: "借出与归还", icon: "⇄" },
        { id: "repairs", label: "报修工单", icon: "⚑" },
      ],
    },
    {
      title: "教学运行", items: [
        { id: "schedule", label: "课表", icon: "▤" },
        { id: "changes", label: "调窜课", icon: "⇆" },
        { id: "attendance", label: "出勤记录", icon: "◔" },
        { id: "leave", label: "请假", icon: "✓" },
      ],
    },
    {
      title: "协同与统计", items: [
        { id: "tasks", label: "工作任务", icon: "▣" },
        { id: "stats", label: "信息统计", icon: "◫" },
        { id: "logs", label: "操作日志", icon: "≡" },
      ],
    },
    {
      title: "公告与通知", items: [
        { id: "notice", label: "公告栏", icon: "▤" },
        { id: "publicity", label: "公示栏", icon: "▥" },
        { id: "notifications", label: "站内信", icon: "✉" },
      ],
    },
    {
      title: "系统", items: [
        { id: "users", label: "用户与权限", icon: "♜" },
        { id: "certificates", label: "证明管理", icon: "▣" },
        { id: "settings", label: "系统设置", icon: "⚙" },
      ],
    },
  ];

  const TITLES = {
    dashboard: ["工作台", "今日概览与待办"],
    assets: ["房间资产台账", "按房间查看设备与数量"],
    rooms: ["房间视图", "按房间查看全部物件"],
    loans: ["借出与归还", "整借整还 · 审批留痕"],
    repairs: ["报修工单", "SLA 时限与处理进度"],
    schedule: ["课表", "按学期隔离 · 冲突特批"],
    changes: ["调窜课", "两级审批 · 提交即冻结"],
    attendance: ["出勤记录", "每节课一条场次 · 全部留存"],
    leave: ["请假审批", "通过后自动记为准假"],
    tasks: ["工作任务", "时间节点与完成状态"],
    users: ["用户与权限", "角色与批量导入"],
    certificates: ["证明管理", "参训学习证明 · 课程完成证明"],
    stats: ["信息统计", "导出与业务操作聚合"],
    logs: ["操作日志", "审计留痕 6 个月"],
    settings: ["系统设置", "站点标题、Logo 与 SLA"],
    notifications: ["站内信", "审批与提醒"],
    notice: ["公告栏", "学院通知与工作安排"],
    publicity: ["公示栏", "评优、资助与结果公示"],
    forbidden: ["无权访问", "当前角色没有该页面权限"],
  };

  const STATUS = {
    pending: ["待审批", "warn"], approved: ["已通过", "ok"], rejected: ["已驳回", "danger"],
    returned: ["已归还", "gray"], return_pending: ["归还审批中", "warn"], overdue: ["已逾期", "danger"], cancelled: ["已取消", "gray"],
    submitted: ["待审批", "warn"], accepted: ["维修中", "brand"], assigned: ["维修中", "brand"],
    repairing: ["维修中", "brand"], pending_confirm: ["维修完成", "ok"], closed: ["维修完成", "ok"],
    on_hold: ["已挂起", "gray"], pending_academic: ["待教务审核", "warn"],
    pending_admin: ["待管理员终审", "info"], blocked: ["冻结拦截", "danger"],
    present: ["出勤", "ok"], late: ["迟到", "warn"], early: ["早退", "warn"], early_leave: ["早退", "warn"],
    absent: ["缺勤", "danger"], excused: ["准假", "info"],
    completed: ["已完成", "ok"], in_progress: ["进行中", "info"],
    pending_task: ["待开始", "gray"], overdue_task: ["已逾期", "danger"],
    active: ["在用", "ok"], inactive: ["停用", "gray"],
    low: ["低", "gray"], normal: ["普通", "info"], high: ["高", "warn"], urgent: ["紧急", "danger"],
  };

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "html") el.innerHTML = v;
        else if (k === "on") {
          for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
        } else if (k.startsWith("on") && typeof v === "function") {
          el.addEventListener(k.slice(2), v);
        } else if (k === "dataset") Object.assign(el.dataset, v);
        else if (k === "value") el.value = v;
        else if (k === "checked" || k === "disabled" || k === "selected") el[k] = Boolean(v);
        else el.setAttribute(k, v === true ? "" : v);
      }
    }
    append(el, kids);
    return el;
  }

  function append(el, kids) {
    for (const kid of kids) {
      if (kid == null || kid === false) continue;
      if (Array.isArray(kid)) append(el, kid);
      else if (kid instanceof Node) el.appendChild(kid);
      else el.appendChild(document.createTextNode(String(kid)));
    }
  }

  function icon(name) {
    return h("span", { class: "ico", html: name });
  }

  function badge(status, text) {
    const [label, tone] = STATUS[status] || [status || "—", "gray"];
    return h("span", { class: `badge ${tone}` }, text || label);
  }

  function roleBadge(role) {
    return h("span", { class: `badge ${ROLE_TONES[role] || "gray"}` }, ROLE_NAMES[role] || role);
  }

  function money(v) {
    if (v == null || v === "") return "—";
    return "¥" + Number(v).toLocaleString("zh-CN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function num(v) {
    return Number(v || 0).toLocaleString("zh-CN");
  }

  function fmtDate(v) {
    if (!v) return "—";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return String(v).slice(0, 10);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function fmtDateTime(v) {
    if (!v) return "—";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return String(v);
    return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function relTime(v) {
    if (!v) return "—";
    const diff = (new Date(v).getTime() - Date.now()) / 3600000;
    const abs = Math.abs(diff);
    const txt = abs < 24 ? `${Math.round(abs)} 小时` : `${Math.round(abs / 24)} 天`;
    return diff >= 0 ? `${txt}后` : `${txt}前`;
  }

  const App = {
    cfg: CFG,
    demo: Boolean(CFG.DEMO || !CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY),
    client: null,
    profile: null,
    site: {},
    store: {},
    route: "dashboard",
    navOpen: false,
    ui: {},
    views: {},
    _ready: false,

    async init() {
      this.store = clone(window.MOCK || {});
      if (!this.demo) {
        // 真实模式：未从数据库加载的集合必须为空，不能沿用演示数据
        this.store.roster = [];
        this.store.leaves = [];
        this.store.grants = [];
        this.store.statsWeekly = [];
      }
      this.site = Object.assign({}, this.store.site, this.loadSite());
      this.applyBrand();
      document.getElementById("demo-login")?.classList.toggle("hidden", !this.demo);

      document.getElementById("login-form").addEventListener("submit", (e) => {
        e.preventDefault();
        this.loginReal(
          document.getElementById("login-no").value.trim(),
          document.getElementById("login-pwd").value,
        );
      });
      document.getElementById("demo-login").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-demo-uid]");
        if (btn) this.loginDemo(btn.dataset.demoUid);
      });
      document.getElementById("logout-btn").addEventListener("click", () => this.logout());
      document.getElementById("pwd-btn").addEventListener("click", () => this.openPassword());
      document.getElementById("menu-btn").addEventListener("click", () => {
        document.getElementById("sidebar").classList.toggle("open");
      });
      document.getElementById("notify-btn").addEventListener("click", () => this.go("notifications"));

      window.addEventListener("hashchange", () => this.onHash());
      this.bindGlobal();

      const demoUid = localStorage.getItem("hcs_demo_uid");
      if (this.demo) {
        if (demoUid) {
          const u = this.store.users.find((x) => x.id === demoUid);
          if (u) this.setSession(u);
        }
        this.showAuth(this.profile);
      } else {
        await this.restoreRealSession();
      }
      this._ready = true;
    },

    bindGlobal() {
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") this.closeModal();
      });
      window.addEventListener("resize", () => {
        if (window.innerWidth > 900) document.getElementById("sidebar").classList.remove("open");
      });
    },

    loadSite() {
      try {
        return JSON.parse(localStorage.getItem("hcs_site") || "{}");
      } catch {
        return {};
      }
    },

    applyBrand() {
      const title = this.site.title || CFG.BRAND_TITLE;
      const sub = this.site.subtitle || CFG.BRAND_SUBTITLE;
      document.title = `${title} · ${sub}`;
      document.querySelectorAll("[data-brand-title]").forEach((el) => (el.textContent = title));
      document.querySelectorAll("[data-brand-sub]").forEach((el) => (el.textContent = sub));
      document.documentElement.style.setProperty("--brand", this.site.primary_color || "#0f766e");
    },

    showAuth(show) {
      document.getElementById("login-shell").classList.toggle("hidden", show);
      document.getElementById("app-shell").classList.toggle("hidden", !show);
    },

    setSession(profile) {
      this.profile = profile;
      this.showAuth(true);
      if (!location.hash.startsWith("#/")) this.go("dashboard");
      else this.onHash();
      if (profile.must_change_password) setTimeout(() => this.forcePasswordChange(), 100);
    },

    async loginDemo(uid) {
      if (!this.demo) return this.authError("当前为真实环境，请使用工号/学号登录");
      const user = this.store.users.find((x) => x.id === uid);
      if (!user) return this.authError("演示账号不存在");
      localStorage.setItem("hcs_demo_uid", uid);
      this.setSession(clone(user));
      this.toast(`已进入演示模式 · ${ROLE_NAMES[user.role]}`, "ok");
    },

    async loginReal(loginNo, pwd) {
      this.clearAuthError();
      if (!loginNo || !pwd) return this.authError("请输入工号/学号与密码");
      if (this.demo) {
        const user = this.store.users.find((x) => x.login_no.toLowerCase() === loginNo.toLowerCase());
        if (user && pwd === "demo123") {
          return this.loginDemo(user.id);
        }
        return this.authError("演示模式密码为 demo123；也可直接点击右侧角色卡片");
      }
      try {
        await this.ensureClient();
        const email = `${loginNo.toLowerCase()}@${CFG.AUTH_EMAIL_DOMAIN}`;
        let data, error;
        for (let attempt = 0; attempt < 3; attempt++) {
          ({ data, error } = await this.client.auth.signInWithPassword({ email, password: pwd }));
          if (!error) break;
          const retryable = /Failed to fetch|NetworkError/i.test(String(error.message || error));
          if (!retryable || attempt === 2) throw error;
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        }
        const { data: profile, error: pErr } = await this.client.from("profiles")
          .select("id, login_no, full_name, role, class_id, phone, email, is_active, must_change_password")
          .eq("id", data.user.id).single();
        if (pErr) throw pErr;
        if (!profile.is_active) throw new Error("账号已停用，请联系管理员");
        this.setSession(profile);
        this.myAttLoaded = false;
        this.myAttendance = [];
        this.myAttendanceStats = null;
        this.attSessionsLoaded = false;
        await this.hydrate();
      } catch (e) {
        const raw = String((e && (e.message || e.error_description)) || e || "");
        this.authError(this.humanError(e), /Failed to fetch|NetworkError/i.test(raw));
      }
    },

    async ensureClient() {
      if (this.client) return this.client;
      const mod = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
      this.client = mod.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true },
      });
      return this.client;
    },

    async restoreRealSession() {
      try {
        await this.ensureClient();
        const { data } = await this.client.auth.getSession();
        if (!data.session) return this.showAuth(false);
        const { data: profile } = await this.client.from("profiles")
          .select("id, login_no, full_name, role, class_id, phone, email, is_active, must_change_password")
          .eq("id", data.session.user.id).maybeSingle();
        if (!profile || !profile.is_active) {
          await this.client.auth.signOut();
          return this.showAuth(false);
        }
        this.profile = profile;
        this.showAuth(true);
        await this.hydrate();
        this.onHash();
      } catch (e) {
        console.warn("restore session failed", e);
        this.showAuth(false);
      }
    },

    async logout() {
      if (!this.demo && this.client) await this.client.auth.signOut();
      localStorage.removeItem("hcs_demo_uid");
      this.attKey = null;
      this.attRecords = null;
      this.attSessions = [];
      this.attSessionsLoaded = false;
      this.myAttLoaded = false;
      this.myAttendance = [];
      this.myAttendanceStats = null;
      this.profile = null;
      this.showAuth(false);
      location.hash = "";
      this.clearAuthError();
      this.toast("已退出登录");
    },

    authError(msg, network = false) {
      const el = document.getElementById("login-error");
      el.textContent = msg;
      el.classList.add("show");
      const help = document.getElementById("net-help");
      if (help) {
        if (network) {
          const link = document.getElementById("net-health");
          if (link) link.href = `${CFG.SUPABASE_URL}/auth/v1/health?apikey=${encodeURIComponent(CFG.SUPABASE_ANON_KEY)}`;
          help.classList.add("show");
        } else {
          help.classList.remove("show");
        }
      }
    },

    clearAuthError() {
      const el = document.getElementById("login-error");
      el.textContent = "";
      el.classList.remove("show");
      document.getElementById("net-help")?.classList.remove("show");
    },

    humanError(e) {
      const msg = String((e && (e.message || e.error_description)) || e || "未知错误");
      if (/Invalid login credentials/i.test(msg)) return "工号/学号或密码不正确";
      if (/Failed to fetch|NetworkError/i.test(msg)) return "页面已打开，但数据库连接失败（Supabase 不可达）";
      if (/Email not confirmed/i.test(msg)) return "账号邮箱未确认，请联系管理员";
      if (/non-2xx/i.test(msg)) return "后台返回错误，请刷新页面后重试";
      return msg;
    },

    openPassword() {
      if (!this.profile) return;
      const oldPwd = h("input", { class: "input", type: "password", placeholder: "当前密码", id: "cur-pwd" });
      const pwd = h("input", { class: "input", type: "password", placeholder: "至少 8 位，含字母与数字", id: "new-pwd" });
      const pwd2 = h("input", { class: "input", type: "password", placeholder: "再次输入", id: "new-pwd2" });
      this.modal({
        title: "修改登录密码",
        system: true,
        body: h("div", { class: "stack" },
          h("div", { class: "alert info" }, h("span", { class: "a-ico" }, "ⓘ"), h("div", {}, `当前账号：${this.profile.full_name} · ${this.profile.login_no}`)),
          h("div", { class: "field" }, h("label", {}, "当前密码"), oldPwd),
          h("div", { class: "field" }, h("label", {}, "新密码"), pwd),
          h("div", { class: "field" }, h("label", {}, "确认新密码"), pwd2),
        ),
        footer: [
          h("button", { class: "btn btn-ghost", onclick: () => this.closeModal() }, "取消"),
          h("button", { class: "btn btn-primary", onclick: async () => {
            const cur = oldPwd.value, a = pwd.value, b = pwd2.value;
            if (!cur) return this.toast("请输入当前密码", "err");
            if (a.length < 8 || !/[A-Za-z]/.test(a) || !/\d/.test(a)) return this.toast("新密码至少 8 位且包含字母与数字", "err");
            if (a !== b) return this.toast("两次输入不一致", "err");
            if (a === cur) return this.toast("新密码不能与当前密码相同", "err");
            if (this.demo) return this.toast("演示模式：密码已更新", "ok");
            try {
              const email = this.profile.email || `${this.profile.login_no.toLowerCase()}@${CFG.AUTH_EMAIL_DOMAIN}`;
              const { error: checkError } = await this.client.auth.signInWithPassword({ email, password: cur });
              if (checkError) throw new Error("当前密码不正确");
              const { error } = await this.client.auth.updateUser({ password: a });
              if (error) throw error;
              this.closeModal();
              this.toast("密码已更新，下次登录请使用新密码", "ok");
            } catch (e) {
              this.toast(this.humanError(e), "err");
            }
          } }, "保存新密码"),
        ],
      });
    },

    forcePasswordChange() {
      const pwd = h("input", { class: "input", type: "password", placeholder: "至少 8 位，含字母与数字", id: "new-pwd" });
      const pwd2 = h("input", { class: "input", type: "password", placeholder: "再次输入", id: "new-pwd2" });
      this.modal({
        title: "首次登录 · 请修改密码",
        system: true,
        body: h("div", { class: "stack" },
          h("div", { class: "alert info" }, h("span", { class: "a-ico" }, "ⓘ"), h("div", {}, "根据安全策略，首次登录必须设置新密码后才能进入系统。")),
          h("div", { class: "field" }, h("label", {}, "新密码"), pwd),
          h("div", { class: "field" }, h("label", {}, "确认新密码"), pwd2),
        ),
        footer: [
          h("button", { class: "btn btn-primary", onclick: async () => {
            const a = pwd.value, b = pwd2.value;
            if (a.length < 8 || !/[A-Za-z]/.test(a) || !/\d/.test(a)) return this.toast("密码至少 8 位且包含字母与数字", "err");
            if (a !== b) return this.toast("两次输入不一致", "err");
            if (this.demo) {
              this.profile.must_change_password = false;
              this.toast("演示模式：密码已更新", "ok");
            } else {
              const { error } = await this.client.auth.updateUser({ password: a });
              if (error) return this.toast(this.humanError(error), "err");
              await this.client.from("profiles").update({ must_change_password: false }).eq("id", this.profile.id);
              this.profile.must_change_password = false;
              this.toast("密码已更新", "ok");
            }
            this.closeModal();
          } }, "保存新密码并进入"),
        ],
        dismissible: false,
      });
    },

    onHash() {
      if (!this.profile) return;
      const raw = location.hash.replace(/^#\//, "") || "dashboard";
      const [path, qs] = raw.split("?");
      this.route = path;
      this.query = new URLSearchParams(qs || "");
      const allowed = this.allowedPages();
      if (!allowed.includes(path)) this.route = "forbidden";
      this.render();
    },

    go(path) {
      const target = `#/${path}`;
      if (location.hash === target) this.onHash();
      else location.hash = target;
    },

    can(path) {
      return this.allowedPages().includes(path);
    },

    // 旧的数组配置按“可操作”兼容；新配置为 {页面: "view"|"operate"}。
    rolePermissionMap(role) {
      if (!role) return {};
      if (role === "admin") return { ...DEFAULT_PERMS.admin };
      const configured = this.site?.role_permissions?.[role];
      if (Array.isArray(configured)) {
        return Object.fromEntries(configured.filter((k) => ASSIGNABLE_PAGES.includes(k)).map((k) => [k, ((role === "teacher" || role === "academic") && k === "leave") ? "view" : "operate"]));
      }
      if (configured && typeof configured === "object") {
        const out = {};
        for (const k of ASSIGNABLE_PAGES) {
          const v = configured[k];
          if (v === "operate" || v === "view") out[k] = v;
        }
        return out;
      }
      return { ...(DEFAULT_PERMS[role] || {}) };
    },

    // 管理员可在“用户与权限”中分配查看/操作；管理员始终全部可见、全部可操作
    allowedPages() {
      const role = this.profile?.role;
      if (!role) return [];
      if (role === "admin") return ACCESS.admin;
      const pages = Object.keys(this.rolePermissionMap(role)).filter((k) => ASSIGNABLE_PAGES.includes(k));
      if (this.isNotificationSender() && !pages.includes("notifications")) pages.push("notifications");
      if (this.isNoticePublisher()) {
        if (!pages.includes("notice")) pages.push("notice");
        if (!pages.includes("publicity")) pages.push("publicity");
      }
      return pages;
    },

    isNotificationSender() {
      const id = this.profile?.id;
      return Boolean(id && (this.site?.notification_senders || []).includes(id));
    },

    isNoticePublisher() {
      const id = this.profile?.id;
      return Boolean(id && (this.site?.notice_publishers || []).includes(id));
    },

    canSendNotifications() {
      return this.profile?.role === "admin" || this.isNotificationSender();
    },

    canPublishNotice(kind) {
      return this.profile?.role === "admin" || this.isNoticePublisher() || this.canOperate(kind);
    },

    canOperate(path) {
      const role = this.profile?.role;
      if (!role) return false;
      if (role === "admin") return true;
      if (path === "notifications" && this.isNotificationSender()) return true;
      if (["notice", "publicity"].includes(path) && this.isNoticePublisher()) return true;
      return this.rolePermissionMap(role)[path] === "operate";
    },

    pageDefaults(role) {
      return { ...(DEFAULT_PERMS[role] || {}) };
    },

    visibleNotifications() {
      const role = this.profile?.role;
      return (this.store.notifications || []).filter((n) => !n.audience || n.audience.includes(role));
    },

    async markNotificationRead(n) {
      if (!n || n.read_at) return;
      const now = new Date().toISOString();
      n.read_at = now;
      this.render();
      if (this.demo || !this.client) return;
      try {
        const { error } = await this.client.from("notifications").update({ read_at: now }).eq("id", n.id);
        if (error) throw error;
      } catch (e) {
        toast(this.humanError(e), "err");
      }
    },

    async markAllNotificationsRead() {
      const now = new Date().toISOString();
      const unread = this.visibleNotifications().filter((n) => !n.read_at);
      if (!unread.length) return 0;
      unread.forEach((n) => { n.read_at = now; });
      this.render();
      if (this.demo || !this.client) return unread.length;
      try {
        const { error } = await this.client.from("notifications")
          .update({ read_at: now })
          .eq("user_id", this.profile.id)
          .is("read_at", null);
        if (error) throw error;
      } catch (e) {
        toast(this.humanError(e), "err");
      }
      return unread.length;
    },

    async deleteNotification(n) {
      if (!n) return false;
      if (this.demo || !this.client) {
        this.store.notifications = (this.store.notifications || []).filter((x) => x.id !== n.id);
        this.render();
        return true;
      }
      try {
        const { error } = await this.client.from("notifications").delete().eq("id", n.id).eq("user_id", this.profile.id);
        if (error) throw error;
        this.store.notifications = (this.store.notifications || []).filter((x) => x.id !== n.id);
        this.render();
        return true;
      } catch (e) {
        toast(this.humanError(e), "err");
        return false;
      }
    },

    isAdmin() { return this.profile?.role === "admin"; },
    isAcademic() { return ["admin", "academic"].includes(this.profile?.role); },
    isTeacher() { return this.profile?.role === "teacher"; },
    isCounselor() { return this.profile?.role === "counselor"; },
    isStudent() { return this.profile?.role === "student"; },

    render() {
      if (!this.profile) return this.showAuth(false);
      if (this.rendering) return;
      this.rendering = true;
      this.showAuth(true);
      let [title, sub] = TITLES[this.route] || ["页面不存在", ""];
      if (this.profile.role === "student" && this.route === "attendance") { title = "我的出勤"; sub = "仅展示本人记录"; }
      if (this.profile.role === "student" && this.route === "leave") { title = "我的请假"; sub = "提交与查看本人请假"; }
      if (this.route === "leave" && this.profile.role === "teacher") { title = "与我课程相关的请假"; sub = "只显示请假时段内本人任课的学生请假"; }
      if (this.route === "leave" && this.profile.role === "academic") { title = "请假记录"; sub = "只读查看；审批仅由辅导员和管理员办理"; }
      if (this.route === "leave" && this.profile.role === "counselor") { title = "请假审批"; sub = "审批本人负责班级的请假"; }
      if (this.route === "certificates") {
        const cn = this.site?.cert_names || {};
        sub = `${cn.training_hours || "参训学习证明"} · ${cn.skill_level || "课程完成证明"}`;
      }
      document.getElementById("top-title").textContent = title;
      document.getElementById("top-sub").textContent = sub;
      document.getElementById("top-role").replaceChildren(roleBadge(this.profile.role));
      this.buildNav();
      const view = document.getElementById("view");
      view.replaceChildren();
      try {
        const fn = this.views[this.route] || this.views.notFound;
        const el = fn ? fn(this) : h("div", { class: "empty" }, h("b", {}, "页面不存在"), "请从左侧导航进入");
        view.appendChild(el);
        this.applyViewOnly(view);
      } catch (e) {
        console.error(e);
        view.appendChild(h("div", { class: "alert danger" }, h("span", { class: "a-ico" }, "!"), h("div", {}, "页面渲染失败：" + e.message)));
      }
      const unread = this.visibleNotifications().filter((n) => !n.read_at).length;
      document.querySelector(".dot")?.classList.toggle("hidden", unread === 0);
      document.getElementById("sidebar").classList.remove("open");
      this.rendering = false;
    },

    buildNav() {
      const nav = document.getElementById("nav");
      nav.replaceChildren();
      for (const group of NAV) {
        const items = group.items.filter((it) => this.can(it.id));
        if (!items.length) continue;
        const g = h("div", { class: "nav-group" }, h("div", { class: "nav-title" }, group.title));
        for (const it of items) {
          let count = 0;
          if (it.id === "loans") count = this.store.loans.filter((x) => x.status === "pending").length;
          if (it.id === "repairs") count = this.store.repairs.filter((x) => x.status === "submitted").length;
          if (it.id === "changes") count = this.store.changes.filter((x) => x.status === "pending_admin" || x.status === "pending_academic").length;
          if (it.id === "tasks" && this.isTeacher()) count = this.store.tasks.filter((x) => x.assignee_id === this.profile.id && x.effective_status !== "completed").length;
          g.appendChild(h("button", {
            class: "nav-item" + (this.route === it.id ? " active" : ""),
            onclick: () => this.go(it.id),
          }, icon(it.icon), h("span", {}, it.label), count ? h("span", { class: "count" }, count) : null));
        }
        nav.appendChild(g);
      }
      document.getElementById("side-name").textContent = this.profile.full_name;
      document.getElementById("side-role").textContent = `${ROLE_NAMES[this.profile.role]} · ${this.profile.login_no}`;
      document.getElementById("side-avatar").textContent = this.profile.full_name.slice(-2);
      document.getElementById("today").textContent = fmtDate(new Date());
    },

    /* ---------- 通用组件 ---------- */
    page(title, sub, actions) {
      return h("div", { class: "page-head" },
        h("div", {}, h("h1", {}, title), sub ? h("p", {}, sub) : null),
        actions ? h("div", { class: "page-actions" }, actions) : null);
    },

    card(title, body, opts = {}) {
      const head = title ? h("div", { class: "card-head" },
        h("div", {}, h("h3", {}, title), opts.sub ? h("div", { class: "sub" }, opts.sub) : null),
        opts.actions ? h("div", { style: "margin-left:auto;display:flex;gap:8px" }, opts.actions) : null) : null;
      return h("section", { class: "card " + (opts.class || "") }, head, h("div", { class: "card-body " + (opts.tight ? "tight" : "") }, body));
    },

    stat(label, value, ico, trend, cls = "") {
      return h("div", { class: "card stat " + cls },
        h("div", { class: "st-ico" }, ico),
        h("div", {}, h("h4", {}, label), h("b", {}, value), trend ? h("span", { class: "trend" }, trend) : null));
    },

    table(cols, rows, opts = {}) {
      const thead = h("thead", {}, h("tr", {}, cols.map((c) => h("th", {
        style: c.width ? `width:${c.width}` : null,
        class: c.align === "right" ? "right" : null,
      }, c.title))));
      const tbody = h("tbody");
      if (!rows.length) {
        tbody.appendChild(h("tr", {}, h("td", { colspan: cols.length }, h("div", { class: "empty" }, h("div", { class: "e-ico" }, "◌"), h("b", {}, opts.empty || "暂无数据"), "调整筛选条件后再试"))));
      } else {
        rows.forEach((row, i) => {
          const tr = h("tr", {});
          cols.forEach((c) => {
            let content;
            if (typeof c.render === "function") content = c.render(row, i);
            else content = row[c.key] ?? "—";
            tr.appendChild(h("td", { class: (c.align === "right" ? "right" : "") + (c.strong ? " strong" : "") }, content));
          });
          tbody.appendChild(tr);
        });
      }
      return h("div", { class: "table-wrap" }, h("table", { class: "data" }, thead, tbody));
    },

    toolbar(children) {
      return h("div", { class: "toolbar" }, children);
    },

    modal({ title, body, footer, width, dismissible = true, system = false }) {
      this.closeModal();
      const mask = h("div", { class: "modal-mask", onclick: (e) => { if (dismissible && e.target === mask) this.closeModal(); } },
        h("div", { class: "modal", style: width ? `width:${width}` : null },
          h("div", { class: "modal-head" }, h("h3", {}, title), dismissible ? h("button", { class: "x", onclick: () => this.closeModal() }, "✕") : null),
          h("div", { class: "modal-body" }, body),
          footer ? h("div", { class: "modal-foot" }, footer) : null));
      document.getElementById("modal-root").appendChild(mask);
      if (!system) this.applyViewOnly(mask);
    },

    // 查看权限只读：隐藏会改数据的按钮；详情、导出、筛选等只读按钮保留。
    applyViewOnly(root) {
      if (this.canOperate(this.route)) return;
      const writeText = /(新增|编辑|删除|导入|提交|审批|通过|驳回|保存|申请|发起|归还|调拨|分配|完成|移除|改派|停用|启用|重置|上传|录入|登记|处置|处理|撤回|发布|清理|发放)/;
      root.querySelectorAll("button").forEach((btn) => {
        const text = String(btn.textContent || "").trim();
        if (text && writeText.test(text) && !/(查看|详情|导出|返回|关闭|取消|刷新|筛选|搜索|登录|退出)/.test(text)) {
          btn.style.display = "none";
        }
      });
    },

    closeModal() {
      document.getElementById("modal-root").replaceChildren();
    },

    toast(msg, tone = "") {
      const root = document.getElementById("toast-root");
      const t = h("div", { class: `toast ${tone}` }, msg);
      root.appendChild(t);
      setTimeout(() => { t.style.opacity = "0"; t.style.transition = "opacity .25s"; setTimeout(() => t.remove(), 260); }, 2600);
    },

    empty(text) {
      return h("div", { class: "empty" }, h("div", { class: "e-ico" }, "◌"), h("b", {}, text));
    },

    alert(text, tone = "warn") {
      return h("div", { class: `alert ${tone}` }, h("span", { class: "a-ico" }, tone === "danger" ? "!" : "ⓘ"), h("div", {}, text));
    },

    async loadMyAttendance() {
      if (this.demo || !this.client || this.myAttLoaded) return;
      this.myAttLoaded = true;
      try {
        const { data, error } = await this.client.from("attendance_records")
          .select("attend_date,course_name,period,status,note")
          .eq("student_id", this.profile.id)
          .order("attend_date", { ascending: false })
          .order("created_at", { ascending: false })
          .limit(200);
        if (error) throw error;
        this.myAttendance = data || [];
        if (this.route === "attendance") this.render();
      } catch (e) {
        console.warn("[my-attendance]", e.message);
        this.myAttendance = [];
      }
    },

    async loadAttendance(ui) {
      if (this.demo || !this.client || !ui.class || !ui.course.trim()) return;
      const period = ui.period || "全天";
      const key = `${ui.class}|${ui.date}|${ui.course.trim()}|${period}`;
      if (this.attKey === key) return;
      this.attKey = key;
      this.attRecords = null;
      try {
        const { data, error } = await this.client.from("attendance_records")
          .select("student_id,status,note")
          .eq("class_id", ui.class)
          .eq("attend_date", ui.date)
          .eq("course_name", ui.course.trim())
          .eq("period", period)
          .limit(300);
        if (error) throw error;
        if (this.attKey !== key) return;
        this.attRecords = data || [];
        if (this.route === "attendance") this.render();
      } catch (e) {
        console.warn("[attendance]", e.message);
        if (this.attKey === key) this.attRecords = [];
      }
    },

    async loadAttendanceSessions(force = false) {
      if (this.demo || !this.client) return;
      if (this.attSessionsLoaded && !force) return;
      this.attSessionsLoaded = true;
      try {
        const { data, error } = await this.client.from("v_attendance_sessions")
          .select("*")
          .order("attend_date", { ascending: false })
          .order("updated_at", { ascending: false })
          .limit(40);
        if (error) throw error;
        this.attSessions = data || [];
        if (this.route === "attendance") this.render();
      } catch (e) {
        console.warn("[attendance-sessions]", e.message);
        this.attSessions = [];
      }
    },

    async loadMyAttendanceStats() {
      if (this.demo || !this.client || !this.profile || this.profile.role !== "student") return;
      try {
        const { data, error } = await this.client.from("v_attendance_stats")
          .select("*")
          .eq("student_id", this.profile.id);
        if (error) throw error;
        const rows = data || [];
        this.myAttendanceStats = rows.reduce((a, r) => {
          a.total += Number(r.total_sessions || 0);
          a.present += Number(r.present_count || 0);
          a.late += Number(r.late_count || 0);
          a.early += Number(r.early_leave_count || 0);
          a.excused += Number(r.excused_count || 0);
          a.absent += Number(r.absent_count || 0);
          return a;
        }, { total: 0, present: 0, late: 0, early: 0, excused: 0, absent: 0 });
      } catch (e) {
        console.warn("[my-attendance-stats]", e.message);
        this.myAttendanceStats = null;
      }
    },

    async loadSentNotifications(force = false) {
      if (this.sentLoaded && !force) return;
      this.sentLoaded = true;
      if (this.demo) {
        this.sentBatches = this.store.sentBatches || [];
        return;
      }
      try {
        const data = await this.invoke("notify-admin", { action: "list" });
        this.sentBatches = data?.data || [];
        this.render();
      } catch (e) {
        console.warn("[sent-notifications]", e.message);
        this.sentBatches = [];
      }
    },

    /* ---------- 数据 ---------- */
    async hydrate() {
      if (this.demo || !this.client) return;
      const q = async (table, select = "*", configure) => {
        try {
          let req = this.client.from(table).select(select);
          if (configure) req = configure(req);
          const { data, error } = await req;
          if (error) throw error;
          return data || [];
        } catch (e) {
          console.warn(`[hydrate] ${table}`, e.message);
          return null;
        }
      };
      const [semester, profiles, classes, rooms, assets, roomAssets, loans, loanItems, loanSteps, loanReturnSteps, repairs, repairSteps, schedules, changes, overrides, tasks, leaves, grants, notifications, notices, operationLogs, exportLogs, exportWeekly, operationWeekly, moduleDistribution, certificates] = await Promise.all([
        q("semesters", "id, name, start_date, end_date, current_week, week_set_at, is_current", (r) => r.eq("is_current", true).maybeSingle()),
        q("profiles", "id, login_no, full_name, role, class_id, phone, email, is_active, must_change_password"),
        q("classes", "id, name, grade, major, head_teacher_id, counselor_id", (r) => r.is("deleted_at", null).eq("is_active", true)),
        q("v_room_summary"),
        q("v_asset_ledger"),
        q("v_room_asset_detail"),
        q("asset_loans", "*"),
        q("asset_loan_items", "*"),
        q("asset_loan_steps", "*"),
        q("asset_loan_return_steps", "*"),
        q("asset_repairs", "*"),
        q("repair_approval_steps", "*"),
        q("schedules", "*", (r) => r.limit(500)),
        q("schedule_changes", "*"),
        q("schedule_overrides", "*"),
        q("teaching_tasks", "*"),
        q("leave_requests", "*", (r) => r.order("created_at", { ascending: false }).limit(200)),
        q("upload_grants", "*"),
        q("notifications", "*", (r) => r.order("created_at", { ascending: false }).limit(30)),
        q("notices", "*", (r) => r.eq("status", "published").order("published_at", { ascending: false }).limit(100)),
        q("operation_log", "*", (r) => r.order("created_at", { ascending: false }).limit(50)),
        q("export_log", "*", (r) => r.order("created_at", { ascending: false }).limit(50)),
        q("v_export_stats_weekly", "*", (r) => r.order("week_start", { ascending: false }).limit(200)),
        q("v_operation_stats_weekly", "*", (r) => r.order("week_start", { ascending: false }).limit(500)),
        q("v_export_module_distribution", "*"),
        q("certificates", "*", (r) => r.order("created_at", { ascending: false }).limit(500)),
      ]);
      const apply = (key, data, mapper) => {
        // 真实模式必须用服务端结果覆盖本地 mock，即使结果为空
        this.store[key] = data ? (mapper ? data.map(mapper) : data) : [];
      };
      this.currentSemesterId = (semester && semester.id) || "11111111-1111-1111-1111-111111111101";
      this.currentSemesterName = (semester && semester.name) || "2026-2027-1";
      this.currentSemester = semester || { id: this.currentSemesterId, name: this.currentSemesterName, start_date: "2026-09-01", end_date: "2027-01-15" };
      apply("users", profiles);
      apply("classes", classes);
      apply("certificates", certificates);
      apply("rooms", rooms);
      apply("assets", assets);
      apply("roomAssets", roomAssets);
      apply("repairs", repairs, (r) => {
        const pName0 = (id) => (profiles || []).find((x) => x.id === id)?.full_name || "—";
        const pLogin0 = (id) => (profiles || []).find((x) => x.id === id)?.login_no || "—";
        const room0 = (rooms || []).find((x) => x.id === r.room_id);
        const steps = (repairSteps || []).filter((st) => st.repair_id === r.id).sort((a, b) => Number(a.step_no) - Number(b.step_no)).map((st) => ({ ...st, approver_name: pName0(st.approver_id) }));
        const current = steps.find((st) => st.status === "pending");
        return {
          ...r,
          reporter_name: pName0(r.reporter_id),
          reporter_no: pLogin0(r.reporter_id),
          room_name: room0 ? `${room0.code} ${room0.name}` : "—",
          assignee_name: r.assignee_id ? pName0(r.assignee_id) : null,
          steps,
          current_step_id: current?.id || null,
          current_step_no: current?.step_no || null,
          current_approver_id: current?.approver_id || null,
          current_approver_name: current ? pName0(current.approver_id) : null,
        };
      });
      const pName = (id) => (profiles || []).find((x) => x.id === id)?.full_name || "—";
      const pLogin = (id) => (profiles || []).find((x) => x.id === id)?.login_no || "—";
      const cName = (id) => (classes || []).find((x) => x.id === id)?.name || "—";
      apply("schedules", schedules, (row) => ({
        ...row,
        teacher_name: row.teacher_id ? pName(row.teacher_id) : (row.teacher_text || "未指定教师"),
        class_name: cName(row.class_id),
      }));
      apply("changes", changes);
      apply("overrides", overrides);
      apply("tasks", tasks);
      const roomOf = (id) => (rooms || []).find((x) => x.id === id);
      const assetOf = (id) => (assets || []).find((x) => x.id === id);
      apply("loans", loans, (l) => {
        const steps = (loanSteps || []).filter((st) => st.loan_id === l.id).sort((a, b) => Number(a.step_no) - Number(b.step_no)).map((st) => ({ ...st, approver_name: pName(st.approver_id) }));
        const current = steps.find((st) => st.status === "pending");
        const returnSteps = (loanReturnSteps || []).filter((st) => st.loan_id === l.id).sort((a, b) => Number(a.step_no) - Number(b.step_no)).map((st) => ({ ...st, approver_name: pName(st.approver_id) }));
        const returnCurrent = returnSteps.find((st) => st.status === "pending");
        const items = (loanItems || []).filter((i) => i.loan_id === l.id).map((i) => ({ ...i, name: assetOf(i.asset_id)?.name || "—", available: null }));
        return {
          ...l,
          applicant_name: pName(l.applicant_id),
          borrower_name: l.borrower_name || pName(l.applicant_id),
          borrower_no: l.borrower_no || pLogin(l.applicant_id),
          room_name: roomOf(l.room_id) ? `${roomOf(l.room_id).code} ${roomOf(l.room_id).name}` : "—",
          items,
          total_qty: items.reduce((sum, i) => sum + Number(i.qty || 0), 0),
          steps,
          current_step_id: current?.id || null,
          current_step_no: current?.step_no || null,
          current_approver_id: current?.approver_id || null,
          current_approver_name: current ? pName(current.approver_id) : null,
          return_steps: returnSteps,
          current_return_step_id: returnCurrent?.id || null,
          current_return_step_no: returnCurrent?.step_no || null,
          current_return_approver_id: returnCurrent?.approver_id || null,
          current_return_approver_name: returnCurrent ? pName(returnCurrent.approver_id) : null,
        };
      });
      apply("leaves", leaves, (l) => ({ ...l, student_name: pName(l.student_id), class_name: cName(l.class_id) }));
      apply("grants", grants, (g) => ({ ...g, student_name: pName(g.student_id), class_name: cName(g.class_id) }));
      apply("notifications", notifications, (n) => ({ ...n, ref: n.ref_id ? `#/notifications` : "#/notifications" }));
      apply("notices", notices, (n) => ({ ...n, publisher_name: pName(n.publisher_id) }));
      apply("logs", operationLogs, (l) => ({ ...l, actor_name: l.actor_name || "—", detail: l.detail || l.action }));
      apply("exports", exportLogs);
      apply("exportWeekly", exportWeekly);
      apply("operationWeekly", operationWeekly);
      apply("moduleDistribution", moduleDistribution);
      try {
        const { data: cfg } = await this.client.from("site_config").select("*").maybeSingle();
        if (cfg) {
          this.site = Object.assign(this.site, cfg);
          this.applyBrand();
        }
      } catch (e) {
        console.warn("[hydrate] site_config", e.message);
      }
      if (this.profile?.role === "student") await this.loadMyAttendanceStats();
    },

    async invoke(name, body) {
      await this.ensureClient();
      const { data, error } = await this.client.functions.invoke(name, {
        body: Object.assign({}, body, { actor_uid: this.profile.id }),
      });
      if (error) {
        let message = error.message || "后台操作失败";
        try {
          const ctx = error.context;
          if (ctx && typeof ctx.clone === "function") {
            const payload = await ctx.clone().json();
            message = payload?.error?.message || payload?.message || message;
          }
        } catch (_) { /* 保留原始错误 */ }
        if (/non-2xx/i.test(message)) message = "后台返回错误，请刷新页面后重试";
        throw new Error(message);
      }
      if (data && data.error) throw new Error(data.error.message || data.error.code || "操作失败");
      return data;
    },

    async action(opts) {
      try {
        if (this.demo) {
          if (opts.demo) opts.demo();
          else this.toast("演示模式：该操作仅作展示", "err");
          if (opts.log !== false) this.demoLog(opts.action || "操作", opts.module || TITLES[this.route]?.[0] || "", opts.detail || "");
          this.toast(opts.success || "操作成功", "ok");
          this.render();
        } else {
          await this.invoke(opts.fn, opts.body || {});
          await this.hydrate();
          this.toast(opts.success || "操作成功", "ok");
          this.render();
        }
        return true;
      } catch (e) {
        console.error(e);
        this.toast(this.humanError(e), "err");
        return false;
      }
    },

    demoLog(action, module, detail) {
      this.store.logs.unshift({
        id: "local-" + Date.now(),
        actor_name: this.profile.full_name,
        action, module, detail,
        created_at: new Date().toISOString(),
      });
    },

    saveSite(patch) {
      this.site = Object.assign({}, this.site, patch);
      localStorage.setItem("hcs_site", JSON.stringify(this.site));
      this.applyBrand();
    },

    /* ---------- 导出（演示下载 csv） ---------- */
    exportCsv(filename, cols, rows) {
      const escape = (v) => {
        const s = String(v ?? "");
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const content = [cols.map((c) => escape(c.title)).join(",")]
        .concat(rows.map((r) => cols.map((c) => escape(typeof c.value === "function" ? c.value(r) : r[c.key])).join(",")))
        .join("\n");
      const blob = new Blob(["\ufeff" + content], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      this.demoLog("导出", TITLES[this.route]?.[0] || "", `${filename}，${rows.length} 行`);
      this.store.exports.unshift({ id: "exp-" + Date.now(), actor_name: this.profile.full_name, module: TITLES[this.route]?.[0] || "", row_count: rows.length, file_name: filename, created_at: new Date().toISOString() });
      this.toast(`已生成 ${filename}`, "ok");
      this.render();
    },
  };

  window.App = App;
  App.h = h;
  App.badge = badge;
  App.roleBadge = roleBadge;
  App.money = money;
  App.num = num;
  App.fmtDate = fmtDate;
  App.fmtDateTime = fmtDateTime;
  App.relTime = relTime;

  document.addEventListener("DOMContentLoaded", () => App.init());
})();
