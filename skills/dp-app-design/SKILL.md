---
name: dp-app-design
en_name: Software & App UI Design
zh_name: 软件与 App 界面设计
description: Build runnable desktop SaaS workbenches, B2B dashboards, AI copilots, editors, and mobile app UIs grounded in curated 8-9pt app screens, unified DESIGN.md token bridging, and 16 on-demand headless components. Not for marketing landing pages.
---

# DesignPod App Design — Software & App UI Workflow

专门构建**可运行的软件桌面端与移动端 App 界面**（仪表盘总览、数据图表分析、列表表格筛选、看板日历排程、AI 对话副驾、编辑器画布、媒体播放沉浸、表单设置抽屉、登录引导定价）。

- **严格分工**：营销官网、品牌叙事、活动宣传落地页走 `dp-web-design`，本 Skill **绝不**输出落地页骨架。

---

## Stage 1 · 定载体与真实应用参考图（L1–L2 自动闭环）

常规应用需求直接调用 `loom_webpage(action: "generate")` 即可——底层 L1→L2 会在毫秒内自动定出载体视口（桌面端 `1440×900` 或移动端竖屏 `390×844`），并在开放文案场景下自动从 **2,800+ 张 8–9 分精选应用库**捞出 **Top-1 真实应用参考图**（用户已传参考图或局部改稿时自动防劫持不搜库）。

若需通过 `ask_user` 给用户推荐界面风格或模板，必须先调用 `loom_inspiration(action: "recommend_styles", channel: "app", q)` 拉取真实应用界面缩略图（`imageUrl` + 绑定 `id`）传给用户点选（严禁用纯色条代替真图）；用户明确要求深入筛选更多界面参考时，再调用 `loom_inspiration(action: "search_web", platform: "web" | "mobile", web_scope?: "b-end", app_style?, view_type?, q)`。

---

## Stage 2 · 统一规范换肤 + 按需组件拼装（L3 直线编排）

阅读并按需加载本目录与跨媒介专职分册：
- [references/app-craft-core.md](references/app-craft-core.md) — 应用工艺底线、光学质感还原配方、视口与真实数据纪律（已自动挂载）。
- [references/app-components-and-states.md](references/app-components-and-states.md) — 16 套无样式组件契约、抽屉 vs 弹窗分工、键盘无障碍与 4 态完备性。
- [components/primitives.css](components/primitives.css) — 16 套无样式组件原语（L3 按当前需求能用几个切几个自动注入，并附带统一 `DESIGN.md` 令牌桥接）。
- **[dp-motion-director/references/app.md](../dp-motion-director/references/app.md)** — 软件界面专属 `micro-only` 瞬时状态反馈规范（禁用官网卷轴与氛围特效）。

执行硬纪律：
1. **唯一皮肤源（统一 `DESIGN.md` 或参考图）**：已绑定统一 `DESIGN.md` 时，原样贴入品牌 `:root` 变量，经令牌桥接自动驱动全套标准组件一键换肤；未绑定时，直接从所附参考图提炼真实底色、字阶、圆角与强调色写入 `:root`。
2. **有组件直接拼，没组件照参考图手画（严禁乱发挥）**：命中的标准控件直接复用按需切入的 `primitives.css` 与 `data-component` 语义结构；组件库未覆盖的特色区标 `data-component="Custom:<Name>"`，按需结合高精度矢量图表/光学质感/手感玩法严格还原参考图样式。
3. **强制标注语义属性**：`<html data-ui-surface="software-app" data-density="compact|comfortable">`。

---

## Stage 3 · 完整可运行交互状态机

交付的 HTML 必须是活应用，包含完整客户端状态机：
- 导航/Tab 真实切换工作区（无死链）。
- 实时关键词搜索（`/` 或 `⌘K` 快捷键）、状态/分类筛选芯片、清空筛选项与实时结果计数。
- 列表行或卡片点击后，触发右侧滑出详情抽屉（`SlideOverDrawer`）或焦点控制面板，`Esc` 可正常关闭。
- 新建/编辑/操作按钮具备真实状态变更、表单校验与 Toast 提示，涵盖列表空白兜底态。

---

## Stage 4 · 直接交付与原地定点修补

- 生成完成后直接交付画布链接，不额外整页重写。
- 需要评审、走查或排查明显渲染问题时，调用 `loom_webpage(action: "audit", capture_screenshots: true, ...)` 查看桌面端 (`1440×900`) / 移动端 (`390×844`) 实机截图，并**只对出问题的具体控件或区块做原地最小 `patch` 修补**，绝不重新生成整页。
