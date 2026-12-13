---
name: dp-app-design
en_name: Software & App UI Design
zh_name: 软件与 App 界面设计
description: Build runnable desktop SaaS workbenches, B2B dashboards, AI copilots, editors, and mobile app UIs across 8 App visual styles grounded in curated 8-9pt app screens, 16 headless components, and browser visual QA. Not for marketing landing pages.
---

# DesignPod App Design — 4-Stage Software & App UI Workflow

专门构建**可运行的软件桌面端与移动端 App 界面**（仪表盘总览、数据图表分析、列表表格筛选、看板日历排程、AI 对话副驾、编辑器画布、媒体播放沉浸、表单设置抽屉、登录引导定价）。

- **严格分工**：营销官网、品牌叙事、活动宣传落地页走 `dp-web-design`，本 Skill **绝不**输出落地页骨架。

---

## Stage 1 · 锁定 8×9 坐标并拉取 8–9 分参考标杆

动工写代码前，先按用户意图确认三维结构，并从本地/在线灵感库捞取 1 张 **8–9 分** 真实软件参考图：

1. **定载体与视口**：桌面端（`platform: "web", web_scope: "b-end"`，默认 `1440×900`）或移动端（`platform: "mobile"`，默认 `390×844`）。
2. **定风格（`app_style`）**：从 8 种应用视觉风格择一：
   - `minimalism`（极简主义） | `liquid-glass`（液态玻璃） | `soft-aurora`（弥散柔光） | `precision-ui`（精密工程）
   - `tactile-skeuo`（轻拟物） | `editorial`（纸感编辑） | `playful-pop`（波普撞色） | `neobrutalism`（新粗野）
3. **定形态（`view_type`）**：从 9 种页面形态择一或组合主次：
   - `dashboard-overview` | `analytics-dataviz` | `table-list` | `kanban-schedule` | `ai-copilot` | `editor-canvas` | `media-stage` | `settings-form` | `auth-paywall`
4. **真图勘察**：调用 `loom_inspiration(action: "search_web", platform, web_scope, app_style, view_type, q)`。直接看返回截图与 13 维解剖简报，提炼它的布局比例、表面工艺、核心组件与反面红线。

---

## Stage 2 · Token 绑定、预设风格与组件装配

阅读并按需加载本目录资源：
- [references/app-craft-core.md](references/app-craft-core.md) — 8 种视觉风格落地配方、9 种形态骨架、视口与真实数据纪律（已注册到 HTML 生成器自动按需挂载）。
- [references/app-components-and-states.md](references/app-components-and-states.md) — 16 个无样式组件契约、抽屉 vs 弹窗分工、键盘无障碍与 4 态完备性。
- [components/presets.css](components/presets.css) + [components/primitives.css](components/primitives.css) — 8 套完整应用级视觉 Preset 令牌与 16 套无样式组件基础样式。

执行硬纪律：
1. **已绑定项目 `DESIGN.md` / `tokens.css` 时**：原封不动贴入品牌 `:root { ... }`，所有背景、字色、边框与强调色严格使用项目令牌；参考图只借骨架、交互与组件排布。
2. **未绑定设计规范时**：从 `components/presets.css` 复制对应 `data-preset="<appStyle>"` 完整令牌 + `components/primitives.css` 所需组件规则，禁止自行拼凑平庸灰框配色。
3. **强制标注语义属性**：`<html data-ui-surface="software-app" data-density="compact|comfortable">`，组件标明 `data-component` / `data-variant` / `data-slot`。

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
- 通过 `loom_web_design_kit(action: "audit_webpage", capture_screenshots: true, ...)` 或 `scripts/verify-app.ts` 进行桌面端 (`1440×900`) / 移动端 (`390×844`) 实机渲染检查：
  - 0 控制台/运行时报错；
  - 0 横向滚动溢出（`scrollWidth <= innerWidth`）；
  - 亲自读取并审视渲染截图，核对 8 种风格材质是否到位（液态玻璃有透明折光层、弥散柔光氛围柔和且前卡高对比、精密工程对齐工整等），发现裁切、对比度不足或退化回廉价卡片墙问题，合并成一轮定点修补并复验后交付。
