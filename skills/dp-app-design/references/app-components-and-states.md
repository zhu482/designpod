# 软件组件库与交互状态机规范（App Components & State Machine）

本手册配套 `components/primitives.css` 与 `components/presets.css` 使用，覆盖桌面与移动端软件界面的组件装配、浮层决策、4 态完备性与键盘无障碍基线。

---

## 1. 16 类标准无样式原语（`data-component`）

标准控件全部复用 `components/primitives.css` 中的无样式原语，通过 `data-component="<name>"` 与 `data-variant` 绑定视觉预设，不在局部散写冲突圆角或颜色：

1. `AppShell`（`data-variant="sidebar-topbar"` / `"mobile-tabbar"`）— 桌面左栏+主区或移动底栏外壳
2. `PageHeader`（`breadcrumb`, `title`, `actions`）— 页面标题与单一主动作 CTA
3. `KpiStrip` / `MetricCard` — 带决策阈值与点击下钻动作的指标卡
4. `SegmentedTabs` — 视图切换 / 时间范围分段控制器（支持左右箭头键与激活滑动指示）
5. `CommandSearch` — `/` 或 `⌘K` 聚焦的实时命令/过滤输入框
6. `FilterBar` — 状态下拉 + 多选胶囊芯片 + 清晰“清空筛选”与结果计数（`显示 12 / 48 条`）
7. `DataTable` — 粘性 `<thead>` + 左对齐实体列 + 右对齐 `tabular-nums` 数值列 + 右侧粘性操作列
8. `BulkActionBar` — 勾选行后出现的上下文批量栏（`已选 N 项` + 批量操作 + 取消选择）
9. `SlideOverDrawer` — 右侧滑出详情/编辑抽屉（`440–600px`，含粘性顶栏、表单/活动流、粘性底栏）
10. `ConfirmDialog` — 仅用于高危/不可逆确认或 `< 5` 字段新建短表单
11. `DetailInspector` — 分组键值对 + 标签芯片 + 状态时间轴
12. `KanbanBoard` — 3–5 列阶段看板与状态流转操作
13. `StagePlayerDock` — 音视频/声景播放器控制坞（播放/暂停、进度拖拉、声景参数切换、队列展开）
14. `AiCopilotStream` — AI 对话流 + 结构化建议卡片 + 底部悬浮输入栏
15. `EmptyErrorState` — 筛选无结果（带一键清空条件）或加载失败（带重试动作）
16. `ToastRegion` — 右下/顶部状态反馈提示（支持 Undo 撤销）

业务独有图表或拓扑组件（如波形图、流量节点画布、日历热力矩阵）显式标记 `data-component="Custom:<PascalCaseName>"`。

---

## 2. 抽屉（Drawer）vs 弹窗（Modal）与表单守卫

- **看详情、改属性、看审批流/操作日志 → 一律用右侧滑出抽屉（Slide-Over Drawer）**，保留背景列表上下文；不要把 10 个字段塞进居中窄 Modal。
- **高危操作（删除、撤销密钥、驳回发布、清退成员）→ 用居中确认 Dialog**，标清后果并使用具体动词按钮（如“确认驳回”而非“确定”）。
- **表单提交**：blur/submit 即时校验并给出可执行纠错文案；提交中防重复点击，成功后更新列表状态、关闭浮层并弹出 Toast。

---

## 3. 键盘交互与响应式底线

- `/` 或 `⌘K` / `Ctrl+K`：聚焦搜索框（若焦点已在输入控件内则放行）。
- `Esc`：关闭最上层抽屉/弹窗并把焦点还原至触发按钮。
- 桌面 `<= 1024px` 侧栏折叠为抽屉；`<= 768px` 或移动端 `390px` 下零横向滚动溢出，可点击按钮与列表行高 `>= 44px`。
