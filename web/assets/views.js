/* 页面视图层：纯函数渲染，数据来自 App.store（演示 mock 或 Supabase hydrate） */
(function () {
  "use strict";
  const A = window.App;
  const h = (...args) => window.App.h(...args);
  const b = (s, t) => window.App.badge(s, t);
  const money = (v) => A.money(v);
  const fmtDate = (v) => A.fmtDate(v);
  const fmtDateTime = (v) => A.fmtDateTime(v);
  const stat = (...args) => A.stat(...args);
  const card = (...args) => A.card(...args);
  const table = (...args) => A.table(...args);
  const page = (...args) => A.page(...args);
  const toast = (...args) => A.toast(...args);

  /* ---------------- 小工具 ---------------- */
  function csvEscape(v) {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function downloadCsv(filename, header, rows) {
    const content = [header.map(csvEscape).join(",")]
      .concat(rows.map((r) => r.map(csvEscape).join(","))).join("\n");
    const blob = new Blob(["\ufeff" + content], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function parseCsv(text) {
    const out = [];
    let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') q = false;
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n") { row.push(cell); out.push(row); row = []; cell = ""; }
      else if (c !== "\r") cell += c;
    }
    if (cell.length || row.length) { row.push(cell); out.push(row); }
    return out.filter((r) => r.some((c) => String(c).trim() !== ""));
  }
  function selectOptions(values, current, placeholder) {
    const opts = [];
    if (placeholder) opts.push(h("option", { value: "" }, placeholder));
    values.forEach((v) => {
      const value = typeof v === "string" ? v : v.value;
      const label = typeof v === "string" ? v : v.label;
      opts.push(h("option", { value, selected: String(value) === String(current) }, label));
    });
    return opts;
  }
  function field(label, control, hint) {
    return h("div", { class: "field" }, h("label", {}, label), control, hint ? h("div", { class: "small muted" }, hint) : null);
  }
  function detailGrid(items) {
    return h("div", { class: "detail-grid" }, items.map(([k, v]) => h("div", {}, h("label", {}, k), h("b", {}, v ?? "—"))));
  }
  function confirm(A, title, text, onOk, okText = "确认") {
    A.modal({
      title,
      body: A.alert(text, "warn"),
      footer: [
        h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: () => { A.closeModal(); onOk(); } }, okText),
      ],
    });
  }
  function openDetail(A, title, body, footer) {
    A.modal({ title, body, footer, width: "760px" });
  }
  function filterBar(A, children) {
    return A.toolbar(children);
  }

  function ROLE_NAME(r) { return { admin: "管理员", academic: "教务", teacher: "教师", counselor: "辅导员", student: "学生" }[r] || r; }
  function relTime(v) { return A.relTime(v); }
  function num(v) { return A.num(v); }
  // 学期总周数：按起止日期算，最多 20 周
  function semesterTotalWeeks(sem) {
    const start = sem.start_date ? new Date(`${sem.start_date}T00:00:00`) : new Date("2026-09-01T00:00:00");
    const end = sem.end_date ? new Date(`${sem.end_date}T00:00:00`) : new Date(start.getTime() + 139 * 86400000);
    const days = Math.round((end - start) / 86400000) + 1;
    return Math.min(20, Math.max(1, Math.ceil(days / 7)));
  }
  // 当前教学周：手动设定过就按“设定周数 + 距设定日经过的周数”自动推进；没设过按开学日期推算。
  function semesterWeekNo(A, date = new Date()) {
    const sem = A.currentSemester || {};
    const total = semesterTotalWeeks(sem);
    const d = new Date(date); d.setHours(0, 0, 0, 0);
    const base = Number(sem.current_week);
    const anchor = sem.week_set_at ? new Date(sem.week_set_at) : null;
    if (Number.isFinite(base) && base >= 1 && anchor && !Number.isNaN(anchor.getTime())) {
      anchor.setHours(0, 0, 0, 0);
      const passed = Math.floor((d - anchor) / 86400000 / 7);
      return Math.min(total, Math.max(1, Math.round(base) + passed));
    }
    const start = sem.start_date ? new Date(`${sem.start_date}T00:00:00`) : new Date("2026-09-01T00:00:00");
    return Math.min(total, Math.max(1, Math.floor((d - start) / 86400000 / 7) + 1));
  }
  // 自动推进说明文案
  function semesterWeekHint(A) {
    const sem = A.currentSemester || {};
    const total = semesterTotalWeeks(sem);
    if (sem.current_week && sem.week_set_at) {
      const at = new Date(sem.week_set_at);
      const today = new Date(); today.setHours(0, 0, 0, 0); at.setHours(0, 0, 0, 0);
      const passedDays = Math.floor((today - at) / 86400000);
      const toNext = 7 - (((passedDays % 7) + 7) % 7);
      return `第 ${semesterWeekNo(A)} / ${total} 周 · 设于 ${fmtDate(new Date(sem.week_set_at))}，每周自动 +1（${toNext === 1 ? "明天" : `${toNext} 天后`}进周）`;
    }
    return `第 ${semesterWeekNo(A)} / ${total} 周 · 按开学日期自动推算`;
  }
  function scheduleWeekText(s) {
    const ws = Number(s.weeks_start || 1), we = Math.min(20, Number(s.weeks_end || 20));
    return ws === we ? `第${ws}周` : `第${ws}-${we}周`;
  }
  function weekDateRange(A, week) {
    const sem = A.currentSemester || {};
    const start = sem.start_date ? new Date(`${sem.start_date}T00:00:00`) : new Date("2026-09-01T00:00:00");
    const day = (start.getDay() + 6) % 7;
    const monday = new Date(start); monday.setDate(start.getDate() - day + (Number(week || 1) - 1) * 7);
    const dates = Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d.toISOString().slice(0, 10); });
    return { start: dates[0], end: dates[6], dates };
  }
  const SCHEDULE_PERIOD_TIMES = { "1-2": "08:00", "3-4": "10:00", "5-6": "13:30", "7-8": "15:30", "9-10": "18:00" };
  function schedulePeriodKey(s) {
    if (s.period) return String(s.period).replace(/第|节/g, "").trim();
    const t = String(s.start_time || "").slice(0, 5);
    return Object.keys(SCHEDULE_PERIOD_TIMES).find((k) => SCHEDULE_PERIOD_TIMES[k] === t) || "";
  }
  function scheduleInWeek(s, week) {
    if (!week) return true;
    const ws = Number(s.weeks_start || 1), we = Math.min(20, Number(s.weeks_end || 20));
    return Number(week) >= ws && Number(week) <= we;
  }
  function scheduleTeacherMatch(s, p) {
    return s.teacher_id === p.id || (!s.teacher_id && s.teacher_text === p.full_name);
  }
  function todayCoursesForTeacher(st, p, A) {
    const wd = new Date().getDay() === 0 ? 7 : new Date().getDay();
    const week = semesterWeekNo(A);
    return st.schedules.filter((s) => scheduleTeacherMatch(s, p) && Number(s.weekday) === wd && scheduleInWeek(s, week));
  }

  /* ---------------- 工作台（行政 / 教师） ---------------- */
  function homeNoticeColumn(A, kind, rows) {
    const label = kind === "notice" ? "公告" : "公示";
    const tone = kind === "notice" ? "brand" : "info";
    return h("div", { class: "stack", style: "gap:10px" },
      h("div", { class: "flex-between" },
        h("div", { class: "flex", style: "gap:8px" }, h("span", { class: "badge " + tone }, label), h("b", {}, kind === "notice" ? "最新公告" : "最新公示")),
        h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go(kind) }, "查看全部")),
      rows.length ? rows.map((n) => h("div", { class: "todo", style: "cursor:pointer", onclick: () => A.go(kind) },
        h("span", { class: "t-dot " + (kind === "notice" ? "" : "blue") }),
        h("div", { class: "t-body" }, h("b", {}, n.title), h("span", {}, String(n.body || "").replace(/\s+/g, " ").slice(0, 46) + (String(n.body || "").length > 46 ? "…" : ""))),
        h("span", { class: "t-time" }, fmtDateTime(n.published_at || n.created_at)))) : A.empty(`暂无${label}`));
  }

  function homeNoticeCard(A) {
    if (!A.can("notice") && !A.can("publicity")) return null;
    const notices = (A.store.notices || []).filter((n) => n.kind === "notice" && canSeeNotice(A, n)).slice(0, 3);
    const publics = (A.store.notices || []).filter((n) => n.kind === "publicity" && canSeeNotice(A, n)).slice(0, 3);
    return card("公告与公示", h("div", { class: "grid grid-2", style: "gap:18px" },
      homeNoticeColumn(A, "notice", notices), homeNoticeColumn(A, "publicity", publics)), {
      sub: "首页展示当前账号可见的最新内容",
    });
  }

  A.views.dashboard = function (A) {
    const st = A.store;
    const p = A.profile;
    if (A.isStudent()) return studentDashboard(A);
    if (A.isCounselor()) return counselorDashboard(A);
    const hour = new Date().getHours();
    const greet = hour < 11 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好";
    const pendingLoans = st.loans.filter((x) => ["pending", "return_pending"].includes(x.status)).length;
    const pendingRepairs = st.repairs.filter((x) => x.status === "submitted").length;
    const pendingChanges = st.changes.filter((x) => x.status === "pending_admin" || x.status === "pending_academic").length;
    const myTasks = st.tasks.filter((x) => x.assignee_id === p.id);
    const overdue = myTasks.filter((x) => x.effective_status === "overdue").length;
    const myOpen = myTasks.filter((x) => x.effective_status !== "completed").length;
    const isStaff = A.isAdmin() || A.isAcademic();
    const unread = A.visibleNotifications().filter((x) => !x.read_at).length;
    const totalQty = st.assets.reduce((s, x) => s + Number(x.quantity || 0), 0);
    const totalVal = st.assets.reduce((s, x) => s + Number(x.total_price || 0), 0);
    const lowStock = st.assets.filter((x) => x.low_stock).length;
    const today = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][new Date().getDay()];

    const hero = h("div", { class: "hero" },
      h("div", { class: "hero-actions" },
        A.isAdmin() ? h("button", { class: "btn btn-ghost btn-sm", onclick: () => A.go("assets") }, "导入台账") : null,
        A.isTeacher() ? h("button", { class: "btn btn-ghost btn-sm", onclick: () => A.go("changes") }, "申请调窜课") : null,
        A.isStudent() ? h("button", { class: "btn btn-ghost btn-sm", onclick: () => A.go("schedule") }, "查看课表") : null),
      h("p", { class: "small", style: "opacity:.6" }, `${fmtDate(new Date())} · ${today} · ${ROLE_NAME(p.role)}视角`),
      h("h2", {}, `${greet}，${p.full_name}`),
      h("p", {}, A.isAdmin() ? "今天有 " + (pendingLoans + pendingRepairs + pendingChanges) + " 项审批待处理，建议先处理紧急报修与逾期借出。" : A.isTeacher() ? "您有 " + myTasks.filter((x) => x.effective_status !== "completed").length + " 项任务在办，注意临近截止提醒。" : "欢迎回来，可查看本周课表、出勤与请假状态。"),
      h("div", { class: "hero-meta" },
        isStaff ? h("div", {}, h("b", {}, num(totalQty)), h("span", {}, "资产总数量")) : h("div", {}, h("b", {}, myOpen), h("span", {}, "在办任务")),
        isStaff ? h("div", {}, h("b", {}, money(totalVal)), h("span", {}, "台账总价值")) : h("div", {}, h("b", {}, overdue), h("span", {}, "已逾期")),
        isStaff ? h("div", {}, h("b", {}, unread), h("span", {}, "未读站内信")) : h("div", {}, h("b", {}, todayCoursesForTeacher(st, p, A).length), h("span", {}, "今日课程")),
        isStaff ? h("div", {}, h("b", {}, st.rooms.length + " 间"), h("span", {}, "房间在管")) : h("div", {}, h("b", {}, unread), h("span", {}, "未读站内信")),
      ));

    const stats = h("div", { class: "grid grid-4 mt-16" },
      isStaff
        ? stat("待审批事项", pendingLoans + pendingRepairs + pendingChanges, "✓", "借出 / 归还 / 报修 / 调窜课", "warn")
        : stat("我的在办任务", myOpen, "▣", overdue ? `${overdue} 项已逾期` : "暂无逾期", overdue ? "danger" : ""),
      isStaff
        ? stat("逾期借出", st.loans.filter((x) => x.status === "overdue").length, "!", "需提醒归还，不设罚则", "danger")
        : stat("已逾期任务", overdue, "!", "需尽快回填完成状态", overdue ? "danger" : ""),
      stat("低库存预警", lowStock, "▤", "低于安全库存的品项", "info"),
      isStaff
        ? stat("我的在办任务", myOpen, "▣", overdue ? `${overdue} 项已逾期` : "暂无逾期", overdue ? "danger" : "")
        : stat("未读站内信", unread, "✉", "审批与提醒", "info"));

    const todoItems = [];
    if (isStaff) {
      todoItems.push(
        ...st.loans.filter((x) => x.status === "pending").slice(0, 2).map((x) =>
          h("div", { class: "todo" }, h("span", { class: "t-dot" }),
            h("div", { class: "t-body" }, h("b", {}, `借出待审批 · ${x.loan_no}`), h("span", {}, `${x.applicant_name} · ${x.room_name} · ${x.total_qty} 件`)),
            h("span", { class: "t-time" }, relTime(x.borrow_at)),
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("loans") }, "处理"))),
        ...st.repairs.filter((x) => x.status === "submitted").slice(0, 2).map((x) =>
          h("div", { class: "todo" }, h("span", { class: "t-dot red" }),
            h("div", { class: "t-body" }, h("b", {}, `报修待审批 · ${x.item_name}`), h("span", {}, `${x.room_name} · ${x.urgency === "urgent" ? "紧急" : "普通"} · ${x.reporter_name}`)),
            h("span", { class: "t-time" }, relTime(x.sla_due_at)),
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("repairs") }, "处理"))),
        ...st.changes.filter((x) => x.status === "pending_admin").slice(0, 1).map((x) =>
          h("div", { class: "todo" }, h("span", { class: "t-dot blue" }),
            h("div", { class: "t-body" }, h("b", {}, `调窜课待终审 · ${x.course_name}`), h("span", {}, `${x.teacher_name} · ${x.class_name} · ${x.target_date}`)),
            h("span", { class: "t-time" }, "已冻结"),
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("changes") }, "处理"))),
        ...myTasks.filter((x) => x.effective_status === "overdue").slice(0, 2).map((x) =>
          h("div", { class: "todo" }, h("span", { class: "t-dot red" }),
            h("div", { class: "t-body" }, h("b", {}, `任务逾期 · ${x.title}`), h("span", {}, `${x.priority === "urgent" ? "紧急" : "普通"} · 截止 ${fmtDate(x.due_at)}`)),
            h("span", { class: "t-time" }, relTime(x.due_at)),
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("tasks") }, "查看")))
      );
    } else {
      todoItems.push(
        ...myTasks.filter((x) => x.effective_status !== "completed").slice(0, 3).map((x) =>
          h("div", { class: "todo" }, h("span", { class: "t-dot" }),
            h("div", { class: "t-body" }, h("b", {}, x.title), h("span", {}, `截止 ${fmtDate(x.due_at)} · ${x.priority === "urgent" ? "紧急" : "普通"}`)),
            h("span", { class: "t-time" }, relTime(x.due_at)),
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("tasks") }, "查看"))),
        ...st.loans.filter((x) => x.applicant_id === p.id && x.status === "pending").slice(0, 2).map((x) =>
          h("div", { class: "todo" }, h("span", { class: "t-dot blue" }),
            h("div", { class: "t-body" }, h("b", {}, `借出待审批 · ${x.loan_no}`), h("span", {}, `${x.room_name} · ${x.total_qty} 件`)),
            h("span", { class: "t-time" }, relTime(x.borrow_at)),
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("loans") }, "查看")))
      );
    }
    const todoCard = card("待办与提醒", todoItems.length ? h("div", { class: "todo-list" }, todoItems) : A.empty("今日没有待办，保持节奏"), {
      tight: true,
      actions: [h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("notifications") }, "全部站内信")],
    });

    const moduleLabel = { assets: "资产台账", rooms: "房间", loans: "借出", repairs: "报修", schedules: "课表", schedule_changes: "调窜课", attendance: "出勤", tasks: "任务", stats: "统计", operation_logs: "日志" };
    let dist = (st.moduleDistribution || []).map((x) => ({ module: x.module, rows: Number(x.total_rows || 0) }));
    if (!dist.length && (st.exportWeekly || []).length) {
      const agg = {};
      (st.exportWeekly || []).forEach((x) => { agg[x.module] = (agg[x.module] || 0) + Number(x.total_rows || 0); });
      dist = Object.entries(agg).map(([module, rows]) => ({ module, rows }));
    }
    const distTotal = dist.reduce((s, x) => s + x.rows, 0);
    const topDist = dist.sort((a, b) => b.rows - a.rows).slice(0, 5);
    const weekBars = topDist.length
      ? topDist.map((x) => h("div", { class: "bar-row" },
        h("span", {}, moduleLabel[x.module] || x.module),
        h("div", { class: "bar-track" }, h("div", { class: "bar-fill", style: `width:${Math.round(x.rows / Math.max(1, distTotal) * 100)}%` })),
        h("span", { class: "num" }, num(x.rows))))
      : [A.empty("暂无导出数据")];

    const quick = card("导出模块分布", h("div", { class: "bars" }, weekBars), {
      sub: "按全量导出条数统计",
    });

    const roomsCard = card("房间资产分布", h("div", { class: "stack" },
      st.rooms.slice(0, 4).map((r) => h("div", {},
        h("div", { class: "flex-between small" }, h("b", {}, `${r.code} ${r.name}`), h("span", { class: "muted" }, `${r.total_qty} 件 · ${money(r.total_value)}`)),
        h("div", { class: "bar-track mt-8" }, h("div", { class: "bar-fill", style: `width:${Math.min(100, Math.round((r.total_qty / 220) * 100))}%` }))))),
    { actions: [h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("rooms") }, "房间视图")] });

    return h("div", {}, hero, stats, h("div", { class: "mt-16" }, homeNoticeCard(A)), h("div", { class: "grid grid-2 mt-16", style: "grid-template-columns:1.35fr .65fr" }, todoCard, quick), h("div", { class: "mt-16" }, roomsCard));
  };

  function counselorDashboard(A) {
    const st = A.store;
    const p = A.profile;
    const classes = st.classes.filter((c) => c.counselor_id === p.id);
    const ids = new Set(classes.map((c) => c.id));
    const students = (st.users || []).filter((u) => u.role === "student" && ids.has(u.class_id));
    const leaves = (st.leaves || []).filter((x) => ids.has(x.class_id));
    const pending = leaves.filter((x) => x.status === "pending");
    const hour = new Date().getHours();
    const greet = hour < 11 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好";

    const pendingBody = pending.length
      ? h("div", { class: "todo-list" }, pending.slice(0, 6).map((x) => h("div", { class: "todo" },
        h("span", { class: "t-dot" }),
        h("div", { class: "t-body" }, h("b", {}, `${x.student_name || "学生"} · ${x.start_date} 至 ${x.end_date}`), h("span", {}, `${x.class_name || ""} · ${x.reason || ""}`)),
        h("div", { class: "flex" },
          h("button", { class: "btn btn-sm btn-primary", onclick: () => reviewLeave(A, x, "approved") }, "通过"),
          h("button", { class: "btn btn-sm btn-ghost", onclick: () => reviewLeave(A, x, "rejected") }, "驳回")))))
      : A.empty("暂无待审批请假");

    const classBody = classes.length
      ? h("div", { class: "todo-list" }, classes.map((c) => h("div", { class: "todo" },
        h("span", { class: "t-dot blue" }),
        h("div", { class: "t-body" }, h("b", {}, c.name), h("span", {}, `${c.grade || ""} · ${c.major || ""}`)),
        h("span", { class: "badge info" }, `${students.filter((u) => u.class_id === c.id).length} 人`))))
      : A.alert("还没有负责的班级。请管理员在“用户与权限 → 班级管理”里给班级指定辅导员。", "warn");

    const hero = h("div", { class: "hero" },
      h("div", { class: "hero-actions" }, A.can("leave") ? h("button", { class: "btn btn-primary btn-sm", onclick: () => A.go("leave") }, "请假审批") : null),
      h("p", { class: "small", style: "opacity:.6" }, `${fmtDate(new Date())} · ${ROLE_NAME(p.role)}视角`),
      h("h2", {}, `${greet}，${p.full_name}`),
      h("p", {}, `负责 ${classes.length} 个班级、${students.length} 名学生；当前有 ${pending.length} 条请假待审批。`),
      h("div", { class: "hero-meta" },
        h("div", {}, h("b", {}, classes.length), h("span", {}, "负责班级")),
        h("div", {}, h("b", {}, students.length), h("span", {}, "分管学生")),
        h("div", {}, h("b", {}, pending.length), h("span", {}, "待审批请假")),
        h("div", {}, h("b", {}, leaves.filter((x) => x.status === "approved").length), h("span", {}, "已通过"))));

    const stats = h("div", { class: "grid grid-4 mt-16" },
      stat("负责班级", classes.length, "▦", "由管理员分配"),
      stat("分管学生", students.length, "♟", "本班学生"),
      stat("待审批请假", pending.length, "✓", "需辅导员处理", pending.length ? "warn" : ""),
      stat("已通过请假", leaves.filter((x) => x.status === "approved").length, "◔", "已联动准假", "info"));

    const grid = h("div", { class: "grid grid-2 mt-16", style: "grid-template-columns:1.1fr .9fr" },
      card("待审批请假", pendingBody, { tight: true, actions: [h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("leave") }, "全部")] }),
      card("我的班级", classBody, { tight: true }));

    return h("div", {}, hero, stats, h("div", { class: "mt-16" }, homeNoticeCard(A)), grid);
  }

  function studentDashboard(A) {
    const st = A.store;
    const p = A.profile;
    const cls = st.classes.find((c) => c.id === p.class_id);
    const wd = new Date().getDay() === 0 ? 7 : new Date().getDay();
    const todayCourses = st.schedules.filter((s) => s.class_id === p.class_id && Number(s.weekday) === wd && scheduleInWeek(s, semesterWeekNo(A)));
    const leaves = (st.leaves || []).filter((x) => x.student_id === p.id || x.student_name === p.full_name);
    const unread = A.visibleNotifications().filter((n) => !n.read_at).length;
    const pendLeave = leaves.filter((x) => x.status === "pending").length;

    const hero = h("div", { class: "hero" },
      h("div", { class: "hero-actions" },
        A.can("leave") ? h("button", { class: "btn btn-primary btn-sm", onclick: () => leaveForm(A) }, "请假申请") : null,
        h("button", { class: "btn btn-ghost btn-sm", onclick: () => A.go("schedule") }, "查看课表")),
      h("p", { class: "small", style: "opacity:.6" }, `${fmtDate(new Date())} · ${["周日", "周一", "周二", "周三", "周四", "周五", "周六"][new Date().getDay()]} · 学生视角`),
      h("h2", {}, `你好，${p.full_name}`),
      h("p", {}, `今天有 ${todayCourses.length} 门课。请假需提交审批，通过后出勤自动记为准假。`),
      h("div", { class: "hero-meta" },
        h("div", {}, h("b", {}, cls?.name || "—"), h("span", {}, "所属班级")),
        h("div", {}, h("b", {}, todayCourses.length), h("span", {}, "今日课程")),
        h("div", {}, h("b", {}, pendLeave), h("span", {}, "待审批请假")),
        h("div", {}, h("b", {}, unread), h("span", {}, "未读站内信"))));

    const att = A.myAttendanceStats || null;
    const attRate = att && att.total ? Math.round((att.present + att.late + att.early) / att.total * 100) : null;
    const stats = h("div", { class: "grid grid-4 mt-16" },
      stat("累计出勤率", attRate === null ? "—" : `${attRate}%`, "◔", att ? `${att.total} 条出勤明细` : "暂无出勤记录"),
      stat("今日课程", todayCourses.length, "▤", "按班级课表"),
      stat("待审批请假", pendLeave, "✓", "通过后联动准假", pendLeave ? "warn" : ""),
      stat("未读站内信", unread, "✉", "审批与提醒", "info"));

    const todayBody = todayCourses.length
      ? h("div", { class: "todo-list" }, todayCourses.map((s) => h("div", { class: "todo" },
        h("span", { class: "t-dot blue" }),
        h("div", { class: "t-body" }, h("b", {}, s.course_name), h("span", {}, `${s.teacher_name || ""} · ${s.room_text || ""}`)),
        h("span", { class: "t-time" }, `${s.start_time}-${s.end_time}`))))
      : A.empty("今天没有课，注意查看调窜课通知");
    const todayCard = card("今日课程", todayBody, {
      tight: true,
      actions: [h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("schedule") }, "本周课表")],
    });

    const leaveBody = leaves.length
      ? h("div", { class: "todo-list" }, leaves.map((x) => h("div", { class: "todo" },
        h("span", { class: "t-dot " + (x.status === "pending" ? "" : "blue") }),
        h("div", { class: "t-body" }, h("b", {}, `${x.start_date} 至 ${x.end_date}`), h("span", {}, x.reason)),
        b(x.status))))
      : A.empty("暂无请假记录");
    const leaveCard = card("我的请假", leaveBody, {
      tight: true,
      actions: A.can("leave") ? [h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("leave") }, "提交请假")] : [],
    });

    const noticeBody = A.visibleNotifications().slice(0, 3).map((n) => h("div", { class: "todo" },
      h("span", { class: "t-dot " + (n.category === "repair" ? "red" : n.category === "schedule" ? "blue" : "") }),
      h("div", { class: "t-body" }, h("b", {}, n.title), h("span", {}, n.body)),
      h("span", { class: "t-time" }, fmtDateTime(n.created_at))));
    const noticeCard = card("最新站内信", noticeBody, {
      tight: true,
      actions: [h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("notifications") }, "全部")],
    });

    return h("div", {}, hero, stats, h("div", { class: "mt-16" }, homeNoticeCard(A)),
      h("div", { class: "grid grid-2 mt-16", style: "grid-template-columns:1.2fr .8fr" }, todayCard, h("div", { class: "stack" }, leaveCard, noticeCard)));
  }


  /* ---------------- 房间资产台账 ---------------- */
  function assetRoomRows(A) {
    const st = A.store;
    if (Array.isArray(st.roomAssets) && st.roomAssets.length) {
      const rows = st.roomAssets.map((d) => {
        const asset = (st.assets || []).find((x) => x.id === d.asset_id) || {};
        return {
          ...asset,
          ...d,
          asset_id: d.asset_id,
          asset_name: d.asset_name || asset.name,
          asset_code: d.asset_code || asset.code,
          category: d.category || asset.category,
          spec: asset.spec,
          unit_price: d.unit_price ?? asset.unit_price,
          subtotal: d.subtotal ?? Number(d.qty || 0) * Number(asset.unit_price || 0),
          owner_name: d.owner_name || asset.owner_name,
          room_name: d.room_name,
        };
      });
      // 已导入但尚未分配房间的资产没有 room_assets 行，也必须出现在台账里，
      // 否则一旦库中已有房间分布，未分配资产就会被整批“隐藏”。
      const shown = new Set(rows.map((x) => x.asset_id));
      for (const asset of st.assets || []) {
        if (shown.has(asset.id)) continue;
        rows.push({
          ...asset,
          asset_id: asset.id,
          asset_name: asset.name,
          asset_code: asset.code,
          room_id: null,
          room_code: "",
          room_name: "",
          qty: Number(asset.quantity || 0),
          reserved_qty: 0,
          subtotal: Number(asset.quantity || 0) * Number(asset.unit_price || 0),
        });
      }
      return rows;
    }
    const rows = [];
    for (const asset of st.assets || []) {
      const dists = (asset.distributions || []).length
        ? asset.distributions
        : (asset.room_id ? [{ room_id: asset.room_id, room_name: asset.room_name, qty: asset.quantity }] : []);
      if (!dists.length) {
        rows.push({ ...asset, asset_id: asset.id, asset_name: asset.name, asset_code: asset.code, room_id: null, room_name: "未分配", qty: Number(asset.quantity || 0), subtotal: Number(asset.quantity || 0) * Number(asset.unit_price || 0) });
      } else {
        for (const d of dists) {
          rows.push({ ...asset, asset_id: asset.id, asset_name: asset.name, asset_code: asset.code,
            room_id: d.room_id, room_name: d.room_name || st.rooms.find((r) => r.id === d.room_id)?.name || "—",
            qty: Number(d.qty || 0), subtotal: Number(d.qty || 0) * Number(asset.unit_price || 0) });
        }
      }
    }
    return rows;
  }

  A.views.assets = function (A) {
    const st = A.store;
    A.ui.assets = A.ui.assets || { q: "", room: "", category: "" };
    const ui = A.ui.assets;
    if (!(ui.selected instanceof Set)) ui.selected = new Set();
    const selected = ui.selected;
    for (const id of [...selected]) {
      if (!(st.assets || []).some((a) => a.id === id)) selected.delete(id);
    }
    const allRows = assetRoomRows(A);
    const categories = [...new Set(allRows.map((x) => x.category).filter(Boolean))];
    const rooms = [...new Set(allRows.map((x) => x.room_id).filter(Boolean))].map((id) => ({
      id, label: (() => { const row = allRows.find((x) => x.room_id === id); return `${row?.room_code ? row.room_code + " " : ""}${row?.room_name || id}`; })(),
    }));
    let rows = allRows.filter((x) => {
      const q = ui.q.toLowerCase();
      if (q && !(`${x.asset_name} ${x.asset_code || ""} ${x.spec || ""} ${x.room_name || ""}`.toLowerCase().includes(q))) return false;
      if (ui.room && x.room_id !== ui.room) return false;
      if (ui.category && x.category !== ui.category) return false;
      return true;
    });
    const totals = {
      rooms: new Set(rows.map((x) => x.room_id).filter(Boolean)).size,
      sku: new Set(rows.map((x) => x.asset_id)).size,
      qty: rows.reduce((sum, x) => sum + Number(x.qty || 0), 0),
      value: rows.reduce((sum, x) => sum + Number(x.subtotal || 0), 0),
    };
    const rightActions = [
      h("button", { class: "btn btn-ghost", onclick: () => downloadCsv("房间资产导入模板.csv", ["品名", "类型", "单价", "数量", "单位", "资产编号", "房间编号"], []) }, "下载模板"),
      h("button", { class: "btn btn-ghost", onclick: () => exportAssets(A, rows) }, "导出"),
      A.canOperate("assets") ? h("button", { class: "btn btn-ghost", onclick: () => importAssetsModal(A) }, "批量导入") : null,
      A.canOperate("assets") ? h("button", { class: "btn btn-danger", disabled: selected.size === 0, onclick: () => batchDeleteAssets(A, [...selected]) }, selected.size ? `批量删除 (${selected.size})` : "批量删除") : null,
      A.canOperate("assets") ? h("button", { class: "btn btn-primary", onclick: () => assetForm(A) }, "新增资产") : null,
    ];
    const roomOptions = (st.rooms || []).filter((r) => r.is_active !== false && !r.deleted_at).map((r) => ({ value: r.id, label: `${r.code || ""} ${r.name}`.trim() }));
    const filteredIds = [...new Set(rows.map((x) => x.asset_id))];
    const allSelected = filteredIds.length > 0 && filteredIds.every((id) => selected.has(id));
    const toolbar = filterBar(A, [
      h("input", { class: "input search", placeholder: "搜索设备 / 资产编号 / 房间", value: ui.q, onchange: (e) => { ui.q = e.target.value.trim(); A.render(); } }),
      h("select", { class: "select", onchange: (e) => { ui.room = e.target.value; A.render(); } },
        selectOptions(rooms.map((r) => ({ value: r.id, label: r.label })), ui.room, "全部房间")),
      h("select", { class: "select", onchange: (e) => { ui.category = e.target.value; A.render(); } },
        selectOptions(categories.map((c) => ({ value: c, label: c })), ui.category, "全部类型")),
      h("label", { class: "small muted", style: "display:inline-flex;align-items:center;gap:6px" },
        h("input", { type: "checkbox", checked: allSelected, onchange: (e) => {
          if (e.target.checked) filteredIds.forEach((id) => selected.add(id));
          else filteredIds.forEach((id) => selected.delete(id));
          A.render();
        } }), "全选本页"),
      h("span", { class: "spacer" }), h("span", { class: "small muted" }, `共 ${rows.length} 条`),
    ]);
    return h("div", {},
      page("房间资产台账", "按房间列出设备名称与数量；每一行就是一个房间的一种设备，数量即该房间库存", rightActions),
      h("div", { class: "grid grid-4" },
        stat("房间数", totals.rooms, "⬡", "有设备的房间"),
        stat("设备种类", totals.sku, "▦", "当前筛选结果"),
        stat("设备总数", num(totals.qty), "Σ", "各房间数量合计"),
        stat("资产价值", money(totals.value), "¥", "按房间数量 × 单价"),
      ),
      h("div", { class: "card mt-16" }, toolbar,
        table([
          { title: "", render: (x) => h("input", { type: "checkbox", checked: selected.has(x.asset_id), onchange: (e) => {
            if (e.target.checked) selected.add(x.asset_id); else selected.delete(x.asset_id);
            A.render();
          } }), width: "36px" },
          { title: "房间", render: (x) => h("select", {
            class: "select",
            style: "min-width:150px",
            value: x.room_id || "",
            disabled: !A.canOperate("assets"),
            onchange: (e) => assignAssetRoom(A, x, e.target.value || null),
          }, selectOptions(roomOptions, x.room_id || "", "未分配")) },
          { title: "设备", render: (x) => h("div", {}, h("b", {}, x.asset_name), h("div", { class: "small muted" }, `${x.category || "未分类"} · ${x.spec || "—"}`)) },
          { title: "资产编号", render: (x) => h("span", { class: "mono small" }, x.asset_code || "—"), width: "120px" },
          { title: "数量", align: "right", render: (x) => h("span", { class: "mono strong" }, num(x.qty)), width: "80px" },
          { title: "单位", render: (x) => {
            const asset = st.assets.find((a) => a.id === x.asset_id);
            return h("input", {
              class: "input", style: "width:70px;height:30px;text-align:center", maxlength: "10",
              value: x.unit || "", placeholder: "—", disabled: !A.canOperate("assets"),
              onchange: (e) => asset && setAssetUnit(A, asset, e.target.value),
            });
          }, width: "86px" },
          { title: "单价", align: "right", render: (x) => money(x.unit_price), width: "100px" },
          { title: "金额", align: "right", render: (x) => h("span", { class: "mono" }, money(x.subtotal)), width: "110px" },
          { title: "责任人", render: (x) => x.owner_name || "—", width: "100px" },
          { title: "", render: (x) => { const asset = st.assets.find((a) => a.id === x.asset_id); return h("div", { class: "flex" },
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => assetDetail(A, asset || x) }, "详情"),
            A.canOperate("assets") && asset ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => editAsset(A, asset) }, "编辑") : null,
            A.canOperate("assets") && asset ? h("button", { class: "btn btn-sm btn-danger", onclick: () => deleteAsset(A, asset) }, "删除") : null); }, width: "180px" },
        ], rows, { empty: "该筛选条件下暂无房间设备" }),
        h("div", { class: "table-foot" }, h("span", {}, `显示 ${rows.length} 条 · 每行 = 一个房间的一种设备`), h("span", { class: "pager" }, h("button", { class: "on" }, "1")))));
  };

  async function setAssetUnit(A, asset, value) {
    const v = String(value || "").trim().slice(0, 10) || null;
    if ((asset.unit || null) === v) return;
    try {
      if (A.demo) {
        asset.unit = v;
        A.render();
        return toast(v ? `单位已设为「${v}」` : "已清空单位", "ok");
      }
      await A.invoke("asset-admin", { action: "update", asset_id: asset.id, asset: { unit: v } });
      asset.unit = v;
      A.render();
      toast(v ? `单位已设为「${v}」` : "已清空单位", "ok");
    } catch (e) { toast(A.humanError(e), "err"); }
  }

  function assignAssetRoom(A, row, toRoomId) {
    if (!A.canOperate("assets")) return toast("当前账号没有资产操作权限", "err");
    const asset = (A.store.assets || []).find((a) => a.id === row.asset_id);
    if (!asset) return toast("资产不存在或已删除", "err");
    const fromRoomId = row.room_id || null;
    const targetId = toRoomId || null;
    if (String(fromRoomId || "") === String(targetId || "")) return;
    const roomName = targetId ? (A.store.rooms.find((r) => r.id === targetId)?.name || "目标房间") : "未分配";
    try {
      if (A.demo) {
        const ra = A.store.roomAssets = A.store.roomAssets || [];
        if (fromRoomId) {
          const idx = ra.findIndex((d) => d.asset_id === asset.id && d.room_id === fromRoomId);
          if (idx < 0) return toast("该房间没有对应的资产分布，请刷新后重试", "err");
          const dist = ra[idx];
          if (Number(dist.reserved_qty || 0) > 0) return toast("该房间还有借出预占，请先处理借出再调整房间", "err");
          if (targetId) {
            const target = ra.find((d) => d.asset_id === asset.id && d.room_id === targetId);
            if (target) target.qty = Number(target.qty || 0) + Number(dist.qty || 0);
            else ra.push({ id: "ra-" + Date.now(), room_id: targetId, asset_id: asset.id, qty: Number(dist.qty || 0), reserved_qty: 0 });
          }
          ra.splice(idx, 1);
          if (asset.room_id === fromRoomId) asset.room_id = targetId;
        } else {
          if (ra.some((d) => d.asset_id === asset.id)) return toast("该资产已有房间分布，请从对应房间行移动", "err");
          if (targetId) ra.push({ id: "ra-" + Date.now(), room_id: targetId, asset_id: asset.id, qty: Number(asset.quantity || 0), reserved_qty: 0 });
          asset.room_id = targetId;
        }
        asset.distributions = ra.filter((d) => d.asset_id === asset.id);
        A.demoLog("分配房间", "资产", `${asset.name} → ${roomName}`);
        A.render();
        return toast(`已将「${asset.name}」分配到 ${roomName}`, "ok");
      }
      A.invoke("asset-admin", { action: "assign_room", asset_id: asset.id, from_room_id: fromRoomId, to_room_id: targetId })
        .then(async () => {
          await A.hydrate();
          A.render();
          toast(`已将「${asset.name}」分配到 ${roomName}`, "ok");
        })
        .catch((e) => toast(A.humanError(e), "err"));
    } catch (e) {
      toast(A.humanError(e), "err");
    }
  }

  function batchDeleteAssets(A, ids) {
    const unique = [...new Set(ids)].filter((id) => (A.store.assets || []).some((a) => a.id === id));
    if (!unique.length) return toast("请先勾选要删除的资产", "err");
    const names = unique.map((id) => A.store.assets.find((a) => a.id === id)?.name).filter(Boolean);
    confirm(A, `批量删除 ${unique.length} 项资产？`, `将删除：${names.slice(0, 5).join("、")}${names.length > 5 ? ` 等 ${names.length} 项` : ""}。删除会同时移除这些资产在所有房间的库存分布；仍有未归还或审批中借出时不能删除。`, async () => {
      try {
        if (A.demo) {
          A.store.assets = A.store.assets.filter((a) => !unique.includes(a.id));
          A.store.roomAssets = (A.store.roomAssets || []).filter((d) => !unique.includes(d.asset_id));
          A.ui.assets.selected = new Set();
          A.demoLog("批量删除", "资产", `${unique.length} 项`);
          A.render();
          return toast(`已批量删除 ${unique.length} 项资产`, "ok");
        }
        await A.invoke("asset-admin", { action: "delete_batch", asset_ids: unique });
        A.ui.assets.selected = new Set();
        await A.hydrate();
        A.render();
        toast(`已批量删除 ${unique.length} 项资产`, "ok");
      } catch (e) {
        toast(A.humanError(e), "err");
      }
    }, "确认删除");
  }

  function exportAssets(A, rows) {
    const header = ["房间编号", "房间", "设备名称", "资产编号", "类型", "规格", "数量", "单位", "单价", "金额", "责任人"];
    const data = rows.map((r) => [r.room_code || "", r.room_name || "未分配", r.asset_name || r.name || "", r.asset_code || r.code || "", r.category || "", r.spec || "", r.qty ?? "", r.unit || "", r.unit_price ?? "", r.subtotal ?? "", r.owner_name || ""]);
    downloadCsv(`房间资产台账_${fmtDate(new Date()).replace(/-/g, "")}.csv`, header, data);
    A.demoLog("导出", "资产", `房间资产 ${rows.length} 行`);
    A.store.exports.unshift({ id: "exp-" + Date.now(), actor_name: A.profile.full_name, module: "资产", row_count: rows.length, file_name: "房间资产台账.csv", created_at: new Date().toISOString() });
    toast("已导出房间资产 CSV", "ok");
  }

  function assetDetail(A, r) {
    const st = A.store;
    const dists = (st.roomAssets || []).filter((d) => d.asset_id === r.id).length
      ? (st.roomAssets || []).filter((d) => d.asset_id === r.id)
      : (r.room_id ? [{ room_id: r.room_id, room_name: r.room_name, qty: r.quantity }] : []);
    openDetail(A, `${r.name} · 资产详情`,
      h("div", { class: "stack" },
        detailGrid([
          ["资产编号", r.code], ["类型", r.category], ["规格", r.spec],
          ["单位", r.unit || "—"], ["单价", money(r.unit_price)], ["台账总量", num(r.quantity)], ["总价", money(r.total_price)],
          ["房间库存合计", num(dists.reduce((sum, d) => sum + Number(d.qty || 0), 0))],
          ["责任人", r.owner_name || "—"], ["购置日期", r.purchase_date || "—"],
          ["保质期", r.expiry_date || "—"], ["低库存预警", r.low_stock ? "是" : "否"],
          ["状态", r.status === "scrapped" ? "已报废" : r.status === "lost" ? "已丢失" : "在用"], ["备注", r.note || "—"],
        ]),
        h("div", { class: "card-head", style: "padding:0 0 10px;border:0" }, h("h3", {}, "各房间库存")),
        table([
          { title: "房间", render: (d) => st.rooms.find((x) => x.id === d.room_id)?.name || d.room_name || "—" },
          { title: "数量", align: "right", render: (d) => num(d.qty) },
          { title: "占比", align: "right", render: (d) => `${Math.round((Number(d.qty || 0) / Math.max(1, Number(r.quantity || 0))) * 100)}%` },
        ], dists, { empty: "暂无房间分布" }),
        A.alert("借出会预占该房间数量；审批通过后扣减对应房间 qty，整借整还不支持部分归还。", "info")),
      [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭"),
       A.canOperate("assets") ? h("button", { class: "btn btn-primary", onclick: () => { A.closeModal(); editAsset(A, r); } }, "编辑资产") : null,
       A.canOperate("assets") ? h("button", { class: "btn btn-danger", onclick: () => { A.closeModal(); deleteAsset(A, r); } }, "删除资产") : null]);
  }

  function assetForm(A, presetRoomId) {
    const name = h("input", { class: "input", placeholder: "如 成人护理模型" });
    const code = h("input", { class: "input", placeholder: "可空，如 ZC-2026-0013" });
    const category = h("input", { class: "input", placeholder: "如 教学模型" });
    const spec = h("input", { class: "input", placeholder: "规格型号，可选" });
    const price = h("input", { class: "input", type: "number", min: "0", step: "0.01", value: "0" });
    const qty = h("input", { class: "input", type: "number", min: "0", step: "1", value: "1" });
    const unit = h("input", { class: "input", maxlength: "10", placeholder: "如 个 / 台 / 套 / 把" });
    const room = h("select", { class: "select" }, selectOptions(A.store.rooms.map((r) => ({ value: r.id, label: `${r.code} ${r.name}` })), presetRoomId || "", "暂不分配房间"));
    const purchase = h("input", { class: "input", type: "date" });
    const expiry = h("input", { class: "input", type: "date" });
    const threshold = h("input", { class: "input", type: "number", min: "0", step: "1", value: "0" });
    const note = h("input", { class: "input", placeholder: "备注，可选" });
    A.modal({
      title: "新增资产", width: "720px",
      body: h("div", { class: "stack" },
        A.alert("数量就是该房间的设备数量；选择房间后直接形成房间库存，不再区分“已分布 / 可用”。编号留空表示无编号。", "info"),
        h("div", { class: "grid grid-2" }, field("品名", name), field("资产编号", code)),
        h("div", { class: "grid grid-2" }, field("类型", category), field("规格型号", spec)),
        h("div", { class: "grid grid-3" }, field("单价（元）", price), field("该房间数量", qty), field("计量单位", unit)),
        h("div", { class: "grid grid-2" }, field("所在房间", room), field("低库存阈值", threshold)),
        h("div", { class: "grid grid-2" }, field("购置日期", purchase), field("保质期 / 保修到期", expiry)),
        field("备注", note)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const payload = {
            name: name.value.trim(), code: code.value.trim() || null,
            category: category.value.trim() || null, spec: spec.value.trim() || null,
            unit: unit.value.trim() || null,
            unit_price: Number(price.value || 0), quantity: Number(qty.value || 0),
            room_id: room.value || null, purchase_date: purchase.value || null,
            expiry_date: expiry.value || null, low_stock_threshold: Number(threshold.value || 0),
            note: note.value.trim() || null,
          };
          if (!payload.name) return toast("品名必填", "err");
          if (!Number.isFinite(payload.unit_price) || payload.unit_price < 0) return toast("单价必须是非负数字", "err");
          if (!Number.isInteger(payload.quantity) || payload.quantity < 0) return toast("数量必须是非负整数", "err");
          try {
            if (A.demo) {
              const r = A.store.rooms.find((x) => x.id === payload.room_id);
              A.store.assets.unshift({ id: "asset-" + Date.now(), ...payload, total_price: payload.unit_price * payload.quantity, distributed_qty: payload.room_id ? payload.quantity : 0, undistributed_qty: payload.room_id ? 0 : payload.quantity, room_name: r?.name || null, low_stock: false });
              if (r) { r.total_qty = (r.total_qty || 0) + payload.quantity; r.total_value = (r.total_value || 0) + payload.unit_price * payload.quantity; }
              A.demoLog("新增", "资产", `${payload.name} × ${payload.quantity}`);
              A.closeModal(); A.render(); return toast("资产已新增", "ok");
            }
            await A.invoke("asset-admin", { action: "create", asset: payload });
            await A.hydrate();
            A.closeModal(); A.render();
            toast("资产已新增并进入台账", "ok");
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "保存资产")],
    });
  }


  function editAsset(A, r) {
    const name = h("input", { class: "input", value: r.name || "", placeholder: "如 成人护理模型" });
    const code = h("input", { class: "input", value: r.code || "", placeholder: "可空，如 ZC-2026-0013" });
    const category = h("input", { class: "input", value: r.category || "", placeholder: "如 教学模型" });
    const spec = h("input", { class: "input", value: r.spec || "", placeholder: "规格型号，可选" });
    const price = h("input", { class: "input", type: "number", min: "0", step: "0.01", value: String(r.unit_price ?? 0) });
    const qty = h("input", { class: "input", type: "number", min: "0", step: "1", value: String(r.quantity ?? 0) });
    const unit = h("input", { class: "input", maxlength: "10", value: r.unit || "", placeholder: "如 个 / 台 / 套 / 把" });
    const room = h("select", { class: "select" }, selectOptions(A.store.rooms.map((x) => ({ value: x.id, label: `${x.code} ${x.name}` })), r.room_id || "", "暂不指定主要房间"));
    const owner = h("select", { class: "select" }, selectOptions((A.store.users || []).filter((u) => u.is_active !== false).map((u) => ({ value: u.id, label: `${u.full_name}（${u.login_no}）` })), r.owner_id || "", "暂不指定责任人"));
    const status = h("select", { class: "select" }, selectOptions([
      { value: "active", label: "在用" }, { value: "scrapped", label: "已报废" }, { value: "lost", label: "已丢失" },
    ], r.status || "active"));
    const purchase = h("input", { class: "input", type: "date", value: r.purchase_date || "" });
    const expiry = h("input", { class: "input", type: "date", value: r.expiry_date || "" });
    const threshold = h("input", { class: "input", type: "number", min: "0", step: "1", value: String(r.low_stock_threshold ?? 0) });
    const note = h("textarea", { class: "textarea", rows: "3", placeholder: "备注，可选" }, r.note || "");
    A.modal({
      title: `编辑资产 · ${r.name}`,
      width: "760px",
      body: h("div", { class: "stack" },
        A.alert(`单房间资产保存后，房间库存会同步为这里填写的数量；多房间资产请用“房间调拨”调整分布。当前台账总量 ${num(r.quantity ?? 0)} ${r.unit || "件"}。`, "info"),
        h("div", { class: "grid grid-2" }, field("品名", name), field("资产编号", code)),
        h("div", { class: "grid grid-2" }, field("类型", category), field("规格型号", spec)),
        h("div", { class: "grid grid-3" }, field("单价（元）", price), field("该房间数量", qty), field("计量单位", unit)),
        h("div", { class: "grid grid-3" }, field("所在房间", room), field("责任人", owner), field("低库存阈值", threshold)),
        h("div", { class: "grid grid-3" }, field("状态", status), field("购置日期", purchase), field("保质期 / 保修到期", expiry)),
        field("备注", note)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const payload = {
            name: name.value.trim(), code: code.value.trim() || null,
            category: category.value.trim() || null, spec: spec.value.trim() || null,
            unit: unit.value.trim() || null,
            unit_price: Number(price.value || 0), quantity: Number(qty.value || 0),
            room_id: room.value || null, owner_id: owner.value || null,
            purchase_date: purchase.value || null, expiry_date: expiry.value || null,
            low_stock_threshold: Number(threshold.value || 0),
            status: status.value, note: note.value.trim() || null,
          };
          if (!payload.name) return toast("品名必填", "err");
          if (!Number.isFinite(payload.unit_price) || payload.unit_price < 0) return toast("单价必须是非负数字", "err");
          if (!Number.isInteger(payload.quantity) || payload.quantity < 0) return toast("数量必须是非负整数", "err");

          try {
            if (A.demo) {
              const target = A.store.assets.find((x) => x.id === r.id);
              const roomRow = A.store.rooms.find((x) => x.id === payload.room_id);
              const ownerRow = A.store.users.find((x) => x.id === payload.owner_id);
              if (target) Object.assign(target, payload, {
                total_price: payload.unit_price * payload.quantity,
                room_name: roomRow?.name || null, owner_name: ownerRow?.full_name || null,
                undistributed_qty: payload.quantity - Number(target.distributed_qty || 0),
                low_stock: payload.quantity <= payload.low_stock_threshold,
              });
              A.demoLog("修改", "资产", `${payload.name} · 数量 ${payload.quantity}`);
              A.closeModal(); A.render(); return toast("资产信息已修改", "ok");
            }
            await A.invoke("asset-admin", { action: "update", asset_id: r.id, asset: payload });
            await A.hydrate();
            A.closeModal(); A.render();
            toast("资产信息已修改并保存", "ok");
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "保存修改")],
    });
  }

  function deleteAsset(A, r) {
    confirm(A, `删除资产「${r.name}」？`, "删除后会从台账和房间分布中移除，操作会留痕。已归还/已驳回的借出历史会自动清理；仍有未归还或审批中的借出时不能删除。", async () => {
      try {
        if (A.demo) {
          A.store.assets = A.store.assets.filter((x) => x.id !== r.id);
          A.demoLog("删除", "资产", r.name);
          A.render(); return toast("资产已删除", "ok");
        }
        await A.invoke("asset-admin", { action: "delete", asset_id: r.id });
        await A.hydrate();
        A.render(); toast("资产已删除", "ok");
      } catch (e) { toast(A.humanError(e), "err"); }
    }, "确认删除");
  }

  function importAssetsModal(A) {
    A.modal({
      title: "导入资产台账",
      width: "760px",
      body: h("div", { class: "stack" },
        A.alert("支持 CSV、Excel .xlsx 和 Excel .xls。房间编号可在文件里填写，也可以先留空，在下方预览表中直接选择；导入后还能在资产台账里改房间。", "info"),
        h("div", { class: "flex" },
          h("button", { class: "btn btn-ghost", onclick: () => downloadAssetTemplate(A) }, "下载 Excel 模板"),
          h("label", { class: "btn btn-ghost" }, "选择文件", h("input", { type: "file", accept: ".csv,.xlsx,.xls,text/csv", class: "hidden", onchange: async (e) => readAssetFile(A, e.target.files[0]) }))),
        h("label", { class: "flex small", style: "gap:8px;align-items:center;cursor:pointer;padding:2px 0" },
          h("input", { type: "checkbox", id: "asset-update-existing" }), h("span", {}, "更新导入：资产编号已存在时更新名称、类型、价格、数量、房间等信息，不重复新增")),
        h("textarea", { class: "textarea", id: "asset-import-text", placeholder: "也可直接粘贴 CSV 内容：\n品名,类型,单价,数量,资产编号,房间编号\n医用纱布,低值耗材,18,50,HC-2026-0010,C101" }),
        h("div", { id: "asset-import-preview" }, h("span", { class: "small muted" }, "选择文件或粘贴后，点击“解析预览”。")),
      ),
      footer: [
        h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-ghost", onclick: () => previewAssetCsv(A) }, "解析预览"),
        h("button", { class: "btn btn-primary", onclick: () => commitAssetImport(A) }, "开始导入"),
      ],
    });
  }
  let pendingAssetRows = [];
  function previewAssetCsv(A) {
    pendingAssetRows = [];
    const ta = document.getElementById("asset-import-text");
    const text = (ta && ta.value.trim()) || "";
    if (!text) return toast("请先选择文件或粘贴 CSV 内容", "err");
    const rows = parseCsv(text);
    if (rows.length < 2) return toast("文件至少需要表头 + 1 行数据", "err");
    const header = rows[0].map((s) => String(s).trim());
    // 同一字段可能有多个别名，按优先级取第一个存在的列；不能简单 findIndex，
    // 否则模板里靠前的“存放位置”空列会把后面的“房间编号”顶掉。
    const col = (...names) => {
      for (const name of names) {
        const i = header.findIndex((x) => x.toLowerCase() === name.toLowerCase());
        if (i >= 0) return i;
      }
      return -1;
    };
    const map = {
      name: col("品名", "名称", "name"), category: col("类型", "category"), price: col("单价", "unit_price"),
      qty: col("数量", "quantity"), unit: col("单位", "计量单位", "unit"), code: col("资产编号", "编号", "code"),
      room: col("房间编号", "房间", "房间名称", "存放位置", "room_code"),
      owner: col("责任人", "owner"), purchase: col("购置日期", "purchase_date"), expiry: col("保质期", "expiry_date"),
      threshold: col("低库存预警", "低库存阈值", "low_stock_threshold"),
    };
    const rooms = A.store.rooms || [];
    const errors = [];
    const parsed = [];
    rows.slice(1).forEach((r, i) => {
      const name = r[map.name] || "";
      const qty = Number(r[map.qty]);
      const price = Number(r[map.price]);
      const roomText = String(r[map.room] || "").trim();
      const matchedRoom = roomText
        ? rooms.find((x) => x.code === roomText || x.name === roomText || `${x.code || ""} ${x.name || ""}`.trim() === roomText)
        : null;
      if (!name) errors.push([i + 2, "品名不能为空", r.join(",")]);
      else if (!Number.isFinite(qty) || qty <= 0) errors.push([i + 2, "数量必须为正数", r.join(",")]);
      else if (!Number.isFinite(price) || price < 0) errors.push([i + 2, "单价必须为非负数", r.join(",")]);
      else if (roomText && !matchedRoom) errors.push([i + 2, `房间「${roomText}」不存在，请检查房间编号`, r.join(",")]);
      else parsed.push({
        name, category: r[map.category] || "未分类", unit_price: price, quantity: qty,
        unit: map.unit >= 0 ? String(r[map.unit] || "").trim().slice(0, 10) : "",
        code: r[map.code] || "", room_code: matchedRoom?.code || "", room_id: matchedRoom?.id || null,
        owner_name: r[map.owner] || "",
        purchase_date: r[map.purchase] || null, expiry_date: r[map.expiry] || null,
        low_stock_threshold: Number(r[map.threshold] || 0) || 0,
      });
    });
    pendingAssetRows = parsed;
    const box = document.getElementById("asset-import-preview");
    const children = [
      h("div", { class: "grid grid-3" },
        h("div", { class: "card stat" }, h("div", { class: "st-ico" }, "✓"), h("div", {}, h("h4", {}, "可导入"), h("b", {}, parsed.length))),
        h("div", { class: "card stat" }, h("div", { class: "st-ico" }, "!"), h("div", {}, h("h4", {}, "错误行"), h("b", {}, errors.length))),
        h("div", { class: "card stat" }, h("div", { class: "st-ico" }, "Σ"), h("div", {}, h("h4", {}, "合计金额"), h("b", {}, money(parsed.reduce((s, x) => s + x.unit_price * x.quantity, 0)))))),
      h("div", { style: "max-height:320px;overflow:auto" }, table([
        { title: "行", render: (x, i) => i + 2, width: "48px" }, { title: "品名", key: "name" },
        { title: "数量", align: "right", render: (x) => num(x.quantity), width: "72px" },
        { title: "单位", render: (x) => x.unit || "—", width: "64px" },
        { title: "单价", align: "right", render: (x) => money(x.unit_price), width: "88px" },
        { title: "房间", render: (x) => h("select", { class: "select", style: "min-width:150px", onchange: (e) => {
          x.room_id = e.target.value || null;
          x.room_code = (A.store.rooms || []).find((r) => r.id === x.room_id)?.code || "";
        } }, selectOptions(rooms.filter((r) => r.is_active !== false && !r.deleted_at).map((r) => ({ value: r.id, label: `${r.code || ""} ${r.name}`.trim() })), x.room_id || "", "未分配")) },
      ], parsed, { empty: "没有可导入行" })),
    ];
    if (errors.length) children.push(h("div", { class: "flex mt-8" },
      h("span", { class: "badge danger" }, `${errors.length} 行错误`),
      h("button", { class: "btn btn-sm btn-ghost", onclick: () => downloadCsv("资产导入错误行.csv", ["行号", "错误原因", "原始内容"], errors) }, "下载错误行")));
    box.replaceChildren(...children);
  }
  function commitAssetImport(A) {
    if (!pendingAssetRows.length) return toast("请先解析预览，确认无错误行", "err");
    const updateExisting = !!document.getElementById("asset-update-existing")?.checked;
    if (A.demo) {
      let added = 0, updated = 0;
      pendingAssetRows.forEach((r, i) => {
        const room = r.room_id
          ? A.store.rooms.find((x) => x.id === r.room_id)
          : (r.room_code ? A.store.rooms.find((x) => x.code === r.room_code) : null);
        const existing = updateExisting && r.code ? A.store.assets.find((x) => x.code === r.code) : null;
        if (existing) {
          Object.assign(existing, {
            name: r.name, category: r.category, spec: "", unit: r.unit || null, unit_price: r.unit_price,
            quantity: r.quantity, total_price: r.unit_price * r.quantity,
            owner_name: r.owner_name, purchase_date: r.purchase_date, expiry_date: r.expiry_date,
            low_stock_threshold: Number(r.low_stock_threshold || 0) || 0,
          });
          if (room) {
            existing.room_id = room.id; existing.room_name = room.name;
            const ra = A.store.roomAssets = A.store.roomAssets || [];
            const dist = ra.find((d) => d.asset_id === existing.id && d.room_id === room.id);
            if (dist) dist.qty = r.quantity;
            else ra.push({ id: "ra-" + Date.now() + i, room_id: room.id, asset_id: existing.id, qty: r.quantity, reserved_qty: 0 });
            existing.distributed_qty = r.quantity; existing.undistributed_qty = 0;
          }
          updated++;
        } else {
          const asset = {
            id: "imp-" + Date.now() + i, code: r.code || `IMP-${Date.now()}`, name: r.name, category: r.category,
            spec: "", unit: r.unit || null, unit_price: r.unit_price, quantity: r.quantity, total_price: r.unit_price * r.quantity,
            distributed_qty: room ? r.quantity : 0, undistributed_qty: room ? 0 : r.quantity,
            room_id: room?.id || null, room_name: room?.name || null,
            owner_name: r.owner_name, purchase_date: r.purchase_date, expiry_date: r.expiry_date,
            low_stock_threshold: Number(r.low_stock_threshold || 0) || 0, low_stock: false,
          };
          A.store.assets.push(asset);
          if (room) {
            room.total_qty = (room.total_qty || 0) + r.quantity;
            room.total_value = (room.total_value || 0) + r.unit_price * r.quantity;
            (A.store.roomAssets = A.store.roomAssets || []).push({ id: "ra-" + Date.now() + i, room_id: room.id, asset_id: asset.id, qty: r.quantity, reserved_qty: 0 });
          }
          added++;
        }
      });
      A.demoLog("导入", "资产", `新增 ${added}，更新 ${updated}`);
      A.closeModal();
      toast(updateExisting ? `导入完成：新增 ${added} 行，更新 ${updated} 行` : `已导入 ${added} 行，生成导入报告`, "ok");
      pendingAssetRows = [];
      A.render();
    } else {
      A.invoke("import-assets", { rows: pendingAssetRows, update_existing: updateExisting }).then((res) => {
        const d = res?.data || {};
        const added = Number(d.success || 0), changed = Number(d.updated || 0);
        A.closeModal(); A.hydrate().then(() => A.render());
        toast(updateExisting ? `导入完成：新增 ${added} 行，更新 ${changed} 行${d.failed ? `，失败 ${d.failed} 行` : ""}` : `导入完成：新增 ${added} 行${d.failed ? `，失败 ${d.failed} 行` : ""}`, d.failed ? "warn" : "ok");
      }).catch((e) => toast(A.humanError(e), "err"));
    }
  }

  function downloadAssetTemplate(A) {
    const headers = ["品名", "类型", "单价", "数量", "单位", "资产编号", "房间编号", "责任人", "购置日期", "保质期", "低库存阈值"];
    const widths = [24, 16, 10, 10, 8, 20, 16, 14, 14, 14, 14].map((wch) => ({ wch }));
    import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm").then((mod) => {
      const XLSX = mod.default || mod;
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([headers]);
      ws["!cols"] = widths;
      XLSX.utils.book_append_sheet(wb, ws, "资产台账");
      XLSX.writeFile(wb, "资产台账导入模板.xlsx", { compression: true });
      toast("已下载资产台账 Excel 模板", "ok");
    }).catch(() => {
      downloadCsv("资产台账模板.csv", headers, []);
      toast("Excel 组件加载失败，已下载 CSV 模板", "warn");
    });
  }

  async function readAssetFile(A, file) {
    if (!file) return;
    const ta = document.getElementById("asset-import-text");
    try {
      if (/\.(xlsx|xls)$/i.test(file.name)) {
        const mod = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm");
        const XLSX = mod.default || mod;
        const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const csv = XLSX.utils.sheet_to_csv(sheet);
        if (ta) ta.value = csv;
        previewAssetCsv(A);
        toast(`已读取 ${file.name}`, "ok");
      } else if (/\.csv$/i.test(file.name)) {
        const reader = new FileReader();
        reader.onload = () => {
          if (ta) ta.value = String(reader.result || "");
          previewAssetCsv(A);
        };
        reader.readAsText(file, "utf-8");
      } else {
        toast("请选择 CSV、.xlsx 或 .xls 文件", "err");
      }
    } catch (e) {
      toast("文件解析失败，请确认是 Excel 或 CSV 表格", "err");
    }
  }

  /* ---------------- 房间 ---------------- */
  A.views.rooms = function (A) {
    const st = A.store;
    const roomOwner = (r) => r.owner_name || (A.store.users || []).find((u) => u.id === r.owner_id)?.full_name || "未指定";
    const totalQty = st.rooms.reduce((s, x) => s + Number(x.total_qty || 0), 0);
    const totalVal = st.rooms.reduce((s, x) => s + Number(x.total_value || 0), 0);
    const actions = [
      A.canOperate("rooms") ? h("button", { class: "btn btn-ghost", onclick: () => roomForm(A) }, "新增房间") : null,
      A.canOperate("rooms") ? h("button", { class: "btn btn-ghost", onclick: () => transferForm(A) }, "房间调拨") : null,
      h("button", { class: "btn btn-ghost", onclick: () => exportRooms(A) }, "导出汇总"),
    ];
    return h("div", {},
      page("房间视图", "房间主数据 + 屋内全部物件清单与合计；资产调拨需审批留痕", actions),
      h("div", { class: "grid grid-4" },
        stat("房间总数", st.rooms.length, "⬡", "含实训室 / 机房 / 仓库"),
        stat("屋内资产", num(totalQty), "Σ", "按房间分布量汇总"),
        stat("资产价值", money(totalVal), "¥", "按房间合计"),
        stat("待处理调拨", (st.transfers || []).filter((x) => x.status === "pending").length, "⇄", "审批后自动归属", "warn")),
      h("div", { class: "room-grid mt-16" },
        st.rooms.map((r) => h("div", { class: "room-card", onclick: () => roomDetail(A, r) },
          h("div", { class: "rc-top" },
            h("div", { style: "flex:1" }, h("div", { class: "rc-code" }, r.code), h("h4", { style: "margin-top:6px" }, r.name),
              h("div", { class: "rc-meta" }, `${r.building || ""} ${r.floor || ""} · ${r.room_type || "未分类"} · 责任人 ${roomOwner(r)}`)),
            h("span", { class: "badge brand" }, `${r.asset_kinds || 0} 类`)),
          h("div", { class: "rc-nums" },
            h("div", {}, h("b", {}, num(r.total_qty)), h("span", {}, "总数量")),
            h("div", {}, h("b", {}, money(r.total_value)), h("span", {}, "总价值")),
            h("div", {}, h("b", {}, num(r.reserved_qty || 0)), h("span", {}, "借出预占")))))),
      h("div", { class: "mt-16" }, A.alert("房间内不细分存放位置；责任人以物品责任人为准。删除或合并房间时，有资产必须先指定归入房间。", "info")));
  };

  function roomDetail(A, r) {
    const st = A.store;
    const rows = (st.roomAssets || []).filter((d) => d.room_id === r.id).map((d) => {
      const asset = st.assets.find((x) => x.id === d.asset_id) || {};
      return { ...asset, ...d, name: d.asset_name || asset.name, code: d.asset_code || asset.code, qty_here: Number(d.qty || 0), unit_price: d.unit_price ?? asset.unit_price, owner_name: d.owner_name || asset.owner_name };
    });
    if (!rows.length) {
      for (const x of st.assets.filter((x) => x.room_id === r.id || (x.distributions || []).some((d) => d.room_id === r.id))) {
        rows.push({ ...x, qty_here: (x.distributions || []).find((d) => d.room_id === r.id)?.qty ?? (x.room_id === r.id ? x.quantity : 0) });
      }
    }
    openDetail(A, `${r.code} · ${r.name}`,
      h("div", { class: "stack" },
        detailGrid([
          ["房间编号", r.code], ["房间名称", r.name], ["楼栋 / 楼层", `${r.building || "—"} / ${r.floor || "—"}`],
          ["类型", r.room_type], ["责任人", r.owner_name || (A.store.users || []).find((u) => u.id === r.owner_id)?.full_name || "未指定"], ["资产合计", `${num(r.total_qty)} 件 · ${money(r.total_value)}`],
        ]),
        h("div", { class: "flex-between" }, h("h3", { style: "margin:0;font-size:15px" }, "屋内物件清单"), h("button", { class: "btn btn-sm btn-ghost", onclick: () => roomExport(A, r, rows) }, "导出本房间")),
        table([
          { title: "品名", render: (x) => h("div", {}, h("b", {}, x.name), h("div", { class: "small muted" }, x.code || "—")) },
          { title: "数量", align: "right", render: (x) => num(x.qty_here) },
          { title: "单价", align: "right", render: (x) => money(x.unit_price) },
          { title: "小计", align: "right", render: (x) => money((x.qty_here || 0) * (x.unit_price || 0)) },
          { title: "责任人", render: (x) => x.owner_name || "—" },
          { title: "", render: (x) => h("button", { class: "btn btn-sm btn-ghost", onclick: () => assetDetail(A, x) }, "详情"), width: "62px" },
        ], rows, { empty: "该房间暂无资产" }),
        h("div", { class: "flex", style: "justify-content:flex-end;font-weight:600" }, `合计：${num(rows.reduce((s, x) => s + Number(x.qty_here || 0), 0))} 件 · ${money(rows.reduce((s, x) => s + Number(x.qty_here || 0) * Number(x.unit_price || 0), 0))}`)),
      [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭"),
       A.canOperate("rooms") ? h("button", { class: "btn btn-primary", onclick: () => { A.closeModal(); assetForm(A, r.id); } }, "新增资产") : null,
       A.canOperate("rooms") ? h("button", { class: "btn btn-ghost", onclick: () => { A.closeModal(); roomForm(A, r); } }, "编辑房间") : null,
       A.canOperate("rooms") ? h("button", { class: "btn btn-danger", onclick: () => { A.closeModal(); deleteRoom(A, r); } }, "删除房间") : null]);
  }

  function deleteRoom(A, r) {
    confirm(A, `删除房间「${r.code} ${r.name}」？`, "房间内仍有资产时不能删除；请先删除或调拨屋内资产。", async () => {
      try {
        if (A.demo) {
          A.store.rooms = A.store.rooms.filter((x) => x.id !== r.id);
          A.demoLog("删除", "房间", `${r.code} ${r.name}`);
          A.render(); return toast("房间已删除", "ok");
        }
        await A.invoke("room-admin", { action: "delete", from_room_id: r.id });
        await A.hydrate();
        A.render(); toast("房间已删除", "ok");
      } catch (e) { toast(A.humanError(e), "err"); }
    }, "确认删除");
  }

  function roomExport(A, r, rows) {
    downloadCsv(`${r.code}_房间资产.csv`, ["品名", "资产编号", "房间数量", "单价", "小计", "责任人"],
      rows.map((x) => [x.name, x.code || "", x.qty_here, x.unit_price, (x.qty_here || 0) * (x.unit_price || 0), x.owner_name || ""]));
    A.demoLog("导出", "房间", `${r.code} 汇总+明细`);
    toast("已导出房间汇总与明细", "ok");
  }

  function exportRooms(A) {
    downloadCsv("房间资产汇总.csv", ["房间编号", "房间名称", "楼栋", "楼层", "类型", "责任人", "物品种类", "总数量", "总价值"],
      A.store.rooms.map((r) => [r.code, r.name, r.building, r.floor, r.room_type, r.owner_name || (A.store.users || []).find((u) => u.id === r.owner_id)?.full_name || "", r.asset_kinds || 0, r.total_qty, r.total_value]));
    A.demoLog("导出", "房间", `房间 ${A.store.rooms.length} 间`);
    toast("已导出房间汇总（生产含汇总页 + 明细页）", "ok");
  }

  function roomForm(A, existing) {
    const code = h("input", { class: "input", value: existing?.code || "", placeholder: "如 A103" });
    const name = h("input", { class: "input", value: existing?.name || "", placeholder: "房间名称" });
    const building = h("input", { class: "input", value: existing?.building || "", placeholder: "如 A栋" });
    const floor = h("input", { class: "input", value: existing?.floor || "", placeholder: "如 1F" });
    const type = h("select", { class: "select" }, selectOptions(["实训室", "教室", "机房", "仓库", "办公室"], existing?.room_type || "实训室"));
    const owner = h("select", { class: "select" }, selectOptions(
      (A.store.users || []).filter((u) => u.is_active !== false && u.role !== "student").map((u) => ({ value: u.id, label: `${u.full_name}（${u.login_no}）` })),
      existing?.owner_id || "", "暂不指定责任人"));
    const note = h("input", { class: "input", value: existing?.note || "", placeholder: "备注，可选" });
    A.modal({
      title: existing ? "编辑房间" : "新增房间", width: "620px",
      body: h("div", { class: "stack" },
        h("div", { class: "grid grid-2" }, field("房间编号", code), field("房间名称", name)),
        h("div", { class: "grid grid-3" }, field("楼栋", building), field("楼层", floor), field("房间类型", type)),
        field("房间责任人（可空）", owner),
        field("备注", note),
        A.alert("编号在在用房间中唯一；房间内已有资产时不能删除房间。", "info")),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const payload = { code: code.value.trim(), name: name.value.trim(), building: building.value.trim() || null, floor: floor.value.trim() || null, room_type: type.value, owner_id: owner.value || null, note: note.value.trim() || null };
          const ownerName = owner.value ? (A.store.users || []).find((u) => u.id === owner.value)?.full_name || null : null;
          if (!payload.code || !payload.name) return toast("编号与名称必填", "err");
          try {
            if (A.demo) {
              if (existing) Object.assign(existing, payload, { owner_name: ownerName });
              else A.store.rooms.push({ id: "room-" + Date.now(), ...payload, owner_name: ownerName, total_qty: 0, total_value: 0, asset_kinds: 0 });
              A.demoLog(existing ? "修改" : "新增", "房间", `${payload.code} ${payload.name}`);
              A.closeModal(); A.render(); return toast(existing ? "房间已更新" : "房间已新增", "ok");
            }
            await A.invoke("room-admin", { action: existing ? "update" : "create", room_id: existing?.id, room: payload });
            await A.hydrate();
            A.closeModal(); A.render();
            toast(existing ? "房间已更新" : "房间已新增", "ok");
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, existing ? "保存修改" : "保存房间")],
    });
  }

  function transferForm(A) {
    const from = h("select", { class: "select" }, selectOptions(A.store.rooms.map((r) => ({ value: r.id, label: `${r.code} ${r.name}` })), "", "调出房间"));
    const to = h("select", { class: "select" }, selectOptions(A.store.rooms.map((r) => ({ value: r.id, label: `${r.code} ${r.name}` })), "", "调入房间"));
    const asset = h("select", { class: "select" }, selectOptions(A.store.assets.map((x) => ({ value: x.id, label: `${x.name}（${x.code || "无编号"}）` })), "", "选择资产"));
    const qty = h("input", { class: "input", type: "number", min: 1, value: 1 });
    A.modal({
      title: "房间调拨申请",
      body: h("div", { class: "stack" }, A.alert("调拨需管理员审批，审批通过后自动更新 room_assets 分布并留痕。", "info"),
        field("调出房间", from), field("调入房间", to), field("资产", asset), field("数量", qty)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: () => {
          if (!from.value || !to.value || !asset.value) return toast("请选择调出、调入房间与资产", "err");
          const a = A.store.assets.find((x) => x.id === asset.value);
          A.store.transfers = A.store.transfers || [];
          A.store.transfers.push({ id: "tr-" + Date.now(), asset_name: a.name, from_room: from.options[from.selectedIndex].text, to_room: to.options[to.selectedIndex].text, qty: Number(qty.value), status: "pending" });
          A.demoLog("提交", "房间调拨", `${a.name} × ${qty.value}`);
          A.closeModal(); A.render(); toast("调拨申请已提交，等待审批", "ok");
        } }, "提交申请")],
    });
  }

  /* ---------------- 借出 ---------------- */
  A.views.loans = function (A) {
    const st = A.store;
    A.ui.loans = A.ui.loans || { status: "" };
    const status = A.ui.loans.status;
    const rows = st.loans.filter((x) => !status || x.status === status);
    const actions = [A.canOperate("loans") ? h("button", { class: "btn btn-ghost", onclick: () => loanForm(A) }, "发起借出") : null,
      h("button", { class: "btn btn-ghost", onclick: () => exportLoans(A, rows) }, "导出")];
    return h("div", {},
      page("借出与归还", "提交预占 → 房间责任人审批 → 整借整还；管理员可直接操作全部借出单", actions),
      h("div", { class: "grid grid-4" },
        stat("待审批", st.loans.filter((x) => x.status === "pending").length, "✓", "房间责任人审批，管理员可直接处理", "warn"),
        stat("借用中", st.loans.filter((x) => x.status === "approved").length, "⇄", "已扣减房间分布"),
        stat("归还审批中", st.loans.filter((x) => x.status === "return_pending").length, "↩", "等待指定审批人处理", "warn"),
        stat("已逾期", st.loans.filter((x) => x.status === "overdue").length, "!", "提醒归还，不设罚则", "danger")),
      h("div", { class: "card mt-16" },
        filterBar(A, [
          h("select", { class: "select", onchange: (e) => { A.ui.loans.status = e.target.value; A.render(); } },
            selectOptions([{ value: "pending", label: "待审批" }, { value: "approved", label: "借用中" }, { value: "return_pending", label: "归还审批中" }, { value: "overdue", label: "已逾期" }, { value: "returned", label: "已归还" }, { value: "rejected", label: "已驳回" }], status, "全部状态")),
          h("span", { class: "spacer" }), h("span", { class: "small muted" }, `共 ${rows.length} 条`),
        ]),
        table([
          { title: "单号", key: "loan_no", render: (x) => h("span", { class: "mono small" }, x.loan_no), width: "130px" },
          { title: "借出人", render: (x) => h("div", {}, h("b", {}, x.borrower_name || x.applicant_name), h("div", { class: "small muted" }, `学号/工号 ${x.borrower_no || "—"}`), h("div", { class: "small muted" }, x.room_name)) },
          { title: "物品", render: (x) => (x.items || []).map((i) => `${i.name} × ${i.qty}`).join("；") || "—" },
          { title: "借出 / 预计归还", render: (x) => h("div", { class: "small" }, h("div", {}, fmtDateTime(x.borrow_at)), h("div", { class: "muted" }, "至 " + fmtDateTime(x.due_at))) },
          { title: "审批", render: (x) => h("div", { class: "small" }, h("div", {}, (x.steps || []).length ? `借出 ${(x.steps || []).filter((s) => s.status === "approved").length}/${(x.steps || []).length} 步` : "借出管理员直审"), (x.return_steps || []).length ? h("div", { class: "muted" }, `归还 ${(x.return_steps || []).filter((s) => s.status === "approved").length}/${(x.return_steps || []).length} 步`) : null, x.status === "return_pending" && x.current_return_approver_name ? h("div", { class: "muted" }, `归还当前：${x.current_return_approver_name}`) : x.current_approver_name ? h("div", { class: "muted" }, `借出当前：${x.current_approver_name}`) : null) },
          { title: "状态", render: (x) => b(x.status) },
          { title: "", render: (x) => h("div", { class: "flex" },
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => loanDetail(A, x) }, "详情"),
            canApproveLoan(A, x) ? h("button", { class: "btn btn-sm btn-primary", onclick: () => loanApprove(A, x) }, "审批") : null,
            canApproveLoanReturn(A, x) ? h("button", { class: "btn btn-sm btn-primary", onclick: () => loanReturnApprove(A, x) }, "归还审批") : null,
            canReturnLoan(A, x) ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => decideLoan(A, x, "returned") }, "归还") : null,
            canDeleteReturnedLoan(A, x) ? h("button", { class: "btn btn-sm btn-danger", onclick: () => deleteReturnedLoan(A, x) }, "删除") : null), width: "230px" },
        ], rows, { empty: "没有借出记录" })));
  };

  function isRealUuid(v) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(v || ""));
  }
  function canApproveLoan(A, x) {
    return x.status === "pending" && (A.isAdmin() || (x.current_step_id && x.current_approver_id === A.profile.id));
  }
  function canReturnLoan(A, x) {
    return ["approved", "overdue"].includes(x.status) && (A.isAdmin() || x.applicant_id === A.profile.id);
  }
  function canApproveLoanReturn(A, x) {
    return x.status === "return_pending" && x.current_return_step_id && x.current_return_approver_id === A.profile.id;
  }
  function canDeleteReturnedLoan(A, x) {
    return A.isAdmin() && x.status === "returned";
  }

  function deleteReturnedLoan(A, x) {
    confirm(A, "删除已归还的借出记录？", `「${x.loan_no}」已归还完成，删除后将从借出与归还列表及审批历史中移除；已恢复的资产库存不受影响。`, () => {
      A.action({
        fn: "asset-loan-decide",
        body: { action: "delete", loan_id: x.id },
        demo: () => { A.store.loans = A.store.loans.filter((v) => v.id !== x.id); },
        action: "删除", module: "借出", detail: `${x.loan_no} 已归还记录`,
        success: "已删除该条已归还借出记录",
      });
    }, "删除");
  }

  function loanDetail(A, x) {
    const steps = x.steps || [];
    const stepTable = steps.length
      ? table([
          { title: "步骤", render: (s) => `第 ${s.step_no} 步` },
          { title: "审批人", render: (s) => `${s.approver_name || "—"}${s.step_no === x.current_step_no ? "（当前）" : ""}` },
          { title: "状态", render: (s) => b(s.status) },
          { title: "意见 / 时间", render: (s) => h("div", { class: "small" }, h("div", {}, s.note || "—"), h("div", { class: "muted" }, s.decided_at ? fmtDateTime(s.decided_at) : "等待处理")) },
          { title: "", render: (s) => A.isAdmin() && x.status === "pending" && s.status === "pending" ? h("div", { class: "flex" },
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => loanStepForm(A, x, "assign", s) }, "改派"),
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => removeLoanStep(A, x, s) }, "删除")) : null },
        ], steps)
      : h("p", { class: "small muted" }, "该房间未设置责任人，或管理员清空了审批步骤；管理员可直接通过，也可指定借出审批人。");

    const returnSteps = x.return_steps || [];
    const returnStepTable = returnSteps.length
      ? table([
          { title: "步骤", render: (s) => `第 ${s.step_no} 步` },
          { title: "审批人", render: (s) => `${s.approver_name || "—"}${s.step_no === x.current_return_step_no ? "（当前）" : ""}` },
          { title: "状态", render: (s) => b(s.status) },
          { title: "意见 / 时间", render: (s) => h("div", { class: "small" }, h("div", {}, s.note || "—"), h("div", { class: "muted" }, s.decided_at ? fmtDateTime(s.decided_at) : "等待处理")) },
          { title: "", render: (s) => A.isAdmin() && ["approved", "overdue", "return_pending"].includes(x.status) && s.status === "pending" ? h("div", { class: "flex" },
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => loanReturnStepForm(A, x, "assign", s) }, "改派"),
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => removeLoanReturnStep(A, x, s) }, "删除")) : null },
        ], returnSteps)
      : h("p", { class: "small muted" }, "未设置归还审批时，借用人点击归还即直接入库；需要审批时由管理员先指定归还审批人。");

    openDetail(A, `借出单 ${x.loan_no}`,
      h("div", { class: "stack" },
        detailGrid([
          ["借出人", x.borrower_name || x.applicant_name],
          ["学号 / 工号", x.borrower_no || "—"],
          ["申请人账号", x.applicant_name || "—"],
          ["房间", x.room_name],
          ["借出时间", fmtDateTime(x.borrow_at)],
          ["预计归还", fmtDateTime(x.due_at)],
          ["用途", x.purpose || "—"],
          ["状态", b(x.status)],
        ]),
        table([{ title: "物品", key: "name" }, { title: "数量", align: "right", render: (i) => num(i.qty) }, { title: "房间可用", align: "right", render: (i) => i.available == null ? "—" : num(i.available) }], x.items || []),
        h("div", { class: "card" },
          h("div", { class: "flex-between" }, h("b", {}, "借出审批流程"), A.isAdmin() && x.status === "pending" ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => loanStepForm(A, x, "add") }, "指定审批人") : null),
          h("p", { class: "small muted" }, "管理员可以随时追加、改派或删除未处理的审批步骤；管理员本人始终可以直接审批。"),
          stepTable),
        h("div", { class: "card" },
          h("div", { class: "flex-between" }, h("b", {}, "归还审批流程"), A.isAdmin() && ["approved", "overdue", "return_pending"].includes(x.status) ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => loanReturnStepForm(A, x, "add") }, "指定归还审批人") : null),
          h("p", { class: "small muted" }, "管理员可设置归还审批人和顺序；借用人点击归还后进入“归还审批中”，最后一步通过才恢复库存并完成归还。"),
          returnStepTable),
        h("div", { class: "timeline" },
          h("div", { class: "tl-item" }, h("b", {}, "提交申请 · 预占库存"), h("div", { class: "tl-meta" }, fmtDateTime(x.borrow_at))),
          ...steps.filter((s) => s.status === "approved" || s.status === "rejected").map((s) => h("div", { class: "tl-item" }, h("b", {}, `借出第 ${s.step_no} 步 ${s.status === "approved" ? "通过" : "驳回"} · ${s.approver_name}`), h("div", { class: "tl-meta" }, s.note || fmtDateTime(s.decided_at)))),
          x.status === "approved" || x.status === "overdue" || x.status === "return_pending" || x.status === "returned" ? h("div", { class: "tl-item" }, h("b", {}, "审批完成 · 扣减房间分布"), h("div", { class: "tl-meta" }, "整借整还")) : null,
          x.status === "return_pending" ? h("div", { class: "tl-item" }, h("b", {}, "归还申请已提交 · 等待审批"), h("div", { class: "tl-meta" }, `当前：${x.current_return_approver_name || "—"}`)) : null,
          ...returnSteps.filter((s) => s.status === "approved" || s.status === "rejected").map((s) => h("div", { class: "tl-item" }, h("b", {}, `归还第 ${s.step_no} 步 ${s.status === "approved" ? "通过" : "驳回"} · ${s.approver_name}`), h("div", { class: "tl-meta" }, s.note || fmtDateTime(s.decided_at)))),
          x.status === "returned" ? h("div", { class: "tl-item" }, h("b", {}, "归还入库 · 恢复分布"), h("div", { class: "tl-meta" }, fmtDateTime(x.returned_at) || "已归还")) : null)),
      [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭"),
        canApproveLoan(A, x) ? h("button", { class: "btn btn-primary", onclick: () => loanApprove(A, x) }, "借出审批") : null,
        canApproveLoanReturn(A, x) ? h("button", { class: "btn btn-primary", onclick: () => loanReturnApprove(A, x) }, "归还审批") : null,
        canReturnLoan(A, x) ? h("button", { class: "btn btn-primary", onclick: () => decideLoan(A, x, "returned") }, "归还") : null,
        canDeleteReturnedLoan(A, x) ? h("button", { class: "btn btn-danger", onclick: () => deleteReturnedLoan(A, x) }, "删除记录") : null]);
  }

  function loanApprove(A, x) {
    if (!A.demo && !isRealUuid(x.id)) return toast("这条借出单是旧版本本地记录，未写入后台。请刷新页面，或让借出人重新提交。", "err");
    const canStep = !A.isAdmin() && x.current_step_id && x.current_approver_id === A.profile.id;
    const note = h("textarea", { class: "textarea", placeholder: "审批意见；驳回时必填" });
    const submit = async (approve) => {
      if (!approve && !note.value.trim()) return toast("驳回必须填写理由", "err");
      const body = canStep
        ? { step_id: x.current_step_id, approve, note: note.value.trim() }
        : { loan_id: x.id, decision: approve ? "approve" : "reject", reason: note.value.trim() };
      const ok = await A.action({
        fn: canStep ? "asset-loan-step" : "asset-loan-decide",
        body,
        demo: () => { x.status = approve ? "approved" : "rejected"; if (canStep) x.steps = (x.steps || []).map((s) => s.id === x.current_step_id ? { ...s, status: approve ? "approved" : "rejected", note: note.value.trim(), decided_at: new Date().toISOString() } : s); },
        action: approve ? "通过" : "驳回", module: "借出", detail: `${x.loan_no} ${approve ? "通过审批" : "驳回"}`,
        success: approve ? "借出审批已通过" : "借出申请已驳回",
      });
      if (ok) A.closeModal();
    };
    A.modal({
      title: `审批借出单 ${x.loan_no}`, width: "620px",
      body: h("div", { class: "stack" },
        h("div", { class: "alert info" }, h("span", { class: "a-ico" }, "ⓘ"), h("div", {}, canStep ? `您是第 ${x.current_step_no} 步指定审批人，通过后进入下一步。` : "管理员直接审批将结束整个流程，尚未处理的指派步骤会标记为跳过。")),
        detailGrid([["借出人", `${x.borrower_name || x.applicant_name} / ${x.borrower_no || "—"}`], ["物品", (x.items || []).map((i) => `${i.name} × ${i.qty}`).join("；")], ["房间", x.room_name], ["用途", x.purpose || "—"]]),
        h("div", { class: "field" }, h("label", {}, "审批意见"), note)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-danger", onclick: () => submit(false) }, "驳回"),
        h("button", { class: "btn btn-primary", onclick: () => submit(true) }, canStep ? "通过本步" : "通过并结束")],
    });
  }

  function loanStepForm(A, x, mode, step) {
    const users = (A.store.users || []).filter((u) => u.is_active);
    if (!users.length) return toast("暂无可指定的审批人", "err");
    const selected = step?.approver_id || "";
    const sel = h("select", { class: "select" }, selectOptions(users.map((u) => ({ value: u.id, label: `${u.full_name}（${ROLE_NAME(u.role)} · ${u.login_no}）` })), selected, "选择审批人"));
    const note = h("input", { class: "input", placeholder: "步骤说明（可选）" });
    const title = mode === "add" ? "指定借出审批人" : "改派审批人";
    const onSave = async () => {
      if (!sel.value) return toast("请选择审批人", "err");
      const body = mode === "add"
        ? { action: "add", loan_id: x.id, approver_id: sel.value, note: note.value.trim() }
        : { action: "assign", step_id: step.id, approver_id: sel.value };
      const ok = await A.action({
        fn: "asset-loan-step", body,
        demo: () => {
          if (mode === "add") {
            x.steps = [...(x.steps || []), { id: "step-" + Date.now(), step_no: (x.steps || []).length + 1, approver_id: sel.value, approver_name: users.find((u) => u.id === sel.value)?.full_name, status: "pending", note: note.value.trim() }];
            x.current_step_id = x.current_step_id || x.steps[x.steps.length - 1].id;
            x.current_approver_id = x.current_approver_id || sel.value;
          } else {
            step.approver_id = sel.value;
            step.approver_name = users.find((u) => u.id === sel.value)?.full_name;
          }
        },
        action: mode === "add" ? "指定审批人" : "改派审批人", module: "借出", detail: x.loan_no,
        success: mode === "add" ? "已指定审批人" : "已改派审批人",
      });
      if (ok) {
        A.closeModal();
        const nx = A.store.loans.find((v) => v.id === x.id);
        if (nx) loanDetail(A, nx);
      }
    };
    A.modal({
      title, width: "520px",
      body: h("div", { class: "stack" },
        h("p", { class: "small muted" }, "被指定的审批人会在自己的借出页面看到该单，审批通过后自动进入下一步。"),
        field("审批人", sel), mode === "add" ? field("步骤说明", note) : null),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: onSave }, "保存")],
    });
  }

  function removeLoanStep(A, x, step) {
    confirm(A, "删除审批步骤", `确认删除第 ${step.step_no} 步（${step.approver_name || "指定审批人"}）？`, async () => {
      const ok = await A.action({
        fn: "asset-loan-step", body: { action: "remove", step_id: step.id },
        demo: () => { x.steps = (x.steps || []).filter((s) => s.id !== step.id); },
        action: "删除审批步骤", module: "借出", detail: x.loan_no, success: "已删除审批步骤",
      });
      if (ok) {
        const nx = A.store.loans.find((v) => v.id === x.id);
        if (nx) loanDetail(A, nx);
      }
    }, "删除");
  }

  function decideLoan(A, x, status) {
    if (!A.demo && !isRealUuid(x.id)) return toast("这条借出单是旧版本本地记录，未写入后台。请刷新页面，或让借出人重新提交。", "err");
    const hasReturnFlow = (x.return_steps || []).some((s) => s.status === "pending");
    const label = "归还";
    confirm(A, hasReturnFlow ? "提交归还申请？" : "确认归还借出单？",
      hasReturnFlow ? "提交后进入“归还审批中”，由管理员指定的审批人按顺序处理，最后一步通过后才恢复库存。" : "将恢复对应房间分布，整借整还。",
      () => {
        A.action({
          fn: "asset-loan-decide",
          body: { loan_id: x.id, decision: "return" },
          demo: () => {
            if (hasReturnFlow) {
              x.status = "return_pending";
              const first = (x.return_steps || []).find((s) => s.status === "pending");
              if (first) { x.current_return_step_id = first.id; x.current_return_step_no = first.step_no; x.current_return_approver_id = first.approver_id; x.current_return_approver_name = first.approver_name; }
            } else x.status = "returned";
          },
          action: label, module: "借出", detail: `${x.loan_no} ${label}`,
          success: hasReturnFlow ? "归还申请已提交，等待审批" : "已归还并入库",
        });
      }, label);
  }

  function loanReturnApprove(A, x) {
    if (!A.demo && !isRealUuid(x.id)) return toast("这条借出单是旧版本本地记录，未写入后台。请刷新页面。", "err");
    const note = h("textarea", { class: "textarea", placeholder: "归还审批意见；驳回时必填" });
    const submit = async (approve) => {
      if (!approve && !note.value.trim()) return toast("驳回必须填写理由", "err");
      const ok = await A.action({
        fn: "asset-loan-return-step",
        body: { action: "decide", step_id: x.current_return_step_id, approve, note: note.value.trim() },
        demo: () => {
          x.return_steps = (x.return_steps || []).map((s) => s.id === x.current_return_step_id ? { ...s, status: approve ? "approved" : "rejected", note: note.value.trim(), decided_at: new Date().toISOString() } : s);
          if (approve) {
            const next = (x.return_steps || []).find((s) => s.status === "pending");
            if (next) { x.current_return_step_id = next.id; x.current_return_step_no = next.step_no; x.current_return_approver_id = next.approver_id; x.current_return_approver_name = next.approver_name; }
            else { x.status = "returned"; x.current_return_step_id = null; x.current_return_step_no = null; x.current_return_approver_id = null; }
          } else {
            x.status = x.due_at && new Date(x.due_at) < new Date() ? "overdue" : "approved";
            x.return_steps = (x.return_steps || []).map((s) => s.status === "pending" ? { ...s, status: "skipped", note: "流程已驳回", decided_at: new Date().toISOString() } : s);
            x.current_return_step_id = null; x.current_return_step_no = null; x.current_return_approver_id = null;
          }
        },
        action: approve ? "通过归还" : "驳回归还", module: "借出", detail: x.loan_no,
        success: approve ? "已通过当前归还审批" : "归还申请已驳回",
      });
      if (ok) A.closeModal();
    };
    A.modal({
      title: `归还审批 ${x.loan_no}`, width: "620px",
      body: h("div", { class: "stack" },
        h("div", { class: "alert info" }, h("span", { class: "a-ico" }, "ⓘ"), h("div", {}, `您是第 ${x.current_return_step_no} 步指定归还审批人；最后一步通过后恢复库存并标记已归还。`)),
        detailGrid([["借出人", `${x.borrower_name || x.applicant_name} / ${x.borrower_no || "—"}`], ["物品", (x.items || []).map((i) => `${i.name} × ${i.qty}`).join("；")], ["房间", x.room_name], ["用途", x.purpose || "—"]]),
        h("div", { class: "field" }, h("label", {}, "审批意见"), note)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-danger", onclick: () => submit(false) }, "驳回"),
        h("button", { class: "btn btn-primary", onclick: () => submit(true) }, "通过本步")],
    });
  }

  function loanReturnStepForm(A, x, mode, step) {
    const users = (A.store.users || []).filter((u) => u.is_active && ["admin", "academic", "teacher"].includes(u.role));
    if (!users.length) return toast("暂无可指定的归还审批人", "err");
    const selected = step?.approver_id || "";
    const sel = h("select", { class: "select" }, selectOptions(users.map((u) => ({ value: u.id, label: `${u.full_name}（${ROLE_NAME(u.role)} · ${u.login_no}）` })), selected, "选择审批人"));
    const note = h("input", { class: "input", placeholder: "步骤说明（可选）" });
    const title = mode === "add" ? "指定归还审批人" : "改派归还审批人";
    const onSave = async () => {
      if (!sel.value) return toast("请选择审批人", "err");
      const body = mode === "add"
        ? { action: "add", loan_id: x.id, approver_id: sel.value, note: note.value.trim() }
        : { action: "assign", step_id: step.id, approver_id: sel.value };
      const ok = await A.action({
        fn: "asset-loan-return-step", body,
        demo: () => {
          if (mode === "add") {
            x.return_steps = [...(x.return_steps || []), { id: "rst-" + Date.now(), step_no: (x.return_steps || []).length + 1, approver_id: sel.value, approver_name: users.find((u) => u.id === sel.value)?.full_name, status: "pending", note: note.value.trim() }];
            if (!x.current_return_step_id) { const first = x.return_steps[x.return_steps.length - 1]; x.current_return_step_id = first.id; x.current_return_step_no = first.step_no; x.current_return_approver_id = sel.value; x.current_return_approver_name = first.approver_name; }
          } else {
            step.approver_id = sel.value;
            step.approver_name = users.find((u) => u.id === sel.value)?.full_name;
          }
        },
        action: mode === "add" ? "指定归还审批人" : "改派归还审批人", module: "借出", detail: x.loan_no,
        success: mode === "add" ? "已指定归还审批人" : "已改派归还审批人",
      });
      if (ok) { A.closeModal(); const nx = A.store.loans.find((v) => v.id === x.id); if (nx) loanDetail(A, nx); }
    };
    A.modal({
      title, width: "520px",
      body: h("div", { class: "stack" },
        h("p", { class: "small muted" }, "借用人点击归还后，系统按步骤顺序通知审批人；最后一步通过才恢复库存。"),
        field("审批人", sel), mode === "add" ? field("步骤说明", note) : null),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: onSave }, "保存")],
    });
  }

  function removeLoanReturnStep(A, x, step) {
    confirm(A, "删除归还审批步骤", `确认删除第 ${step.step_no} 步（${step.approver_name || "指定审批人"}）？`, async () => {
      const ok = await A.action({
        fn: "asset-loan-return-step", body: { action: "remove", step_id: step.id },
        demo: () => { x.return_steps = (x.return_steps || []).filter((s) => s.id !== step.id); },
        action: "删除归还审批步骤", module: "借出", detail: x.loan_no, success: "已删除归还审批步骤",
      });
      if (ok) { A.closeModal(); const nx = A.store.loans.find((v) => v.id === x.id); if (nx) loanDetail(A, nx); }
    }, "删除");
  }

  function loanForm(A) {
    const me = A.profile || {};
    const isStudent = me.role === "student";
    const borrowerName = h("input", { class: "input", value: me.full_name || "", placeholder: "借出人姓名", readonly: isStudent ? "readonly" : null });
    const borrowerNo = h("input", { class: "input", value: me.login_no || "", placeholder: "学号 / 工号", readonly: isStudent ? "readonly" : null });
    const room = h("select", { class: "select" }, selectOptions(A.store.rooms.map((r) => ({ value: r.id, label: `${r.code} ${r.name}` })), "", "选择房间"));
    const asset = h("select", { class: "select" }, selectOptions(A.store.assets.map((x) => ({ value: x.id, label: `${x.name}（可用 ${x.undistributed_qty ?? x.quantity}）` })), "", "选择资产"));
    const qty = h("input", { class: "input", type: "number", min: 1, value: 1 });
    const due = h("input", { class: "input", type: "date", value: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) });
    const purpose = h("textarea", { class: "textarea", placeholder: "用途说明" });
    A.modal({
      title: "发起借出申请", width: "620px",
      body: h("div", { class: "stack" }, A.alert("提交即预占。房间已设置责任人时，系统自动把该房间责任人作为第 1 步审批人；管理员可随时改派或直接审批。", "info"),
        field("借出人姓名", borrowerName), field("学号 / 工号", borrowerNo), field("借出房间", room), field("借出设备", asset), field("数量", qty), field("预计归还日期", due), field("用途", purpose)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const a = A.store.assets.find((x) => x.id === asset.value);
          const name = borrowerName.value.trim();
          const no = borrowerNo.value.trim();
          if (!room.value || !a) return toast("请选择房间和资产", "err");
          if (!name) return toast("请填写借出人姓名", "err");
          if (!no) return toast("请填写学号 / 工号", "err");
          if (Number(qty.value) < 1) return toast("数量至少为 1", "err");
          if (!purpose.value.trim()) return toast("请填写用途", "err");
          const r = A.store.rooms.find((x) => x.id === room.value);
          if (!due.value) return toast("请选择预计归还日期", "err");
          const dueAt = new Date(`${due.value}T18:00:00+08:00`).toISOString();
          const ok = await A.action({
            fn: "asset-loan-request",
            body: {
              room_id: room.value, borrow_at: new Date().toISOString(), due_at: dueAt,
              purpose: purpose.value.trim(), borrower_name: name, borrower_no: no,
              items: [{ asset_id: a.id, qty: Number(qty.value) }],
            },
            demo: () => {
              const loan = {
                id: "loan-" + Date.now(), loan_no: "J" + Date.now(), applicant_id: A.profile.id,
                applicant_name: A.profile.full_name, borrower_name: name, borrower_no: no,
                room_id: r.id, room_name: `${r.code} ${r.name}`, borrow_at: new Date().toISOString(),
                due_at: dueAt, purpose: purpose.value.trim(), status: "pending", total_qty: Number(qty.value),
                items: [{ name: a.name, qty: Number(qty.value), available: a.undistributed_qty ?? a.quantity }],
                steps: [], current_step_id: null, current_step_no: null, current_approver_id: null, current_approver_name: null,
              };
              const ownerId = r?.owner_id;
              const ownerName = ownerId ? (A.store.users || []).find((u) => u.id === ownerId)?.full_name : null;
              if (ownerId && ownerName) {
                const step = { id: "step-" + Date.now(), step_no: 1, approver_id: ownerId, approver_name: ownerName, status: "pending", note: "房间责任人自动审批" };
                loan.steps = [step];
                loan.current_step_id = step.id;
                loan.current_step_no = 1;
                loan.current_approver_id = ownerId;
                loan.current_approver_name = ownerName;
              }
              A.store.loans.unshift(loan);
            },
            action: "提交", module: "借出", detail: `${a.name} × ${qty.value}`,
            success: "借出申请已提交，等待审批",
          });
          if (ok) A.closeModal();
        } }, "提交申请")],
    });
  }

  function exportLoans(A, rows) {
    downloadCsv("借出记录.csv", ["单号", "借出人", "学号 / 工号", "房间", "物品", "数量", "借出时间", "预计归还", "状态", "用途"],
      rows.map((x) => [x.loan_no, x.borrower_name || x.applicant_name, x.borrower_no || "", x.room_name, (x.items || []).map((i) => i.name).join("；"), x.total_qty, fmtDateTime(x.borrow_at), fmtDateTime(x.due_at), x.status, x.purpose || ""]));
    A.demoLog("导出", "借出", `${rows.length} 行`);
    toast("已导出借出记录", "ok");
  }

  /* ---------------- 报修 ---------------- */
  A.views.repairs = function (A) {
    const st = A.store;
    const cols = [
      { key: "submitted", label: "待审批" },
      { key: "repairing", label: "维修中", statuses: ["accepted", "assigned", "repairing"] },
      { key: "closed", label: "维修完成 / 历史", statuses: ["closed", "rejected", "on_hold"] },
    ];
    const actions = [A.canOperate("repairs") ? h("button", { class: "btn btn-primary", onclick: () => repairForm(A) }, "新建报修") : null,
      h("button", { class: "btn btn-ghost", onclick: () => exportRepairs(A) }, "导出")];
    return h("div", {},
      page("报修工单", "提交 → 审批 → 维修中 → 维修完成归档；普通 72h / 紧急 24h SLA", actions),
      h("div", { class: "grid grid-4" },
        stat("待审批", st.repairs.filter((x) => x.status === "submitted").length, "⚑", "等待指定审批人处理", "warn"),
        stat("维修中", st.repairs.filter((x) => ["accepted", "assigned", "repairing"].includes(x.status)).length, "⚙", "审批通过后进入维修"),
        stat("维修完成", st.repairs.filter((x) => x.status === "closed").length, "✓", "已完成并归档"),
        stat("SLA 超时", st.repairs.filter((x) => x.sla_due_at && new Date(x.sla_due_at) < new Date() && !["closed", "rejected"].includes(x.status)).length, "!", "已升级提醒", "danger")),
      h("div", { class: "kanban mt-16" },
        cols.map((c) => h("div", { class: "kb-col" },
          h("h4", {}, h("span", {}, c.label), h("span", {}, st.repairs.filter((x) => (c.statuses || [c.key]).includes(x.status)).length)),
          st.repairs.filter((x) => (c.statuses || [c.key]).includes(x.status)).map((x) => h("div", {
            class: "kb-card " + (x.urgency === "urgent" ? "urgent" : ""), onclick: () => repairDetail(A, x),
          }, h("b", {}, x.item_name), h("div", { class: "kb-meta" }, `${x.room_name} · ${x.reporter_name}`), h("div", { class: "flex-between mt-8" }, b(x.status), h("span", { class: "small muted" }, fmtDateTime(x.sla_due_at))))),
          !st.repairs.some((x) => (c.statuses || [c.key]).includes(x.status)) ? h("div", { class: "small muted", style: "padding:8px" }, "暂无工单") : null))),
      h("div", { class: "mt-16" }, A.alert("报修提交后由指定审批人审批，审批通过直接进入“维修中”；维修人员标记维修完成后直接归档为“维修完成”。", "info")));
  };

  function repairDetail(A, x) {
    const events = x.events || [
      { at: x.created_at, text: `提交报修 · ${x.reporter_name}`, by: x.reporter_name },
      ...(x.assignee_name ? [{ at: x.created_at, text: `派单给 ${x.assignee_name}`, by: "管理员" }] : []),
      ...(x.status === "closed" ? [{ at: x.closed_at || x.sla_due_at, text: "维修完成，记录已归档", by: x.assignee_name || "维修人员" }] : []),
    ];
    const steps = x.steps || [];
    const stepTable = steps.length
      ? table([
          { title: "步骤", render: (s) => `第 ${s.step_no} 步` },
          { title: "审批人", render: (s) => `${s.approver_name || "—"}${s.step_no === x.current_step_no ? "（当前）" : ""}` },
          { title: "状态", render: (s) => b(s.status) },
          { title: "意见 / 时间", render: (s) => h("div", { class: "small" }, h("div", {}, s.note || "—"), h("div", { class: "muted" }, s.decided_at ? fmtDateTime(s.decided_at) : "等待处理")) },
          { title: "", render: (s) => A.isAdmin() && x.status === "submitted" && s.status === "pending" ? h("div", { class: "flex" },
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => repairStepForm(A, x, "assign", s) }, "改派"),
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => removeRepairStep(A, x, s) }, "删除")) : null },
        ], steps)
      : h("p", { class: "small muted" }, "尚未指定审批人；管理员可以直接受理，也可以先设置审批人和审批顺序。");

    const adminActions = [];
    if (x.status === "submitted" && A.canOperate("repairs")) adminActions.push(h("button", { class: "btn btn-primary btn-sm", onclick: () => repairMove(A, x, "accepted", "受理") }, "直接受理"));
    if (["accepted", "assigned", "repairing"].includes(x.status) && A.canOperate("repairs")) adminActions.push(h("button", { class: "btn btn-primary btn-sm", onclick: () => repairFinish(A, x) }, "维修完成"));
    if (!["closed", "rejected"].includes(x.status) && A.canOperate("repairs")) adminActions.push(h("button", { class: "btn btn-ghost btn-sm", onclick: () => repairMove(A, x, "on_hold", "挂起") }, "挂起"));

    openDetail(A, `报修 ${x.repair_no}`,
      h("div", { class: "stack" },
        detailGrid([["报修物品", x.item_name], ["资产编号", x.asset_code || "未关联"], ["所在房间", x.room_name], ["报修人", `${x.reporter_name || "—"}${x.reporter_no && x.reporter_no !== "—" ? ` · ${x.reporter_no}` : ""}`], ["联系电话", x.contact_phone || "未填写"], ["故障类型", x.fault_type || "未填写"], ["紧急程度", b(x.urgency)], ["SLA 截止", fmtDateTime(x.sla_due_at)], ["维修负责人", x.assignee_name || "未指定"], ["维修费用", x.cost == null ? "未记录" : money(x.cost)], ["状态", b(x.status)], ["满意度", x.satisfaction ? `${x.satisfaction} / 5` : "待评价"]]),
        h("div", {}, h("label", { class: "small muted" }, "故障描述"), h("p", { style: "margin:4px 0 0" }, x.description || "—")),
        h("div", { class: "flex small muted" }, `附件 ${x.attachments || 0} 个 · 仅记录处理过程`),
        h("div", { class: "card" },
          h("div", { class: "flex-between" }, h("b", {}, "审批流程"), A.isAdmin() && x.status === "submitted" ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => repairStepForm(A, x, "add") }, "指定审批人") : null),
          h("p", { class: "small muted" }, "管理员可以按顺序追加、改派或删除未处理的审批步骤；全部通过后自动进入“维修中”，管理员也可以直接受理并跳过剩余步骤。"),
          stepTable),
        h("div", { class: "timeline" },
          h("div", { class: "tl-item" }, h("b", {}, "提交报修"), h("div", { class: "tl-meta" }, fmtDateTime(x.created_at))),
          ...steps.filter((s) => s.status === "approved" || s.status === "rejected").map((s) => h("div", { class: "tl-item" },
            h("b", {}, `第 ${s.step_no} 步 ${s.status === "approved" ? "通过" : "驳回"} · ${s.approver_name}`),
            h("div", { class: "tl-meta" }, s.note || fmtDateTime(s.decided_at)))),
          ...(steps.length ? [] : events.map((e) => h("div", { class: "tl-item" },
            h("b", {}, e.text), h("div", { class: "tl-meta" }, `${fmtDateTime(e.at)} · ${e.by || ""}`)))))),
      [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭"),
        ...adminActions,
        canApproveRepairStep(A, x) ? h("button", { class: "btn btn-primary", onclick: () => repairApprove(A, x) }, "审批") : null,
        A.isAdmin() ? h("button", { class: "btn btn-danger", onclick: () => deleteRepair(A, x) }, "删除记录") : null]);
  }

  function canApproveRepairStep(A, x) {
    return !A.isAdmin() && x.status === "submitted" && x.current_step_id && x.current_approver_id === A.profile.id;
  }

  function repairApprove(A, x) {
    if (!A.demo && !isRealUuid(x.id)) return toast("这条报修是旧版本本地记录，未写入后台。请刷新页面后重新提交。", "err");
    const note = h("textarea", { class: "textarea", placeholder: "审批意见；驳回时必填" });
    const submit = async (approve) => {
      if (!approve && !note.value.trim()) return toast("驳回必须填写理由", "err");
      const ok = await A.action({
        fn: "asset-repair-action",
        body: { repair_id: x.id, step_id: x.current_step_id, action: approve ? "step_approve" : "step_reject", note: note.value.trim() },
        demo: () => {
          x.steps = (x.steps || []).map((s) => s.id === x.current_step_id ? { ...s, status: approve ? "approved" : "rejected", note: note.value.trim(), decided_at: new Date().toISOString() } : s);
          if (approve) {
            const next = (x.steps || []).find((s) => s.status === "pending");
            if (next) { x.current_step_id = next.id; x.current_step_no = next.step_no; x.current_approver_id = next.approver_id; x.current_approver_name = next.approver_name; }
            else { x.status = "accepted"; x.current_step_id = null; x.current_step_no = null; x.current_approver_id = null; }
          } else {
            x.status = "rejected";
            x.steps = (x.steps || []).map((s) => s.status === "pending" ? { ...s, status: "skipped", note: "流程已驳回", decided_at: new Date().toISOString() } : s);
            x.current_step_id = null; x.current_step_no = null; x.current_approver_id = null;
          }
        },
        action: approve ? "通过" : "驳回", module: "报修", detail: x.repair_no,
        success: approve ? "已通过当前审批" : "报修申请已驳回",
      });
      if (ok) A.closeModal();
    };
    A.modal({
      title: `审批报修 ${x.repair_no}`, width: "620px",
      body: h("div", { class: "stack" },
        h("div", { class: "alert info" }, h("span", { class: "a-ico" }, "ⓘ"), h("div", {}, `您是第 ${x.current_step_no} 步指定审批人；通过后进入下一步，最后一步通过后报修自动受理。`)),
        detailGrid([["报修物品", x.item_name], ["房间", x.room_name], ["报修人", x.reporter_name], ["故障描述", x.description || "—"]]),
        h("div", { class: "field" }, h("label", {}, "审批意见"), note)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-danger", onclick: () => submit(false) }, "驳回"),
        h("button", { class: "btn btn-primary", onclick: () => submit(true) }, "通过本步")],
    });
  }

  function repairStepForm(A, x, mode, step) {
    const users = (A.store.users || []).filter((u) => u.is_active && ["admin", "academic", "teacher"].includes(u.role));
    if (!users.length) return toast("暂无可指定的审批人", "err");
    const selected = step?.approver_id || "";
    const sel = h("select", { class: "select" }, selectOptions(users.map((u) => ({ value: u.id, label: `${u.full_name}（${ROLE_NAME(u.role)} · ${u.login_no}）` })), selected, "选择审批人"));
    const note = h("input", { class: "input", placeholder: "步骤说明（可选）" });
    const title = mode === "add" ? "指定报修审批人" : "改派审批人";
    const onSave = async () => {
      if (!sel.value) return toast("请选择审批人", "err");
      const body = mode === "add"
        ? { action: "step_add", repair_id: x.id, approver_id: sel.value, note: note.value.trim() }
        : { action: "step_assign", step_id: step.id, approver_id: sel.value };
      const ok = await A.action({
        fn: "asset-repair-action", body,
        demo: () => {
          if (mode === "add") {
            x.steps = [...(x.steps || []), { id: "step-" + Date.now(), step_no: (x.steps || []).length + 1, approver_id: sel.value, approver_name: users.find((u) => u.id === sel.value)?.full_name, status: "pending", note: note.value.trim() }];
            if (!x.current_step_id) { x.current_step_id = x.steps[x.steps.length - 1].id; x.current_step_no = x.steps[x.steps.length - 1].step_no; x.current_approver_id = sel.value; x.current_approver_name = users.find((u) => u.id === sel.value)?.full_name; }
          } else {
            step.approver_id = sel.value;
            step.approver_name = users.find((u) => u.id === sel.value)?.full_name;
          }
        },
        action: mode === "add" ? "指定审批人" : "改派审批人", module: "报修", detail: x.repair_no,
        success: mode === "add" ? "已指定审批人" : "已改派审批人",
      });
      if (ok) {
        A.closeModal();
        const nx = A.store.repairs.find((v) => v.id === x.id);
        if (nx) repairDetail(A, nx);
      }
    };
    A.modal({
      title, width: "520px",
      body: h("div", { class: "stack" },
        h("p", { class: "small muted" }, "每个步骤按顺序审批；被指定人会在报修页面看到该单，全部通过后自动受理。"),
        field("审批人", sel), mode === "add" ? field("步骤说明", note) : null),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: onSave }, "保存")],
    });
  }

  function removeRepairStep(A, x, step) {
    confirm(A, "删除审批步骤", `确认删除第 ${step.step_no} 步（${step.approver_name || "指定审批人"}）？`, async () => {
      const ok = await A.action({
        fn: "asset-repair-action", body: { action: "step_remove", step_id: step.id },
        demo: () => { x.steps = (x.steps || []).filter((s) => s.id !== step.id); },
        action: "删除步骤", module: "报修", detail: x.repair_no, success: "已删除审批步骤",
      });
      if (ok) { A.closeModal(); const nx = A.store.repairs.find((v) => v.id === x.id); if (nx) repairDetail(A, nx); }
    }, "删除");
  }

  function deleteRepair(A, x) {
    confirm(A, "删除报修记录", `确认删除报修「${x.repair_no}」？该报修单的审批流程和处理记录将一并移除，资产库存不受影响，删除操作会保留日志。`, async () => {
      const ok = await A.action({
        fn: "asset-repair-action",
        body: { repair_id: x.id, action: "delete" },
        demo: () => { A.store.repairs = A.store.repairs.filter((v) => v.id !== x.id); },
        action: "删除", module: "报修", detail: `${x.repair_no} ${x.item_name}`,
        success: "已删除该条报修记录",
      });
      if (ok) A.closeModal();
    }, "删除");
  }

  function repairFinish(A, x) {
    confirm(A, "确认维修完成？", `确认报修「${x.repair_no}」已维修完成？确认后记录直接归档为“维修完成”，不再需要报修人二次确认。`, () => {
      A.action({
        fn: "asset-repair-action",
        body: { repair_id: x.id, action: "complete", payload: { note: "维修完成" } },
        demo: () => { x.status = "closed"; x.closed_at = new Date().toISOString(); },
        action: "维修完成", module: "报修", detail: x.repair_no,
        success: "已标记维修完成并归档",
      });
    }, "维修完成");
  }

  function repairMove(A, x, status, label) {
    const actionMap = {
      accepted: "accept", assigned: "assign", repairing: "start",
      pending_confirm: "complete", closed: "confirm", on_hold: "hold", rejected: "reject",
    };
    return A.action({
      fn: "asset-repair-action",
      body: { repair_id: x.id, action: actionMap[status] || status, payload: { note: label } },
      demo: () => { x.status = status; },
      action: label, module: "报修", detail: `${x.repair_no} → ${status}`, success: `已${label}`,
    }).then((ok) => { if (ok) A.closeModal(); });
  }

  function repairForm(A) {
    const item = h("input", { class: "input", placeholder: "报修物品 / 资产名称" });
    const code = h("input", { class: "input", placeholder: "资产编号（可暂不填）" });
    const room = h("select", { class: "select" }, selectOptions(A.store.rooms.map((r) => ({ value: r.id, label: `${r.code} ${r.name}` })), "", "所在房间"));
    const fault = h("select", { class: "select" }, selectOptions(["设备故障", "部件损坏", "电路故障", "显示异常", "缺失部件", "其他"], "设备故障"));
    const desc = h("textarea", { class: "textarea", placeholder: "故障描述" });
    const urgent = h("select", { class: "select" }, selectOptions([{ value: "normal", label: "普通（72h）" }, { value: "urgent", label: "紧急（24h）" }], "normal"));
    A.modal({
      title: "新建报修", width: "640px",
      body: h("div", { class: "stack" }, A.alert("可先报修后补录台账；图片/视频附件在生产环境上传至 attachments 私有桶。", "info"),
        field("报修物品", item), field("资产编号（可选）", code), field("所在房间", room), field("故障类型", fault), field("故障描述", desc), field("紧急程度", urgent)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          if (!item.value.trim() || !room.value || !desc.value.trim()) return toast("物品、房间、故障描述必填", "err");
          const r = A.store.rooms.find((x) => x.id === room.value);
          const ok = await A.action({
            fn: "asset-repair-action",
            body: {
              action: "create",
              payload: {
                room_id: room.value, item_name: item.value.trim(), asset_code: code.value.trim(),
                fault_type: fault.value, description: desc.value.trim(), urgency: urgent.value,
              },
            },
            demo: () => {
              A.store.repairs.unshift({
                id: "rep-" + Date.now(), repair_no: "W" + Date.now(), reporter_id: A.profile.id,
                reporter_name: A.profile.full_name, reporter_no: A.profile.login_no,
                room_id: r.id, room_name: `${r.code} ${r.name}`, item_name: item.value.trim(),
                asset_code: code.value.trim(), fault_type: fault.value, description: desc.value.trim(),
                urgency: urgent.value, status: "submitted", assignee_id: null, assignee_name: null,
                sla_due_at: new Date(Date.now() + (urgent.value === "urgent" ? 24 : 72) * 3600000).toISOString(),
                cost: null, attachments: 0, created_at: new Date().toISOString(),
                steps: [], current_step_id: null, current_step_no: null, current_approver_id: null,
              });
            },
            action: "提交", module: "报修", detail: item.value.trim(),
            success: "报修已提交，等待审批受理",
          });
          if (ok) A.closeModal();
        } }, "提交")],
    });
  }

  function exportRepairs(A) {
    const rows = A.store.repairs;
    downloadCsv("报修工单.csv", ["单号", "物品", "资产编号", "房间", "报修人", "故障类型", "紧急程度", "状态", "负责人", "SLA截止", "费用", "满意度"],
      rows.map((x) => [x.repair_no, x.item_name, x.asset_code || "", x.room_name, x.reporter_name, x.fault_type, x.urgency, x.status, x.assignee_name || "", fmtDateTime(x.sla_due_at), x.cost ?? "", x.satisfaction ?? ""]));
    A.demoLog("导出", "报修", `${rows.length} 行`);
    toast("已导出报修工单", "ok");
  }

  /* ---------------- 课表 ---------------- */
  A.views.schedule = function (A) {
    const st = A.store;
    A.ui.schedule = A.ui.schedule || { semester: "2026-2027-1", class: "c1", mode: "class", week: "" };
    const ui = A.ui.schedule;
    const days = ["周一", "周二", "周三", "周四", "周五"];
    const periods = [
      { key: "1-2", label: "第 1-2 节", time: "08:00-09:40" },
      { key: "3-4", label: "第 3-4 节", time: "10:00-11:40" },
      { key: "5-6", label: "第 5-6 节", time: "13:30-15:10" },
      { key: "7-8", label: "第 7-8 节", time: "15:30-17:10" },
      { key: "9-10", label: "第 9-10 节", time: "18:00-19:40" },
    ];
    const nowWeek = semesterWeekNo(A);
    const baseRows = st.schedules.filter((s) => (!s.semester_id || s.semester_id === A.currentSemesterId) && (ui.mode === "class" ? s.class_id === (A.isStudent() ? A.profile.class_id : ui.class) : scheduleTeacherMatch(s, A.profile) || A.isAdmin()));
    const visible = baseRows.filter((s) => scheduleInWeek(s, ui.week));
    const activeWeek = Number(ui.week || nowWeek);
    const weekRange = weekDateRange(A, activeWeek);
    const scopeChanges = (st.changes || []).filter((c) => c.status === "approved" && c.schedule_id
      && (!c.semester_id || c.semester_id === A.currentSemesterId)
      && (ui.mode === "class" ? c.class_id === (A.isStudent() ? A.profile.class_id : ui.class) : c.teacher_id === A.profile.id)
      && c.original_date >= weekRange.start && c.original_date <= weekRange.end);
    const weekOverrides = (st.overrides || []).filter((o) => o.new_date >= weekRange.start && o.new_date <= weekRange.end
      && (ui.mode === "class" ? o.class_id === (A.isStudent() ? A.profile.class_id : ui.class) : o.teacher_id === A.profile.id));
    const conflicts = (st.conflicts || [
      { id: "cf1", batch: "2026-2027-1 第 3 周导入", type: "教室冲突", detail: "A101 周一 1-2 节同时被 2025级护理1班 / 2025级护理2班占用", status: "pending", created_at: new Date().toISOString() },
      { id: "cf2", batch: "2026-2027-1 第 3 周导入", type: "教师冲突", detail: "王雅琴 周三 5-6 节同时排了两门课", status: "blocked", created_at: new Date().toISOString() },
    ]).filter((x) => x.status === "pending" || x.status === "blocked");
    const freeze = st.changes.filter((x) => ["pending_academic", "pending_admin"].includes(x.status));

    const grid = h("table", { class: "schedule" },
      h("thead", {}, h("tr", {}, h("th", { style: "width:76px" }, "节次"), days.map((d) => h("th", {}, d)))),
      h("tbody", {}, periods.map((p) => h("tr", {},
        h("td", { class: "period" }, h("b", { style: "display:block;font-size:11px" }, p.label), h("span", { style: "font-size:10px" }, p.time)),
        days.map((d, i) => {
          const items = visible.filter((s) => Number(s.weekday) === i + 1 && schedulePeriodKey(s) === p.key);
          return h("td", {}, items.map((s) => {
            const linked = scopeChanges.find((c) => c.schedule_id === s.id);
            return h("div", { class: "slot " + (s.status === "conflict" ? "conflict" : (s.is_override || linked) ? "override" : "") },
            (s.is_override || linked) ? h("span", { class: "slot-tag" }, "调窜") : null,
            h("b", {}, s.course_name),
            h("span", {}, `${s.teacher_name || st.users.find((u) => u.id === s.teacher_id)?.full_name || "未指定教师"} · ${s.room_text || s.room_name || ""}`),
            h("span", {}, s.class_name || st.classes.find((c) => c.id === s.class_id)?.name || ""),
            h("span", { class: "small", style: "opacity:.65" }, scheduleWeekText(s)),
            linked ? h("span", { class: "small", style: "color:var(--brand)" }, `→ ${fmtDate(linked.target_date).slice(5)} ${String(linked.target_start).slice(0,5)}`) : null,
            A.isAdmin() && A.canOperate("schedule") ? h("button", { class: "slot-del", title: "删除这条课表", onclick: (e) => { e.stopPropagation(); deleteSchedule(A, s); } }, "×") : null);
          }));
        })
      )))
    );

    return h("div", {},
      page("课表", "学期隔离；调窜课审批期间按“班级 + 教师”冻结", [
        A.canOperate("schedule") ? h("button", { class: "btn btn-ghost", onclick: () => downloadScheduleTemplate(A) }, "下载模板") : null,
        A.canOperate("schedule") ? h("button", { class: "btn btn-ghost", onclick: () => importSchedule(A) }, "导入课表") : null,
        A.isAdmin() && A.canOperate("schedule") ? h("button", { class: "btn btn-danger btn-ghost", onclick: () => clearSemesterSchedules(A) }, "清空当前学期") : null,
        A.isStudent() ? null : h("button", { class: "btn btn-ghost", onclick: () => exportSchedule(A) }, "导出 Excel"),
      ]),
      freeze.length ? A.alert(`冻结提醒：${freeze.map((x) => `${x.class_name} / ${x.teacher_name}`).join("；")} 存在待审批调窜课，冻结期内导入与冲突特批均需管理员确认，且不得绕过冻结。`, "warn") : null,
      h("div", { class: "card mt-16" },
        filterBar(A, [
          h("select", { class: "select", onchange: (e) => { ui.semester = e.target.value; A.render(); } }, selectOptions([A.currentSemesterName || "2026-2027-1"], ui.semester)),
          h("select", { class: "select", onchange: (e) => { ui.week = e.target.value; A.render(); } }, selectOptions(
            Array.from({ length: semesterTotalWeeks(A.currentSemester || {}) }, (_, i) => ({ value: String(i + 1), label: `第 ${i + 1} 周${i + 1 === nowWeek ? "（本周）" : ""}` })), ui.week, "全部周次")),
          A.canOperate("schedule") ? h("div", { class: "flex", style: "align-items:center;gap:6px" },
            h("span", { class: "small muted" }, "当前周"),
            h("input", { class: "input", id: "current-week", type: "number", min: 1, max: semesterTotalWeeks(A.currentSemester || {}), value: nowWeek, style: "width:78px;padding:6px 8px" }),
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => saveCurrentWeek(A) }, "保存"),
            h("span", { class: "small muted", title: "不手动改时，每周自动 +1 周" }, semesterWeekHint(A))) : null,
          A.isStudent()
            ? h("span", { class: "badge brand" }, st.classes.find((c) => c.id === A.profile.class_id)?.name || "本班")
            : h("select", { class: "select", onchange: (e) => { ui.class = e.target.value; A.render(); } }, selectOptions(st.classes.map((c) => ({ value: c.id, label: c.name })), ui.class)),
          A.isStudent() ? null : h("div", { class: "flex" },
            h("button", { class: "btn btn-sm " + (ui.mode === "class" ? "btn-primary" : "btn-ghost"), onclick: () => { ui.mode = "class"; A.render(); } }, "班级课表"),
            h("button", { class: "btn btn-sm " + (ui.mode === "teacher" ? "btn-primary" : "btn-ghost"), onclick: () => { ui.mode = "teacher"; A.render(); } }, "我的课表")),
          h("span", { class: "spacer" }),
          h("span", { class: "badge brand" }, ui.semester),
          h("span", { class: "small muted" }, `当前筛选 ${visible.length} 个课时 · 第 ${nowWeek} 周`),
        ]),
        h("div", { class: "card-body tight", style: "padding:14px" }, grid)),
      h("div", { class: "card mt-16" },
        h("div", { class: "card-head" }, h("h3", {}, `第 ${activeWeek} 周调窜生效安排`), h("span", { class: "small muted" }, `${weekRange.start} 至 ${weekRange.end}`)),
        weekOverrides.length ? table([
          { title: "新日期", render: (o) => fmtDate(o.new_date) },
          { title: "课程", render: (o) => o.course_name },
          { title: "新时间", render: (o) => `${String(o.new_start).slice(0,5)}-${String(o.new_end).slice(0,5)}` },
          { title: "教室", render: (o) => o.room_text || "—" },
          { title: "原日期", render: (o) => fmtDate(o.original_date) },
          { title: "关联调窜单", render: (o) => {
            const c = (st.changes || []).find((x) => x.id === o.change_id);
            return c ? h("span", { class: "mono small" }, c.change_no || c.id.slice(0, 8)) : "—";
          } },
        ], weekOverrides) : A.empty("本周暂无已通过的调窜安排")),
      A.isStudent() ? null : h("div", { class: "grid grid-2 mt-16" },
        card("冲突待处理", conflicts.length ? h("div", { class: "stack" }, conflicts.map((c) => h("div", { class: "flex-between", style: "padding:10px 0;border-bottom:1px dashed var(--line)" },
          h("div", {}, h("b", {}, `${c.type} · ${c.status === "blocked" ? "被冻结拦截" : "待管理员放行"}`), h("div", { class: "small muted" }, c.detail)),
          A.canOperate("schedule") && c.status === "pending" ? h("button", { class: "btn btn-sm btn-primary", onclick: () => approveConflict(A, c) }, "特批放行") : b(c.status)))) : A.empty("暂无冲突"), {
          sub: "冲突行进队列，放行后才写正式课表",
        }),
        card("学期与冻结规则", h("div", { class: "stack small" },
          h("div", { class: "flex-between" }, h("span", {}, "当前学期"), h("b", {}, ui.semester)),
          h("div", { class: "flex-between" }, h("span", {}, "冻结粒度"), h("b", {}, "班级 + 教师")),
          h("div", { class: "flex-between" }, h("span", {}, "审批链"), h("b", {}, "教务 → 管理员")),
          A.alert("冻结优先级最高：冻结期内课表导入不得直接写入，冲突特批必须管理员二次确认。", "info")))));
  };

  async function saveCurrentWeek(A) {
    const el = document.getElementById("current-week");
    const value = Number(el?.value);
    const total = semesterTotalWeeks(A.currentSemester || {});
    if (!Number.isInteger(value) || value < 1 || value > total) return toast(`当前周需为 1-${total} 的整数`, "err");
    try {
      if (A.demo) {
        A.currentSemester = Object.assign({}, A.currentSemester || {}, {
          current_week: value, week_set_at: new Date().toISOString(),
        });
        A.currentSemesterName = A.currentSemesterName || "2026-2027-1";
        A.currentSemesterId = A.currentSemesterId || "11111111-1111-1111-1111-111111111101";
        A.demoLog("设置", "课表", `当前教学周设为第 ${value} 周`);
      } else {
        const res = await A.invoke("schedule-admin", { action: "set-week", semester_id: A.currentSemesterId, week: value });
        const d = res?.data || {};
        A.currentSemester = Object.assign({}, A.currentSemester || {}, {
          current_week: Number(d.current_week ?? value),
          week_set_at: d.week_set_at || new Date().toISOString(),
        });
        await A.hydrate();
      }
      A.ui.schedule.week = "";
      A.render();
      toast(`当前教学周已设为第 ${value} 周，之后每周自动 +1`, "ok");
    } catch (e) { toast(A.humanError(e), "err"); }
  }

  function deleteSchedule(A, s) {
    const title = `${s.course_name} · ${s.class_name || ""} · 周${"一二三四五六日"[Number(s.weekday || 1) - 1] || "一"} ${schedulePeriodKey(s) || ""}`;
    confirm(A, "删除这条课表？", `${title}。删除后立即从课表移除；如果有关联的调窜申请，会同步取消。管理员操作会留痕。`, () => {
      A.action({
        fn: "schedule-admin", body: { action: "delete", schedule_id: s.id },
        demo: () => { A.store.schedules = A.store.schedules.filter((x) => x.id !== s.id); },
        action: "删除", module: "课表", detail: title, success: "课表已删除",
      });
    }, "删除");
  }

  function clearSemesterSchedules(A) {
    const rows = (A.store.schedules || []).filter((s) => !s.semester_id || s.semester_id === A.currentSemesterId);
    confirm(A, "清空当前学期全部课表？", `将删除 ${A.currentSemesterName || "当前学期"} 的 ${rows.length} 条课表，并同步取消该学期关联的调窜申请与生效记录。此操作不可恢复，确认后才会执行。`, () => {
      A.action({
        fn: "schedule-admin", body: { action: "clear", semester_id: A.currentSemesterId, class_id: null },
        demo: () => { A.store.schedules = A.store.schedules.filter((x) => x.semester_id && x.semester_id !== A.currentSemesterId); },
        action: "清空", module: "课表", detail: `${A.currentSemesterName || "当前学期"} ${rows.length} 条`, success: "当前学期课表已清空",
      });
    }, "确认清空");
  }

  function approveConflict(A, c) {
    confirm(A, "确认特批放行？", `${c.type}：${c.detail}。放行将写入正式课表并留痕。`, () => {
      A.action({ fn: "schedule-conflict-review", body: { conflict_id: c.id, decision: "approve" }, demo: () => { c.status = "approved"; }, action: "特批", module: "课表", detail: c.type, success: "已放行并留痕" });
    }, "放行");
  }

  function parseScheduleRows(A, text) {
    const raw = parseCsv(text);
    if (!raw.length) return { rows: [], errors: [{ row_no: 0, error: "文件为空" }] };
    const header = raw[0].map((x) => String(x || "").trim());
    const hasHeader = header.some((x) => /星期|课程|节次|周次/i.test(x));
    const idx = (names, fallback) => {
      for (const n of names) { const i = header.findIndex((x) => x === n || x.includes(n)); if (i >= 0) return i; }
      return hasHeader ? -1 : fallback;
    };
    const cols = {
      semester: idx(["学期"], 0), weeks: idx(["周次"], 1), weekday: idx(["星期"], 2), period: idx(["节次"], 3),
      start: idx(["开始时间", "开始"], 4), end: idx(["结束时间", "结束"], 5), cls: idx(["班级"], 6),
      course: idx(["课程名称", "课程"], 7), teacher: idx(["教师工号", "教师"], 8), room: idx(["教室"], 9),
    };
    const periodTime = { "1-2": ["08:00", "09:40"], "3-4": ["10:00", "11:40"], "5-6": ["13:30", "15:10"], "7-8": ["15:30", "17:10"], "9-10": ["18:00", "19:40"] };
    const weekdayNo = (v) => {
      const t = String(v || "").trim();
      if (/^[1-7]$/.test(t)) return Number(t);
      const n = "一二三四五六日".indexOf(t.replace(/周|星期/g, ""));
      return n >= 0 ? n + 1 : NaN;
    };
    const parseWeeks = (v) => {
      const t = String(v || "").replace(/第|周|／|\//g, "").trim();
      if (!t || t === "全学期") return [[1, 20]];
      let bad = false;
      const out = [];
      t.split(/[,，、;；]/).forEach((part) => {
        const m = part.match(/^([0-9]+)\s*[-~至]\s*([0-9]+)$/);
        if (m) { const a = Number(m[1]), b = Number(m[2]); if (a < 1 || b > 20 || b < a) bad = true; else out.push([a, b]); return; }
        const n = Number(part);
        if (Number.isInteger(n) && n >= 1 && n <= 20) out.push([n, n]); else bad = true;
      });
      return bad || !out.length ? null : out;
    };
    const rows = [], errors = [];
    raw.slice(hasHeader ? 1 : 0).forEach((r, i) => {
      const rowNo = i + (hasHeader ? 2 : 1);
      const get = (c) => String(r[c] || "").trim();
      const clsName = get(cols.cls), teacherNo = get(cols.teacher);
      const cls = A.store.classes.find((c) => c.name === clsName);
      const teacher = A.store.users.find((u) => u.login_no === teacherNo) || A.store.users.find((u) => u.full_name === teacherNo);
      const wd = weekdayNo(get(cols.weekday));
      const period = get(cols.period).replace(/第|节/g, "").trim();
      const times = periodTime[period] || [get(cols.start), get(cols.end)];
      const wsList = parseWeeks(get(cols.weeks));
      if (!cls) { errors.push({ row_no: rowNo, login_no: get(cols.teacher), error: `班级不存在：${clsName}` }); return; }
      if (!teacher) { errors.push({ row_no: rowNo, login_no: teacherNo, error: `教师不存在：${teacherNo}` }); return; }
      if (!wd) { errors.push({ row_no: rowNo, login_no: teacherNo, error: `星期不合法：${get(cols.weekday)}` }); return; }
      if (!period || !times[0] || !times[1]) { errors.push({ row_no: rowNo, login_no: teacherNo, error: "节次或起止时间不合法" }); return; }
      if (!wsList) { errors.push({ row_no: rowNo, login_no: teacherNo, error: `周次不合法：${get(cols.weeks)}` }); return; }
      const course = get(cols.course);
      if (!course) { errors.push({ row_no: rowNo, login_no: teacherNo, error: "课程名称不能为空" }); return; }
      wsList.forEach(([ws, we]) => rows.push({
        class_id: cls.id, teacher_id: teacher.id, course_name: course, room_text: get(cols.room),
        weekday: wd, start_time: times[0], end_time: times[1], weeks_start: ws, weeks_end: we,
      }));
    });
    return { rows, errors };
  }

  // 周课表格：同一星期单元格里可能有多门课（不同周次/节次），
  // 按单元格内的“周次”标记切成多个课表条目，而不是把整格当成一门课。
  function parseScheduleGrid(A, matrix, defaultTeacherId, defaultClassId) {
    const rows = [], errors = [];
    const weekdayNo = (v) => {
      const t = String(v || "").trim();
      const m = t.match(/星期([一二三四五六日天])|周([一二三四五六日天])/);
      if (!m) return NaN;
      const ch = m[1] || m[2];
      return ch === "天" ? 7 : "一二三四五六日".indexOf(ch) + 1;
    };
    let headerIdx = -1, dayCols = {};
    for (let i = 0; i < Math.min(matrix.length, 12); i++) {
      const cols = {};
      matrix[i].forEach((cell, j) => { const n = weekdayNo(cell); if (n) cols[n] = j; });
      if (Object.keys(cols).length >= 2) { headerIdx = i; dayCols = cols; break; }
    }
    if (headerIdx < 0) return { rows: [], errors: [{ row_no: 0, error: "未识别到星期列，请使用“星期一…”或“周一…”表头" }] };
    const firstDayCol = Math.min(...Object.values(dayCols));
    const periodTimes = { "1-2": ["08:00", "09:40"], "3-4": ["10:00", "11:40"], "5-6": ["13:30", "15:10"], "7-8": ["15:30", "17:10"], "9-10": ["18:00", "19:40"] };
    const parseW = (v) => {
      const t = String(v || "").replace(/第|周|／|\//g, "").trim();
      if (!t) return null;
      const out = [];
      t.split(/[,，、;；]/).forEach((part) => {
        const m = part.match(/^([0-9]+)\s*[-~至]\s*([0-9]+)$/);
        if (m) { const a = Number(m[1]), b = Number(m[2]); if (a >= 1 && b <= 30 && b >= a) out.push([a, b]); return; }
        const n = Number(part);
        if (Number.isInteger(n) && n >= 1 && n <= 30) out.push([n, n]);
      });
      return out.length ? out : null;
    };
    const teacherText = (block) => {
      const explicit = block.match(/(?:任课教师|授课教师|教师)\s*[:：]?\s*([^\s\[\]（）()]+)/);
      if (explicit) return explicit[1];
      // 周课表常见写法：“付慧慧[实验]”“吴迪[理论]”，姓名直接跟在课程下一行。
      const inline = block.match(/(?:^|\n)\s*([\u4e00-\u9fa5·]{2,12})\s*[\[（(](理论|实验|实践|实训)[\]）)]/);
      return inline ? inline[1] : "";
    };
    const topText = matrix.slice(0, headerIdx).map((r) => r.map((x) => String(x || "")).join(" ")).join(" ").trim();
    const knownClasses = A.store.classes.slice().sort((a, b) => String(b.name).length - String(a.name).length);
    const titleKnown = knownClasses.find((c) => topText.includes(c.name));
    const titleToken = topText.split(/\s+/).find((t) => /^[\u4e00-\u9fa5]{2,14}\d{2,4}(?:班)?$/.test(t)) || "";
    const fallbackClass = defaultClassId ? A.store.classes.find((c) => c.id === defaultClassId) : null;
    const inferredClass = titleKnown || fallbackClass;
    const inferredClassName = inferredClass?.name || titleToken || "";

    matrix.slice(headerIdx + 1).forEach((r, idx) => {
      const rowNo = headerIdx + idx + 2;
      const label = r.slice(0, firstDayCol).map((x) => String(x || "")).join(" ");
      const rowPeriodMatch = label.match(/(\d+)\s*[-~至]\s*(\d+)\s*节/);
      const rowPeriod = rowPeriodMatch ? `${rowPeriodMatch[1]}-${rowPeriodMatch[2]}` : "";
      const rowStart = (label.match(/(\d{1,2}):(\d{2})/) || [])[0] || "";
      Object.keys(dayCols).forEach((key) => {
        const wd = Number(key);
        const cell = String(r[dayCols[key]] || "").replace(/\r/g, "").trim();
        if (!cell) return;
        // 先按空行切：这张表同一格里两门课之间就是空行；没有空行时再按 [x-y周] 切分。
        const blankBlocks = cell.split(/\n\s*\n+/).map((x) => x.trim()).filter(Boolean);
        const marks = [...cell.matchAll(/\[\s*[0-9]+(?:\s*[-~至]\s*[0-9]+)?(?:\s*[,，、]\s*[0-9]+(?:\s*[-~至]\s*[0-9]+)?)*\s*周\s*\]/g)];
        const blocks = [];
        if (blankBlocks.length > 1) {
          blocks.push(...blankBlocks);
        } else if (marks.length) {
          let from = 0;
          for (const m of marks) { blocks.push(cell.slice(from, m.index + m[0].length)); from = m.index + m[0].length; }
          const tail = cell.slice(from).trim();
          if (tail) {
            if (blocks.length && /^[\[\]\d\s\-~至节]+$/.test(tail)) blocks[blocks.length - 1] += tail;
            else blocks.push(tail);
          }
        } else {
          blocks.push(...blankBlocks);
        }
        blocks.filter(Boolean).forEach((block) => {
          const lines = block.split(/\n/).map((x) => x.trim()).filter(Boolean);
          if (!lines.length) return;
          const weekMatch = block.match(/\[?\s*([0-9]+(?:\s*[-~至]\s*[0-9]+)?(?:\s*[,，、]\s*[0-9]+(?:\s*[-~至]\s*[0-9]+)?)*)\s*周\s*\]?/);
          const we = parseW(weekMatch?.[1] || "");
          if (!we) { errors.push({ row_no: rowNo, error: `未识别周次：${lines.join(" / ")}` }); return; }
          const pMatch = block.match(/\[?\s*(\d+)\s*[-~至]\s*(\d+)\s*节\s*\]?/);
          const period = pMatch ? `${pMatch[1]}-${pMatch[2]}` : (rowPeriod || "");
          const times = periodTimes[period] || (() => {
            const t = rowStart; if (!t) return null;
            const h = Number(t.slice(0, 2)), mi = Number(t.slice(3, 5));
            return [t, `${String(h + 2).padStart(2, "0")}:${String(mi).padStart(2, "0")}`];
          })();
          if (!period || !times) { errors.push({ row_no: rowNo, error: `未识别节次：${lines.join(" / ")}` }); return; }
          const blockClass = knownClasses.find((c) => block.includes(c.name));
          const cls = blockClass || inferredClass;
          const className = cls?.name || inferredClassName;
          if (!cls && !className) { errors.push({ row_no: rowNo, error: `未识别班级：请在表格标题写明班级，或在上方选择班级` }); return; }
          const roomLine = lines.find((l) => /(教学楼|实训楼|实验楼|实训室|实验室|机房|体育馆|体育场|操场|教室|会议室|报告厅|基地|车间)/.test(l));
          const room = roomLine ? roomLine.replace(/\[[^\]]*\]/g, "").replace(/（[^）]*）/g, "").trim() : "";
          const isMeta = (l) => /[\[（(]?\s*\d+\s*人\s*[\]）)]?/.test(l)
            || /[\[\s]*\d+\s*[-~至]\s*\d+\s*周/.test(l)
            || /[\[\s]*\d+\s*[-~至]\s*\d+\s*节/.test(l)
            || /^[\[（(]\s*(理论|实践|实验|实训)\s*[\]）)]$/.test(l)
            || /(任课教师|授课教师|教师)/.test(l)
            || /^[\u4e00-\u9fa5·]{2,12}\s*[\[（(](理论|实验|实践|实训)[\]）)]$/.test(l)
            || (className && l === className);
          const isRoom = (l) => /(教学楼|实训楼|实验楼|实训室|实验室|机房|体育馆|体育场|操场|教室|会议室|报告厅|基地|车间)/.test(l);
          const course = lines.find((l) => !isMeta(l) && !isRoom(l)) || "";
          if (!course) { errors.push({ row_no: rowNo, error: `未识别课程：${lines.join(" / ")}` }); return; }
          const tName = teacherText(block);
          const teacher = A.store.users.find((u) => u.login_no === tName) || A.store.users.find((u) => u.full_name === tName);
          const teacherId = teacher?.id || (!tName ? defaultTeacherId : null) || null;
          we.forEach(([ws, wEnd]) => rows.push({
            class_id: cls?.id || null, class_name: className,
            teacher_id: teacherId, teacher_text: tName || null,
            course_name: course, room_text: room,
            weekday: wd, start_time: times[0], end_time: times[1], weeks_start: ws, weeks_end: wEnd,
          }));
        });
      });
    });
    const seen = new Set();
    const unique = rows.filter((r) => {
      const k = [r.class_id || r.class_name, r.teacher_id || r.teacher_text || "", r.course_name, r.weekday, r.start_time, r.end_time, r.weeks_start, r.weeks_end].join("|");
      if (seen.has(k)) return false;
      seen.add(k); return true;
    });
    return { rows: unique, errors };
  }

  function downloadScheduleTemplate(A) {
    const a = document.createElement("a");
    a.href = "assets/templates/schedule-template.xlsx";
    a.download = "课表导入模板_按班级周课表.xlsx";
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast("模板已下载：按图片格式填写第一张“课程表”，第二张是填写示例", "ok");
  }

  function importSchedule(A) {
    let gridMatrix = null;
    const defaultTeacher = h("select", { class: "select", id: "schedule-default-teacher" },
      selectOptions(A.store.users.filter((u) => u.role === "teacher").map((u) => ({ value: u.id, label: `${u.full_name} · ${u.login_no}` })), "", "未指定教师（保留姓名，可后补账号）"));
    const defaultClass = h("select", { class: "select", id: "schedule-default-class" },
      selectOptions(A.store.classes.map((c) => ({ value: c.id, label: c.name })), "", "按表格标题识别班级"));
    const replaceClass = h("input", { type: "checkbox", id: "schedule-replace-class", checked: true });
    const upsertExisting = h("input", { type: "checkbox", id: "schedule-upsert-existing", onchange: (e) => { if (e.target.checked) replaceClass.checked = false; } });
    replaceClass.addEventListener("change", () => { if (replaceClass.checked) upsertExisting.checked = false; });
    const textarea = h("textarea", { class: "textarea", id: "schedule-import", placeholder: "学期,周次,星期,节次,开始时间,结束时间,班级,课程,教师工号,教室\n2026-2027-1,1-18,1,1-2,08:00,09:40,2025级护理1班,基础护理学,T2026001,A101" });
    const file = h("input", { type: "file", accept: ".csv,.xlsx,.xls,text/csv", class: "hidden", onchange: async (e) => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      if (/^.*\.(xlsx|xls)$/i.test(f.name)) {
        try {
          const mod = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm");
          const XLSX = mod.default || mod;
          const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          gridMatrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" });
          textarea.__gridMatrix = gridMatrix;
          const isGrid = gridMatrix.some((row) => row.filter((cell) => /星期[一二三四五六日天]|周[一二三四五六日天]/.test(String(cell || ""))).length >= 2);
          if (isGrid) {
            textarea.value = "（已读取 Excel 周课表格：同一格内可有多门课，点击“开始导入”自动拆分）";
            toast("已识别为周课表格，同一单元格多门课会分开导入", "ok");
          } else {
            gridMatrix = null; textarea.__gridMatrix = null;
            textarea.value = XLSX.utils.sheet_to_csv(sheet);
            toast("已读取 Excel 第一个工作表，请核对后导入", "ok");
          }
        } catch (err) { toast("Excel 解析失败，请另存为 CSV 后导入", "err"); }
      } else {
        gridMatrix = null; textarea.__gridMatrix = null;
        textarea.value = await f.text();
      }
    } });
    A.modal({
      title: "导入课表（带周次）", width: "760px",
      body: h("div", { class: "stack" },
        A.alert("支持两种格式：①CSV 模板一行一门课；②Excel 周课表（周一…周日为列）。可直接识别表格标题中的班级，以及“付慧慧[实验]”这种写在课程下方的教师姓名；同一格多门课会拆分。标题中的班级不存在时导入会自动建班；教师账号暂未建时先保留姓名，课表仍可使用，后续再补账号。合班课（不同班级、同课程、同教师、同教室、同星期与同节次）会自动识别为正常合班，不再报冲突。", "info"),
        h("div", { class: "flex" }, h("button", { class: "btn btn-ghost", onclick: () => downloadScheduleTemplate(A) }, "下载模板"),
          h("label", { class: "btn btn-ghost" }, "选择 Excel / CSV", file)),
        field("表格标题未识别班级时，统一指定", defaultClass),
        field("表格未写教师时，统一指定（可留空，之后补）", defaultTeacher),
        A.isAdmin() ? h("label", { class: "flex small", style: "gap:8px;align-items:center;cursor:pointer;padding:2px 0" },
          replaceClass, h("span", {}, "按班级整表覆盖：导入前先清空该班原有课表，避免重复叠加")) : null,
        h("label", { class: "flex small", style: "gap:8px;align-items:center;cursor:pointer;padding:2px 0" },
          upsertExisting, h("span", {}, "更新导入：同一班级、星期、开始/结束时间已有课，则更新课程、教师、教室和周次，不重复新增；新时间段的课照常新增")),
        textarea),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const matrix = textarea.__gridMatrix || gridMatrix;
          const parsed = matrix ? parseScheduleGrid(A, matrix, defaultTeacher.value, defaultClass.value) : parseScheduleRows(A, textarea.value);
          if (!parsed.rows.length) return toast(parsed.errors[0]?.error || "没有可导入的有效行", "err");
          try {
            if (A.demo) {
              const replaceOn = A.isAdmin() && !!document.getElementById("schedule-replace-class")?.checked;
              const target = parsed.rows[0] || {};
              if (replaceOn) {
                A.store.schedules = A.store.schedules.filter((x) => !(
                  x.semester_id === A.currentSemesterId
                  && ((target.class_id && x.class_id === target.class_id)
                    || (target.class_name && (x.class_name === target.class_name || A.store.classes.find((c) => c.id === x.class_id)?.name === target.class_name))
                )));
              }
              const upsertOn = !!document.getElementById("schedule-upsert-existing")?.checked;
              let added = 0, updated = 0;
              parsed.rows.forEach((r, i) => {
                let cls = A.store.classes.find((c) => c.id === r.class_id)
                  || A.store.classes.find((c) => c.name === r.class_name);
                if (!cls && r.class_name) {
                  cls = { id: "cls-auto-" + Date.now(), name: r.class_name, total_qty: 0, total_value: 0 };
                  A.store.classes.push(cls);
                }
                const teacher = A.store.users.find((u) => u.id === r.teacher_id);
                const classId = cls?.id || null;
                const existing = (upsertOn && !replaceOn) ? A.store.schedules.find((x) => x.semester_id === A.currentSemesterId && (x.class_id === classId || x.class_name === (cls?.name || r.class_name)) && Number(x.weekday) === Number(r.weekday) && String(x.start_time).slice(0, 5) === String(r.start_time).slice(0, 5) && String(x.end_time).slice(0, 5) === String(r.end_time).slice(0, 5)) : null;
                if (existing) {
                  Object.assign(existing, { ...r, class_id: classId, class_name: cls?.name || r.class_name, teacher_name: teacher?.full_name || r.teacher_text || "未指定教师", semester_id: A.currentSemesterId });
                  updated++;
                } else {
                  A.store.schedules.push({ id: "sch-" + Date.now() + i, ...r, class_id: classId, class_name: cls?.name || r.class_name, teacher_name: teacher?.full_name || r.teacher_text || "未指定教师", semester_id: A.currentSemesterId });
                  added++;
                }
              });
              A.closeModal(); A.render();
              if (parsed.errors.length) {
                A.modal({ title: "课表导入完成", width: "640px",
                  body: h("div", { class: "stack" }, A.alert(`新增 ${added} 条，更新 ${updated} 条，失败 ${parsed.errors.length} 条。`, "warn"),
                    table([{ title: "行号", key: "row_no" }, { title: "原因", key: "error" }], parsed.errors)),
                  footer: [h("button", { class: "btn btn-primary", onclick: () => A.closeModal() }, "知道了")] });
              } else toast(`导入完成：新增 ${added} 条，更新 ${updated} 条课表`, "ok");
              return;
            }
            const replaceOn = A.isAdmin() && !!document.getElementById("schedule-replace-class")?.checked;
            const upsertOn = !!document.getElementById("schedule-upsert-existing")?.checked;
            const res = await A.invoke("schedule-import", { semester_id: A.currentSemesterId, file_name: file.files?.[0]?.name || "课表导入", rows: parsed.rows, replace_class: replaceOn, upsert_existing: upsertOn });
            await A.hydrate(); A.closeModal(); A.render();
            const d = res.data;
            A.modal({ title: "课表导入完成", width: "640px",
              body: h("div", { class: "stack" }, A.alert(`新增/更新成功 ${d.imported || 0} 条（其中更新 ${d.updated || 0} 条），冲突 ${d.conflict || 0} 条，失败 ${(d.errors || []).length} 条。`, d.conflict ? "warn" : "ok"),
                (d.errors || []).length ? table([{ title: "行号", key: "row_no" }, { title: "原因", key: "error" }], d.errors) : null),
              footer: [h("button", { class: "btn btn-primary", onclick: () => A.closeModal() }, "知道了")] });
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "开始导入")],
    });
  }

  async function exportSchedule(A) {
    const semesterId = A.currentSemesterId;
    const rows = (A.store.schedules || []).filter((s) => !s.semester_id || s.semester_id === semesterId);
    const pName = (id) => (A.store.users || []).find((x) => x.id === id);
    const cName = (id) => (A.store.classes || []).find((x) => x.id === id)?.name || "";
    const detailHeader = ["学期", "周次", "星期", "节次", "开始时间", "结束时间", "班级", "课程名称", "教师工号", "教室"];
    const detailRows = rows.map((s) => [
      A.currentSemesterName || "2026-2027-1",
      `${s.weeks_start || 1}-${Math.min(20, s.weeks_end || 20)}`,
      `星期${"一二三四五六日"[Number(s.weekday || 1) - 1] || "一"}`,
      schedulePeriodKey(s) || "1-2",
      String(s.start_time || "").slice(0, 5),
      String(s.end_time || "").slice(0, 5),
      cName(s.class_id),
      s.course_name,
      pName(s.teacher_id)?.login_no || s.teacher_name || s.teacher_text || "",
      s.room_text || "",
    ]);

    if (!rows.length) {
      toast("当前学期没有可导出的课表", "err");
      return;
    }

    try {
      const mod = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm");
      const XLSX = mod.default || mod;
      const wb = XLSX.utils.book_new();

      // 第一张表严格使用导入模板字段，导出后可直接再次导入
      const detail = XLSX.utils.aoa_to_sheet([detailHeader, ...detailRows]);
      detail["!cols"] = [14, 10, 8, 8, 10, 10, 18, 20, 12, 18].map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(wb, detail, "课表明细");

      // 第二张表还原周课表视图，便于直接查看和打印
      const days = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"];
      const groups = new Map();
      rows.forEach((s) => {
        const start = String(s.start_time || "").slice(0, 5);
        const end = String(s.end_time || "").slice(0, 5);
        const period = schedulePeriodKey(s) || "1-2";
        const key = `${period}|${start}|${end}`;
        if (!groups.has(key)) groups.set(key, { period, start, end, cells: days.map(() => []) });
        const item = groups.get(key);
        const cls = cName(s.class_id);
        const teacher = pName(s.teacher_id);
        const block = [
          s.course_name,
          s.room_text || "",
          teacher?.login_no ? `教师: ${teacher.login_no}` : (s.teacher_name ? `教师: ${s.teacher_name}` : ""),
          cls,
          `[${s.weeks_start || 1}-${Math.min(20, s.weeks_end || 20)}周][${schedulePeriodKey(s) || "1-2"}节]`,
        ].filter(Boolean).join("\n");
        const idx = Math.max(0, Math.min(6, Number(s.weekday || 1) - 1));
        item.cells[idx].push(block);
      });
      const sorted = [...groups.values()].sort((a, b) => String(a.start).localeCompare(String(b.start)));
      const grid = [["节次 / 时间", ...days]];
      sorted.forEach((g) => {
        grid.push([`第${g.period}节 ${g.start}-${g.end}`, ...g.cells.map((blocks) => blocks.join("\n\n"))]);
      });
      const sheet = XLSX.utils.aoa_to_sheet(grid);
      sheet["!cols"] = [18, 24, 24, 24, 24, 24, 24, 24].map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(wb, sheet, "周课表");

      XLSX.writeFile(wb, `课表_${A.currentSemesterName}_${new Date().toISOString().slice(0, 10)}.xlsx`, { compression: true });
      A.demoLog("导出", "课表", `${rows.length} 行 Excel`);
      toast("已导出 Excel：第一张“课表明细”可直接重新导入，第二张为周课表", "ok");
    } catch (e) {
      // 离线或 CDN 不可用时退回同字段 CSV，仍保证能重新导入
      downloadCsv(`课表_${A.currentSemesterName}_导入格式.csv`, detailHeader, detailRows);
      A.demoLog("导出", "课表", `${rows.length} 行 CSV`);
      toast("Excel 组件加载失败，已导出可直接导入的 CSV", "warn");
    }
  }

  /* ---------------- 调窜课 ---------------- */
  A.views.changes = function (A) {
    const st = A.store;
    A.ui.changes = A.ui.changes || { status: "" };
    const rows = st.changes.filter((x) => !A.ui.changes.status || x.status === A.ui.changes.status);
    const pending = st.changes.filter((x) => ["pending_academic", "pending_admin"].includes(x.status));
    return h("div", {},
      page("调窜课", "教师实时申请；教务 → 管理员两级审批；提交即冻结", [
        (A.isTeacher() || A.isAdmin()) && A.canOperate("changes") ? h("button", { class: "btn btn-primary", onclick: () => changeForm(A) }, A.isAdmin() ? "代教师申请调窜课" : "申请调窜课") : null,
        h("button", { class: "btn btn-ghost", onclick: () => exportChanges(A, rows) }, "导出"),
      ]),
      pending.length ? A.alert(`当前冻结 ${pending.length} 组：${pending.map((x) => `${x.class_name} / ${x.teacher_name}`).join("；")}。冻结期间课表导入需管理员确认，冲突放行不得绕过冻结。`, "warn") : null,
      h("div", { class: "grid grid-4 mt-16" },
        stat("待教务审核", st.changes.filter((x) => x.status === "pending_academic").length, "①", "教务子角色处理", "warn"),
        stat("待管理员终审", st.changes.filter((x) => x.status === "pending_admin").length, "②", "终审通过后更新课表"),
        stat("已通过", st.changes.filter((x) => x.status === "approved").length, "✓", "已写 override"),
        stat("冻结中", pending.length, "❄", "按班级 + 教师")),
      h("div", { class: "card mt-16" },
        filterBar(A, [
          h("select", { class: "select", onchange: (e) => { A.ui.changes.status = e.target.value; A.render(); } },
            selectOptions([{ value: "pending_academic", label: "待教务审核" }, { value: "pending_admin", label: "待管理员终审" }, { value: "approved", label: "已通过" }, { value: "rejected", label: "已驳回" }], A.ui.changes.status, "全部状态")),
          h("span", { class: "spacer" }), h("span", { class: "small muted" }, `共 ${rows.length} 条`),
        ]),
        table([
          { title: "申请人", render: (x) => h("div", {}, h("b", {}, x.teacher_name), h("div", { class: "small muted" }, x.class_name)) },
          { title: "课程", key: "course_name" },
          { title: "原时间 → 目标时间", render: (x) => h("div", { class: "small" }, h("div", {}, `${x.original_date} ${String(x.original_start || "").slice(0,5)}-${String(x.original_end || "").slice(0,5)}`), h("div", { class: "muted" }, `→ ${x.target_date} ${x.target_start}-${x.target_end}`)) },
          { title: "原因", key: "reason", render: (x) => h("span", { class: "small" }, x.reason) },
          { title: "状态", render: (x) => b(x.status) },
          { title: "", render: (x) => h("div", { class: "flex" },
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => changeDetail(A, x) }, "详情"),
            x.status === "pending_academic" && (A.isAcademic() || A.isAdmin()) && A.canOperate("changes") ? h("button", { class: "btn btn-sm btn-primary", onclick: () => reviewChange(A, x, "academic") }, A.isAdmin() ? "审核通过" : "教务通过") : null,
            x.status === "pending_admin" && A.isAdmin() ? h("button", { class: "btn btn-sm btn-primary", onclick: () => reviewChange(A, x, "admin") }, "终审通过") : null,
            ["pending_academic", "pending_admin"].includes(x.status) && A.isAdmin() ? h("button", { class: "btn btn-sm btn-danger", onclick: () => rejectChange(A, x) }, "驳回") : null), width: "190px" },
        ], rows, { empty: "没有调窜课申请" })));
  };

  function changeDetail(A, x) {
    openDetail(A, `调窜课 · ${x.course_name}`,
      h("div", { class: "stack" }, detailGrid([["申请人", x.teacher_name], ["班级", x.class_name], ["课程", x.course_name], ["原时间", `${x.original_date} ${String(x.original_start || "").slice(0,5)}-${String(x.original_end || "").slice(0,5)}`], ["目标时间", `${x.target_date} ${x.target_start}-${x.target_end}`], ["周次", x.schedule_id ? scheduleWeekText(A.store.schedules.find((s) => s.id === x.schedule_id) || {}) : "—"], ["状态", b(x.status)]]),
        h("div", {}, h("label", { class: "small muted" }, "申请原因"), h("p", {}, x.reason)),
        h("div", { class: "timeline" },
          h("div", { class: "tl-item" }, h("b", {}, "教师提交 · 冻结班级 + 教师"), h("div", { class: "tl-meta" }, fmtDateTime(x.created_at))),
          ["pending_admin", "approved"].includes(x.status) ? h("div", { class: "tl-item" }, h("b", {}, "教务审核通过"), h("div", { class: "tl-meta" }, "李文静")) : null,
          x.status === "approved" ? h("div", { class: "tl-item" }, h("b", {}, "管理员终审通过 · 写入 override"), h("div", { class: "tl-meta" }, "姜阳")) : null)),
      [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭")]);
  }

  function reviewChange(A, x, level) {
    confirm(A, level === "academic" ? (A.isAdmin() ? "审核通过并转终审？" : "教务审核通过？") : "终审通过？", level === "academic" ? "通过后转管理员终审，冻结持续。" : "通过后更新课表 override，并解除冻结。", () => {
      A.action({
        fn: "schedule-change-review", body: { change_id: x.id, level, decision: "approve" },
        demo: () => { x.status = level === "academic" ? "pending_admin" : "approved"; },
        action: "审核", module: "调窜课", detail: `${x.course_name} ${level}`, success: "审核已通过",
      });
    }, "通过");
  }
  function rejectChange(A, x) {
    confirm(A, "确认驳回？", "驳回后解除冻结，原课表不变。", () => {
      A.action({ fn: "schedule-change-review", body: { change_id: x.id, decision: "reject" }, demo: () => { x.status = "rejected"; }, action: "驳回", module: "调窜课", detail: x.course_name, success: "已驳回" });
    }, "驳回");
  }

  function nextScheduleDate(A, s, from = new Date()) {
    const d = new Date(from); d.setHours(0, 0, 0, 0);
    for (let i = 0; i < 84; i++) {
      const wd = d.getDay() === 0 ? 7 : d.getDay();
      if (wd === Number(s.weekday) && scheduleInWeek(s, semesterWeekNo(A, d))) {
        const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
        return `${y}-${m}-${day}`;
      }
      d.setDate(d.getDate() + 1);
    }
    return new Date().toISOString().slice(0, 10);
  }

  function changeForm(A) {
    const candidates = A.store.schedules.filter((s) => (!s.semester_id || s.semester_id === A.currentSemesterId)
      && (A.isAdmin() || s.teacher_id === A.profile.id));
    if (!candidates.length) return toast("当前学期没有可选的课表条目，请先导入课表", "err");
    const scheduleSel = h("select", { class: "select" }, selectOptions(candidates.map((s) => {
      const c = A.store.classes.find((x) => x.id === s.class_id);
      const t = A.store.users.find((x) => x.id === s.teacher_id);
      return { value: s.id, label: `${s.course_name} · ${c?.name || "—"} · ${s.weekday ? "周" + "一二三四五六日"[s.weekday - 1] : ""}${schedulePeriodKey(s) || ""} · ${scheduleWeekText(s)} · ${t?.full_name || s.teacher_name || ""}` };
    }), "", "选择具体课表条目"));
    const cls = h("select", { class: "select" }, selectOptions(A.store.classes.map((c) => ({ value: c.id, label: c.name })), "", "选择班级"));
    const course = h("input", { class: "input", placeholder: "课程名称" });
    const original = h("input", { class: "input", type: "date", value: new Date().toISOString().slice(0, 10) });
    const target = h("input", { class: "input", type: "date", value: new Date(Date.now() + 86400000).toISOString().slice(0, 10) });
    const start = h("input", { class: "input", type: "time", value: "10:00" });
    const end = h("input", { class: "input", type: "time", value: "11:40" });
    const reason = h("textarea", { class: "textarea", placeholder: "调窜课原因" });
    const info = h("div", { class: "small muted" }, "先选择周模板上的具体课，原上课日期会自动匹配该课的星期与周次范围。");
    const syncSchedule = () => {
      const s = candidates.find((x) => x.id === scheduleSel.value);
      if (!s) return;
      cls.value = s.class_id; course.value = s.course_name;
      original.value = nextScheduleDate(A, s);
      start.value = String(s.start_time || "").slice(0, 5) || "10:00";
      end.value = String(s.end_time || "").slice(0, 5) || "11:40";
      info.textContent = `已关联课表：${s.course_name} · 周${"一二三四五六日"[s.weekday - 1] || ""} ${schedulePeriodKey(s) || ""} · ${scheduleWeekText(s)}；原上课日期建议 ${original.value}`;
    };
    scheduleSel.addEventListener("change", syncSchedule);
    const courses = [...new Set(A.store.schedules.map((s) => s.course_name))];
    A.modal({
      title: A.isAdmin() ? "代教师申请调窜课" : "申请调窜课", width: "680px",
      body: h("div", { class: "stack" }, A.alert(A.isAdmin()
        ? "管理员可以代任意教师选择其课表条目提交；提交后仍按“教务审核 → 管理员终审”流转，并立即冻结该班级与教师。"
        : "提交后立即冻结该班级与教师，两级审批完成前不得导入课表或特批冲突。申请必须绑定一条具体课表条目。", "warn"),
        h("datalist", { id: "course-list" }, courses.map((c) => h("option", { value: c }))),
        field("选择课表条目", scheduleSel), info, field("班级", cls), field("课程名称", course), field("原上课日期", original), field("目标日期", target),
        h("div", { class: "grid grid-2" }, field("目标开始时间", start), field("目标结束时间", end)), field("原因", reason)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const s = candidates.find((x) => x.id === scheduleSel.value);
          if (!s) return toast("请选择具体课表条目", "err");
          if (!cls.value || !course.value.trim() || !original.value || !target.value || !reason.value.trim()) return toast("课表条目、班级、课程、日期和原因必填", "err");
          if (cls.value !== s.class_id) return toast("班级与所选课表条目不匹配", "err");
          if (!end.value || end.value <= start.value) return toast("目标结束时间必须晚于开始时间", "err");
          const c = A.store.classes.find((x) => x.id === cls.value);
          const teacherId = s.teacher_id || (A.isTeacher() ? A.profile.id : null);
          if (!teacherId) return toast("该课表条目尚未指定教师，无法代为申请调窜课", "err");
          const teacher = A.store.users.find((x) => x.id === teacherId);
          const payload = {
            semester_id: A.currentSemesterId, teacher_id: teacherId, class_id: c.id,
            course_name: course.value.trim(), schedule_id: s.id, original_date: original.value,
            original_start: String(s.start_time || "").slice(0, 5) || null, original_end: String(s.end_time || "").slice(0, 5) || null,
            target_date: target.value, target_start: start.value, target_end: end.value, reason: reason.value.trim(),
            status: "pending_academic",
          };
          try {
            if (A.demo) {
              A.store.changes.unshift({ id: "chg-" + Date.now(), teacher_id: teacherId, teacher_name: teacher?.full_name || s.teacher_name || "—", class_id: c.id, class_name: c.name, ...payload, created_at: new Date().toISOString() });
              A.demoLog("提交", "调窜课", course.value);
              A.closeModal(); A.render(); return toast("已提交并冻结，等待教务审核", "ok");
            }
            const { error } = await A.client.from("schedule_changes").insert(payload);
            if (error) throw error;
            await A.hydrate();
            A.closeModal(); A.render(); toast("已提交并冻结，等待教务审核", "ok");
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "提交并冻结")],
    });
  }

  function exportChanges(A, rows) {
    downloadCsv("调窜课申请.csv", ["申请人", "班级", "课程", "周次", "原日期", "原开始", "原结束", "目标日期", "目标开始", "目标结束", "原因", "状态"],
      rows.map((x) => [x.teacher_name, x.class_name, x.course_name, x.schedule_id ? scheduleWeekText(A.store.schedules.find((s) => s.id === x.schedule_id) || {}) : "", x.original_date, x.original_start, x.original_end, x.target_date, x.target_start, x.target_end, x.reason, x.status]));
    A.demoLog("导出", "调窜课", `${rows.length} 行`);
    toast("已导出", "ok");
  }

  /* ---------------- 出勤 ---------------- */
  A.views.attendance = function (A) {
    const st = A.store;
    A.ui.att = A.ui.att || { class: "", course: "", date: new Date().toISOString().slice(0, 10), period: "1-2节" };
    const ui = A.ui.att;
    if (!ui.period) ui.period = "1-2节";
    if (!ui.class || !st.classes.some((c) => c.id === ui.class)) ui.class = st.classes[0]?.id || "";
    const isStudent = A.isStudent();
    if (isStudent) {
      if (!A.demo) A.loadMyAttendance();
      const records = A.demo ? [
        { attend_date: "2026-12-02", course_name: "基础护理学", period: "1-2节", status: "present", note: "默认出勤" },
        { attend_date: "2026-12-01", course_name: "健康评估", period: "3-4节", status: "late", note: "迟到 8 分钟" },
        { attend_date: "2026-11-30", course_name: "基础护理学", period: "1-2节", status: "excused", note: "病假（已审批）" },
      ] : (A.myAttendance || []);
      const full = A.myAttendanceStats || null;
      const summary = full ? {
        present: full.present, late: full.late + full.early, absent: full.absent, excused: full.excused, total: full.total,
      } : {
        present: records.filter((x) => x.status === "present").length,
        late: records.filter((x) => x.status === "late" || x.status === "early_leave").length,
        absent: records.filter((x) => x.status === "absent").length,
        excused: records.filter((x) => x.status === "excused").length,
        total: records.length,
      };
      const rate = summary.total ? Math.round((summary.present + summary.late) / summary.total * 100) : null;
      return h("div", {}, page("我的出勤", "每节课一条记录，明细永久保存在后台；导出为本人全部历史", [
        h("button", { class: "btn btn-ghost", onclick: () => exportAttendanceAll(A) }, "导出全部历史"),
      ]),
        A.alert("页面只展示最近记录，完整历史不会删除；导出时会读取后台全部出勤明细。", "info"),
        h("div", { class: "grid grid-4" },
          stat("累计出勤率", rate === null ? "—" : `${rate}%`, "◔", `${summary.total} 条明细`),
          stat("出勤 / 迟到早退", `${summary.present} / ${summary.late}`, "✓", "迟到早退计入出勤率"),
          stat("缺勤", summary.absent, "×", "需重点核查", "danger"),
          stat("准假", summary.excused, "◔", "请假通过后联动", "info")),
        h("div", { class: "card mt-16" }, card(`最近出勤明细（${records.length} 条）`, table([
          { title: "日期", render: (r) => r.attend_date },
          { title: "课程", key: "course_name" },
          { title: "节次", render: (r) => r.period || "全天" },
          { title: "状态", render: (r) => b(r.status) },
          { title: "备注", render: (r) => r.note || "—" },
        ], records, { empty: "暂无已保存记录；教师上报后显示在这里" }), { tight: true })));
    }

    const key = `${ui.class}|${ui.date}|${ui.course}|${ui.period}`;
    let roster;
    if (A.demo) {
      roster = (st.roster || []).filter((r) => r.class_id === ui.class).map((r) => ({
        ...r, status: "present", note: "",
      }));
      if (!roster.length) roster = (st.roster || []).map((r) => ({ ...r, status: "present", note: "" }));
    } else {
      const records = new Map(((A.attKey === key && A.attRecords) || []).map((x) => [x.student_id, x]));
      roster = (st.users || []).filter((u) => u.role === "student" && u.class_id === ui.class).map((u) => ({
        student_id: u.id, login_no: u.login_no, full_name: u.full_name, class_id: u.class_id,
        status: records.get(u.id)?.status || "present",
        note: records.get(u.id)?.note || "",
      }));
    }
    if (!A.demo) A.loadAttendance(ui);

    const summary = {
      present: roster.filter((x) => x.status === "present").length,
      late: roster.filter((x) => x.status === "late").length,
      early: roster.filter((x) => x.status === "early_leave" || x.status === "early").length,
      absent: roster.filter((x) => x.status === "absent").length,
      excused: roster.filter((x) => x.status === "excused").length,
    };
    const anomalies = summary.late + summary.early + summary.absent + summary.excused;
    const attended = summary.present + summary.late + summary.early;
    const pct = roster.length ? Math.round(attended / roster.length * 100) : 0;
    const canUpload = A.canOperate("attendance");
    if (!A.demo) A.loadAttendanceSessions();
    return h("div", {},
      page("出勤记录", "每节课保存为一条场次，学生明细永久留存；导出读取全部历史", [
        A.isAdmin() ? h("button", { class: "btn btn-ghost", onclick: () => grantModal(A) }, "上传白名单") : null,
        h("button", { class: "btn btn-ghost", onclick: () => exportAttendanceAll(A) }, "导出全部历史"),
        canUpload ? h("button", { class: "btn btn-ghost", disabled: !roster.length, onclick: () => saveAllPresent(A, roster) }, "全部出勤并保存") : null,
        canUpload ? h("button", { class: "btn btn-primary", disabled: !roster.length, onclick: () => saveAttendance(A, roster) }, "保存本节课") : null,
      ]),
      A.alert("一节课 = 班级 + 课程 + 日期 + 节次，对应一条考勤场次；全部出勤也能直接保存，每个学生的状态是一条明细，全部永久保存在后台。", "info"),
      h("div", { class: "grid grid-4" },
        stat("应到", roster.length, "人", "本班学生"),
        stat("出勤率", `${pct}%`, "✓", `${attended} 人计入出勤`),
        stat("异常上报", anomalies, "!", "迟到 / 早退 / 缺勤 / 准假", "warn"),
        stat("缺勤", summary.absent, "×", "重点核查", "danger")),
      h("div", { class: "card mt-16" },
        filterBar(A, [
          h("select", { class: "select", onchange: (e) => { ui.class = e.target.value; A.render(); } }, selectOptions(st.classes.map((c) => ({ value: c.id, label: c.name })), ui.class)),
          h("input", { class: "input", list: "att-course", value: ui.course, oninput: (e) => { ui.course = e.target.value; }, onchange: (e) => { ui.course = e.target.value; }, placeholder: "课程名称（必填）" }),
          h("datalist", { id: "att-course" }, [...new Set(st.schedules.map((s) => s.course_name))].map((c) => h("option", { value: c }))),
          h("select", { class: "select", style: "width:120px", onchange: (e) => { ui.period = e.target.value; A.render(); } },
            selectOptions(["1-2节", "3-4节", "5-6节", "7-8节", "9-10节", "晚自习", "全天"], ui.period)),
          h("input", { class: "input", type: "date", value: ui.date, oninput: (e) => { ui.date = e.target.value; }, onchange: (e) => { ui.date = e.target.value; } }),
          canUpload ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => setAllAttendance(A, roster, "present") }, "全部出勤") : null,
          canUpload ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => setAllAttendance(A, roster, "absent") }, "全部缺勤") : null,
          h("span", { class: "spacer" }),
          canUpload ? h("span", { class: "badge ok" }, "可上报") : h("span", { class: "badge gray" }, "只读"),
        ]),
        table([
          { title: "学号", render: (r) => h("span", { class: "mono small" }, r.login_no) },
          { title: "姓名", render: (r) => h("b", {}, r.full_name) },
          { title: "班级", render: () => st.classes.find((c) => c.id === ui.class)?.name || "—" },
          { title: "状态", render: (r) => h("select", { class: "select", "data-att-status": "1", style: "padding:4px 8px", disabled: !canUpload, onchange: (e) => { r.status = e.target.value; } },
            selectOptions([{ value: "present", label: "出勤（默认）" }, { value: "late", label: "迟到" }, { value: "early_leave", label: "早退" }, { value: "absent", label: "缺勤" }, { value: "excused", label: "准假" }], r.status)) },
          { title: "异常备注", render: (r) => h("input", { class: "input", style: "padding:4px 8px", value: r.note || "", placeholder: "仅异常时填写", disabled: !canUpload, onchange: (e) => { r.note = e.target.value; } }) },
        ], roster, { empty: "该班暂无学生；请先在“用户与权限”创建学生账号" }),
        h("div", { class: "table-foot" }, h("span", {}, `课程：${ui.course || "未选择"} · 节次：${ui.period} · 日期：${ui.date}`), h("span", { class: "badge ok" }, `出勤 ${summary.present} 人`), h("span", { class: "badge warn" }, `异常 ${anomalies} 人`))),
      h("div", { class: "card mt-16" },
        h("div", { class: "card-head" },
          h("div", {}, h("h3", {}, "近期考勤记录"), h("span", { class: "sub" }, "每节课一条场次 · 最近 40 条 · 点击查看学生明细")),
          A.demo ? null : h("button", { class: "btn btn-sm btn-ghost", onclick: () => { A.attSessionsLoaded = false; A.loadAttendanceSessions(true); toast("正在刷新近期记录"); } }, "刷新")),
        table([
          { title: "日期", render: (r) => h("span", { class: "mono small" }, r.attend_date) },
          { title: "班级", render: (r) => r.class_name || st.classes.find((c) => c.id === r.class_id)?.name || "—" },
          { title: "课程 / 节次", render: (r) => h("div", {}, h("b", {}, r.course_name), h("div", { class: "small muted" }, r.period || "全天")) },
          { title: "应到", align: "right", render: (r) => num(r.total_count) },
          { title: "出勤率", align: "right", render: (r) => {
            const v = r.total_count ? Math.round(Number(r.attendance_rate || 0) * 100) : 0;
            return h("span", { class: "badge " + (v >= 90 ? "ok" : v >= 70 ? "warn" : "danger") }, `${v}%`);
          } },
          { title: "缺勤", align: "right", render: (r) => h("span", { class: "strong", style: Number(r.absent_count) ? "color:#b91c1c" : "" }, num(r.absent_count)) },
          { title: "准假", align: "right", render: (r) => num(r.excused_count) },
          { title: "操作人", render: (r) => r.recorded_by_name || st.users.find((u) => u.id === r.recorded_by)?.full_name || "—" },
          { title: "保存时间", render: (r) => fmtDateTime(r.updated_at || r.first_recorded_at) },
          { title: "", render: (r) => h("div", { class: "flex" },
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => viewAttendanceSession(A, r) }, "查看"),
            A.canOperate("attendance") && !A.demo ? h("button", { class: "btn btn-sm btn-danger", onclick: () => deleteAttendanceSession(A, r) }, "删除") : null) },
        ], A.demo ? [{
          id: "demo-att", class_name: "2025级护理1班", course_name: "基础护理学", period: "1-2节",
          attend_date: "2026-12-02", total_count: 42, attendance_rate: 0.93, absent_count: 2,
          excused_count: 1, recorded_by_name: "王雅琴", updated_at: "2026-12-02T08:00:00Z",
        }] : (A.attSessions || []), { empty: "暂无已保存场次；保存本节课后出现在这里" })),
      h("div", { class: "grid grid-2 mt-16" },
        card("上报规则", h("div", { class: "stack small" },
          h("div", { class: "flex-between" }, h("span", {}, "默认状态"), h("span", { class: "badge ok" }, "出勤")),
          h("div", { class: "flex-between" }, h("span", {}, "需要手动改"), h("span", { class: "tag" }, "迟到 / 早退 / 缺勤 / 准假")),
          h("div", { class: "flex-between" }, h("span", {}, "请假已通过"), h("span", { class: "tag" }, "自动准假")),
          A.alert("同一班级 + 课程 + 日期 + 节次再次保存会覆盖本节课明细；换节次会新增一条场次。", "info"))),
        card("上传权限", h("div", { class: "stack small" },
          h("div", { class: "flex-between" }, h("span", {}, "教师上报"), h("span", { class: "badge ok" }, "默认允许")),
          h("div", { class: "flex-between" }, h("span", {}, "学生白名单"), h("span", { class: "badge brand" }, `${(st.grants || []).length} 人`)),
          (st.grants || []).map((g) => h("div", { class: "flex-between" }, h("span", {}, g.student_name || g.student_id), h("span", { class: "tag" }, g.class_name || "本班"))),
          h("button", { class: "btn btn-sm btn-ghost", onclick: () => A.go("leave") }, "前往请假审批")))));
  };

  function saveAttendance(A, roster) {
    const ui = A.ui.att;
    if (!ui.class) return toast("请选择班级", "err");
    if (!ui.course.trim()) return toast("请填写课程名称", "err");
    if (!ui.period.trim()) return toast("请填写节次", "err");
    if (!roster.length) return toast("该班暂无学生，请先创建学生账号", "err");
    const period = ui.period.trim();
    const records = roster.map((r) => ({
      student_id: r.student_id || r.id,
      status: r.status === "early" ? "early_leave" : (r.status || "present"),
      note: r.note || null,
    }));
    A.attKey = null; A.attRecords = null;
    const done = A.action({
      fn: "attendance-save",
      body: { class_id: ui.class, semester_id: A.currentSemesterId || "11111111-1111-1111-1111-111111111101", course_name: ui.course.trim(), period, date: ui.date, records },
      demo: () => {},
      action: "上报", module: "出勤", detail: `${ui.course} ${ui.date} ${period} 异常 ${records.filter((x) => x.status !== "present").length} 人 / 应到 ${records.length} 人`,
      success: "已保存本节课：场次和全部学生明细已留存",
    });
    done.then((ok) => {
      if (ok && !A.demo) {
        A.attKey = null; A.attRecords = null;
        A.attSessionsLoaded = false;
        A.loadAttendance(ui);
        A.loadAttendanceSessions(true);
      }
    });
  }

  function saveAllPresent(A, roster) {
    if (!roster.length) return toast("该班暂无学生，请先创建学生账号", "err");
    roster.forEach((r) => { r.status = "present"; r.note = ""; });
    toast("已标记全部出勤，正在保存本节课");
    saveAttendance(A, roster);
  }

  function setAllAttendance(A, roster, status) {
    if (!roster.length) return toast("该班暂无学生", "err");
    if (status === "absent" && !confirm(`确认把本班 ${roster.length} 名学生全部标为缺勤？`)) return;
    roster.forEach((r) => { r.status = status; });
    document.querySelectorAll("[data-att-status]").forEach((el) => { el.value = status; });
    toast(status === "present" ? "已把本页全部学生设为出勤，记得保存" : "已把本页全部学生设为缺勤，记得保存", status === "present" ? "ok" : "warn");
  }


  function deleteAttendanceSession(A, row) {
    confirm(A, `删除「${row.attend_date} · ${row.course_name} · ${row.period || "全天"}」整条场次？`,
      `将同时删除该场次全部 ${num(row.total_count)} 条学生明细。删除后不可恢复，操作会记入日志。`, async () => {
        try {
          if (A.demo) {
            A.attSessions = (A.attSessions || []).filter((x) => x.id !== row.id);
            A.demoLog("删除", "出勤", `${row.course_name} ${row.attend_date}`);
            A.render(); return toast("考勤场次已删除", "ok");
          }
          await A.invoke("attendance-delete", { session_id: row.id });
          A.attSessionsLoaded = false;
          await A.loadAttendanceSessions(true);
          A.render();
          toast("考勤场次及全部明细已删除", "ok");
        } catch (e) { toast(A.humanError(e), "err"); }
      }, "确认删除");
  }

  function deleteAttendanceRecord(A, detail) {
    confirm(A, `删除 ${detail.student_name || detail.login_no || "该学生"} 的这条考勤明细？`,
      "只删除这一名学生的本节状态，其他学生明细保留；删除后不可恢复。", async () => {
        try {
          await A.invoke("attendance-delete", { record_id: detail.id });
          A.closeModal();
          A.attSessionsLoaded = false;
          await A.loadAttendanceSessions(true);
          A.render();
          toast("该条考勤明细已删除", "ok");
        } catch (e) { toast(A.humanError(e), "err"); }
      }, "确认删除");
  }

  function viewAttendanceSession(A, row) {
    const title = `${row.attend_date} · ${row.course_name} · ${row.period || "全天"}`;
    const body = h("div", { id: "att-session-body" }, h("div", { class: "empty" }, h("div", { class: "e-ico" }, "◌"), h("b", {}, "正在读取学生明细")));
    A.modal({
      title,
      width: "760px",
      body,
      footer: [
        h("button", { class: "btn btn-primary", onclick: () => {
          A.ui.att = { class: row.class_id, course: row.course_name, date: row.attend_date, period: row.period || "全天" };
          A.attKey = null; A.attRecords = null;
          A.closeModal(); A.render();
        } }, "载入到编辑"),
        h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭"),
      ],
    });
    if (A.demo) {
      document.getElementById("att-session-body")?.replaceChildren(table([
        { title: "学号", key: "login_no" }, { title: "姓名", key: "student_name" }, { title: "状态", render: (r) => b(r.status) }, { title: "备注", key: "note" },
      ], [{ login_no: "S2025001", student_name: "张三", status: "present", note: "—" }, { login_no: "S2025003", student_name: "王五", status: "absent", note: "病假未提交" }]));
      return;
    }
    A.client.from("v_attendance_detail")
      .select("*")
      .eq("session_id", row.id)
      .order("login_no", { ascending: true })
      .then(({ data, error }) => {
        const el = document.getElementById("att-session-body");
        if (!el) return;
        if (error) {
          el.replaceChildren(A.alert(`读取明细失败：${A.humanError(error)}`, "danger"));
          return;
        }
        const rows = data || [];
        el.replaceChildren(
          h("div", { class: "grid grid-4", style: "margin-bottom:12px" },
            stat("应到", row.total_count, "人"),
            stat("出勤率", `${Math.round(Number(row.attendance_rate || 0) * 100)}%`, "✓"),
            stat("缺勤", row.absent_count, "×", "", "danger"),
            stat("准假", row.excused_count, "◔", "", "info")),
          table([
            { title: "学号", render: (r) => h("span", { class: "mono small" }, r.login_no) },
            { title: "姓名", render: (r) => h("b", {}, r.student_name) },
            { title: "状态", render: (r) => b(r.status) },
            { title: "备注", render: (r) => r.note || "—" },
            { title: "录入时间", render: (r) => fmtDateTime(r.created_at) },
            A.isAdmin() ? { title: "", render: (r) => h("button", { class: "btn btn-sm btn-danger", onclick: () => deleteAttendanceRecord(A, r) }, "删除") } : null,
          ].filter(Boolean), rows, { empty: "该场次暂无学生明细" }));
      });
  }

  function grantModal(A) {
    const st = A.store;
    A.modal({
      title: "学生上传白名单",
      body: h("div", { class: "stack" },
        A.alert("教师默认可上传；管理员可指定一名或多名学生，上传范围为该生所在班。", "info"),
        table([{ title: "学生", render: (g) => g.student_name || g.student_id }, { title: "班级", render: (g) => g.class_name || "—" }, { title: "状态", render: () => b("active") }, { title: "", render: (g) => h("button", { class: "btn btn-sm btn-danger", onclick: () => { st.grants = st.grants.filter((x) => x !== g); A.demoLog("回收", "上传权限", g.student_name); A.closeModal(); A.render(); toast("已回收", "ok"); } }, "回收") }], st.grants || [], { empty: "暂无授权学生" }),
        A.isAdmin() ? h("div", { class: "flex" },
          h("select", { class: "select", id: "grant-student" }, selectOptions(st.users.filter((u) => u.role === "student").map((u) => ({ value: u.id, label: u.full_name })), "", "选择学生")),
          h("button", { class: "btn btn-primary", onclick: () => {
            const sel = document.getElementById("grant-student");
            const u = st.users.find((x) => x.id === sel.value);
            if (!u) return toast("请选择学生", "err");
            st.grants = st.grants || [];
            st.grants.push({ student_id: u.id, student_name: u.full_name, class_id: u.class_id, class_name: st.classes.find((c) => c.id === u.class_id)?.name });
            A.demoLog("授权", "上传权限", u.full_name);
            A.closeModal(); A.render(); toast("已授权", "ok");
          } }, "授权")) : null),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭")],
    });
  }

  async function exportAttendanceAll(A) {
    if (A.demo) {
      const ui = A.ui.att || {};
      const roster = A.store.roster || [];
      downloadCsv(`出勤_全部历史_${(ui.date || "").replace(/-/g, "")}.csv`,
        ["学号", "姓名", "班级", "课程", "节次", "日期", "状态"],
        roster.map((r) => [r.login_no, r.full_name, A.store.classes.find((c) => c.id === r.class_id)?.name || "", ui.course || "演示课程", ui.period || "1-2节", ui.date || "", "present"]));
      A.demoLog("导出", "出勤", `全部历史 ${roster.length} 行`);
      toast("已导出出勤全部历史", "ok");
      return;
    }
    try {
      toast("正在从后台生成全部历史记录，请稍候…");
      const res = await A.invoke("export-job", { module: "attendance", format: "csv", filters: { all_history: true } });
      const data = res?.data || {};
      if (!data.download_url) throw new Error("导出失败：未返回下载地址");
      try {
        const resp = await fetch(data.download_url);
        if (!resp.ok) throw new Error(`下载失败：HTTP ${resp.status}`);
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = data.file_name || "出勤_全部历史.csv";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      } catch (downloadError) {
        console.warn("[attendance-export] blob download failed", downloadError);
        window.open(data.download_url, "_blank");
      }
      toast(`已导出全部历史：${num(data.row_count)} 条（${data.file_name || "CSV"}）`, "ok");
      await A.hydrate();
      A.render();
    } catch (e) {
      console.error("[attendance-export]", e);
      toast(A.humanError(e), "err");
    }
  }

  /* ---------------- 请假 ---------------- */
  function leavePeriodLabel(start, end) {
    const a = Number(start || 1), b = Number(end || 10);
    if (a <= 1 && b >= 10) return "第1-10节（全天）";
    return `第${a}-${b}节`;
  }

  function leaveTypeLabel(type) {
    return { personal: "事假", sick: "病假", official: "公假", other: "其他" }[type] || "事假";
  }

  function leaveTimeWindow(start, end) {
    const sp = Number(start || 1), ep = Number(end || 10);
    const ts = sp <= 2 ? "08:00" : sp <= 4 ? "10:00" : sp <= 6 ? "13:30" : sp <= 8 ? "15:30" : "18:00";
    const te = ep <= 2 ? "09:40" : ep <= 4 ? "11:40" : ep <= 6 ? "15:10" : ep <= 8 ? "17:10" : "19:40";
    return { ts, te };
  }

  function leaveDateKeys(x) {
    if (!x.start_date || !x.end_date) return [];
    const p = (v) => v.split("-").map(Number);
    const [sy, sm, sd] = p(x.start_date), [ey, em, ed] = p(x.end_date);
    const start = Date.UTC(sy, sm - 1, sd), end = Date.UTC(ey, em - 1, ed);
    const out = [];
    for (let t = start; t <= end && out.length < 60; t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
    return out;
  }

  function semesterWeekOnDate(A, date) {
    const sem = A.currentSemester || {};
    if (!sem.start_date || !date) return null;
    const p = (v) => v.split("-").map(Number);
    const [sy, sm, sd] = p(sem.start_date), [dy, dm, dd] = p(date);
    return Math.floor((Date.UTC(dy, dm - 1, dd) - Date.UTC(sy, sm - 1, sd)) / 604800000) + 1;
  }

  // 返回该请假记录落在本人任课课程上的具体课次
  function leaveAffectedCourses(A, x) {
    const st = A.store;
    const { ts, te } = leaveTimeWindow(x.start_period, x.end_period);
    const out = [];
    leaveDateKeys(x).forEach((date) => {
      const wd = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
      const week = semesterWeekOnDate(A, date);
      (st.schedules || []).forEach((s) => {
        if (s.class_id !== x.class_id) return;
        if (!scheduleTeacherMatch(s, A.profile)) return;
        if (Number(s.weekday) !== wd) return;
        const ss = String(s.start_time || "").slice(0, 5), se = String(s.end_time || "").slice(0, 5);
        if (!(ss < te && se > ts)) return;
        if (s.semester_id === A.currentSemesterId && week && !scheduleInWeek(s, week)) return;
        out.push({ date, course_name: s.course_name, start_time: ss, end_time: se });
      });
    });
    return out;
  }

  function isHeadTeacherOfLeave(A, x) {
    return A.store.classes.find((c) => c.id === x.class_id)?.head_teacher_id === A.profile.id;
  }

  A.views.leave = function (A) {
    const st = A.store;
    const allLeaves = st.leaves || [];
    A.ui.leave = A.ui.leave || { status: "" };
    // 学生只看本人；辅导员只看自己负责班级并可审批；管理员全部可审批；
    // 教师只看请假时段内本人有课的学生请假（班主任可另看本班全量），不出现审批按钮。
    const scoped = A.isStudent()
      ? allLeaves.filter((x) => x.student_id === A.profile.id || x.student_name === A.profile.full_name)
      : (A.isCounselor()
        ? allLeaves.filter((x) => st.classes.find((c) => c.id === x.class_id)?.counselor_id === A.profile.id)
        : (A.isTeacher()
          ? allLeaves.filter((x) => isHeadTeacherOfLeave(A, x) || leaveAffectedCourses(A, x).length)
          : allLeaves));
    const rows = scoped.filter((x) => !A.ui.leave.status || x.status === A.ui.leave.status);
    const canReview = (x) => {
      if (!A.canOperate("leave")) return false;
      if (A.isAdmin()) return true;
      if (!A.isCounselor()) return false;
      return st.classes.find((c) => c.id === x.class_id)?.counselor_id === A.profile.id;
    };
    const teacherView = A.isTeacher();
    const title = A.isStudent() ? "我的请假" : (teacherView ? "与我课程相关的请假" : (A.isCounselor() ? "请假审批" : "请假记录"));
    const desc = A.isStudent()
      ? "提交后等待辅导员或管理员审批；只能查看本人记录"
      : (teacherView
        ? "只显示请假时段内您任课的学生请假；通过后对应课次出勤自动记为准假"
        : (A.isCounselor()
          ? "审批本班学生请假；通过后只把有效日期与节次内的出勤记为“准假”"
          : "只读查看；审批仅由辅导员和管理员办理"));
    const columns = [
      { title: "学生", render: (x) => h("div", {}, h("b", {}, x.student_name), h("div", { class: "small muted" }, x.class_name)) },
      { title: "请假区间", render: (x) => `${x.start_date} 至 ${x.end_date}` },
      { title: "节次", render: (x) => leavePeriodLabel(x.start_period, x.end_period) },
      { title: "类型", render: (x) => h("span", { class: "badge info" }, leaveTypeLabel(x.leave_type)) },
    ];
    if (teacherView) columns.push({
      title: "涉及我的课程",
      render: (x) => {
        const affected = leaveAffectedCourses(A, x);
        if (!affected.length) return h("span", { class: "small muted" }, "班主任关注");
        return h("div", { class: "stack", style: "gap:2px" }, affected.slice(0, 4).map((c) => h("div", { class: "small" },
          h("b", {}, c.course_name), ` · ${c.date.slice(5)} ${c.start_time}-${c.end_time}`)),
          affected.length > 4 ? h("div", { class: "small muted" }, `另 ${affected.length - 4} 节`) : null);
      },
    });
    const canDelete = () => A.isAdmin();
    columns.push(
      { title: "事由", key: "reason" },
      { title: "状态", render: (x) => b(x.status) },
      { title: "", render: (x) => h("div", { class: "flex" },
        x.status === "pending" && canReview(x) ? h("button", { class: "btn btn-sm btn-primary", onclick: () => reviewLeave(A, x, "approved") }, "通过") : null,
        x.status === "pending" && canReview(x) ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => reviewLeave(A, x, "rejected") }, "驳回") : null,
        canDelete() ? h("button", { class: "btn btn-sm btn-danger", onclick: () => deleteLeave(A, x) }, "删除") : null), width: canDelete() ? "220px" : "130px" });
    return h("div", {},
      page(title, desc, [
        A.isStudent() && A.can("leave") ? h("button", { class: "btn btn-primary", onclick: () => leaveForm(A) }, "提交请假") : null,
        A.can("attendance") ? h("button", { class: "btn btn-ghost", onclick: () => A.go("attendance") }, "出勤记录") : null,
      ]),
      h("div", { class: "grid grid-4" },
        stat("待审批", scoped.filter((x) => x.status === "pending").length, "✓", "", "warn"),
        stat("已通过", scoped.filter((x) => x.status === "approved").length, "◔", "已联动准假", "info"),
        stat("本学期请假人次", scoped.length, "Σ", "含待审批"),
        stat("审批通过率", scoped.length ? `${Math.round(scoped.filter((x) => x.status === "approved").length / scoped.length * 100)}%` : "0%", "%", "已通过 / 全部请假")),
      h("div", { class: "card mt-16" },
        filterBar(A, [h("select", { class: "select", onchange: (e) => { A.ui.leave.status = e.target.value; A.render(); } }, selectOptions([{ value: "pending", label: "待审批" }, { value: "approved", label: "已通过" }, { value: "rejected", label: "已驳回" }], A.ui.leave.status, "全部状态")), h("span", { class: "spacer" }), h("span", { class: "small muted" }, `共 ${rows.length} 条`)]),
        table(columns, rows, { empty: teacherView ? "暂无与您课程时间重合的请假" : "暂无请假记录" })));
  };

  function reviewLeave(A, x, status) {
    A.action({ fn: "leave-review", body: { leave_id: x.id, decision: status === "approved" ? "approve" : "reject" }, demo: () => { x.status = status; }, action: status === "approved" ? "通过" : "驳回", module: "请假", detail: `${x.student_name} ${x.start_date}`, success: status === "approved" ? "已通过并联动准假" : "已驳回" });
  }

  function deleteLeave(A, x) {
    if (!A.isAdmin()) return toast("仅管理员可删除请假记录", "err");
    const note = x.status === "approved"
      ? "该请假已通过，删除后请假区间内由本次审批记为“准假”的出勤记录会恢复为“出勤”。删除后记录不可恢复（操作日志仍保留）。"
      : "删除后记录不可恢复（操作日志仍保留）。";
    confirm(A, `删除「${x.student_name}」的请假记录？`, `${x.start_date} 至 ${x.end_date} · ${leavePeriodLabel(x.start_period, x.end_period)} · ${leaveTypeLabel(x.leave_type)}。${note}`, async () => {
      if (A.demo) {
        A.store.leaves = A.store.leaves.filter((y) => y.id !== x.id);
        A.demoLog("删除", "请假", `${x.student_name} ${x.start_date}`);
        A.render();
        return toast("请假记录已删除", "ok");
      }
      try {
        const res = await A.invoke("leave-review", { action: "delete", leave_id: x.id });
        await A.hydrate();
        A.render();
        const reverted = Number(res?.data?.reverted_attendance || 0);
        toast(reverted ? `请假记录已删除，另有 ${reverted} 条出勤恢复为“出勤”` : "请假记录已删除", "ok");
      } catch (e) {
        toast("删除失败：" + A.humanError(e), "err");
      }
    }, "确认删除");
  }

  function leaveForm(A) {
    const start = h("input", { class: "input", type: "date", value: new Date().toISOString().slice(0, 10) });
    const end = h("input", { class: "input", type: "date", value: new Date().toISOString().slice(0, 10) });
    const startPeriod = h("select", { class: "select" }, selectOptions([
      { value: 1, label: "第1-2节" }, { value: 3, label: "第3-4节" }, { value: 5, label: "第5-6节" },
      { value: 7, label: "第7-8节" }, { value: 9, label: "第9-10节" },
    ], 1));
    const endPeriod = h("select", { class: "select" }, selectOptions([
      { value: 2, label: "第1-2节" }, { value: 4, label: "第3-4节" }, { value: 6, label: "第5-6节" },
      { value: 8, label: "第7-8节" }, { value: 10, label: "第9-10节" },
    ], 10));
    startPeriod.addEventListener("change", () => {
      if (Number(endPeriod.value) < Number(startPeriod.value)) endPeriod.value = String(Number(startPeriod.value) + 1);
    });
    const reason = h("textarea", { class: "textarea", placeholder: "请假事由" });
    const leaveType = h("select", { class: "select" }, selectOptions([
      { value: "personal", label: "事假" }, { value: "sick", label: "病假" },
    ], "personal"));
    A.modal({
      title: "提交请假", width: "620px",
      body: h("div", { class: "stack" }, field("开始日期", start), field("结束日期", end),
        h("div", { class: "grid grid-2" }, field("开始节次", startPeriod), field("结束节次", endPeriod)),
        field("请假类型", leaveType),
        A.alert("节次按 1-10 节填写：1-2、3-4、5-6、7-8、9-10 各为一节大课；跨节可连续选择。", "info"),
        field("事由", reason)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const text = reason.value.trim();
          if (!text) return toast("请填写请假事由", "err");
          if (!start.value || !end.value) return toast("请选择请假起止日期", "err");
          if (end.value < start.value) return toast("结束日期不能早于开始日期", "err");
          const sp = Number(startPeriod.value), ep = Number(endPeriod.value);
          if (!sp || !ep || sp % 2 === 0 || ep % 2 !== 0 || ep < sp) return toast("节次范围不正确", "err");
          if (A.demo) {
            A.store.leaves.unshift({ id: "lv-" + Date.now(), student_id: A.profile.id, student_name: A.profile.full_name, class_name: A.store.classes.find((c) => c.id === A.profile.class_id)?.name, start_date: start.value, end_date: end.value, start_period: sp, end_period: ep, leave_type: leaveType.value, reason: text, status: "pending", created_at: new Date().toISOString() });
            A.demoLog("提交", "请假", `${start.value}-${end.value} ${leavePeriodLabel(sp, ep)}`);
            A.closeModal(); A.render(); return toast("请假已提交", "ok");
          }
          if (!A.profile.class_id) return toast("当前账号未分班，请联系管理员", "err");
          const { error } = await A.client.from("leave_requests").insert({
            student_id: A.profile.id,
            class_id: A.profile.class_id,
            start_date: start.value,
            end_date: end.value,
            start_period: sp,
            end_period: ep,
            leave_type: leaveType.value,
            reason: text,
            status: "pending",
          });
          if (error) return toast(A.humanError(error), "err");
          await A.hydrate();
          A.closeModal(); A.render(); toast("请假已提交，等待审批", "ok");
        } }, "提交")],
    });
  }

  /* ---------------- 任务 ---------------- */
  A.views.tasks = function (A) {
    const st = A.store;
    A.ui.tasks = A.ui.tasks || { status: "", assignee: "" };
    const visible = A.isAdmin()
      ? st.tasks.filter((x) => (!A.ui.tasks.assignee || x.assignee_id === A.ui.tasks.assignee) && (!A.ui.tasks.status || x.effective_status === A.ui.tasks.status))
      : st.tasks.filter((x) => x.assignee_id === A.profile.id);
    const counts = {
      pending: visible.filter((x) => ["pending", "in_progress"].includes(x.effective_status)).length,
      done: visible.filter((x) => x.effective_status === "completed").length,
      overdue: visible.filter((x) => x.effective_status === "overdue").length,
    };
    return h("div", {},
      page("工作任务", "管理员分配、教师回填状态；临近截止与逾期站内信提醒", [
        A.canOperate("tasks") ? h("button", { class: "btn btn-primary", onclick: () => taskForm(A) }, "分配任务") : null,
        h("button", { class: "btn btn-ghost", onclick: () => exportTasks(A, visible) }, "导出"),
      ]),
      h("div", { class: "grid grid-4" },
        stat("在办任务", counts.pending, "▣", "待开始 + 进行中"),
        stat("已完成", counts.done, "✓", "教师回填"),
        stat("已逾期", counts.overdue, "!", "已触发提醒", counts.overdue ? "danger" : ""),
        stat("24h 内截止", visible.filter((x) => x.due_at && new Date(x.due_at) - new Date() < 86400000 && new Date(x.due_at) > new Date() && x.effective_status !== "completed").length, "⏱", "站内信已发送", "warn")),
      h("div", { class: "card mt-16" },
        filterBar(A, [
          A.isAdmin() ? h("select", { class: "select", onchange: (e) => { A.ui.tasks.assignee = e.target.value; A.render(); } }, selectOptions(st.users.filter((u) => u.role === "teacher").map((u) => ({ value: u.id, label: u.full_name })), A.ui.tasks.assignee, "全部教师")) : null,
          h("select", { class: "select", onchange: (e) => { A.ui.tasks.status = e.target.value; A.render(); } }, selectOptions([{ value: "pending", label: "待开始" }, { value: "in_progress", label: "进行中" }, { value: "completed", label: "已完成" }, { value: "overdue", label: "已逾期" }], A.ui.tasks.status, "全部状态")),
          h("span", { class: "spacer" }), h("span", { class: "small muted" }, `共 ${visible.length} 条`),
        ]),
        table([
          { title: "任务", render: (x) => h("div", {}, h("b", {}, x.title), h("div", { class: "small muted" }, x.description || "—")) },
          { title: "负责人", render: (x) => x.assignee_name },
          { title: "时间节点", render: (x) => h("div", { class: "small" }, h("div", {}, `${fmtDate(x.start_at)} 起`), h("div", { class: x.effective_status === "overdue" ? "badge danger" : "muted" }, "截止 " + fmtDate(x.due_at))) },
          { title: "优先级", render: (x) => b(x.priority) },
          { title: "关联", render: (x) => h("span", { class: "small muted" }, [x.class_name, x.course_name].filter(Boolean).join(" / ") || "—") },
          { title: "状态", render: (x) => b(x.effective_status === "overdue" ? "overdue_task" : x.effective_status) },
          { title: "", render: (x) => h("div", { class: "flex" },
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => taskDetail(A, x) }, "详情"),
            x.assignee_id === A.profile.id && x.status !== "completed" ? h("button", { class: "btn btn-sm btn-primary", onclick: () => completeTask(A, x) }, "完成") : null), width: "140px" },
        ], visible, { empty: "没有任务" })));
  };

  function taskDetail(A, x) {
    openDetail(A, x.title,
      h("div", { class: "stack" }, detailGrid([["负责人", x.assignee_name], ["开始", fmtDate(x.start_at)], ["截止", fmtDate(x.due_at)], ["优先级", b(x.priority)], ["关联班级", x.class_name || "—"], ["关联课程", x.course_name || "—"], ["状态", b(x.effective_status === "overdue" ? "overdue_task" : x.effective_status)]]),
        h("p", {}, x.description || "无描述"),
        h("div", { class: "timeline" }, h("div", { class: "tl-item" }, h("b", {}, "管理员分配任务"), h("div", { class: "tl-meta" }, "姜阳 · 站内信已通知")), x.status !== "pending" ? h("div", { class: "tl-item" }, h("b", {}, "教师开始处理"), h("div", { class: "tl-meta" }, x.assignee_name)) : null, x.status === "completed" ? h("div", { class: "tl-item" }, h("b", {}, "回填完成"), h("div", { class: "tl-meta" }, "无需佐证材料")) : null)),
      [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭")]);
  }

  function completeTask(A, x) {
    A.action({ fn: "task-update", body: { task_id: x.id, status: "completed" }, demo: () => { x.status = "completed"; x.effective_status = "completed"; }, action: "完成", module: "任务", detail: x.title, success: "任务已完成" });
  }

  function taskForm(A) {
    const title = h("input", { class: "input", placeholder: "任务名称" });
    const desc = h("textarea", { class: "textarea", placeholder: "任务描述" });
    const assignee = h("select", { class: "select" }, selectOptions(A.store.users.filter((u) => u.role === "teacher").map((u) => ({ value: u.id, label: u.full_name })), "", "选择教师"));
    const start = h("input", { class: "input", type: "date", value: new Date().toISOString().slice(0, 10) });
    const due = h("input", { class: "input", type: "date", value: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10) });
    const priority = h("select", { class: "select" }, selectOptions([{ value: "low", label: "低" }, { value: "normal", label: "普通" }, { value: "high", label: "高" }, { value: "urgent", label: "紧急" }], "normal"));
    const cls = h("select", { class: "select" }, selectOptions(A.store.classes.map((c) => ({ value: c.id, label: c.name })), "", "可选"));
    A.modal({
      title: "分配任务", width: "640px",
      body: h("div", { class: "stack" }, field("任务名称", title), field("描述", desc), field("负责人", assignee), h("div", { class: "grid grid-2" }, field("开始时间", start), field("截止时间", due)), field("优先级", priority), field("关联班级（可选）", cls)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: () => {
          if (!title.value.trim() || !assignee.value) return toast("任务名称与负责人必填", "err");
          const u = A.store.users.find((x) => x.id === assignee.value);
          A.store.tasks.unshift({ id: "task-" + Date.now(), title: title.value.trim(), description: desc.value, assignee_id: u.id, assignee_name: u.full_name, start_at: new Date(start.value).toISOString(), due_at: new Date(due.value + "T18:00:00").toISOString(), priority: priority.value, status: "pending", effective_status: "pending", class_name: A.store.classes.find((c) => c.id === cls.value)?.name || null, course_name: null });
          A.demoLog("分配", "任务", title.value);
          A.closeModal(); A.render(); toast("任务已分配并发送站内信", "ok");
        } }, "分配")],
    });
  }

  function exportTasks(A, rows) {
    downloadCsv("工作任务.csv", ["任务", "负责人", "开始", "截止", "优先级", "班级", "课程", "状态"],
      rows.map((x) => [x.title, x.assignee_name, fmtDate(x.start_at), fmtDate(x.due_at), x.priority, x.class_name || "", x.course_name || "", x.effective_status]));
    A.demoLog("导出", "任务", `${rows.length} 行`);
    toast("已导出任务", "ok");
  }


  /* ---------------- 证明管理（仅管理员） ---------------- */
  const CERT_TYPES = [["training_hours", "参训学习证明"], ["skill_level", "课程完成证明"]];
  const CERT_LEVELS = ["合格", "良好", "优秀", "完成"];

  function certTypeName(type) {
    const configured = A.site?.cert_names?.[type];
    if (configured) return configured;
    return (CERT_TYPES.find(([k]) => k === type) || [type, type])[1];
  }

  function makeCertNo(type, used = new Set()) {
    const prefix = type === "training_hours" ? "CX" : "KC";
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    for (let i = 0; i < 20; i++) {
      const raw = globalThis.crypto?.randomUUID?.() || `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
      const rand = raw.replace(/-/g, "").slice(0, 8).toUpperCase();
      const no = `${prefix}-${day}-${rand}`;
      if (!used.has(`${type}|${no}`)) return no;
    }
    return `${prefix}-${Date.now().toString(36).toUpperCase()}`;
  }

  function maskIdNo(v) {
    const text = String(v || "");
    if (!text) return "—";
    return text.length > 8 ? `${text.slice(0, 4)}**********${text.slice(-4)}` : `${text.slice(0, 2)}****${text.slice(-2)}`;
  }

  A.views.certificates = function (A) {
    if (!A.isAdmin()) return A.views.forbidden ? A.views.forbidden(A) : h("div", {}, "无权访问");
    const st = A.store;
    A.ui.certs = A.ui.certs || { type: "training_hours", q: "" };
    const ui = A.ui.certs;
    if (!CERT_TYPES.some(([k]) => k === ui.type)) ui.type = "training_hours";
    const all = st.certificates || [];
    const q = ui.q.toLowerCase();
    const rows = all.filter((x) => x.cert_type === ui.type
      && (!q || `${x.holder_name}${x.id_no}${x.title}`.toLowerCase().includes(q)));
    const typeRows = all.filter((x) => x.cert_type === ui.type);
    const validCount = typeRows.filter((x) => x.status !== "revoked").length;
    return h("div", {},
      page("证明管理", "管理员录入、修改、删除证明；公众按姓名 + 身份证号查询", [
        h("button", { class: "btn btn-ghost", onclick: () => importCertificates(A, "training_hours") }, `导入${certTypeName("training_hours")}`),
        h("button", { class: "btn btn-ghost", onclick: () => importCertificates(A, "skill_level") }, `导入${certTypeName("skill_level")}`),
        h("button", { class: "btn btn-ghost", onclick: () => exportCertificates(A) }, "导出证明库"),
        h("button", { class: "btn btn-ghost", onclick: () => renameCertificateModules(A) }, "修改模块名称"),
        h("a", { class: "btn btn-ghost", href: "certificate.html", target: "_blank", rel: "noopener" }, "打开查询页"),
        h("button", { class: "btn btn-primary", onclick: () => certificateEditor(A, ui.type, null) }, `新增${certTypeName(ui.type)}`),
      ]),
      A.alert("证明查询系统是公开页面，不会展示证明库列表；只有姓名、身份证号两项完全匹配才会显示证明，查不到即表示未录入。两类证明分别从各自入口批量导入、模板字段也各自独立；参训学习证明只记录参训学习情况，课程完成证明只记录课程完成情况，均不代表职业技能等级认定。", "info"),
      h("div", { class: "grid grid-4" },
        stat("证明总数", all.length, "▣"),
        stat(certTypeName(ui.type), typeRows.length, "◫"),
        stat("有效证明", validCount, "✓"),
        stat("已撤销", typeRows.length - validCount, "✕", "撤销后仍可查询，会标注已撤销", "info")),
      h("div", { class: "card mt-16" },
        h("div", { class: "card-head" },
          h("div", { class: "flex" }, CERT_TYPES.map(([key]) => h("button", {
            class: "btn btn-sm " + (ui.type === key ? "btn-primary" : "btn-ghost"),
            onclick: () => { ui.type = key; ui.q = ""; A.render(); },
          }, certTypeName(key)))),
          h("span", { class: "sub" }, `当前 ${rows.length} 条`)),
        filterBar(A, [
          h("input", { class: "input search", placeholder: "搜索姓名 / 身份证号", value: ui.q, onchange: (e) => { ui.q = e.target.value.trim(); A.render(); } }),
          h("span", { class: "spacer" }),
          h("span", { class: "small muted" }, "身份证号已脱敏展示"),
        ]),
        table([
          { title: "姓名", render: (x) => h("b", {}, x.holder_name) },
          { title: "身份证号", render: (x) => h("span", { class: "mono small" }, maskIdNo(x.id_no)) },
          { title: "证明名称", key: "title" },
          { title: ui.type === "training_hours" ? "学时" : "完成情况", render: (x) => ui.type === "training_hours" ? (x.hours != null ? `${x.hours} 学时` : "—") : (x.level || "—") },
          { title: "发证日期", render: (x) => fmtDate(x.issue_date) },
          { title: "状态", render: (x) => b(x.status === "revoked" ? "inactive" : "active", x.status === "revoked" ? "已撤销" : "有效") },
          { title: "", width: "150px", render: (x) => h("div", { class: "flex" },
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => certificateEditor(A, x.cert_type, x) }, "编辑"),
            h("button", { class: "btn btn-sm btn-danger", onclick: () => deleteCertificate(A, x) }, "删除")) },
        ], rows, { empty: `暂无${certTypeName(ui.type)}，点右上角新增` })));
  };

  function renameCertificateModules(A) {
    const training = h("input", { class: "input", value: certTypeName("training_hours"), maxlength: "24", placeholder: "如：参训学习证明" });
    const skill = h("input", { class: "input", value: certTypeName("skill_level"), maxlength: "24", placeholder: "如：课程完成证明" });
    const save = h("button", { class: "btn btn-primary" }, "保存名称");
    save.addEventListener("click", async () => {
      const next = {
        training_hours: training.value.trim(),
        skill_level: skill.value.trim(),
      };
      if (next.training_hours.length < 2 || next.training_hours.length > 24) return A.toast("第一个模块名称需为 2-24 个字", "err");
      if (next.skill_level.length < 2 || next.skill_level.length > 24) return A.toast("第二个模块名称需为 2-24 个字", "err");
      save.disabled = true; save.textContent = "保存中…";
      try {
        if (A.demo) {
          A.saveSite({ cert_names: next });
        } else {
          await A.invoke("site-config", { cert_names: next });
          A.site.cert_names = next;
          await A.hydrate();
        }
        A.closeModal();
        A.render();
        A.toast("证明模块名称已更新，管理端和公开查询页刷新后生效", "ok");
      } catch (e) {
        save.disabled = false; save.textContent = "保存名称";
        A.toast(A.humanError(e), "err");
      }
    });
    A.modal({
      title: "修改证明模块名称", width: "620px",
      body: h("div", { class: "stack" },
        A.alert("只改两个模块的显示名称，不影响已录入证明和查询规则。保存后，综合管理系统的标签、公开查询页的标签、导入导出表名都会同步使用新名称。", "info"),
        field("第一个模块名称", training, "当前用于参训学习记录"),
        field("第二个模块名称", skill, "当前用于课程完成记录")),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"), save],
    });
  }

  async function deleteCertificate(A, item) {
    confirm(A, "删除这条证明记录？", `将删除 ${item.holder_name} 的「${item.title}」，删除后公众查询将查不到。`, async () => {
      try {
        if (A.demo) {
          A.store.certificates = (A.store.certificates || []).filter((x) => x.id !== item.id);
        } else {
          const { error } = await A.client.from("certificates").delete().eq("id", item.id);
          if (error) throw error;
          await A.hydrate();
        }
        A.render();
        A.toast("证明已删除", "ok");
      } catch (e) { A.toast(A.humanError(e), "err"); }
    }, "删除");
  }

  const CERT_HEADERS = {
    training_hours: ["姓名", "身份证号", "证明名称", "培训学时", "发证机构", "发证日期", "有效期至", "状态", "学习情况"],
    skill_level: ["姓名", "身份证号", "证明名称", "完成情况", "发证机构", "发证日期", "有效期至", "状态", "完成说明"],
  };
  const CERT_HEADER_MAP = {
    cert_type: ["证明类型", "证书类型", "类型"],
    holder_name: ["姓名", "持有人", "持证人"],
    id_no: ["身份证号", "身份证", "证件号"],
    title: ["证明名称", "证书名称", "培训项目", "课程名称", "项目名称", "证明", "证书"],
    hours: ["培训学时", "完成学时", "学时"],
    level: ["完成情况", "技能等级", "等级"],
    issuer: ["发证机构", "出具机构", "发证单位"],
    issue_date: ["发证日期", "出具日期", "认定日期", "颁发日期"],
    valid_until: ["有效期至", "有效期", "截止日期"],
    status: ["状态"],
    remark: ["学习情况", "完成说明", "备注", "说明"],
  };
  const CERT_LEVEL_MAX = 20;

  function certHeaders(type) {
    return CERT_HEADERS[type] || CERT_HEADERS.training_hours;
  }

  function certSheetName(name) {
    return String(name || "证明").replace(/[\\\/?*\[\]:]/g, " ").slice(0, 31) || "证明";
  }

  function certTypeFromText(value, fallback) {
    const text = String(value || "").trim().toLowerCase();
    if (!text) return fallback || "";
    if (["参训学习证明", "参训证明", "培训学时结业证书", "培训学时证书", "培训学时结业证明", "培训学时证明", "培训学时", "学时证明", "training_hours"].includes(text)) return "training_hours";
    if (["课程完成证明", "课程证明", "培训技能等级证书", "技能等级培训证书", "培训技能等级证明", "技能等级培训证明", "技能等级证明", "技能等级", "skill_level"].includes(text)) return "skill_level";
    return "";
  }

  function certStatusFromText(value) {
    const text = String(value || "").trim().toLowerCase();
    if (!text) return "valid";
    if (["已撤销", "撤销", "失效", "revoked"].includes(text)) return "revoked";
    if (["有效", "正常", "valid"].includes(text)) return "valid";
    return "";
  }

  function certDateValue(value) {
    const text = String(value || "").trim();
    if (!text) return { ok: true, value: null };
    let m = text.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
    if (m) {
      const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
      const dt = new Date(y, mo - 1, d);
      if (dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d) {
        return { ok: true, value: `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}` };
      }
    }
    const dt = new Date(text);
    if (!Number.isNaN(dt.getTime())) {
      return { ok: true, value: `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}` };
    }
    return { ok: false, value: null };
  }

  function parseCertificateRows(matrix, type) {
    const rows = [];
    const errors = [];
    const seen = new Map();
    if (!matrix || !matrix.length) return { rows, errors: [{ row_no: 0, error: "表格为空" }] };
    let hasHeader = false;
    let map = {};
    for (let i = 0; i < Math.min(3, matrix.length); i++) {
      const raw = matrix[i].map((x) => String(x || "").trim());
      const found = {};
      for (const [key, aliases] of Object.entries(CERT_HEADER_MAP)) {
        const idx = raw.findIndex((cell) => aliases.some((a) => cell === a));
        if (idx >= 0) found[key] = idx;
      }
      if (found.holder_name >= 0) {
        hasHeader = true; map = found;
        for (let j = i + 1; j < matrix.length; j++) {
          const rawRow = matrix[j].map((x) => String(x ?? "").trim());
          if (!rawRow.some((x) => x !== "")) continue;
          const get = (key) => map[key] >= 0 ? String(rawRow[map[key]] ?? "").trim() : "";
          const rowNo = j + 1;
          const declared = get("cert_type");
          const declaredType = declared ? certTypeFromText(declared, "") : type;
          if (!declaredType) { errors.push({ row_no: rowNo, error: `证明类型不认识：${declared}` }); continue; }
          if (declaredType !== type) {
            errors.push({ row_no: rowNo, error: `此行是「${certTypeName(declaredType)}」，请从对应模块入口导入` });
            continue;
          }
          const holder_name = get("holder_name").replace(/\s+/g, " ");
          const id_no = get("id_no").toUpperCase();
          const title = get("title");
          if (!holder_name) { errors.push({ row_no: rowNo, error: "姓名为空" }); continue; }
          if (!/^[0-9A-Za-z]{6,30}$/.test(id_no)) { errors.push({ row_no: rowNo, error: "身份证号格式不正确" }); continue; }
          if (!title) { errors.push({ row_no: rowNo, error: "证明名称为空" }); continue; }
          let hours = null;
          if (type === "training_hours") {
            const hRaw = get("hours");
            hours = hRaw ? Number(hRaw) : NaN;
            if (!Number.isFinite(hours) || hours <= 0) { errors.push({ row_no: rowNo, error: "培训学时需为大于 0 的数字" }); continue; }
          }
          let level = null;
          if (type === "skill_level") {
            level = get("level");
            if (!level) { errors.push({ row_no: rowNo, error: "完成情况为空；可填合格、良好、优秀、完成或自定义" }); continue; }
            if (level.length > CERT_LEVEL_MAX) { errors.push({ row_no: rowNo, error: `完成情况不能超过 ${CERT_LEVEL_MAX} 个字` }); continue; }
          }
          const issue = certDateValue(get("issue_date"));
          if (!issue.ok) { errors.push({ row_no: rowNo, error: "发证日期格式不正确" }); continue; }
          const valid = certDateValue(get("valid_until"));
          if (!valid.ok) { errors.push({ row_no: rowNo, error: "有效期格式不正确" }); continue; }
          const status = certStatusFromText(get("status"));
          if (!status) { errors.push({ row_no: rowNo, error: `状态只能是有效/已撤销：${get("status")}` }); continue; }
          const key = `${type}|${id_no}`;
          if (seen.has(key)) { errors.push({ row_no: rowNo, error: `表格内同一身份证号重复（与第 ${seen.get(key)} 行）` }); continue; }
          seen.set(key, rowNo);
          rows.push({
            cert_type: type, holder_name, id_no, title,
            hours: type === "training_hours" ? hours : null,
            level: type === "skill_level" ? level : null,
            issuer: get("issuer") || null,
            issue_date: issue.value,
            valid_until: valid.value,
            remark: get("remark") || null,
            status,
          });
        }
        return { rows, errors };
      }
    }
    if (!hasHeader) return { rows, errors: [{ row_no: 0, error: "表头缺少“姓名”，请下载对应模块模板后填写" }] };
    return { rows, errors };
  }

  function certificateImportStatus(matrix, type, sourceName) {
    const parsed = parseCertificateRows(matrix, type);
    return h("div", { class: "small", style: "line-height:1.8" },
      h("span", {}, sourceName ? `已读取 ${sourceName}：` : "已识别："),
      h("b", { style: "color:#0d9488" }, `可导入 ${parsed.rows.length} 条`),
      parsed.errors.length ? h("span", { style: "color:#dc2626" }, `，异常 ${parsed.errors.length} 行（异常行不会导入）`) : h("span", { class: "muted" }, "，格式检查通过"),
      parsed.errors.length ? h("div", { class: "muted" }, parsed.errors.slice(0, 4).map((e) => `第 ${e.row_no} 行：${e.error}`).join("；")) : null);
  }

  async function downloadCertificateTemplate(A, type) {
    const headers = certHeaders(type);
    const example = type === "training_hours"
      ? ["张敏", "210102199001011234", "AI 剪辑参训学习", 24, "长春健康职业学院健康科技学院", "2026-11-01", "", "有效", "学习时段：2026-10-08 至 2026-10-29；学习内容：AI 剪辑基础、脚本与成片实操；考勤与学时完成情况：合格（示例行，导入前可删除）"]
      : ["李强", "210102198802022345", "AI 剪辑课程", "合格", "长春健康职业学院健康科技学院", "2026-10-20", "", "有效", "已完成全部课程学习任务，含规定学时、作业与结课成果，考核合格（示例行，导入前可删除）"];
    const widths = [12, 22, 26, 10, 20, 13, 13, 10, 24].map((wch) => ({ wch }));
    try {
      const mod = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm");
      const XLSX = mod.default || mod;
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([headers]);
      ws["!cols"] = widths;
      XLSX.utils.book_append_sheet(wb, ws, certSheetName(`${certTypeName(type)}导入模板`));
      const demoRows = [headers, example];
      if (type === "skill_level") demoRows.push(["王芳", "210102199503033456", "AI 剪辑课程（进阶）", "优秀", "长春健康职业学院健康科技学院", "2026-10-25", "", "有效", "已完成全部课程学习任务，作业与结课成果优秀（示例行）"]);
      const demo = XLSX.utils.aoa_to_sheet(demoRows);
      demo["!cols"] = widths;
      XLSX.utils.book_append_sheet(wb, demo, "填写示例");
      XLSX.writeFile(wb, `${certTypeName(type)}_导入模板.xlsx`, { compression: true });
      toast(`已下载${certTypeName(type)}导入模板`, "ok");
    } catch (e) {
      downloadCsv(`${certTypeName(type)}_导入模板.csv`, headers, [example]);
      toast("Excel 组件加载失败，已下载 CSV 模板", "warn");
    }
  }

  function importCertificates(A, type) {
    const typeName = certTypeName(type);
    const headers = certHeaders(type);
    let matrix = null;
    const status = h("div", { class: "small muted" }, `请选择${typeName}的 Excel / CSV 文件，或直接粘贴表格内容。`);
    const textarea = h("textarea", { class: "textarea", id: "cert-import", placeholder: `${headers.join(",")}\n${type === "training_hours" ? "张敏,210102199001011234,AI 剪辑参训学习,24,健康科技学院,2026-11-01,,有效,学习时段与学习内容" : "李强,210102198802022345,AI 剪辑课程,合格,健康科技学院,2026-10-20,,有效,完成说明"}` });
    const file = h("input", { type: "file", accept: ".csv,.xlsx,.xls,text/csv", class: "hidden", onchange: async (e) => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      status.replaceChildren(h("div", { class: "small muted" }, `正在读取 ${f.name}…`));
      try {
        if (/\.(xlsx|xls)$/i.test(f.name)) {
          const mod = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm");
          const XLSX = mod.default || mod;
          const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" });
          textarea.value = XLSX.utils.sheet_to_csv(sheet);
        } else {
          textarea.value = await f.text();
          matrix = parseCsv(textarea.value);
        }
        status.replaceChildren(certificateImportStatus(matrix, type, f.name));
        toast(`已读取 ${f.name}`, "ok");
      } catch (err) {
        status.replaceChildren(h("div", { class: "small", style: "color:#dc2626" }, "文件解析失败，请确认是 Excel 或 CSV 表格"));
      }
    } });
    textarea.addEventListener("input", () => {
      matrix = parseCsv(textarea.value);
      status.replaceChildren(certificateImportStatus(matrix, type, ""));
    });
    A.modal({
      title: `批量导入 · ${typeName}`, width: "860px",
      body: h("div", { class: "stack" },
        A.alert(`本次只导入「${typeName}」：${type === "training_hours" ? "需填写姓名、身份证号、证明名称、培训学时；学习时段、学习内容和考勤情况写在“学习情况”列。参训学习证明不写技能等级、职业资格或能力结论。" : "需填写姓名、身份证号、证明名称、完成情况；完成情况可填合格、良好、优秀、完成，也可自定义（最多 20 字）。只有实际完成课程要求才导入本模块，课程完成证明不构成职业技能等级认定。"} 默认同一身份证号已有同类证明会跳过；勾选“更新导入”则更新已有证明信息。`, "info"),
        h("div", { class: "flex" }, h("button", { class: "btn btn-ghost", onclick: () => downloadCertificateTemplate(A, type) }, "下载本模块模板"),
          h("label", { class: "btn btn-ghost" }, "选择 Excel / CSV", file)),
        h("label", { class: "flex small", style: "gap:8px;align-items:center;cursor:pointer;padding:2px 0" },
          h("input", { type: "checkbox", id: "cert-update-existing" }), h("span", {}, "更新导入：姓名 + 身份证号已存在时更新证明名称、学时/完成情况、日期和说明，不重复新增")),
        textarea, status),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async (e) => {
          const btn = e.currentTarget; const parsed = parseCertificateRows(matrix || parseCsv(textarea.value), type);
          if (!parsed.rows.length && !parsed.errors.length) return toast("没有可导入的数据", "err");
          btn.disabled = true; btn.textContent = "导入中…";
          try {
            const updateExisting = !!document.getElementById("cert-update-existing")?.checked;
            let imported = 0, updated = 0, skipped = 0;
            if (A.demo) {
              A.store.certificates = A.store.certificates || [];
              for (const row of parsed.rows) {
                const exist = A.store.certificates.find((x) => x.cert_type === row.cert_type && x.id_no === row.id_no);
                if (exist) {
                  if (updateExisting) { Object.assign(exist, row, { updated_at: new Date().toISOString() }); updated++; }
                  else skipped++;
                  continue;
                }
                const used = new Set(A.store.certificates.map((x) => `${x.cert_type}|${x.cert_no}`));
                const cert_no = makeCertNo(row.cert_type, used);
                A.store.certificates.unshift({ ...row, cert_no, id: "cert-" + Date.now() + imported, created_at: new Date().toISOString() });
                imported++;
              }
            } else {
              const ids = [...new Set(parsed.rows.map((r) => r.id_no))];
              const { data: existing, error: qErr } = await A.client.from("certificates").select("id,cert_type,id_no,cert_no").eq("cert_type", type).in("id_no", ids);
              if (qErr) throw qErr;
              const existingMap = new Map((existing || []).map((x) => [x.id_no, x]));
              const used = new Set((A.store.certificates || []).map((x) => `${x.cert_type}|${x.cert_no}`));
              const newRows = [];
              for (const row of parsed.rows) {
                const exist = existingMap.get(row.id_no);
                if (exist) {
                  if (updateExisting) {
                    const { error } = await A.client.from("certificates").update({
                      ...row, updated_at: new Date().toISOString(),
                    }).eq("id", exist.id);
                    if (error) throw error;
                    updated++;
                  } else skipped++;
                  continue;
                }
                const cert_no = makeCertNo(row.cert_type, used);
                used.add(`${row.cert_type}|${cert_no}`);
                newRows.push({ ...row, cert_no, created_by: A.profile.id, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
              }
              if (newRows.length) {
                const { error } = await A.client.from("certificates").insert(newRows);
                if (error) throw error;
                imported = newRows.length;
              }
              await A.hydrate();
            }
            A.ui.certs.type = type;
            A.closeModal();
            A.render();
            A.toast(`导入完成：新增 ${imported} 条，更新 ${updated} 条${skipped ? `，跳过 ${skipped} 条` : ""}${parsed.errors.length ? `，失败 ${parsed.errors.length} 行` : ""}`, imported || updated ? "ok" : "warn");
            if (parsed.errors.length) {
              A.modal({ title: "证明导入结果", width: "720px",
                body: h("div", { class: "stack" },
                  A.alert(`新增 ${imported} 条，更新 ${updated} 条，跳过 ${skipped} 条，失败 ${parsed.errors.length} 行。`, imported || updated ? "ok" : "warn"),
                  table([{ title: "行号", key: "row_no" }, { title: "原因", key: "error" }], parsed.errors)),
                footer: [h("button", { class: "btn btn-primary", onclick: () => A.closeModal() }, "知道了")] });
            }
          } catch (err) {
            btn.disabled = false; btn.textContent = "开始导入";
            A.toast(A.humanError(err), "err");
          }
        } }, "开始导入")],
    });
  }

  async function exportCertificates(A) {
    const all = A.store.certificates || [];
    if (!all.length) return A.toast("证明库暂无数据，先录入或导入证明", "warn");
    const rowsFor = (type) => all.filter((x) => x.cert_type === type).map((x) => [
      x.holder_name, x.id_no, x.title,
      type === "training_hours" ? (x.hours ?? "") : (x.level || ""),
      x.issuer || "", String(x.issue_date || "").slice(0, 10), String(x.valid_until || "").slice(0, 10),
      x.status === "revoked" ? "已撤销" : "有效", x.remark || "",
    ]);
    const widths = [12, 22, 26, 10, 20, 13, 13, 10, 24].map((wch) => ({ wch }));
    try {
      const mod = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm");
      const XLSX = mod.default || mod;
      const wb = XLSX.utils.book_new();
      for (const [type] of CERT_TYPES) {
        const data = [certHeaders(type), ...rowsFor(type)];
        const ws = XLSX.utils.aoa_to_sheet(data);
        ws["!cols"] = widths;
        XLSX.utils.book_append_sheet(wb, ws, certSheetName(certTypeName(type)));
      }
      const filename = `证明库_${new Date().toISOString().slice(0, 10)}.xlsx`;
      XLSX.writeFile(wb, filename, { compression: true });
      A.toast(`已导出 ${all.length} 条证明，两张表字段分别对应两个模块`, "ok");
    } catch (e) {
      for (const [type] of CERT_TYPES) {
        downloadCsv(`${certTypeName(type)}_${new Date().toISOString().slice(0, 10)}.csv`, certHeaders(type), rowsFor(type));
      }
      A.toast("Excel 组件加载失败，已按两个模块分别导出 CSV", "warn");
    }
  }

  function certificateEditor(A, type, item) {
    const draft = item ? { ...item } : { cert_type: type, status: "valid" };
    const name = h("input", { class: "input", value: draft.holder_name || "", placeholder: "证明持有人姓名" });
    const idNo = h("input", { class: "input", value: draft.id_no || "", placeholder: "身份证号", maxlength: "30" });
    const certNo = draft.cert_no || makeCertNo(type, new Set((A.store.certificates || []).map((x) => `${x.cert_type}|${x.cert_no}`)));
    const title = h("input", { class: "input", value: draft.title || "", placeholder: type === "training_hours" ? "如：AI 剪辑参训学习" : "如：AI 剪辑课程" });
    const hours = type === "training_hours" ? h("input", { class: "input", type: "number", min: "0", step: "0.5", value: draft.hours ?? "", placeholder: "如 24" }) : null;
    const levelIsCustom = type === "skill_level" && !!draft.level && !CERT_LEVELS.includes(draft.level);
    const levelCustom = type === "skill_level" ? h("input", { class: "input", value: levelIsCustom ? draft.level : "", maxlength: String(CERT_LEVEL_MAX), placeholder: "如：合格、优秀", style: levelIsCustom ? "" : "display:none" }) : null;
    const level = type === "skill_level" ? h("select", { class: "select", onchange: (e) => {
      if (levelCustom) levelCustom.style.display = e.target.value === "__custom__" ? "" : "none";
    } }, selectOptions([...CERT_LEVELS, { value: "__custom__", label: "自定义" }], levelIsCustom ? "__custom__" : (draft.level || ""), "请选择完成情况")) : null;
    const issuer = h("input", { class: "input", value: draft.issuer || "", placeholder: "发证机构" });
    const issueDate = h("input", { class: "input", type: "date", value: String(draft.issue_date || "").slice(0, 10) });
    const validUntil = h("input", { class: "input", type: "date", value: String(draft.valid_until || "").slice(0, 10) });
    const remark = h("textarea", { class: "input", rows: "3", style: "height:auto;padding:10px 13px", placeholder: type === "training_hours" ? "学习时段、学习内容、考勤/学时完成情况（不写等级或职业资格）" : "课程学时、作业、考核/成果完成情况（不写职业技能等级认定）" }, draft.remark || "");
    const status = h("select", { class: "select" }, [
      h("option", { value: "valid", selected: draft.status !== "revoked" }, "有效"),
      h("option", { value: "revoked", selected: draft.status === "revoked" }, "已撤销"),
    ]);
    const save = h("button", { class: "btn btn-primary" }, "保存");
    save.addEventListener("click", async () => {
      const payload = {
        cert_type: type,
        holder_name: name.value.trim(),
        id_no: idNo.value.trim().toUpperCase(),
        cert_no: certNo,
        title: title.value.trim(),
        hours: type === "training_hours" ? Number(hours.value) : null,
        level: type === "skill_level" ? (level.value === "__custom__" ? (levelCustom.value.trim() || null) : (level.value || null)) : null,
        issuer: issuer.value.trim() || null,
        issue_date: issueDate.value || null,
        valid_until: validUntil.value || null,
        remark: remark.value.trim() || null,
        status: status.value,
      };
      if (!payload.holder_name) return A.toast("请填写姓名", "err");
      if (!/^[0-9A-Za-z]{6,30}$/.test(payload.id_no)) return A.toast("请填写正确的身份证号", "err");
      const dup = (A.store.certificates || []).find((x) => x.cert_type === type && x.id_no === payload.id_no && x.id !== item?.id);
      if (dup) return A.toast(`该身份证号已有${certTypeName(type)}，请直接编辑原记录`, "err");
      if (!payload.title) return A.toast("请填写证明名称", "err");
      if (type === "training_hours" && (!Number.isFinite(payload.hours) || payload.hours <= 0)) return A.toast("请填写大于 0 的培训学时", "err");
      if (type === "skill_level" && !payload.level) return A.toast("请选择完成情况，或选择“自定义”后填写", "err");
      if (type === "skill_level" && payload.level && payload.level.length > CERT_LEVEL_MAX) return A.toast(`完成情况不能超过 ${CERT_LEVEL_MAX} 个字`, "err");
      save.disabled = true;
      save.textContent = "保存中…";
      try {
        if (A.demo) {
          if (!A.store.certificates) A.store.certificates = [];
          if (item) Object.assign(item, payload);
          else A.store.certificates.unshift({ ...payload, id: "cert-" + Date.now(), created_at: new Date().toISOString() });
        } else {
          const now = new Date().toISOString();
          if (item) {
            const { error } = await A.client.from("certificates").update({ ...payload, updated_at: now }).eq("id", item.id);
            if (error) throw error;
          } else {
            const { error } = await A.client.from("certificates").insert({ ...payload, created_by: A.profile.id, created_at: now, updated_at: now });
            if (error) throw error;
          }
          await A.hydrate();
        }
        A.closeModal();
        A.render();
        A.toast(item ? "证明已更新" : "证明已保存", "ok");
      } catch (e) {
        save.disabled = false;
        save.textContent = "保存";
        A.toast(e?.code === "23505" || String(e?.message || "").includes("duplicate") ? "证明保存失败，请稍后重试" : A.humanError(e), "err");
      }
    });
    A.modal({
      title: `${item ? "编辑" : "新增"} · ${certTypeName(type)}`,
      width: "760px",
      body: h("div", { class: "stack" },
        A.alert(type === "training_hours"
          ? "参训学习证明只记录参加项目、学习时段、学习内容和考勤/学时完成情况，不写技能等级、职业资格或能力结论。姓名、身份证号是公众查询的两项必填条件。"
          : "课程完成证明仅用于证明课程学习任务已完成，不构成职业技能等级认定；仅听课但未完成课程要求的，应出具参训学习证明。姓名、身份证号是公众查询的两项必填条件。", "info"),
        h("div", { class: "grid grid-2" },
          field("姓名", name), field("身份证号", idNo),
          field("证明名称", title),
          type === "training_hours" ? field("培训学时", hours, "参训学习证明中的完成学时") : field("完成情况", h("div", { class: "stack" }, level, levelCustom), "合格、良好、优秀、完成，或选“自定义”填写"),
          field("发证机构", issuer),
          field("发证日期", issueDate), field("有效期至", validUntil)),
        field("状态", status),
        field(type === "training_hours" ? "学习情况" : "完成说明", remark)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"), save],
    });
  }

  /* ---------------- 用户 ---------------- */
  A.views.users = function (A) {
    const st = A.store;
    A.ui.users = A.ui.users || { q: "", role: "", classId: "", selected: new Set(), tab: "list", pwdSelected: new Set(), pwdQ: "", pwdRole: "" };
    const ui = A.ui.users;
    if (!(ui.selected instanceof Set)) ui.selected = new Set(ui.selected || []);
    if (!(ui.pwdSelected instanceof Set)) ui.pwdSelected = new Set(ui.pwdSelected || []);
    if (A.isAdmin() && ui.tab === "password") return passwordManager(A);
    const rows = st.users.filter((u) => (!ui.role || u.role === ui.role)
      && (ui.role !== "student" || !ui.classId || u.class_id === ui.classId)
      && (!ui.q || `${u.full_name}${u.login_no}`.toLowerCase().includes(ui.q.toLowerCase())));
    const counts = ["admin", "academic", "teacher", "counselor", "student"].map((r) => [r, st.users.filter((u) => u.role === r).length]);
    return h("div", {},
      page("用户与权限", "管理员可新建、删除、改资料、重置密码、停用账号、维护班级，并分配教师/辅导员/教务/学生权限", [
        A.isAdmin() ? h("button", { class: "btn btn-ghost", onclick: () => { ui.tab = "password"; A.render(); } }, "修改密码") : null,
        h("button", { class: "btn btn-ghost", onclick: () => permissionMatrix(A) }, "权限分配"),
        A.isAdmin() ? h("button", { class: "btn btn-ghost", onclick: () => classManager(A) }, "班级管理") : null,
        A.isAdmin() ? h("button", { class: "btn btn-ghost", onclick: () => importUsers(A) }, "批量导入") : null,
        h("button", { class: "btn btn-primary", onclick: () => createUser(A) }, "新建账号"),
      ]),
      h("div", { class: "grid grid-4" }, counts.map(([r, c]) => stat(ROLE_NAME(r), c, "♜", "启用账号" + st.users.filter((u) => u.role === r && u.is_active).length))),
      h("div", { class: "card mt-16" },
        filterBar(A, [
          h("input", { class: "input search", placeholder: "搜索姓名 / 工号学号", value: ui.q, onchange: (e) => { ui.q = e.target.value.trim(); A.render(); } }),
          h("select", { class: "select", onchange: (e) => { ui.role = e.target.value; if (ui.role !== "student") ui.classId = ""; A.render(); } }, selectOptions([{ value: "admin", label: "管理员" }, { value: "academic", label: "教务" }, { value: "teacher", label: "教师" }, { value: "counselor", label: "辅导员" }, { value: "student", label: "学生" }], ui.role, "全部角色")),
          ui.role === "student" ? h("select", { class: "select", onchange: (e) => { ui.classId = e.target.value; A.render(); } }, selectOptions(st.classes.map((c) => ({ value: c.id, label: c.name })), ui.classId, "全部班级")) : null,
          h("span", { class: "spacer" }), h("span", { class: "small muted" }, `共 ${rows.length} 人`),
        ]),
        table([
          { title: "工号 / 学号", render: (u) => h("span", { class: "mono small" }, u.login_no) },
          { title: "姓名 / 用户名", render: (u) => h("b", {}, u.full_name) },
          { title: "角色", render: (u) => roleBadge(u.role) },
          { title: "班级", render: (u) => u.class_id ? st.classes.find((c) => c.id === u.class_id)?.name || "—" : "—" },
          { title: "状态", render: (u) => b(u.is_active ? "active" : "inactive") },
          { title: "首次改密", render: (u) => u.must_change_password ? b("pending", "待改密") : h("span", { class: "muted small" }, "已完成") },
          { title: "", render: (u) => h("div", { class: "flex" },
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => userDetail(A, u) }, "详情"),
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => toggleUser(A, u) }, u.is_active ? "停用" : "启用"),
            A.isAdmin() ? h("button", { class: "btn btn-sm btn-danger", onclick: () => deleteUser(A, u) }, "删除") : null), width: "220px" },
        ], rows, { empty: "没有用户" })));
  };

  function passwordManager(A) {
    const st = A.store;
    const ui = A.ui.users;
    const rows = st.users.filter((u) => (!ui.pwdRole || u.role === ui.pwdRole)
      && (!ui.pwdQ || `${u.full_name}${u.login_no}`.toLowerCase().includes(ui.pwdQ.toLowerCase())));
    const selected = rows.filter((u) => ui.pwdSelected.has(u.id));
    const pwd = h("input", { class: "input", id: "pwd-unified", type: "password", value: ui.pwdValue || "", placeholder: "输入统一新密码（8 位以上，含字母和数字）", oninput: (e) => { ui.pwdValue = e.target.value; } });
    const must = h("input", { type: "checkbox", checked: ui.pwdMust !== false, id: "pwd-must", onchange: (e) => { ui.pwdMust = e.target.checked; } });
    const allChecked = rows.length > 0 && rows.every((u) => ui.pwdSelected.has(u.id));
    return h("div", {},
      page("修改密码", "单独的统一改密模块：勾选任意账号，设置同一个新密码", [
        h("button", { class: "btn btn-ghost", onclick: () => { ui.tab = "list"; A.render(); } }, "返回用户列表"),
      ]),
      A.alert("这里只改密码，不影响姓名、角色、班级和账号状态。密码只显示一次；默认要求对方下次登录时自行修改。", "info"),
      h("div", { class: "card mt-16" },
        h("div", { class: "card-head" }, h("h3", {}, "统一设置密码")),
        h("div", { class: "card-body" }, h("div", { class: "stack" },
          field("统一新密码", pwd, "8-72 位，必须同时包含字母和数字；留空则系统生成一个统一临时密码"),
          h("label", { class: "small muted", style: "display:flex;align-items:center;gap:6px" }, must, "要求这些账号下次登录强制修改密码"),
          h("div", { class: "flex" },
            h("button", { class: "btn btn-primary", disabled: !selected.length, onclick: () => applyUnifiedPassword(A, selected) }, selected.length ? `统一修改 ${selected.length} 个账号密码` : "先勾选账号"),
            h("span", { class: "small muted" }, "可随时返回用户列表重新选择"))))),
      h("div", { class: "card mt-16" },
        filterBar(A, [
          h("input", { class: "input search", placeholder: "搜索姓名 / 工号学号", value: ui.pwdQ, onchange: (e) => { ui.pwdQ = e.target.value.trim(); A.render(); } }),
          h("select", { class: "select", onchange: (e) => { ui.pwdRole = e.target.value; A.render(); } }, selectOptions([{ value: "admin", label: "管理员" }, { value: "academic", label: "教务" }, { value: "teacher", label: "教师" }, { value: "counselor", label: "辅导员" }, { value: "student", label: "学生" }], ui.pwdRole, "全部角色")),
          h("label", { class: "small muted", style: "display:flex;align-items:center;gap:4px" },
            h("input", { type: "checkbox", checked: allChecked, onchange: (e) => { rows.forEach((u) => e.target.checked ? ui.pwdSelected.add(u.id) : ui.pwdSelected.delete(u.id)); A.render(); } }), "全选当前"),
          h("span", { class: "spacer" }),
          h("span", { class: "badge brand" }, `已选 ${selected.length} 人`),
        ]),
        table([
          { title: "", width: "34px", render: (u) => h("input", { type: "checkbox", checked: ui.pwdSelected.has(u.id), onchange: (e) => { e.target.checked ? ui.pwdSelected.add(u.id) : ui.pwdSelected.delete(u.id); A.render(); } }) },
          { title: "工号 / 学号", render: (u) => h("span", { class: "mono small" }, u.login_no) },
          { title: "姓名", render: (u) => h("b", {}, u.full_name) },
          { title: "角色", render: (u) => roleBadge(u.role) },
          { title: "班级", render: (u) => u.class_id ? st.classes.find((c) => c.id === u.class_id)?.name || "—" : "—" },
          { title: "状态", render: (u) => b(u.is_active ? "active" : "inactive") },
          { title: "首次改密", render: (u) => u.must_change_password ? b("pending", "待改密") : h("span", { class: "muted small" }, "已完成") },
        ], rows, { empty: "没有匹配的账号" })));
  }

  async function applyUnifiedPassword(A, selected) {
    if (!selected.length) return toast("请先勾选账号", "err");
    const value = (document.getElementById("pwd-unified")?.value || A.ui.users.pwdValue || "").trim();
    const mustChange = document.getElementById("pwd-must")?.checked !== false;
    if (value && !(value.length >= 8 && value.length <= 72 && /[A-Za-z]/.test(value) && /[0-9]/.test(value))) {
      return toast("密码需 8-72 位，同时包含字母和数字", "err");
    }
    try {
      if (A.demo) {
        const pwd = value || "demo123";
        A.ui.users.pwdSelected.clear(); A.ui.users.pwdValue = "";
        A.render();
        return batchPasswordResult(A, selected, pwd, mustChange);
      }
      const res = await A.invoke("admin-users", { action: "batch_password", user_ids: selected.map((u) => u.id), password: value || null, must_change_password: mustChange });
      A.ui.users.pwdSelected.clear(); A.ui.users.pwdValue = "";
      await A.hydrate(); A.render();
      batchPasswordResult(A, res.data.users || [], res.data.password, res.data.must_change_password, res.data);
    } catch (e) { toast(A.humanError(e), "err"); }
  }

  function batchPasswordResult(A, users, password, mustChange, meta = {}) {
    A.modal({
      title: "统一改密完成", width: "680px",
      body: h("div", { class: "stack" },
        A.alert(`已修改 ${users.length} 个账号${meta.failed ? `，失败 ${meta.failed} 个` : ""}。密码只显示一次。`, "ok"),
        detailGrid([["统一密码", password], ["下次登录改密", mustChange ? "是" : "否"]]),
        table([{ title: "姓名", key: "full_name" }, { title: "工号/学号", key: "login_no" }, { title: "密码", render: () => password }], users),
        (meta.errors || []).length ? table([{ title: "账号", key: "user_id" }, { title: "原因", key: "error" }], meta.errors) : null),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const text = `统一密码：${password}\n` + users.map((u) => `${u.full_name} ${u.login_no}`).join("\n");
          try { await navigator.clipboard.writeText(text); toast("账号信息已复制", "ok"); } catch { toast("复制失败，请手动记录", "err"); }
        } }, "复制账号信息")],
    });
  }

  function roleBadge(role) { return A.roleBadge(role); }
  function permissionMatrix(A) {
    const PAGES = [
      ["dashboard", "工作台"], ["assets", "资产台账"], ["rooms", "房间视图"],
      ["loans", "借出管理"], ["repairs", "报修管理"], ["schedule", "课表管理"],
      ["changes", "调窜课"], ["attendance", "出勤管理"], ["leave", "请假管理"],
      ["tasks", "工作任务"], ["stats", "数据统计"], ["logs", "操作日志"],
      ["notifications", "通知中心"], ["notice", "公告栏"], ["publicity", "公示栏"],
    ];
    const ROLES = [["teacher", "教师"], ["counselor", "辅导员"], ["academic", "教务"], ["student", "学生"]];
    const levels = [["", "不可见"], ["view", "查看"], ["operate", "操作"]];
    const current = {};
    for (const [role] of ROLES) current[role] = A.rolePermissionMap(role);
    const rows = PAGES.map(([key, label]) => {
      const r = { key, label };
      for (const [role] of ROLES) {
        r[role] = h("select", {
          class: "select", style: "width:100px;padding:4px 6px;font-size:12px",
          onchange: (e) => { current[role][key] = e.target.value; },
        }, levels.map(([value, text]) => h("option", { value, selected: (current[role][key] || "") === value }, text)));
      }
      return r;
    });
    const save = h("button", { class: "btn btn-primary" }, "保存权限");
    save.addEventListener("click", async () => {
      const role_permissions = {};
      for (const [role] of ROLES) {
        const one = {};
        for (const [key] of PAGES) {
          const level = current[role][key];
          if (level === "view" || level === "operate") one[key] = level;
        }
        role_permissions[role] = one;
      }
      save.disabled = true;
      save.textContent = "保存中…";
      try {
        if (A.demo) {
          A.saveSite({ role_permissions });
        } else {
          await A.invoke("site-config", { role_permissions });
          A.site.role_permissions = role_permissions;
          await A.hydrate();
        }
        A.closeModal();
        A.render();
        A.toast("功能权限已保存，相关人员刷新后生效", "ok");
      } catch (e) {
        save.disabled = false;
        save.textContent = "保存权限";
        A.toast("保存失败：" + (e.message || e), "err");
      }
    });
    A.modal({
      title: "功能权限分配", width: "980px",
      body: h("div", { class: "stack" },
        A.alert("每个功能只有“查看 / 操作”两级：查看只能看数据，操作才能新增、编辑、审批、导入、删除；选“不可见”则不显示该功能。管理员固定拥有全部操作权。用户管理、系统设置仅管理员可用。", "info"),
        table([
          { title: "功能", render: (x) => h("b", {}, x.label) },
          { title: "管理员", render: () => h("span", { class: "badge brand" }, "全部操作") },
          ...ROLES.map(([role, label]) => ({ title: label, render: (x) => x[role] })),
        ], rows)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"), save],
    });
  }

  function classManager(A) {
    const st = A.store;
    const rows = st.classes.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), "zh"));
    A.modal({
      title: "班级管理", width: "900px",
      body: h("div", { class: "stack" },
        A.alert("班级由管理员自行新增、编辑、删除；可指定班主任与辅导员。辅导员只能审批自己负责班级的请假。", "info"),
        table([
          { title: "班级名称", render: (c) => h("b", {}, c.name) },
          { title: "年级", render: (c) => c.grade || "—" },
          { title: "专业", render: (c) => c.major || "—" },
          { title: "班主任", render: (c) => st.users.find((u) => u.id === c.head_teacher_id)?.full_name || "—" },
          { title: "辅导员", render: (c) => st.users.find((u) => u.id === c.counselor_id)?.full_name || "—" },
          { title: "学生数", render: (c) => st.users.filter((u) => u.role === "student" && u.class_id === c.id && u.is_active).length },
          { title: "", render: (c) => h("div", { class: "flex" },
            h("button", { class: "btn btn-sm btn-ghost", onclick: () => classForm(A, c) }, "编辑"),
            h("button", { class: "btn btn-sm btn-danger", onclick: () => deleteClass(A, c) }, "删除")), width: "140px" },
        ], rows, { empty: "暂无班级；点击“新增班级”开始建立" })),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭"),
        h("button", { class: "btn btn-primary", onclick: () => classForm(A) }, "新增班级")],
    });
  }

  function classForm(A, existing) {
    const name = h("input", { class: "input", value: existing?.name || "", placeholder: "如 2025级护理1班" });
    const grade = h("input", { class: "input", value: existing?.grade || "", placeholder: "如 2025" });
    const major = h("input", { class: "input", value: existing?.major || "", placeholder: "如 护理" });
    const head = h("select", { class: "select" }, selectOptions(
      A.store.users.filter((u) => ["admin", "academic", "teacher"].includes(u.role)).map((u) => ({ value: u.id, label: `${u.full_name}（${u.login_no}）` })),
      existing?.head_teacher_id || "", "暂不指定"));
    const counselor = h("select", { class: "select" }, selectOptions(
      A.store.users.filter((u) => u.role === "counselor").map((u) => ({ value: u.id, label: `${u.full_name}（${u.login_no}）` })),
      existing?.counselor_id || "", "暂不指定"));
    A.modal({
      title: existing ? "编辑班级" : "新增班级", width: "620px",
      body: h("div", { class: "stack" },
        field("班级名称", name),
        h("div", { class: "grid grid-2" }, field("年级", grade), field("专业", major)),
        h("div", { class: "grid grid-2" }, field("班主任", head), field("辅导员", counselor)),
        A.alert("删除班级前，请先删除或转移该班学生；有课表、出勤等历史记录时也需先清理。", "info")),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const payload = { name: name.value.trim(), grade: grade.value.trim() || null, major: major.value.trim() || null, head_teacher_id: head.value || null, counselor_id: counselor.value || null };
          if (payload.name.length < 2) return toast("班级名称至少 2 个字", "err");
          try {
            if (A.demo) {
              if (existing) Object.assign(existing, payload);
              else A.store.classes.push({ id: "class-" + Date.now(), ...payload });
              A.demoLog(existing ? "修改" : "新增", "班级", payload.name);
              A.closeModal(); A.render(); return toast(existing ? "班级已更新" : "班级已新增", "ok");
            }
            await A.invoke("class-admin", { action: existing ? "update" : "create", class_id: existing?.id, class: payload });
            await A.hydrate();
            A.closeModal(); A.render(); classManager(A);
            toast(existing ? "班级已更新" : "班级已新增", "ok");
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, existing ? "保存修改" : "保存班级")],
    });
  }

  function deleteClass(A, c) {
    confirm(A, `删除班级「${c.name}」？`, "删除后该班级会从列表消失；若仍有学生、课表或出勤记录，系统会拒绝删除。", async () => {
      try {
        if (A.demo) {
          A.store.classes = A.store.classes.filter((x) => x.id !== c.id);
          A.demoLog("删除", "班级", c.name);
          A.render(); classManager(A); return toast("班级已删除", "ok");
        }
        await A.invoke("class-admin", { action: "delete", class_id: c.id });
        await A.hydrate(); A.render(); classManager(A); toast("班级已删除", "ok");
      } catch (e) { toast(A.humanError(e), "err"); }
    }, "确认删除");
  }

  function userDetail(A, u) {
    openDetail(A, `${u.full_name} · 用户详情`, h("div", { class: "stack" }, detailGrid([["工号 / 学号", u.login_no], ["姓名", u.full_name], ["角色", roleBadge(u.role)], ["班级", u.class_id ? A.store.classes.find((c) => c.id === u.class_id)?.name : "—"], ["手机", u.phone], ["邮箱", u.email], ["状态", b(u.is_active ? "active" : "inactive")], ["首次改密", u.must_change_password ? "待完成" : "已完成"]]),
      A.alert("姓名、工号/学号与手机号可随时修改；修改工号后，下次登录请使用新工号。", "info")),
    [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭"),
     h("button", { class: "btn btn-ghost", onclick: () => { A.closeModal(); setUserPassword(A, u); } }, "设置密码"),
     h("button", { class: "btn btn-primary", onclick: () => { A.closeModal(); editUser(A, u); } }, "编辑资料")]);
  }

  function credentialModal(A, title, rows, opts = {}) {
    A.modal({
      title, width: "560px",
      body: h("div", { class: "stack" },
        A.alert(opts.mustChange === false ? "密码只显示这一次，请立即转交本人；本次不强制首次改密。" : "密码只显示这一次，请立即转交本人；对方首次登录会强制修改。", "warn"),
        detailGrid(rows)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const text = rows.map(([k, v]) => `${k}：${v}`).join("\n");
          try { await navigator.clipboard.writeText(text); toast("账号信息已复制", "ok"); }
          catch { toast("复制失败，请手动记录", "err"); }
        } }, "复制账号信息")],
    });
  }

  function createUser(A) {
    const name = h("input", { class: "input", placeholder: "如 张敏" });
    const login = h("input", { class: "input", placeholder: "如 T2026003 / S2025003" });
    const phone = h("input", { class: "input", placeholder: "可选" });
    const password = h("input", { class: "input", type: "password", placeholder: "留空自动生成临时密码" });
    const mustChange = h("input", { type: "checkbox", checked: true });
    const role = h("select", { class: "select" }, selectOptions([{ value: "admin", label: "管理员" }, { value: "academic", label: "教务" }, { value: "teacher", label: "教师" }, { value: "counselor", label: "辅导员" }, { value: "student", label: "学生" }], "teacher"));
    const cls = h("select", { class: "select" }, selectOptions(A.store.classes.map((c) => ({ value: c.id, label: c.name })), "", "学生必选"));
    A.modal({
      title: "新建账号", width: "600px",
      body: h("div", { class: "stack" },
        A.alert("工号/学号即登录名，3–32 位字母、数字、下划线或短横线。可自定义初始密码；留空则由系统生成。", "info"),
        field("姓名 / 用户名", name), field("工号 / 学号", login),
        h("div", { class: "grid grid-2" }, field("角色", role), field("班级（仅学生）", cls)),
        h("div", { class: "grid grid-2" }, field("手机号", phone), field("初始密码", password)),
        h("label", { class: "small muted", style: "display:flex;align-items:center;gap:6px" }, mustChange, "首次登录强制本人修改密码")),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const payload = { login_no: login.value.trim(), full_name: name.value.trim(), role: role.value, class_id: role.value === "student" ? cls.value : null, phone: phone.value.trim() || null, password: password.value.trim() || null, must_change_password: mustChange.checked };
          if (!payload.full_name || payload.full_name.length < 2) return toast("请输入至少 2 个字的姓名", "err");
          if (!/^[A-Za-z0-9_-]{3,32}$/.test(payload.login_no)) return toast("工号/学号需为 3–32 位字母、数字、下划线或短横线", "err");
          if (payload.role === "student" && !payload.class_id) return toast("学生账号必须选择班级", "err");
          if (payload.password && !(payload.password.length >= 8 && /[A-Za-z]/.test(payload.password) && /[0-9]/.test(payload.password))) return toast("密码需 8 位以上，同时包含字母和数字", "err");
          try {
            if (A.demo) {
              A.store.users.push({ id: "user-" + Date.now(), ...payload, password: undefined, email: `${payload.login_no.toLowerCase()}@health.local`, is_active: true, must_change_password: payload.must_change_password });
              A.demoLog("新建", "用户", `${payload.full_name} · ${payload.login_no}`);
              A.closeModal(); A.render(); return credentialModal(A, "账号已创建（演示）", [["姓名", payload.full_name], ["工号/学号", payload.login_no], ["密码", payload.password || "demo123"]], { mustChange: payload.must_change_password });
            }
            const res = await A.invoke("admin-users", { action: "create", user: payload });
            await A.hydrate();
            A.closeModal(); A.render();
            credentialModal(A, "账号已创建", [["姓名", payload.full_name], ["工号/学号", res.data.user.login_no], ["密码", res.data.user.temp_password]], { mustChange: payload.must_change_password });
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "创建账号")],
    });
  }

  function editUser(A, u) {
    const name = h("input", { class: "input", value: u.full_name });
    const login = h("input", { class: "input", value: u.login_no });
    const phone = h("input", { class: "input", value: u.phone || "" });
    A.modal({
      title: `编辑资料 · ${u.full_name}`, width: "560px",
      body: h("div", { class: "stack" },
        A.alert("改工号会同步更改登录邮箱；保存后本人下次登录必须使用新工号。", "warn"),
        field("姓名 / 用户名", name), field("工号 / 学号", login), field("手机号", phone)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const payload = { full_name: name.value.trim(), login_no: login.value.trim(), phone: phone.value.trim() || null };
          if (payload.full_name.length < 2) return toast("姓名至少 2 个字", "err");
          if (!/^[A-Za-z0-9_-]{3,32}$/.test(payload.login_no)) return toast("工号/学号需为 3–32 位字母、数字、下划线或短横线", "err");
          try {
            if (A.demo) {
              Object.assign(u, payload); A.demoLog("修改", "用户", `${u.full_name} · ${u.login_no}`);
              A.closeModal(); A.render(); return toast("资料已更新", "ok");
            }
            const self = u.id === A.profile.id;
            const res = await A.invoke("admin-users", { action: self ? "update_self" : "update_user", user_id: u.id, user: payload });
            if (self) Object.assign(A.profile, payload);
            await A.hydrate();
            A.closeModal(); A.render();
            toast(`资料已更新${self ? "；下次登录请使用新工号" : ""}`, "ok");
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "保存")],
    });
  }

  function setUserPassword(A, u) {
    const pwd = h("input", { class: "input", type: "password", placeholder: "留空自动生成；自定义需 8 位以上，含字母和数字" });
    const must = h("input", { type: "checkbox", checked: true });
    A.modal({
      title: `设置密码 · ${u.full_name}`, width: "560px",
      body: h("div", { class: "stack" },
        A.alert("管理员可直接为该账号设置自定义密码，旧密码立即失效；密码只显示一次。", "warn"),
        detailGrid([["姓名", u.full_name], ["工号 / 学号", u.login_no], ["角色", ROLE_NAME(u.role)]]),
        field("新密码", pwd),
        h("label", { class: "small muted", style: "display:flex;align-items:center;gap:6px" }, must, "要求下次登录强制修改")),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const value = pwd.value.trim();
          if (value && !(value.length >= 8 && /[A-Za-z]/.test(value) && /[0-9]/.test(value))) return toast("密码需 8 位以上，同时包含字母和数字", "err");
          try {
            if (A.demo) return credentialModal(A, "密码已设置（演示）", [["姓名", u.full_name], ["工号/学号", u.login_no], ["密码", value || "demo123"]], { mustChange: must.checked });
            const res = await A.invoke("admin-users", { action: "set_password", user_id: u.id, password: value || null, must_change_password: must.checked });
            await A.hydrate();
            credentialModal(A, "密码已设置", [["姓名", u.full_name], ["工号/学号", u.login_no], ["密码", res.data.temp_password]], { mustChange: res.data.must_change_password });
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "保存密码")],
    });
  }

  function batchUserPassword(A) {
    const selected = A.store.users.filter((u) => A.ui.users.selected.has(u.id));
    if (!selected.length) return toast("请先勾选账号", "err");
    const pwd = h("input", { class: "input", type: "password", placeholder: "留空自动生成；也可统一设置一个自定义密码" });
    const must = h("input", { type: "checkbox", checked: true });
    A.modal({
      title: `批量修改密码 · ${selected.length} 个账号`, width: "680px",
      body: h("div", { class: "stack" },
        A.alert("批量改密会立即覆盖这些账号的旧密码；留空时系统生成一个统一临时密码。", "warn"),
        h("div", { class: "small muted" }, selected.map((u) => `${u.full_name}（${u.login_no}）`).join("；")),
        field("统一新密码", pwd),
        h("label", { class: "small muted", style: "display:flex;align-items:center;gap:6px" }, must, "要求这些账号下次登录强制修改")),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const value = pwd.value.trim();
          if (value && !(value.length >= 8 && /[A-Za-z]/.test(value) && /[0-9]/.test(value))) return toast("密码需 8 位以上，同时包含字母和数字", "err");
          try {
            if (A.demo) {
              A.ui.users.selected.clear();
              A.closeModal(); A.render();
              return credentialModal(A, "批量改密完成（演示）", [["账号数", String(selected.length)], ["统一密码", value || "demo123"]], { mustChange: must.checked });
            }
            const res = await A.invoke("admin-users", { action: "batch_password", user_ids: selected.map((u) => u.id), password: value || null, must_change_password: must.checked });
            A.ui.users.selected.clear();
            await A.hydrate();
            A.closeModal(); A.render();
            A.modal({
              title: `批量改密完成：成功 ${res.data.success} / 失败 ${res.data.failed}`, width: "680px",
              body: h("div", { class: "stack" },
                A.alert(`统一密码：${res.data.password}`, "warn"),
                table([{ title: "姓名", key: "full_name" }, { title: "工号/学号", key: "login_no" }, { title: "密码", key: "temp_password" }], res.data.users || []),
                (res.data.errors || []).length ? A.alert(`有 ${res.data.errors.length} 个账号失败，请查看后重试。`, "warn") : null),
              footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭"),
                h("button", { class: "btn btn-primary", onclick: async () => {
                  const text = `统一密码：${res.data.password}\n` + (res.data.users || []).map((u) => `${u.full_name} ${u.login_no}`).join("\n");
                  try { await navigator.clipboard.writeText(text); toast("账号信息已复制", "ok"); } catch { toast("复制失败，请手动记录", "err"); }
                } }, "复制账号信息")],
            });
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "开始批量改密")],
    });
  }

  function deleteUser(A, u) {
    confirm(A, `删除账号「${u.full_name}」？`, "账号和登录权限会一并删除；该账号的出勤、请假等个人记录会同步清除；若已有借出、报修、课表等历史，系统会拒绝删除，请改用停用。", async () => {
      try {
        if (A.demo) {
          A.store.users = A.store.users.filter((x) => x.id !== u.id);
          A.demoLog("删除", "用户", `${u.full_name} · ${u.login_no}`);
          A.render(); return toast("账号已删除", "ok");
        }
        await A.invoke("admin-users", { action: "delete", user_id: u.id });
        await A.hydrate(); A.render(); toast("账号已删除", "ok");
      } catch (e) { toast(A.humanError(e), "err"); }
    }, "确认删除");
  }

  function toggleUser(A, u) {
    confirm(A, u.is_active ? "确认停用账号？" : "确认启用账号？", u.is_active ? "停用后该用户将无法登录，数据保留。" : "启用后恢复登录权限。", () => {
      A.action({ fn: "admin-users", body: { action: "set_active", user_id: u.id, is_active: !u.is_active }, demo: () => { u.is_active = !u.is_active; }, action: u.is_active ? "停用" : "启用", module: "用户", detail: u.full_name, success: "账号状态已更新" });
    });
  }

  const USER_IMPORT_HEADERS = ["工号学号", "姓名", "角色", "班级", "初始密码"];
  const USER_ROLE_MAP = { "管理员": "admin", "教务": "academic", "教师": "teacher", "辅导员": "counselor", "学生": "student" };

  function parseUserImportRows(A, matrix) {
    const errors = [];
    if (!matrix.length) return { rows: [], errors: [{ row_no: 0, error: "文件为空" }] };
    const head = matrix[0].map((x) => String(x || "").trim());
    const find = (names) => head.findIndex((x) => names.some((n) => x.includes(n)));
    const hasHeader = head.some((x) => /工号|学号/.test(x)) && head.some((x) => /姓名/.test(x)) && head.some((x) => /角色/.test(x));
    const map = hasHeader ? {
      login: find(["工号", "学号"]), name: find(["姓名"]), role: find(["角色"]),
      cls: find(["班级"]), password: find(["密码"]),
    } : { login: 0, name: 1, role: 2, cls: 3, password: 4 };
    const rows = [];
    matrix.slice(hasHeader ? 1 : 0).forEach((raw, i) => {
      const rowNo = i + (hasHeader ? 2 : 1);
      const get = (key) => map[key] >= 0 ? String(raw[map[key]] ?? "").trim() : "";
      if (!raw.some((x) => String(x ?? "").trim())) return;
      const login_no = get("login");
      const full_name = get("name");
      const roleRaw = get("role");
      const roleText = USER_ROLE_MAP[roleRaw] || roleRaw.toLowerCase();
      const cls = get("cls");
      const password = get("password");
      if (!login_no) { errors.push({ row_no: rowNo, login_no: login_no || "—", error: "工号/学号不能为空" }); return; }
      if (!full_name) { errors.push({ row_no: rowNo, login_no, error: "姓名不能为空" }); return; }
      if (!["admin", "academic", "teacher", "counselor", "student"].includes(roleText)) {
        errors.push({ row_no: rowNo, login_no, error: `角色不合法：${roleRaw || "空"}` }); return;
      }
      const classId = cls ? (A.store.classes.find((c) => c.name === cls)?.id || null) : null;
      if (roleText === "student" && !classId) {
        errors.push({ row_no: rowNo, login_no, error: `学生班级不存在或为空：${cls || "空"}` }); return;
      }
      rows.push({ login_no, full_name, role: roleText, class_id: classId, password: password || null, must_change_password: true });
    });
    return { rows, errors: errors.filter((e) => e.row_no) };
  }

  function userImportStatus(A, matrix, sourceName) {
    const parsed = parseUserImportRows(A, matrix);
    const total = matrix.length ? matrix.length - (matrix[0].some((x) => /工号|学号/.test(String(x || ""))) && matrix[0].some((x) => /姓名/.test(String(x || ""))) ? 1 : 0) : 0;
    return h("div", { class: "small", style: "line-height:1.8" },
      h("span", {}, sourceName ? `已读取 ${sourceName}：` : "已识别："),
      h("b", { style: "color:#0d9488" }, `可导入 ${parsed.rows.length} 人`),
      parsed.errors.length ? h("span", { style: "color:#dc2626" }, `，异常 ${parsed.errors.length} 行（异常行不会导入）`) : h("span", { class: "muted" }, "，格式检查通过"),
      parsed.errors.length ? h("div", { class: "muted" }, parsed.errors.slice(0, 3).map((e) => `第 ${e.row_no} 行：${e.error}`).join("；")) : null);
  }

  async function downloadUserTemplate(A) {
    try {
      const mod = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm");
      const XLSX = mod.default || mod;
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([USER_IMPORT_HEADERS]);
      ws["!cols"] = [16, 14, 12, 20, 16].map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(wb, ws, "导入模板");
      const demo = XLSX.utils.aoa_to_sheet([
        USER_IMPORT_HEADERS,
        ["T2026003", "张敏", "teacher", "2025级护理1班", "可留空"],
        ["S2025003", "刘洋", "student", "2025级护理1班", "可留空"],
      ]);
      demo["!cols"] = [16, 14, 12, 20, 16].map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(wb, demo, "填写示例");
      XLSX.writeFile(wb, "师生名单导入模板.xlsx", { compression: true });
      toast("已下载 Excel 模板：第一张填数据，第二张看示例", "ok");
    } catch (e) {
      downloadCsv("师生名单导入模板.csv", USER_IMPORT_HEADERS, [["T2026003", "张敏", "teacher", "2025级护理1班", ""], ["S2025003", "刘洋", "student", "2025级护理1班", ""]]);
      toast("Excel 组件加载失败，已下载 CSV 模板", "warn");
    }
  }

  function importUsers(A) {
    let status = null;
    const textarea = h("textarea", { class: "textarea", id: "user-import", placeholder: "T2026003,张敏,teacher,2025级护理1班,Hk2026abc\nS2025003,刘洋,student,2025级护理1班," });
    const fileInput = h("input", { type: "file", accept: ".csv,.xlsx,.xls,text/csv", class: "hidden", onchange: async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      status.replaceChildren(h("div", { class: "small muted" }, `正在读取 ${f.name}…`));
      try {
        if (/\.(xlsx|xls)$/i.test(f.name)) {
          const mod = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm");
          const XLSX = mod.default || mod;
          const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          textarea.value = XLSX.utils.sheet_to_csv(sheet);
        } else {
          textarea.value = await f.text();
        }
        const matrix = parseCsv(textarea.value);
        status.replaceChildren(userImportStatus(A, matrix, f.name));
        toast(`已读取 ${f.name}`, "ok");
      } catch (err) {
        status.replaceChildren(h("div", { class: "small", style: "color:#dc2626" }, "文件解析失败，请确认是 Excel 或 CSV 表格"));
        toast("文件解析失败，请另存为 xlsx 或 CSV 后重试", "err");
      }
    } });
    textarea.addEventListener("input", () => {
      if (!status) return;
      const matrix = parseCsv(textarea.value);
      status.replaceChildren(userImportStatus(A, matrix, ""));
    });
    status = h("div", { id: "user-import-status", class: "small muted" }, "可直接选择 Excel / CSV 表格，也可在下方粘贴名单。");
    A.modal({
      title: "批量导入师生名单", width: "760px",
      body: h("div", { class: "stack" }, A.alert("字段：工号/学号、姓名、角色、班级、初始密码（可空）。角色可填 admin/academic/teacher/counselor/student 或 管理员/教务/教师/辅导员/学生；学生必须匹配已有班级。初始密码留空则自动生成。支持 Excel（.xlsx/.xls）和 CSV，系统会按表头自动对应字段。", "info"),
        h("div", { class: "flex" },
          h("button", { class: "btn btn-ghost", onclick: () => downloadUserTemplate(A) }, "下载 Excel 模板"),
          h("label", { class: "btn btn-primary" }, "选择 Excel / CSV", fileInput)),
        h("label", { class: "flex small", style: "gap:8px;align-items:center;cursor:pointer;padding:2px 0" },
          h("input", { type: "checkbox", id: "user-update-existing" }), h("span", {}, "更新导入：工号/学号已存在时更新姓名、角色、班级，不重复建账号，也不重置密码")),
        status,
        textarea),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const text = document.getElementById("user-import").value.trim();
          if (!text) return toast("请选择 Excel / CSV，或粘贴名单", "err");
          const parsed = parseUserImportRows(A, parseCsv(text));
          if (!parsed.rows.length) return toast(parsed.errors[0]?.error || "没有可导入的有效行", "err");
          const clientErrors = parsed.errors;
          try {
            const updateExisting = !!document.getElementById("user-update-existing")?.checked;
            if (A.demo) {
              let added = 0, updated = 0;
              parsed.rows.forEach((r, i) => {
                const existing = updateExisting ? A.store.users.find((u) => String(u.login_no || "").toLowerCase() === String(r.login_no).toLowerCase()) : null;
                if (existing) {
                  Object.assign(existing, { full_name: r.full_name, role: r.role, class_id: r.class_id });
                  updated++;
                } else {
                  A.store.users.push({ id: "imp-user-" + Date.now() + i, ...r, password: undefined, email: `${r.login_no.toLowerCase()}@health.local`, is_active: true, must_change_password: true });
                  added++;
                }
              });
              A.demoLog("导入", "用户", `新增 ${added}，更新 ${updated}`);
              A.closeModal(); A.render();
              return toast(`导入完成：新增 ${added} 人，更新 ${updated} 人${clientErrors.length ? `，${clientErrors.length} 行因格式问题跳过` : ""}`, clientErrors.length ? "warn" : "ok");
            }
            const res = await A.invoke("admin-users", { action: "batch", rows: parsed.rows, update_existing: updateExisting });
            await A.hydrate();
            A.closeModal(); A.render();
            const d = res.data;
            const createdRows = (d.created || []).map((x) => [x.login_no, x.temp_password]);
            const allErrors = [...clientErrors, ...(d.errors || [])];
            const failed = Number(d.failed || 0) + clientErrors.length;
            A.modal({
              title: `导入完成：新增 ${d.success || 0} / 更新 ${d.updated || 0} / 失败 ${failed}`, width: "720px",
              body: h("div", { class: "stack" },
                failed ? A.alert(`有 ${failed} 行未导入，请按报告修正后重试。新增 ${d.success || 0} 人，更新 ${d.updated || 0} 人。`, "warn") : A.alert(`导入成功：新增 ${d.success || 0} 人，更新 ${d.updated || 0} 人。临时密码只显示这一次。`, "ok"),
                createdRows.length ? table([
                  { title: "工号/学号", key: "0" },
                  { title: "临时密码", key: "1" },
                ], createdRows.map((r) => ({ 0: r[0], 1: r[1] }))) : null,
                allErrors.length ? table([
                  { title: "行号", key: "row_no" }, { title: "工号/学号", key: "login_no" }, { title: "原因", key: "error" },
                ], allErrors) : null),
              footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "关闭"),
                h("button", { class: "btn btn-primary", onclick: () => downloadCsv("导入结果.csv", ["工号学号", "临时密码"], createdRows) }, "下载账号密码")],
            });
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "开始导入")],
    });
  }

  /* ---------------- 统计 ---------------- */
  A.views.stats = function (A) {
    const st = A.store;
    const scopeRows = A.isAdmin() ? st.exports : st.exports.filter((x) => x.actor_name === A.profile.full_name);
    const byModule = {};
    scopeRows.forEach((x) => { byModule[x.module] = (byModule[x.module] || 0) + Number(x.row_count || 0); });

    // 生产环境读取 v_export_module_distribution（全量聚合）；演示模式退回本地导出记录。
    let dist = (st.moduleDistribution || []).map((x) => ({
      module: x.module, count: Number(x.export_count || 0), rows: Number(x.total_rows || 0),
    }));
    if (!dist.length) {
      dist = Object.entries(byModule).map(([module, rows]) => {
        const count = scopeRows.filter((x) => x.module === module).length;
        return { module, count, rows };
      });
    }
    const mods = dist.map((x) => [x.module, x.rows]).sort((a, b) => b[1] - a[1]);
    const totalRows = dist.reduce((s, x) => s + x.rows, 0);
    const totalExports = dist.reduce((s, x) => s + x.count, 0);
    const max = Math.max(1, ...mods.map((m) => m[1]));
    const logs = A.isAdmin() ? st.logs : st.logs.filter((x) => x.actor_name === A.profile.full_name);

    const donut = function () {
      const total = mods.reduce((s, x) => s + x[1], 0);
      if (!total) return A.empty("暂无导出记录");
      let acc = 0;
      const colors = ["#0d9488", "#2dd4bf", "#f59e0b", "#60a5fa", "#94a3b8", "#c084fc"];
      const segs = mods.slice(0, 6).map((x, i) => {
        const start = acc / total * 360; acc += x[1];
        return `${colors[i]} ${start}deg ${acc / total * 360}deg`;
      }).join(", ");
      return h("div", { class: "donut" },
        h("div", { style: `width:128px;height:128px;border-radius:50%;background:conic-gradient(${segs})` }),
        h("div", { class: "legend" }, mods.slice(0, 6).map((x, i) => h("span", {}, h("i", { style: `background:${colors[i]}` }), `${x[0]} · ${num(x[1])} 条`))));
    };

    // 周统计：生产取视图，按周 + 模块合并多个操作人；演示取 mock。
    let exportWeekly = st.exportWeekly || [];
    if (!exportWeekly.length && st.statsWeekly?.length) exportWeekly = st.statsWeekly.map((x) => ({ ...x, actor_id: null }));
    exportWeekly = exportWeekly.filter((x) => A.isAdmin() || x.actor_id === A.profile.id || !x.actor_id);
    const weekly = {};
    exportWeekly.forEach((x) => {
      const key = `${x.week_start}|${x.module}`;
      weekly[key] = weekly[key] || { week_start: x.week_start, module: x.module, export_count: 0, total_rows: 0 };
      weekly[key].export_count += Number(x.export_count || 0);
      weekly[key].total_rows += Number(x.total_rows || 0);
    });
    const ops = {};
    (st.operationWeekly || []).filter((x) => A.isAdmin() || x.actor_id === A.profile.id).forEach((x) => {
      const key = `${x.week_start}|${x.module}`;
      ops[key] = (ops[key] || 0) + Number(x.action_count || 0);
    });
    const weeklyRows = Object.values(weekly).sort((a, b) => b.week_start.localeCompare(a.week_start) || a.module.localeCompare(b.module));

    return h("div", {},
      page("信息统计", "周起始周一 · Asia/Shanghai；导出统计以 export_log 为唯一事实源", [
        h("button", { class: "btn btn-ghost", onclick: () => exportStats(A) }, "导出统计报表"),
      ]),
      A.alert(A.isAdmin() ? "数据范围：全校。可查看所有用户的导出与业务操作。" : "数据范围：本人。仅统计当前账号产生的导出与操作。", "info"),
      h("div", { class: "grid grid-4 mt-16" },
        stat("导出次数", num(totalExports), "⇩", "全量导出日志"),
        stat("导出条数", num(totalRows), "Σ", "历史累计"),
        stat("近期业务操作", logs.length, "✓", "最近 50 条日志"),
        stat("覆盖模块", dist.length, "▦", mods.map((m) => m[0]).join(" / ") || "—")),
      h("div", { class: "grid grid-2 mt-16" },
        card("导出模块分布", h("div", { class: "bars" }, mods.map(([m, v]) => h("div", { class: "bar-row" }, h("span", {}, m), h("div", { class: "bar-track" }, h("div", { class: "bar-fill", style: `width:${Math.round(v / max * 100)}%` })), h("span", { class: "num" }, num(v)))), mods.length ? null : A.empty("暂无导出")), { sub: "按导出条数汇总" }),
        card("导出模块占比", donut(), { sub: "全量 export_log 聚合" })),
      h("div", { class: "card mt-16" },
        h("div", { class: "card-head" }, h("h3", {}, "按周聚合（周一为起始）"), h("span", { class: "sub" }, "Asia/Shanghai")),
        table([
          { title: "周起始", render: (x) => h("span", { class: "mono" }, x.week_start) },
          { title: "模块", key: "module" },
          { title: "导出次数", align: "right", render: (x) => num(x.export_count) },
          { title: "导出条数", align: "right", render: (x) => num(x.total_rows) },
          { title: "业务操作", align: "right", render: (x) => num(ops[`${x.week_start}|${x.module}`] || 0) },
        ], weeklyRows, { empty: "暂无周统计" })),
      h("div", { class: "card mt-16" },
        h("div", { class: "card-head" }, h("h3", {}, "明细：导出记录"), h("span", { class: "sub" }, "操作人 / 时间 / 模块 / 条数 / 文件名")),
        table([
          { title: "时间", render: (x) => fmtDateTime(x.created_at) }, { title: "操作人", key: "actor_name" }, { title: "模块", key: "module" },
          { title: "条数", align: "right", render: (x) => num(x.row_count) }, { title: "文件名", key: "file_name" },
        ], scopeRows.slice(0, 10), { empty: "暂无导出记录" })));
  };

  function exportStats(A) {
    const rows = A.store.exports;
    downloadCsv("信息统计_导出.csv", ["操作人", "时间", "模块", "条数", "文件名"],
      rows.map((x) => [x.actor_name, fmtDateTime(x.created_at), x.module, x.row_count, x.file_name]));
    A.demoLog("导出", "统计", `${rows.length} 行`);
    toast("已导出统计报表", "ok");
  }

  /* ---------------- 日志 ---------------- */
  function deleteOperationLog(A, x) {
    confirm(A, "删除这条操作日志？", `将永久删除「${x.action} · ${x.module}」这条日志记录，不可恢复。`, () => {
      A.action({
        fn: "log-admin", body: { action: "delete", log_id: x.id },
        demo: () => { A.store.logs = (A.store.logs || []).filter((r) => r.id !== x.id); },
        log: false, action: "删除", module: "日志", detail: `${x.action} · ${x.module}`, success: "操作日志已删除",
      });
    }, "删除");
  }

  function clearOperationLogs(A) {
    const count = (A.store.logs || []).length;
    confirm(A, "清空全部操作日志？", `当前共 ${count} 条操作日志，清空后不可恢复。`, () => {
      A.action({
        fn: "log-admin", body: { action: "clear" },
        demo: () => { A.store.logs = []; },
        log: false, action: "清空", module: "日志", detail: `${count} 条日志`, success: "操作日志已清空",
      });
    }, "清空日志");
  }

  A.views.logs = function (A) {
    const st = A.store;
    A.ui.logs = A.ui.logs || { module: "", q: "" };
    const ui = A.ui.logs;
    const rows = st.logs.filter((x) => (!ui.module || x.module === ui.module) && (!ui.q || `${x.actor_name}${x.detail}`.includes(ui.q)));
    const archive = st.logArchives || [{ month: "2026-05", rows: 1240, size: "18 MB", status: "已归档" }, { month: "2026-04", rows: 986, size: "14 MB", status: "已归档" }];
    const logColumns = [
      { title: "时间", render: (x) => h("span", { class: "small mono" }, fmtDateTime(x.created_at)) },
      { title: "操作人", render: (x) => h("b", {}, x.actor_name) },
      { title: "动作", render: (x) => h("span", { class: "badge brand" }, x.action) },
      { title: "模块", key: "module" },
      { title: "详情", key: "detail" },
    ];
    if (A.isAdmin()) logColumns.push({ title: "", render: (x) => h("button", { class: "btn btn-sm btn-danger", onclick: () => deleteOperationLog(A, x) }, "删除") });
    return h("div", {},
      page("操作日志", "业务操作与审计留痕保存 6 个月，到期归档或清理；敏感写必须带 actor_uid", [
        h("button", { class: "btn btn-ghost", onclick: () => exportLogs(A, rows) }, "导出日志"),
        A.isAdmin() ? h("button", { class: "btn btn-danger btn-ghost", onclick: () => clearOperationLogs(A) }, "清空日志") : null,
      ]),
      h("div", { class: "grid grid-4" },
        stat("本月操作", st.logs.length, "≡", "含审批 / 导入 / 导出"),
        stat("审批类", st.logs.filter((x) => ["审批", "审核", "通过", "驳回"].includes(x.action)).length, "✓"),
        stat("导入导出", st.logs.filter((x) => ["导入", "导出"].includes(x.action)).length, "⇅"),
        stat("归档保留", "6 个月", "▤", "超期转 archive", "info")),
      h("div", { class: "card mt-16" },
        filterBar(A, [
          h("input", { class: "input search", placeholder: "搜索操作人 / 详情", value: ui.q, onchange: (e) => { ui.q = e.target.value.trim(); A.render(); } }),
          h("select", { class: "select", onchange: (e) => { ui.module = e.target.value; A.render(); } }, selectOptions(["资产", "房间", "借出", "报修", "课表", "调窜课", "出勤", "请假", "任务", "用户", "统计"], ui.module, "全部模块")),
        ]),
        table(logColumns, rows, { empty: "暂无日志" })),
      h("div", { class: "card mt-16" },
        h("div", { class: "card-head" }, h("h3", {}, "归档记录"), h("span", { class: "sub" }, "只读 · 可申请恢复")),
        table([{ title: "月份", key: "month" }, { title: "条数", align: "right", render: (x) => num(x.rows) }, { title: "大小", key: "size" }, { title: "状态", render: (x) => b("active", x.status) }, { title: "", render: () => h("button", { class: "btn btn-sm btn-ghost" }, "申请恢复") }], archive)));
  };

  function exportLogs(A, rows) {
    downloadCsv("操作日志.csv", ["时间", "操作人", "动作", "模块", "详情"], rows.map((x) => [fmtDateTime(x.created_at), x.actor_name, x.action, x.module, x.detail]));
    A.demoLog("导出", "日志", `${rows.length} 行`);
    toast("已导出日志", "ok");
  }

  /* ---------------- 设置 ---------------- */
  function brandLogoUrl(A, path) {
    if (!path) return "";
    if (/^https?:\/\//.test(path)) return path;
    const key = String(path).replace(/^branding\//, "");
    try {
      return A.client ? A.client.storage.from("branding").getPublicUrl(key).data.publicUrl : "";
    } catch (_) { return ""; }
  }

  A.views.settings = function (A) {
    const s = A.site;
    A.ui.settings = A.ui.settings || { logoFile: null };
    const title = h("input", { class: "input", value: s.title || "健康科技学院", id: "set-title" });
    const sub = h("input", { class: "input", value: s.subtitle || "综合管理系统", id: "set-sub" });
    const color = h("input", { class: "input", type: "color", value: s.primary_color || "#0f766e", style: "height:38px", id: "set-color" });
    const normal = h("input", { class: "input", type: "number", value: s.repair_sla_normal_hours || 72, id: "set-normal" });
    const urgent = h("input", { class: "input", type: "number", value: s.repair_sla_urgent_hours || 24, id: "set-urgent" });
    const remind = h("input", { class: "input", type: "number", value: s.task_reminder_hours || 24, id: "set-remind" });
    const logo = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", class: "hidden", id: "logo-file", onchange: (e) => previewLogo(A, e.target.files[0]) });
    return h("div", {},
      page("系统设置", "标题、副标题、Logo 与 SLA；写入 site_config 并留痕", []),
      h("div", { class: "settings-grid" },
        card("站点信息", h("div", { class: "stack" },
          field("主页大标题", title, "默认“健康科技学院”，修改需审计"),
          field("副标题", sub),
          field("主题色", color),
          h("div", { class: "field" }, h("label", {}, "Logo"), h("div", { class: "logo-drop" },
            h("div", { style: "font-size:26px;margin-bottom:6px" }, "⬆"),
            h("div", {}, "PNG / JPEG / WebP，≤ 2MB，建议 512×512"),
            h("label", { class: "btn btn-sm btn-ghost mt-8" }, "选择 Logo", logo)),
            A.isAdmin() ? null : h("div", { class: "small muted" }, "仅管理员可修改")),
          h("div", { class: "grid grid-2" }, field("普通报修 SLA（小时）", normal), field("紧急报修 SLA（小时）", urgent)),
          field("任务提前提醒（小时）", remind),
          h("div", { class: "flex" },
            h("button", { class: "btn btn-primary", id: "save-settings", onclick: () => saveSettings(A) }, "保存设置"),
            h("button", { class: "btn btn-ghost", onclick: () => { A.ui.settings = { logoFile: null }; A.render(); } }, "重置")),
          A.alert("保存会写入 site_config 并留痕；Logo 选择后会随本次保存一起上传，无需单独操作。", "info"))),
        h("div", { class: "stack" },
          card("登录页预览", h("div", { class: "preview-card" },
            h("div", { class: "preview-head" },
              h("div", { class: "logo-mark" }, brandLogoUrl(A, s.logo_path) ? h("img", { src: brandLogoUrl(A, s.logo_path), style: "width:100%;height:100%;object-fit:cover;border-radius:10px" }) : "康"),
              h("h3", {}, title.value || "健康科技学院"),
              h("p", {}, sub.value || "综合管理系统"))), { tight: true }),
          card("存储与清理", h("div", { class: "stack small" },
            h("div", { class: "flex-between" }, h("span", {}, "branding"), b("active", "公开读 · ≤2MB")),
            h("div", { class: "flex-between" }, h("span", {}, "attachments"), b("active", "私有 · uid 隔离")),
            h("div", { class: "flex-between" }, h("span", {}, "imports / exports"), b("active", "私有 · 定期清理")),
            h("div", { class: "flex-between" }, h("span", {}, "日志保留"), h("b", {}, "6 个月")),
            A.alert("导入原始文件入库后可定期清理，保留结构化数据与导入报告；导出临时链接 15 分钟有效。", "info"))))));
  };

  function previewLogo(A, file) {
    if (!file) return;
    if (!/image\/(png|jpeg|webp)/.test(file.type)) return toast("仅支持 PNG / JPEG / WebP", "err");
    if (file.size > 2 * 1024 * 1024) return toast("Logo 不得超过 2MB", "err");
    A.ui.settings = A.ui.settings || {};
    A.ui.settings.logoFile = file;
    const url = URL.createObjectURL(file);
    A.site.logo_preview = url;
    A.toast("Logo 已选择，保存设置时一并上传", "ok");
    const mark = document.querySelector(".preview-head .logo-mark");
    if (mark) mark.replaceChildren(h("img", { src: url, style: "width:100%;height:100%;object-fit:cover;border-radius:10px" }));
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取 Logo 文件失败"));
      reader.readAsDataURL(file);
    });
  }

  async function saveSettings(A) {
    if (!A.isAdmin()) return toast("仅管理员可修改", "err");
    const val = (id, fallback) => (document.getElementById(id)?.value || "").trim() || fallback;
    const patch = {
      title: val("set-title", "健康科技学院"),
      subtitle: val("set-sub", "综合管理系统"),
      primary_color: document.getElementById("set-color")?.value || "#0f766e",
      repair_sla_normal_hours: Number(document.getElementById("set-normal")?.value) || 72,
      repair_sla_urgent_hours: Number(document.getElementById("set-urgent")?.value) || 24,
      task_reminder_hours: Number(document.getElementById("set-remind")?.value) || 24,
    };
    const btn = document.getElementById("save-settings");
    const oldText = btn?.textContent || "保存设置";
    if (btn) { btn.disabled = true; btn.textContent = "保存中…"; }
    try {
      const logoFile = A.ui.settings?.logoFile;
      if (logoFile && !A.demo) patch.logo_data_url = await fileToDataUrl(logoFile);
      if (A.demo) {
        A.saveSite(patch);
        A.demoLog("修改", "系统设置", `标题改为“${patch.title}”`);
        A.ui.settings = { logoFile: null };
        A.render();
        toast("设置已保存（演示写入本地）", "ok");
        return;
      }
      const res = await A.invoke("site-config", patch);
      if (res?.data) A.site = Object.assign({}, A.site, res.data);
      A.ui.settings = { logoFile: null };
      await A.hydrate();
      A.render();
      toast("设置已保存", "ok");
    } catch (e) {
      A.toast("保存失败：" + A.humanError(e), "err");
    } finally {
      const current = document.getElementById("save-settings");
      if (current) { current.disabled = false; current.textContent = oldText; }
    }
  }

  /* ---------------- 站内信 ---------------- */
  function recipientSummary(n) {
    if (n.visible_all) return "全体";
    const parts = [];
    if ((n.visible_roles || []).length) parts.push(n.visible_roles.map(ROLE_NAME).join("、"));
    if ((n.visible_class_ids || []).length) parts.push(`班级 ${n.visible_class_ids.length} 个`);
    if ((n.visible_user_ids || []).length) parts.push(`指定 ${n.visible_user_ids.length} 人`);
    if (!parts.length) parts.push("指定范围");
    if ((n.hidden_user_ids || []).length) parts.push(`排除 ${n.hidden_user_ids.length} 人`);
    return parts.join(" · ");
  }

  function senderModal(A) {
    const users = A.store.users.filter((u) => u.is_active !== false);
    const selected = new Set(A.site?.notification_senders || []);
    const list = h("select", { class: "select", multiple: true, size: Math.min(10, Math.max(4, users.length)), style: "height:auto" },
      users.map((u) => h("option", { value: u.id, selected: selected.has(u.id) }, `${u.full_name} · ${u.login_no} · ${ROLE_NAME(u.role)}`)));
    A.modal({
      title: "站内信发放人员", width: "620px",
      body: h("div", { class: "stack" },
        A.alert("被选中的人即使角色权限只有“查看”，也会出现“发送站内信”按钮；管理员始终可以发放并管理全部批次。按住 Ctrl / Command 可多选。", "info"),
        list),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const ids = Array.from(list.selectedOptions).map((o) => o.value);
          try {
            if (A.demo) A.saveSite({ notification_senders: ids });
            else await A.invoke("site-config", { notification_senders: ids });
            A.closeModal(); A.render(); toast(`已保存 ${ids.length} 名发放人员`, "ok");
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "保存")],
    });
  }

  function noticePublisherModal(A) {
    const users = A.store.users.filter((u) => u.is_active !== false);
    const selected = new Set(A.site?.notice_publishers || []);
    const list = h("select", { class: "select", multiple: true, size: Math.min(10, Math.max(4, users.length)), style: "height:auto" },
      users.map((u) => h("option", { value: u.id, selected: selected.has(u.id) }, `${u.full_name} · ${u.login_no} · ${ROLE_NAME(u.role)}`)));
    A.modal({
      title: "公告 / 公示发布人员", width: "620px",
      body: h("div", { class: "stack" },
        A.alert("被选中的人可以发布、编辑、删除自己发布的公告和公示；管理员可以管理全部内容。按住 Ctrl / Command 可多选。", "info"),
        list),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const ids = Array.from(list.selectedOptions).map((o) => o.value);
          try {
            if (A.demo) A.saveSite({ notice_publishers: ids });
            else await A.invoke("site-config", { notice_publishers: ids });
            A.closeModal(); A.render(); toast(`已保存 ${ids.length} 名发布人员`, "ok");
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "保存")],
    });
  }

  function notificationForm(A) {
    const title = h("input", { class: "input", placeholder: "标题，例如：本周课表调整通知" });
    const body = h("textarea", { class: "textarea", placeholder: "正文内容，最多 2000 字" });
    const mode = h("select", { class: "select" },
      h("option", { value: "all" }, "全体在职人员"),
      h("option", { value: "roles" }, "按角色"),
      h("option", { value: "classes" }, "按班级"),
      h("option", { value: "users" }, "指定人员"));
    const roles = h("div", { class: "flex", style: "flex-wrap:wrap;gap:10px" },
      ["teacher", "counselor", "academic", "student", "admin"].map((r) => h("label", { class: "flex", style: "gap:6px" },
        h("input", { type: "checkbox", value: r }), ` ${ROLE_NAME(r)}`)));
    const classSel = h("select", { class: "select", multiple: true, size: 5, style: "height:auto" },
      A.store.classes.map((c) => h("option", { value: c.id }, c.name)));
    const userSel = h("select", { class: "select", multiple: true, size: 6, style: "height:auto" },
      A.store.users.filter((u) => u.is_active !== false).map((u) => h("option", { value: u.id }, `${u.full_name} · ${u.login_no} · ${ROLE_NAME(u.role)}`)));
    const selected = (el) => Array.from(el.selectedOptions || []).map((o) => o.value);
    A.modal({
      title: "发送站内信", width: "680px",
      body: h("div", { class: "stack" },
        A.alert("按所选范围逐个写入收件人的站内信；发送后可在“已发送”中编辑或删除整批。", "info"),
        field("标题", title), field("正文", body), field("接收范围", mode),
        field("角色（按角色发送时勾选）", roles),
        field("班级（按班级发送时选择）", classSel),
        field("人员（指定人员时选择，Ctrl / Command 多选）", userSel)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const t = title.value.trim(), c = body.value.trim();
          if (t.length < 2) return toast("标题至少 2 个字", "err");
          if (c.length < 2) return toast("正文至少 2 个字", "err");
          const audience = { all: mode.value === "all" };
          if (mode.value === "roles") audience.roles = [...roles.querySelectorAll("input:checked")].map((x) => x.value);
          if (mode.value === "classes") audience.class_ids = selected(classSel);
          if (mode.value === "users") audience.user_ids = selected(userSel);
          if (!audience.all && !(audience.roles?.length || audience.class_ids?.length || audience.user_ids?.length)) {
            return toast("请选择至少一个接收范围", "err");
          }
          try {
            if (A.demo) {
              A.store.sentBatches = A.store.sentBatches || [];
              A.store.sentBatches.unshift({ batch_id: "demo-" + Date.now(), title: t, body: c, publisher_name: A.profile.full_name, recipients: mode.value === "all" ? A.store.users.length : 1, read_count: 0, created_at: new Date().toISOString() });
              A.sentLoaded = false; A.closeModal(); A.render(); toast("站内信已发放（演示）", "ok");
            } else {
              const res = await A.invoke("notify-admin", { action: "send", title: t, body: c, audience });
              A.sentLoaded = false;
              await A.hydrate();
              A.closeModal(); A.render();
              toast(`已发送给 ${res.data?.recipients || 0} 人`, "ok");
              A.loadSentNotifications(true);
            }
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "发送")],
    });
  }

  function editNotificationBatch(A, batch) {
    const title = h("input", { class: "input", value: batch.title });
    const body = h("textarea", { class: "textarea", value: batch.body });
    A.modal({
      title: "编辑已发站内信", width: "620px",
      body: h("div", { class: "stack" }, field("标题", title), field("正文", body)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const t = title.value.trim(), c = body.value.trim();
          if (t.length < 2 || c.length < 2) return toast("标题和正文至少 2 个字", "err");
          try {
            if (A.demo) { batch.title = t; batch.body = c; A.render(); }
            else await A.invoke("notify-admin", { action: "edit", batch_id: batch.batch_id, title: t, body: c });
            A.closeModal(); A.sentLoaded = false; A.loadSentNotifications(true); toast("已更新整批站内信", "ok");
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, "保存")],
    });
  }

  function deleteNotificationBatch(A, batch) {
    confirm(A, "删除整批站内信？", `「${batch.title}」将从 ${batch.recipients} 名收件人的站内信中移除，操作不可恢复。`, async () => {
      try {
        if (A.demo) { A.store.sentBatches = (A.store.sentBatches || []).filter((x) => x.batch_id !== batch.batch_id); A.render(); }
        else await A.invoke("notify-admin", { action: "delete", batch_id: batch.batch_id });
        A.sentLoaded = false; A.loadSentNotifications(true); toast("已删除整批站内信", "ok");
      } catch (e) { toast(A.humanError(e), "err"); }
    }, "删除");
  }

  function removeNotification(A, n) {
    confirm(A, "删除这条站内信？", `「${n.title}」删除后不可恢复，也不影响已发送批次的统计。`, async () => {
      const done = await A.deleteNotification(n);
      if (done) toast("站内信已删除", "ok");
    }, "删除");
  }

  A.views.notifications = function (A) {
    const list = A.visibleNotifications();
    const canSend = A.canSendNotifications();
    if (canSend && !A.sentLoaded) A.loadSentNotifications();
    const sent = A.sentBatches || [];
    return h("div", {},
      page("站内信", "审批、SLA 超时、任务与系统提醒；管理员可按批次管理已发内容", [
        h("button", { class: "btn btn-ghost", onclick: async () => {
          const count = await A.markAllNotificationsRead();
          toast(count ? `已将 ${count} 条站内信标记为已读` : "没有未读站内信", count ? "ok" : "info");
        } }, "全部已读"),
        canSend ? h("button", { class: "btn btn-primary", onclick: () => notificationForm(A) }, "发送站内信") : null,
        A.isAdmin() ? h("button", { class: "btn btn-ghost", onclick: () => senderModal(A) }, "发放人员") : null,
      ]),
      card("我的站内信", h("div", { class: "todo-list" },
        list.length ? list.map((n) => h("div", { class: "todo", style: n.read_at ? "opacity:.6" : "" },
          h("span", { class: "t-dot " + (n.category === "repair" ? "red" : n.category === "schedule" ? "blue" : "") }),
          h("div", { class: "t-body" }, h("b", {}, n.title), h("span", {}, n.body)),
          h("span", { class: "t-time" }, fmtDateTime(n.created_at)),
          h("div", { class: "flex", style: "gap:6px" },
            h("button", { class: "btn btn-sm btn-ghost", onclick: async () => { await A.markNotificationRead(n); A.go((n.ref || "#/notifications").replace("#/", "")); } }, "查看"),
            h("button", { class: "btn btn-sm btn-danger", onclick: () => removeNotification(A, n) }, "删除")))) : A.empty("暂无站内信")), { sub: `${list.filter((n) => !n.read_at).length} 条未读` }),
      canSend ? card("已发送", sent.length ? table([
        { title: "标题", render: (x) => h("div", {}, h("b", {}, x.title), h("div", { class: "small muted" }, String(x.body || "").slice(0, 50))) },
        { title: "发送人", render: (x) => x.publisher_name || "—" },
        { title: "接收", render: (x) => `${x.recipients} 人` },
        { title: "已读", render: (x) => `${x.read_count || 0} 人` },
        { title: "时间", render: (x) => fmtDateTime(x.created_at) },
        { title: "", render: (x) => h("div", { class: "flex" },
          h("button", { class: "btn btn-sm btn-ghost", onclick: () => editNotificationBatch(A, x) }, "编辑"),
          h("button", { class: "btn btn-sm btn-danger", onclick: () => deleteNotificationBatch(A, x) }, "删除")) },
      ], sent, { empty: "还没有发放过站内信" }) : A.empty("还没有发放过站内信"), {
        sub: A.isAdmin() ? "管理员可管理全部批次" : "只显示自己发出的批次",
      }) : null);
  };

  /* ---------------- 公告栏 / 公示栏 ---------------- */
  function noticePublisherName(A, id) {
    return A.store.users.find((u) => u.id === id)?.full_name || "—";
  }

  function noticeForm(A, kind, existing) {
    const isEdit = Boolean(existing);
    const title = h("input", { class: "input", value: existing?.title || "", placeholder: "标题，2-80 字" });
    const body = h("textarea", { class: "textarea", value: existing?.body || "", placeholder: "正文，最多 5000 字" });
    const all = h("input", { type: "checkbox", checked: existing ? existing.visible_all !== false : true });
    const roleBoxes = ["teacher", "counselor", "academic", "student", "admin"].map((r) =>
      h("label", { class: "flex", style: "gap:6px" }, h("input", { type: "checkbox", value: r, checked: (existing?.visible_roles || []).includes(r) }), ` ${ROLE_NAME(r)}`));
    const roleWrap = h("div", { class: "flex", style: "flex-wrap:wrap;gap:10px" }, roleBoxes);
    const classSel = h("select", { class: "select", multiple: true, size: 5, style: "height:auto" },
      A.store.classes.map((c) => h("option", { value: c.id, selected: (existing?.visible_class_ids || []).includes(c.id) }, c.name)));
    const userSel = h("select", { class: "select", multiple: true, size: 6, style: "height:auto" },
      A.store.users.filter((u) => u.is_active !== false).map((u) => h("option", { value: u.id, selected: (existing?.visible_user_ids || []).includes(u.id) }, `${u.full_name} · ${u.login_no} · ${ROLE_NAME(u.role)}`)));
    const hiddenSel = h("select", { class: "select", multiple: true, size: 6, style: "height:auto" },
      A.store.users.filter((u) => u.is_active !== false).map((u) => h("option", { value: u.id, selected: (existing?.hidden_user_ids || []).includes(u.id) }, `${u.full_name} · ${u.login_no} · ${ROLE_NAME(u.role)}`)));
    const selected = (el) => Array.from(el.selectedOptions || []).map((o) => o.value);
    A.modal({
      title: isEdit ? `编辑${kind === "notice" ? "公告" : "公示"}` : `发布${kind === "notice" ? "公告" : "公示"}`,
      width: "760px",
      body: h("div", { class: "stack" },
        A.alert("“全体可见”时默认所有人可见，可在最下方排除指定人员；关闭“全体可见”后，必须至少选择一个角色、班级或人员。", "info"),
        field("标题", title), field("正文", body),
        h("label", { class: "flex", style: "gap:8px;font-weight:600" }, all, " 全体可见（可按下方排除人员）"),
        field("可见角色", roleWrap),
        field("可见班级（Ctrl / Command 多选）", classSel),
        field("额外指定可见人员（Ctrl / Command 多选）", userSel),
        field("指定不可见人员（Ctrl / Command 多选）", hiddenSel)),
      footer: [h("button", { class: "btn btn-ghost", onclick: () => A.closeModal() }, "取消"),
        h("button", { class: "btn btn-primary", onclick: async () => {
          const t = title.value.trim(), c = body.value.trim();
          if (t.length < 2) return toast("标题至少 2 个字", "err");
          if (c.length < 2) return toast("正文至少 2 个字", "err");
          const payload = {
            action: isEdit ? "edit" : "publish",
            notice_id: existing?.id,
            kind,
            title: t,
            body: c,
            visible_all: all.checked,
            visible_roles: [...roleWrap.querySelectorAll("input:checked")].map((x) => x.value),
            visible_class_ids: selected(classSel),
            visible_user_ids: selected(userSel),
            hidden_user_ids: selected(hiddenSel),
          };
          if (!payload.visible_all && !(payload.visible_roles.length || payload.visible_class_ids.length || payload.visible_user_ids.length)) {
            return toast("未选择全体时，请至少选择一个可见范围", "err");
          }
          try {
            if (A.demo) {
              A.store.notices = A.store.notices || [];
              const row = { id: existing?.id || "notice-" + Date.now(), ...payload, publisher_id: A.profile.id, publisher_name: A.profile.full_name, status: "published", published_at: new Date().toISOString(), created_at: existing?.created_at || new Date().toISOString() };
              if (isEdit) A.store.notices = A.store.notices.map((x) => x.id === existing.id ? { ...x, ...row } : x);
              else A.store.notices.unshift(row);
            } else {
              await A.invoke("notice-admin", payload);
              await A.hydrate();
            }
            A.closeModal(); A.render(); toast(isEdit ? "已保存" : "已发布", "ok");
          } catch (e) { toast(A.humanError(e), "err"); }
        } }, isEdit ? "保存" : "发布")],
    });
  }

  function deleteNotice(A, n) {
    confirm(A, "删除这条内容？", `「${n.title}」删除后所有用户都不再可见，操作不可恢复。`, async () => {
      try {
        if (A.demo) A.store.notices = (A.store.notices || []).filter((x) => x.id !== n.id);
        else await A.invoke("notice-admin", { action: "delete", notice_id: n.id });
        A.render(); toast("已删除", "ok");
      } catch (e) { toast(A.humanError(e), "err"); }
    }, "删除");
  }

  function canSeeNotice(A, n) {
    if (A.profile.role === "admin" || n.publisher_id === A.profile.id) return true;
    if (n.status && n.status !== "published") return false;
    if ((n.hidden_user_ids || []).includes(A.profile.id)) return false;
    if (n.visible_all) return true;
    if ((n.visible_roles || []).includes(A.profile.role)) return true;
    if ((n.visible_user_ids || []).includes(A.profile.id)) return true;
    return (n.visible_class_ids || []).includes(A.profile.class_id);
  }

  function noticeView(A, kind) {
    const rows = (A.store.notices || []).filter((n) => n.kind === kind && canSeeNotice(A, n));
    const canPublish = A.canPublishNotice(kind);
    const title = kind === "notice" ? "公告栏" : "公示栏";
    const sub = kind === "notice" ? "学院通知、工作安排与重要提醒" : "评优、资助、考核结果等公示内容";
    return h("div", {},
      page(title, sub, [
        canPublish ? h("button", { class: "btn btn-primary", onclick: () => noticeForm(A, kind) }, kind === "notice" ? "发布公告" : "发布公示") : null,
        A.isAdmin() ? h("button", { class: "btn btn-ghost", onclick: () => noticePublisherModal(A) }, "发布人员") : null,
      ]),
      rows.length ? h("div", { class: "stack" }, rows.map((n) => card(n.title, h("div", { class: "stack" },
        h("div", { style: "white-space:pre-wrap;line-height:1.8" }, n.body),
        h("div", { class: "small muted" }, `${noticePublisherName(A, n.publisher_id)} · ${fmtDateTime(n.published_at)} · ${recipientSummary(n)}`),
        (A.isAdmin() || n.publisher_id === A.profile.id) && canPublish ? h("div", { class: "flex", style: "justify-content:flex-end" },
          h("button", { class: "btn btn-sm btn-ghost", onclick: () => noticeForm(A, kind, n) }, "编辑"),
          h("button", { class: "btn btn-sm btn-danger", onclick: () => deleteNotice(A, n) }, "删除")) : null), {
        sub: recipientSummary(n),
      }))) : A.empty(`暂无${title}内容`));
  }

  A.views.notice = function (A) { return noticeView(A, "notice"); };
  A.views.publicity = function (A) { return noticeView(A, "publicity"); };

  /* ---------------- 异常页 ---------------- */
  A.views.forbidden = function () {
    return h("div", { class: "card" }, h("div", { class: "empty" }, h("div", { class: "e-ico" }, "⛔"), h("b", {}, "无权访问该页面"), "当前角色不具备该功能权限，请联系管理员调整角色或数据范围。",
      h("div", { class: "mt-16" }, h("button", { class: "btn btn-primary", onclick: () => A.go("dashboard") }, "返回工作台"))));
  };
  A.views.notFound = function () {
    return h("div", { class: "card" }, h("div", { class: "empty" }, h("div", { class: "e-ico" }, "404"), h("b", {}, "页面不存在"), "请检查地址，或从左侧导航重新进入。",
      h("div", { class: "mt-16" }, h("button", { class: "btn btn-primary", onclick: () => A.go("dashboard") }, "返回工作台"))));
  };
})();
