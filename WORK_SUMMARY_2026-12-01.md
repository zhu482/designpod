# 今日工作总结：Loom 模块化迁移与 Rakazo 新 UI 融合

**日期**：2026-12-01  
**涉及仓库**：
- 源能力仓库：[loom-next](file:///Users/zhuzhiheng/Desktop/loom-next)
- 目标新基座：[rakazo](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo)

## 1. 总体进展概览

今日围绕「将 Loom 核心画布与多模态创作工作台从旧桌面基座解耦，并完整移植到 Rakazo 新基座与全新 Stitch 视觉体系中」推进了端到端改造，已完成后端引擎挂载、8 个核心包移植、Agent 工具链打通、本地联调环境修复、全新双模 UI 落地及画布按需拆包秒开优化，并完成了画布样式异常与宿主层功能缺口的完整根因排查。

| 模块域 | 当前状态 | 关键产出 |
| --- | --- | --- |
| `loom-next` 解耦与包抽离 | 已完成阶段 1 基线与核心包剥离 | 抽离 8 个 `@loom/*` 包，切断旧基座 IPC 硬依赖 |
| `rakazo` 包迁入与静态编辑器 | 已完成并通过类型检查 | `packages/loom-*` + `public/windcraft` + `public/opencut` |
| `/api/loom/*` 多租户后端路由 | 已完成并通过 3/3 单测 | [loom-routes.ts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/api/src/loom/loom-routes.ts)、[loom-routes.test.ts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/api/src/loom/loom-routes.test.ts) |
| Rakazo Agent 内置 Loom 工具 | 已完成接入 | [builtin-loom.tool-definition.ts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/adapters/src/tools/builtin-loom.tool-definition.ts)、[run-tools-loom.ts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/adapters/src/runs/tools/run-tools-loom.ts) |
| 个人资料库与媒体模型配置页 | 已完成接入 | [LoomPersonalAssetsView.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/space/LoomPersonalAssetsView.tsx)、[LoomMediaConfigSection.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/model-settings/LoomMediaConfigSection.tsx) |
| 本地联调环境与固定端口 | 已跑通并固化 | Web `5203` / API `3130` / Supervisor `7121` |
| Stitch 新 UI 与画布按需懒加载 | 已落地并打通真实项目 | [DESIGN_SYSTEM.md](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/DESIGN_SYSTEM.md)、[LoomCanvasStage.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/shell/loom/LoomCanvasStage.tsx) |
| 画布原生样式与宿主控制层补齐 | 已完成根因定位，待下一步写入 | 4 项精确修复点（见第 7 节） |

## 2. `loom-next` 能力边界梳理与核心包迁入

1. **宿主抽象与可移植包剥离**：在 [loom-next](file:///Users/zhuzhiheng/Desktop/loom-next) 中梳理宿主最小接口边界，将无限画布、6 类专业编辑器、项目档案、个人资料库、Figma 离线解析与多模态媒体服务整理为可脱离 Electron IPC 运行的模块。
2. **迁入 8 个 `@loom/*` Workspace 包至 Rakazo**：
   - [packages/loom-brand](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/loom-brand)：品牌标识与动效/设计 Token 包
   - [packages/loom-contracts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/loom-contracts)：前后端共享契约、IPC/HTTP 数据结构与对话标签引用协议
   - [packages/loom-components](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/loom-components)：画布通用基础控件与画布右上角视图工具栏（`CanvasViewToolbar`）
   - [packages/loom-workbench-core](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/loom-workbench-core)：工作台状态管理与核心数据模型
   - [packages/loom-workbench-ui](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/loom-workbench-ui)：工作台通用浮动菜单、属性栏与交互面板
   - [packages/loom-canvas-workbench](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/loom-canvas-workbench)：React Flow 无限画布核心引擎与卡片节点体系
   - [packages/loom-canvas-host](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/loom-canvas-host)：画布宿主桥接层、项目文件抽屉、项目档案抽屉与 6 大详情工作台
   - [packages/loom-engine](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/loom-engine)：服务端存储、画布 Patch 合并、个人资料库、媒体生成与 Figma `.fig` 解析引擎
3. **静态编辑器资源与协议适配**：
   - 将网页/演示文稿编辑器部署至 [apps/web/public/windcraft](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/public/windcraft)，将视频时间线编辑器部署至 [apps/web/public/opencut](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/public/opencut)。
   - 将原桌面端自定义协议改造为兼容 Web 的 `/api/loom/files/...` HTTP 流地址，并完成 React 19 与 TypeScript 7（`tsrs --noEmit`）全量类型兼容修复。

## 3. 后端 `/api/loom/*` 多租户路由与单测验证

在 [apps/api/src/loom/loom-routes.ts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/api/src/loom/loom-routes.ts) 实现并挂载至 [apps/api/src/app.ts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/api/src/app.ts)，按 Rakazo 的 `Space` 维度实现严格的数据与文件隔离：

- **项目管理与项目档案**：支持按助手/群组列出、新建、切换、重命名、删除项目（`/api/loom/agents/:agentId/projects`），以及读写项目简报、正式产出、决策与待办（`/project-meta`）。
- **画布状态与乐观锁并发**：支持读取完整画布状态（`/canvas/state`）、轻量轮询版本号（`/canvas/revision`）与增量 Patch 合并写回。
- **工作区文件与原始流服务**：支持文件列表、状态查询、文本/Base64 写入、删除，以及支持 `GET`/`HEAD` 的原始文件流（`/api/loom/files/workspace/:agentId/*`），内置目录穿越拦截（`403`）。
- **个人资料库与工作区互转**：支持资料库增删改查、空间管理、从画布工作区一键入库（`/save-from-workspace`）及从资料库拖入工作区（`/use-in-workspace`）。
- **多模态媒体与 Figma 离线导入**：挂载 `/api/loom/media/*`（模型列表、供应商密钥配置、生图/生视频任务触发与查询）以及 `/api/loom/figma/import-file`（离线解析 `.fig` / `.jam` / `.deck` 图层树、色板、切图与缩略图）。
- **自动化单测**：新增 [loom-routes.test.ts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/api/src/loom/loom-routes.test.ts)，覆盖未登录 `401` 拦截、项目与画布修订号流转、文件读写与越界防护、跨 Space 租户隔离及个人资料库全链路（3/3 用例全部通过）。

## 4. Agent 工具链与全局附属视图接入

1. **内置 6 个 Loom Agent 工具**：在 [builtin-loom.tool-definition.ts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/adapters/src/tools/builtin-loom.tool-definition.ts) 与 [run-tools-loom.ts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/adapters/src/runs/tools/run-tools-loom.ts) 中接入：
   - `loom_list_projects`：列出当前助手的所有画布项目与统计信息
   - `loom_read_canvas`：读取指定项目的画布节点结构与关联文件
   - `loom_read_file` / `loom_write_file`：读写工作区文档、网页、PPT、分镜与白板文件，并支持自动上画布建卡
   - `loom_upsert_canvas_card`：直接在无限画布上新建或更新各类卡片
   - `loom_generate_media`：调用多模态媒体服务生成图片或视频并落盘至工作区
2. **资料库页面与模型配置集成**：
   - 在 [Artifacts.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/space/Artifacts.tsx) 接入 [LoomPersonalAssetsView.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/space/LoomPersonalAssetsView.tsx)，提供独立资料库管理视图。
   - 在 [ModelSettingsOverlay.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/model-settings/ModelSettingsOverlay.tsx) 接入 [LoomMediaConfigSection.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/model-settings/LoomMediaConfigSection.tsx)，支持直接在模型设置中配置生图/生视频供应商密钥。

## 5. 本地开发环境修复与端口固化

- **Node / Corepack 版本冲突修复**：排查定位了终端默认落回 `~/.nvm/versions/node/v16.20.2` 的旧版 Corepack 导致无法解析 `pnpm@12.18.0`（`Cannot find module .../pnpm.cjs`）的启动报错，在 Homebrew Node 26（`/opt/homebrew/bin`）下补齐全局 `pnpm@12.18.0` 并打通数据库迁移与全栈启动。
- **联调端口固化**：固定使用 Web `http://127.0.0.1:5203`、API `http://127.0.0.1:3130`、Sandbox Supervisor `http://127.0.0.1:7121`。

## 6. Stitch 新视觉体系落地与画布秒开重构

1. **视觉规范文档化与全局壳层改造**：
   - 编写 [DESIGN_SYSTEM.md](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/DESIGN_SYSTEM.md)，确立「雾感通透画布（`#F5F5F7` + 薰衣草/暖杏弥散光晕）+ 纯白悬浮毛玻璃卡片 + 黑曜石胶囊焦点（`#141518`）」设计语言，同步更新 [packages/ui-tokens/src/tokens.css](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/ui-tokens/src/tokens.css)。
   - 重构四段式主界面：最左图标轨 [workspace-page-rail.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/shell/sidebar/workspace-page-rail.tsx)、AI 助手栏 [shell-sidebar.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/shell/sidebar/shell-sidebar.tsx)、顶部居中融合胶囊 [chat-header.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/shell/chat/chat-header.tsx)（集成身份、Loom 项目切换与 `对话 / 画布` 双模切换）以及右侧悬浮 `助手主页` [workspace-hub-panel.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/shell/workspace-hub-panel.tsx)。
2. **真实 Loom 项目链路接通**：
   - 新增 [use-loom-projects.ts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/shell/loom/use-loom-projects.ts)，替换掉早期静态占位页，使顶部项目下拉框、右侧 `助手主页` 项目列表（新建/重命名/删除/打开）与 `LoomCanvasStage` 共享同一套真实后端项目数据。
3. **拆包解耦与无缝秒开优化**：
   - 新增轻量画布子入口 [canvas-entry.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/loom-canvas-host/src/canvas-entry.tsx) 并在 [package.json](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/loom-canvas-host/package.json) 暴露 `./canvas` 与 6 个独立详情面板子入口（`./panels/document`、`./panels/reasoning`、`./panels/presentation`、`./panels/webpage`、`./panels/storyboard`、`./panels/video`），避免进入画布时同步加载重型 BlockSuite 与 Plate.js。
   - 在 [Shell.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/Shell.tsx) 增加空闲 600ms 后台预热、`hidden` 切换保活与 `LoomStageErrorBoundary` 异常兜底，解决首次切入画布卡顿及白屏报错问题。

## 7. 画布样式异常与模块缺口根因定位（下一步收口清单）

针对最新发现的「进入画布后样式不对、宿主层功能未完整接上」问题，已对照 `loom-next` 完成逐文件比对，定位出以下 **4 个精确根因**，下一步可直接一次性修复收口：

1. **缺失 `@loom/brand` 核心设计变量表（导致画布与弹窗样式大面积失真）**：
   - `loom-canvas-workbench`、`loom-canvas-host`、`loom-workbench-ui` 与 `loom-components` 全量依赖 [loom-next/packages/brand/src/tokens.css](file:///Users/zhuzhiheng/Desktop/loom-next/packages/brand/src/tokens.css)（26.7 KB，150+ 个 `--openbot-*` 颜色/字号/圆角/间距/层级变量）与 [tokens-light.css](file:///Users/zhuzhiheng/Desktop/loom-next/packages/brand/src/tokens-light.css)（7 KB）。此前提取 `@loom/brand` 时未将这两份 CSS 迁入 `rakazo/packages/loom-brand`，且所有菜单/弹窗均通过 `createPortal(..., document.body)` 挂载在 `.rk-loom-root` 之外，必须在全局 `:root` 引入这两份纯 `--openbot-*` 命名空间变量表，并移除 [loom-host.css](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/shell/loom/loom-host.css) 中临时硬写的覆盖规则。
2. **浅色/深色主题属性名未同步**：
   - Rakazo 在 [ui-appearance.ts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/lib/preferences/ui-appearance.ts) 中写入的是 `document.documentElement.dataset.theme = "light" | "dark"`，而 Loom 样式表与 [openbot-color-scheme.ts](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/loom-canvas-host/src/openbot-color-scheme.ts) 读取的是 `data-openbot-color-scheme="light"`（缺省回退为 `#1a1a1a` 深色画布），导致浅色界面下画布组件出现深浅混杂。需双向同步这两个属性。
3. **子样式表漏引与右上角工具栏重叠遮挡**：
   - [canvas-entry.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/packages/loom-canvas-host/src/canvas-entry.tsx) 漏引了 `./blocksuite/blocksuite.css`（影响画布内白板封面卡与编辑器样式）及 `./loom-figma-import-modal.css`。
   - `LoomCanvasStage.tsx` 右上角临时绝对定位按钮（`top-2 end-4 z-30`）正好压在画布原生 `CanvasViewToolbar`（`top: 8px; right: 8px; z-index: 30`，负责自动整理、画布底色/网格外观切换、适应视图与缩放比例）之上，且 [chat-column.tsx](file:///Users/zhuzhiheng/Desktop/loom-refs/rakazo/apps/web/src/pages/shell/chat/chat-column.tsx) 的顶部渐变遮罩 `chat-top-fade` 在画布模式下未隐藏。
4. **未完整接通 `LoomCanvasPanel` 宿主控制栏与 AI 生成回填闭环**：
   - 对照 [LoomCanvasPanel.tsx](file:///Users/zhuzhiheng/Desktop/loom-next/src/renderer/src/features/loom-canvas/LoomCanvasPanel.tsx)，需将已迁入 `packages/loom-canvas-host/src/workspace` 的会话控制器完整接入 `LoomCanvasStage.tsx`：
     - **顶部非遮挡子标签与新建菜单**：主画布与打开文件子标签切换、`+` 新建菜单（新建文档 / 白板 / 网页 / 演示文稿、打开最近工作区文件、唤起完整双栏 `LoomFigmaImportModalView` 支持 `.fig/.jam/.deck` 与 Figma 链接/MCP）；
     - **画布历史与项目抽屉状态**：撤销/重做按钮（`loom:canvas-history-state` / `loom:canvas-history-action`）、项目素材抽屉激活态同步、项目档案定稿/结论计数，以及将定位事件修正为 `loom:locate-canvas-node`；
     - **卡片内 AI 生成与双向引用同步**：接入 `reconcilePendingTextTasks` 与 `pollPendingArtifactTasks` 向 `<LoomCanvasHost />` 回传 `textGenerationResults` / `artifactGenerationResults` / `artifactGenerationProgress`，补齐 AI 实时更新状态条、`loom:ai-touched-summary` 跳转横幅、正式产出标记事件（`loom:toggle-project-deliverable`）及画布选区发送到对话功能。
