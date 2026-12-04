/* 健康科技学院综合管理系统 · 演示数据
   真实模式：所有数据来自 Supabase；本文件只在 DEMO=true 时使用。 */
(function () {
  const iso = (d) => d.toISOString();
  const at = (dayOffset, hour, minute = 0) => {
    const d = new Date();
    d.setDate(d.getDate() + dayOffset);
    d.setHours(hour, minute, 0, 0);
    return iso(d);
  };
  const date = (dayOffset) => at(dayOffset, 12).slice(0, 10);

  const classes = [
    { id: "c1", name: "2025级护理1班", grade: "2025", major: "护理", head_teacher_id: "u-teacher" },
    { id: "c2", name: "2025级护理2班", grade: "2025", major: "护理", head_teacher_id: "u-teacher2" },
    { id: "c3", name: "2025级康复1班", grade: "2025", major: "康复治疗技术", head_teacher_id: null },
    { id: "c4", name: "2025级健康管理1班", grade: "2025", major: "健康管理", head_teacher_id: null },
    { id: "c5", name: "2026级护理1班", grade: "2026", major: "护理", head_teacher_id: null },
    { id: "c6", name: "2026级康复1班", grade: "2026", major: "康复治疗技术", head_teacher_id: null },
  ];

  const users = [
    { id: "u-admin", login_no: "A0001", full_name: "姜阳", role: "admin", class_id: null, phone: "138****0001", email: "a0001@health.local", is_active: true, must_change_password: false },
    { id: "u-academic", login_no: "J0001", full_name: "李文静", role: "academic", class_id: null, phone: "138****0002", email: "j0001@health.local", is_active: true, must_change_password: false },
    { id: "u-teacher", login_no: "T2026001", full_name: "王雅琴", role: "teacher", class_id: null, phone: "138****0003", email: "t2026001@health.local", is_active: true, must_change_password: false },
    { id: "u-teacher2", login_no: "T2026002", full_name: "李国栋", role: "teacher", class_id: null, phone: "138****0004", email: "t2026002@health.local", is_active: true, must_change_password: false },
    { id: "u-student", login_no: "S2025001", full_name: "陈思远", role: "student", class_id: "c1", phone: "138****0005", email: "s2025001@health.local", is_active: true, must_change_password: false },
    { id: "u-student2", login_no: "S2025002", full_name: "赵一诺", role: "student", class_id: "c1", phone: "138****0006", email: "s2025002@health.local", is_active: true, must_change_password: false },
  ];

  const rosterNames = ["陈思远", "赵一诺", "孙可欣", "周子涵", "吴嘉禾", "郑明轩", "冯雨桐", "何佳宁", "许博文", "邓安然"];
  const roster = rosterNames.map((name, i) => ({
    id: `s${i + 1}`,
    student_id: `s${i + 1}`,
    login_no: `S2025${String(i + 1).padStart(3, "0")}`,
    full_name: i === 0 ? "陈思远" : name,
    class_id: "c1",
    status: i === 1 ? "late" : i === 4 ? "excused" : "present",
  }));

  const rooms = [
    { id: "r1", code: "A101", name: "基础护理实训室", building: "A栋", floor: "1F", room_type: "实训室", owner_id: "u-teacher", asset_kinds: 5, total_qty: 168, total_value: 27400, reserved_qty: 2 },
    { id: "r2", code: "A102", name: "急救实训室", building: "A栋", floor: "1F", room_type: "实训室", owner_id: "u-teacher2", asset_kinds: 4, total_qty: 47, total_value: 22600, reserved_qty: 0 },
    { id: "r3", code: "A201", name: "康复评定实训室", building: "A栋", floor: "2F", room_type: "实训室", owner_id: null, asset_kinds: 3, total_qty: 11, total_value: 43000, reserved_qty: 0 },
    { id: "r4", code: "A202", name: "物理治疗实训室", building: "A栋", floor: "2F", room_type: "实训室", owner_id: null, asset_kinds: 3, total_qty: 14, total_value: 31200, reserved_qty: 0 },
    { id: "r5", code: "B101", name: "健康管理机房", building: "B栋", floor: "1F", room_type: "机房", owner_id: null, asset_kinds: 2, total_qty: 5, total_value: 38400, reserved_qty: 0 },
    { id: "r6", code: "B102", name: "多媒体教室", building: "B栋", floor: "1F", room_type: "教室", owner_id: null, asset_kinds: 2, total_qty: 5, total_value: 9360, reserved_qty: 0 },
    { id: "r7", code: "C101", name: "耗材仓库", building: "C栋", floor: "1F", room_type: "仓库", owner_id: null, asset_kinds: 3, total_qty: 210, total_value: 4950, reserved_qty: 0 },
    { id: "r8", code: "C102", name: "设备库房", building: "C栋", floor: "1F", room_type: "仓库", owner_id: null, asset_kinds: 4, total_qty: 6, total_value: 21840, reserved_qty: 0 },
  ];

  const assets = [
    { id: "a1", code: "ZC-2026-0001", name: "成人护理模型", category: "教学模型", spec: "全功能护理人", unit_price: 3800, quantity: 8, total_price: 30400, distributed_qty: 8, undistributed_qty: 0, low_stock: false, room_id: "r1", room_name: "基础护理实训室", owner_name: "王雅琴", purchase_date: "2025-09-10", expiry_date: "2030-09-09" },
    { id: "a2", code: "ZC-2026-0002", name: "心肺复苏模拟人", category: "教学模型", spec: "CPR 带反馈", unit_price: 6200, quantity: 4, total_price: 24800, distributed_qty: 4, undistributed_qty: 0, low_stock: false, room_id: "r2", room_name: "急救实训室", owner_name: "李国栋", purchase_date: "2025-09-10", expiry_date: "2030-09-09" },
    { id: "a3", code: "ZC-2026-0003", name: "康复评定训练组件", category: "康复设备", spec: "套装", unit_price: 8600, quantity: 6, total_price: 51600, distributed_qty: 5, undistributed_qty: 1, low_stock: false, room_id: "r3", room_name: "康复评定实训室" },
    { id: "a4", code: "ZC-2026-0004", name: "中频治疗仪", category: "康复设备", spec: "电脑中频", unit_price: 2600, quantity: 10, total_price: 26000, distributed_qty: 10, undistributed_qty: 0, low_stock: false, room_id: "r4" },
    { id: "a5", code: "ZC-2026-0005", name: "健康管理一体机", category: "健康监测", spec: "身高体重血压一体", unit_price: 12800, quantity: 3, total_price: 38400, distributed_qty: 2, undistributed_qty: 1, low_stock: false, room_id: "r5" },
    { id: "a6", code: "HC-2026-0001", name: "一次性护理手套", category: "低值耗材", spec: "M 码 / 100 只", unit_price: 35, quantity: 120, total_price: 4200, distributed_qty: 100, undistributed_qty: 20, low_stock: false, room_id: "r7" },
    { id: "a7", code: "HC-2026-0002", name: "医用棉签", category: "低值耗材", spec: "10cm / 100 支", unit_price: 8.5, quantity: 200, total_price: 1700, distributed_qty: 180, undistributed_qty: 20, low_stock: false, room_id: "r7" },
    { id: "a8", code: "HC-2026-0003", name: "75% 酒精消毒液", category: "低值耗材", spec: "500ml", unit_price: 12, quantity: 150, total_price: 1800, distributed_qty: 130, undistributed_qty: 20, low_stock: true, room_id: "r7" },
    { id: "a9", code: "SB-2026-0001", name: "投影仪", category: "多媒体设备", spec: "1080P", unit_price: 4200, quantity: 2, total_price: 8400, distributed_qty: 2, undistributed_qty: 0, low_stock: false, room_id: "r6" },
    { id: "a10", code: "SB-2026-0002", name: "移动白板", category: "教学家具", spec: "120×90cm", unit_price: 480, quantity: 5, total_price: 2400, distributed_qty: 5, undistributed_qty: 0, low_stock: false, room_id: "r6" },
    { id: "a11", code: "HC-2026-0004", name: "一次性注射器", category: "低值耗材", spec: "5ml", unit_price: 1.2, quantity: 300, total_price: 360, distributed_qty: 80, undistributed_qty: 220, low_stock: true, room_id: "r1" },
    { id: "a12", code: "ZC-2026-0006", name: "多功能病床", category: "教学模型", spec: "电动三功能", unit_price: 9800, quantity: 4, total_price: 39200, distributed_qty: 4, undistributed_qty: 0, low_stock: false, room_id: "r1" },
  ];

  const loans = [
    { id: "l1", loan_no: "J202612030001", applicant_id: "u-teacher", applicant_name: "王雅琴", room_id: "r1", room_name: "A101 基础护理实训室", borrow_at: at(1, 9), due_at: at(3, 18), purpose: "护理实训课使用", status: "pending", total_qty: 2, items: [{ name: "成人护理模型", qty: 2, available: 6 }] },
    { id: "l2", loan_no: "J202612030002", applicant_id: "u-teacher2", applicant_name: "李国栋", room_id: "r2", room_name: "A102 急救实训室", borrow_at: at(1, 8), due_at: at(2, 12), purpose: "急救技能考核", status: "pending", total_qty: 1, items: [{ name: "心肺复苏模拟人", qty: 1, available: 3 }] },
    { id: "l3", loan_no: "J202612020004", applicant_id: "u-teacher", applicant_name: "王雅琴", room_id: "r2", room_name: "A102 急救实训室", borrow_at: at(-1, 9), due_at: at(2, 18), purpose: "补课使用", status: "approved", total_qty: 1, items: [{ name: "心肺复苏模拟人", qty: 1, available: 2 }] },
    { id: "l4", loan_no: "J202611280006", applicant_id: "u-teacher2", applicant_name: "李国栋", room_id: "r4", room_name: "A202 物理治疗实训室", borrow_at: at(-5, 9), due_at: at(-1, 18), purpose: "康复治疗实训", status: "overdue", total_qty: 2, items: [{ name: "中频治疗仪", qty: 2, available: 6 }] },
    { id: "l5", loan_no: "J202611250002", applicant_id: "u-teacher", applicant_name: "王雅琴", room_id: "r1", room_name: "A101 基础护理实训室", borrow_at: at(-8, 9), due_at: at(-5, 18), purpose: "技能竞赛训练", status: "returned", total_qty: 1, items: [{ name: "成人护理模型", qty: 1, available: 6 }] },
  ];

  const repairs = [
    { id: "w1", repair_no: "W202612030001", reporter_id: "u-teacher", reporter_name: "王雅琴", room_id: "r2", room_name: "A102 急救实训室", item_name: "心肺复苏模拟人", asset_code: "ZC-2026-0002", fault_type: "设备故障", description: "按压反馈无显示，疑似传感器接触不良。", urgency: "urgent", status: "repairing", assignee_id: "u-teacher2", assignee_name: "李国栋", sla_due_at: at(0, 18), cost: null, attachments: 2, created_at: at(-1, 10) },
    { id: "w2", repair_no: "W202612020003", reporter_id: "u-student", reporter_name: "陈思远", room_id: "r1", room_name: "A101 基础护理实训室", item_name: "成人护理模型", asset_code: "", fault_type: "部件损坏", description: "左臂连接处开裂，需要更换。", urgency: "normal", status: "pending_confirm", assignee_id: "u-teacher2", assignee_name: "李国栋", sla_due_at: at(2, 18), cost: 120, attachments: 1, created_at: at(-2, 14) },
    { id: "w3", repair_no: "W202612010002", reporter_id: "u-teacher2", reporter_name: "李国栋", room_id: "r4", room_name: "A202 物理治疗实训室", item_name: "中频治疗仪", asset_code: "ZC-2026-0004", fault_type: "电路故障", description: "开机后自动断电。", urgency: "normal", status: "assigned", assignee_id: "u-teacher2", assignee_name: "李国栋", sla_due_at: at(1, 12), cost: null, attachments: 0, created_at: at(-1, 9) },
    { id: "w4", repair_no: "W202611300001", reporter_id: "u-teacher", reporter_name: "王雅琴", room_id: "r6", room_name: "B102 多媒体教室", item_name: "投影仪", asset_code: "SB-2026-0001", fault_type: "显示异常", description: "画面偏色，疑似灯泡老化。", urgency: "normal", status: "closed", assignee_id: "u-teacher2", assignee_name: "李国栋", sla_due_at: at(-2, 18), cost: 450, satisfaction: 5, attachments: 1, created_at: at(-6, 11) },
    { id: "w5", repair_no: "W202611290005", reporter_id: "u-student", reporter_name: "陈思远", room_id: "r1", room_name: "A101 基础护理实训室", item_name: "移动白板", asset_code: "", fault_type: "其他", description: "白板支架松动。", urgency: "normal", status: "submitted", assignee_id: null, assignee_name: null, sla_due_at: at(2, 15), cost: null, attachments: 0, created_at: at(-4, 15) },
    { id: "w6", repair_no: "W202611270002", reporter_id: "u-teacher", reporter_name: "王雅琴", room_id: "r3", room_name: "A201 康复评定实训室", item_name: "康复评定训练组件", asset_code: "ZC-2026-0003", fault_type: "缺失部件", description: "角度尺缺失。", urgency: "normal", status: "on_hold", assignee_id: "u-teacher2", assignee_name: "李国栋", sla_due_at: at(-3, 18), cost: null, attachments: 0, created_at: at(-7, 9) },
  ];

  const schedules = [
    { id: "sc1", class_id: "c1", course_name: "基础护理学", teacher_id: "u-teacher", teacher_name: "王雅琴", room_text: "A101", weekday: 1, period: "1-2", start_time: "08:00", end_time: "09:40" },
    { id: "sc2", class_id: "c1", course_name: "解剖学基础", teacher_id: "u-teacher2", teacher_name: "李国栋", room_text: "B102", weekday: 3, period: "1-2", start_time: "08:00", end_time: "09:40" },
    { id: "sc3", class_id: "c1", course_name: "基础护理学", teacher_id: "u-teacher", teacher_name: "王雅琴", room_text: "A101", weekday: 4, period: "1-2", start_time: "08:00", end_time: "09:40" },
    { id: "sc4", class_id: "c1", course_name: "健康评估", teacher_id: "u-teacher2", teacher_name: "李国栋", room_text: "B102", weekday: 2, period: "3-4", start_time: "10:00", end_time: "11:40" },
    { id: "sc5", class_id: "c1", course_name: "康复评定技术", teacher_id: "u-teacher2", teacher_name: "李国栋", room_text: "A201", weekday: 5, period: "3-4", start_time: "10:00", end_time: "11:40" },
    { id: "sc6", class_id: "c1", course_name: "护理实训", teacher_id: "u-teacher", teacher_name: "王雅琴", room_text: "A102", weekday: 3, period: "5-6", start_time: "13:30", end_time: "15:10" },
    { id: "sc7", class_id: "c1", course_name: "班会", teacher_id: "u-teacher", teacher_name: "王雅琴", room_text: "B102", weekday: 5, period: "5-6", start_time: "13:30", end_time: "15:10" },
    { id: "sc8", class_id: "c2", course_name: "基础护理学", teacher_id: "u-teacher", teacher_name: "王雅琴", room_text: "A101", weekday: 2, period: "1-2", start_time: "08:00", end_time: "09:40" },
    { id: "sc9", class_id: "c2", course_name: "急救护理", teacher_id: "u-teacher2", teacher_name: "李国栋", room_text: "A102", weekday: 4, period: "3-4", start_time: "10:00", end_time: "11:40" },
    { id: "sc10", class_id: "c3", course_name: "康复评定技术", teacher_id: "u-teacher2", teacher_name: "李国栋", room_text: "A201", weekday: 1, period: "3-4", start_time: "10:00", end_time: "11:40" },
  ];

  const changes = [
    { id: "ch1", teacher_id: "u-teacher", teacher_name: "王雅琴", class_id: "c1", class_name: "2025级护理1班", course_name: "基础护理学", original_date: date(2), target_date: date(3), target_start: "10:00", target_end: "11:40", reason: "参加学院教学比赛评委工作", status: "pending_admin", created_at: at(-1, 16) },
    { id: "ch2", teacher_id: "u-teacher2", teacher_name: "李国栋", class_id: "c2", class_name: "2025级护理2班", course_name: "急救护理", original_date: date(-2), target_date: date(4), target_start: "08:00", target_end: "09:40", reason: "实训室设备检修", status: "approved", created_at: at(-4, 9) },
  ];

  const tasks = [
    { id: "t1", title: "12月教学检查材料提交", description: "提交授课计划、教案、听课记录。", assignee_id: "u-teacher", assignee_name: "王雅琴", start_at: at(-4, 8), due_at: at(2, 18), priority: "high", status: "in_progress", effective_status: "in_progress", class_name: "2025级护理1班", course_name: "基础护理学" },
    { id: "t2", title: "实训室安全自查", description: "检查急救实训室用电与耗材存放。", assignee_id: "u-teacher2", assignee_name: "李国栋", start_at: at(-2, 8), due_at: at(3, 12), priority: "urgent", status: "pending", effective_status: "pending", class_name: null, course_name: null },
    { id: "t3", title: "护理技能竞赛指导", description: "每周二、四下午指导参赛学生。", assignee_id: "u-teacher", assignee_name: "王雅琴", start_at: at(-10, 8), due_at: at(-2, 18), priority: "normal", status: "in_progress", effective_status: "overdue", class_name: "2025级护理1班", course_name: null },
    { id: "t4", title: "期末命题与审核", description: "完成两门课程命题并交教研室审核。", assignee_id: "u-teacher2", assignee_name: "李国栋", start_at: at(1, 8), due_at: at(10, 18), priority: "high", status: "pending", effective_status: "pending", class_name: null, course_name: null },
    { id: "t5", title: "健康管理软件培训", description: "参加厂商线上培训并提交反馈。", assignee_id: "u-teacher", assignee_name: "王雅琴", start_at: at(-1, 8), due_at: at(1, 12), priority: "normal", status: "completed", effective_status: "completed", class_name: null, course_name: null },
    { id: "t6", title: "实训耗材月度盘点", description: "核对 C101 仓库耗材数量。", assignee_id: "u-teacher2", assignee_name: "李国栋", start_at: at(2, 8), due_at: at(6, 18), priority: "low", status: "pending", effective_status: "pending", class_name: null, course_name: null },
  ];

  const leaves = [];

  const notices = [
    { id: "no1", kind: "notice", title: "第 15 周教学检查安排", body: "本周三下午开展教学资料检查，请各位教师提前准备授课计划、教案与听课记录。", publisher_id: "u-admin", publisher_name: "姜阳", status: "published", visible_all: true, visible_roles: [], visible_class_ids: [], visible_user_ids: [], hidden_user_ids: [], published_at: at(-1, 9), created_at: at(-1, 9) },
    { id: "no2", kind: "publicity", title: "2026 学年助学金拟推荐名单公示", body: "经班级评议与学院审核，现公示助学金拟推荐名单，公示期 3 个工作日。如有异议请向学院办公室反映。", publisher_id: "u-admin", publisher_name: "姜阳", status: "published", visible_all: false, visible_roles: ["teacher", "counselor", "academic", "student"], visible_class_ids: [], visible_user_ids: [], hidden_user_ids: [], published_at: at(-2, 10), created_at: at(-2, 10) },
  ];

  const notifications = [
    { id: "n1", title: "借出申请待审批", body: "王雅琴提交了 J202612030001，共 2 件。", category: "loan", ref: "#/loans", audience: ["admin", "academic"], read_at: null, created_at: at(0, 10) },
    { id: "n2", title: "报修 SLA 超时", body: "W202612030001 心肺复苏模拟人已超时 2.5 小时。", category: "repair", ref: "#/repairs", audience: ["admin", "academic", "teacher"], read_at: null, created_at: at(0, 9) },
    { id: "n3", title: "任务 24 小时内截止", body: "「12月教学检查材料提交」将在 24 小时后截止。", category: "task", ref: "#/tasks", audience: ["teacher", "admin"], read_at: at(-1, 15), created_at: at(-1, 14) },
    { id: "n4", title: "调窜课待终审", body: "王雅琴的调窜课申请已通过教务审核。", category: "schedule", ref: "#/changes", audience: ["admin", "academic"], read_at: null, created_at: at(-1, 17) },
    { id: "n5", title: "本周课表已发布", body: "2026-2027-1 学期第 14 周课表已发布，请查看。", category: "schedule", ref: "#/schedule", audience: ["student", "teacher"], read_at: null, created_at: at(-2, 8) },
  ];

  const sentBatches = [
    { batch_id: "demo-batch-1", title: "第 15 周课表调整提醒", body: "请各位教师核对第 15 周课表，有冲突及时提交调窜课申请。", publisher_name: "姜阳", recipients: 6, read_count: 4, created_at: at(-1, 8) },
  ];

  const logs = [
    { id: "o1", actor_name: "姜阳", action: "审批", module: "借出", detail: "J202612020004 通过", created_at: at(-1, 10) },
    { id: "o2", actor_name: "李文静", action: "审核", module: "调窜课", detail: "ch1 教务通过", created_at: at(-1, 17) },
    { id: "o3", actor_name: "姜阳", action: "导入", module: "课表", detail: "2026-2027-1，冲突 3 条", created_at: at(-2, 9) },
    { id: "o4", actor_name: "王雅琴", action: "上传", module: "出勤", detail: "基础护理学 2026-12-02，42 人", created_at: at(-2, 16) },
    { id: "o5", actor_name: "李国栋", action: "完成", module: "报修", detail: "W202611300001 已提交完成", created_at: at(-3, 11) },
    { id: "o6", actor_name: "姜阳", action: "导出", module: "资产", detail: "资产台账_20261130.xlsx，286 行", created_at: at(-4, 14) },
  ];

  const exports = [
    { id: "e1", actor_name: "姜阳", module: "资产", row_count: 286, file_name: "assets_20261130.xlsx", created_at: at(-4, 14) },
    { id: "e2", actor_name: "姜阳", module: "出勤", row_count: 420, file_name: "attendance_20261129.xlsx", created_at: at(-5, 10) },
    { id: "e3", actor_name: "王雅琴", module: "出勤", row_count: 42, file_name: "attendance_20261128.xlsx", created_at: at(-6, 16) },
    { id: "e4", actor_name: "李文静", module: "课表", row_count: 386, file_name: "schedule_20261127.xlsx", created_at: at(-7, 9) },
    { id: "e5", actor_name: "姜阳", module: "任务", row_count: 18, file_name: "tasks_20261126.xlsx", created_at: at(-8, 15) },
  ];

  const statsWeekly = [
    { week_start: date(-21), module: "资产", export_count: 3, total_rows: 720 },
    { week_start: date(-14), module: "出勤", export_count: 5, total_rows: 1260 },
    { week_start: date(-7), module: "课表", export_count: 2, total_rows: 772 },
    { week_start: date(-7), module: "资产", export_count: 2, total_rows: 410 },
    { week_start: date(0), module: "出勤", export_count: 3, total_rows: 886 },
  ];

  window.MOCK = {
    classes, users, rooms, assets, loans, repairs, schedules, changes, tasks,
    roster, leaves, notifications, notices, sentBatches, logs, exports, statsWeekly,
    site: { title: "健康科技学院", subtitle: "综合管理系统", logo_path: null, primary_color: "#0f766e", repair_sla_normal_hours: 72, repair_sla_urgent_hours: 24, task_reminder_hours: 24, notification_senders: [], notice_publishers: [] },
  };
})();
