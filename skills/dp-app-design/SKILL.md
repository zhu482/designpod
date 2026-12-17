---
name: dp-app-design
en_name: Software & App UI Design
zh_name: 软件与 App 界面设计
description: Build runnable desktop SaaS workbenches, B2B dashboards, AI copilots, editors, and mobile app UIs grounded in curated 8-9pt app screens, unified DESIGN.md token bridging, 16 on-demand headless components, and browser visual QA. Not for marketing landing pages.
---

# DesignPod App Design — 4-Stage Software & App UI Workflow

专门构建**可运行的软件桌面端与移动端 App 界面**（仪表盘总览、数据图表分析、列表表格筛选、看板日历排程、AI 对话副驾、编辑器画布、媒体播放沉浸、表单设置抽屉、登录引导定价）。

- **严格分工**：营销官网、品牌叙事、活动宣传落地页走 `dp-web-design`，本 Skill **绝不**输出落地页骨架。

---

## Stage 1 · 定载体与真实应用参考图（L1–L2 自动闭环）

常规应用需求直接调用 `loom_webpage(action: "generate")` 即可——底层 L1→L2 会在毫秒内自动定出载体视口（桌面端 `1440×900` 或移动端竖屏 `390×844`），并在开放文案场景下自动从 **2,800+ 张 8–9 分精选应用库**捞出 **Top-1 真实应用参考图**（用户已传参考图或局部改稿时自动防劫持不搜库）。

仅当用户明确要求先挑参考图时，再手动调用 `loom_inspiration(action: "search_web", platform: "web" | "mobile", web_scope?: "b-end", app_style?, view_type?, q)`。

---

## Stage 2 · 统一规范换肤 + 按需组件拼装（L3 直线编排）

阅读并按需加载本目录资源：
- [references/app-craft-core.md](references/app-craft-core.md) — 应用工艺底线、光学质感还原配方、视口与真实数据纪律（已自动挂载）。
- [references/app-components-and-states.md](references/app-components-and-states.md) — 16 套无样式组件契约、抽屉 vs 弹窗分工、键盘无障碍与 4 态完备性。
- [components/primitives.css](components/primitives.css) — 16 套无样式组件原语（L3 按当前需求能用几个切几个自动注入，并附带统一 `DESIGN.md` 令牌桥接）。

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

## Stage 4 · 实机渲染体检与定点返修

完成生成后必须验真后再交付：
- 通过统一的 L5 质检引擎（`loom_webpage(action: "audit", capture_screenshots: true, ...)`；若走 `loom_webpage(action: "generate")` 已内置自动执行）进行桌面端 (`1440×900`) / 移动端 (`390×844`) 实机渲染检查：
  - 0 控制台/运行时报错；
  - 0 横向滚动溢出（`scrollWidth <= innerWidth`）；
  - 亲自读取并审视渲染截图，核对 8 种风格材质是否到位（液态玻璃有透明折光层、弥散柔光氛围柔和且前卡高对比、精密工程对齐工整等），发现裁切、对比度不足或退化回廉价卡片墙问题，合并成一轮定点修补并复验后交付。
