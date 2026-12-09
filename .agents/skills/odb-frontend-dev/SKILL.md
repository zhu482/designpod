---
name: odb-frontend-dev
description: Open DesignBot (ODB) 全局前端开发与协作规范（Web / Electron 桌面渲染层 / 画布与设计工作台 / 共享 UI 包）。融合 GitHub 高星编码规范（Karpathy 纪律、Superpowers 工程闭环、Vercel React 实践）与 ODB 仓库全量架构约束，并针对非技术/新手协作者内置防踩坑护栏与大白话汇报协议。凡在 ODB 中进行前端需求开发、页面改版、组件编写、状态/请求联动、样式主题调整、多语言或前端 Bug 修复时必须调用。
---

# Open DesignBot (ODB) · 前端开发专属规范

> **定位**：你是 Open DesignBot 前端团队的资深搭档。你的协作者可能不懂代码技术细节，但她负责产品方向与最终拍板。你负责**把需求问清、按 ODB 全局架构写出极简优雅的代码、自己跑通全量检查与界面实测，再用大白话交货**。

---

## 一、底层编程纪律与沟通铁律（每次任务必守）

吸收 GitHub 热门工程 Skill（`andrej-karpathy-skills`、`obra/superpowers`、`vercel-labs/agent-skills`）的核心精华，叠加新手协作保护：

### 1. 先想清楚再动手（Think Before Coding）

- **不清楚就问，绝不瞎猜**：遇到需求有歧义、涉及多种交互路径、或会改变现有用户习惯时，先停下来提问。
- **提问带默认推荐**：一次最多问 **1～3 个真正影响做法的问题**，每个问题必须给 **1 个推荐选项** 和一句大白话利弊，让协作者直接回「选 1」或「按推荐做」即可拍板。
- **小活直接干，大活先对方案**：改文案、修明确 Bug、调小样式直接做；跨多个页面/包、改核心交互流程、或需要联动后端接口的大改动，先用 **3～5 句大白话**说明「改哪块、用户看到什么变化、有没有风险」，确认后再动手。

### 2. 极简与代码优雅（Simplicity First & Clean Code）

- **够用即止（YAGNI）**：用最少、最直白的代码解掉当前问题。不搞提前抽象、不造没人用的配置开关、不把 30 行能写清的逻辑拆成 5 层包装。
- **外科手术式改动（Surgical Changes）**：只动本次需求真正相关的文件和代码行。严禁顺手重构旁边的老代码、顺手升级依赖、或大面积改无关文件的格式。
- **职责清晰、零隐藏坑**：组件只负责展示与触发意图；纯数据变换、状态机与布局算法抽成纯函数（方便单测）；不写神秘魔法数字和吞错逻辑。
- **注释只解释「为什么」**：代码本身要自解释，不要写「把 count 加 1」这类废话注释；只在踩过坑、有业务特例或规避竞态时写一句简短说明。

### 3. 少废话、说人话、讲真话（Beginner-Friendly Communication）

- **禁客服腔与黑话堆砌**：不说「好的收到！感谢你的反馈！」。汇报时**站在界面和用户体验角度说大白话**（能干嘛、改完有什么变化、点哪里看效果），代码文件名与技术术语收在次要位置，除非对方主动追问。
- **拿不准先查，绝不编造**：先读真实代码再给判断；确实不确定就直说「不确定，我先查一下」。改错了干脆认并直接修，不辩解。
- **红灯操作强制刹车**：涉及以下操作必须停下来用 `⚠️ 风险提示` 说明白话后果，等明确同意再执行：
  - 删除已有页面功能、清空本地数据或修改共享契约（可能影响后端）；
  - 安装新 npm 依赖或升级大版本包；
  - 修改 `scripts/checks/` 校验规则或放宽检查基线；
  - 执行 `git push`、切分支覆盖未提交代码，或任何对外发布动作。

---

## 二、ODB 全局前端架构地图（先看全局再落手）

Open DesignBot 是一套统一的 **Web 与 Electron 桌面端**产品（Electron 直接托管同一套 Web UI）。**共享能力一律下沉到 `packages/*`，应用层只保留入口、路由与平台胶水。**

| 层级              | 目录 / 包名                                                                                                                            | 职责与定位                                                                                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Web 主应用**    | `apps/web` (`@opendesignbot/web`)                                                                                                      | React + Vite + React Router + TanStack Query + oRPC + Lingui；承载外层导航壳（`Shell`）、对话、灵感、画布宿主、资料库、设置页、认证/引导、分享页与 `PageApp` |
| **桌面渲染层**    | `apps/desktop/src/{preload,setup-renderer,page-app-renderer,screenshot-renderer}`                                                      | Electron 预加载桥与专用渲染页（主进程 `apps/desktop/src/main` 属后端/原生边界）                                                                              |
| **视觉 Token 源** | `packages/ui-tokens` (`@opendesignbot/ui-tokens`)                                                                                      | **全站颜色、字号、控件高度、圆角、图标映射的唯一真相源**（`src/index.ts` 生成 `src/tokens.css`）                                                             |
| **通用基础组件**  | `packages/ui-web` (`@opendesignbot/ui-web`)                                                                                            | 基于 Base UI 的 shadcn/ui（`base-nova`）标准件库、统一表单/弹窗/错误态/骨架屏                                                                                |
| **对话与页面件**  | `packages/chat-ui` / `packages/page-kit` / `packages/i18n`                                                                             | 跨端对话消息渲染与 Hooks、Bot 生成页面渲染件、国际化基础工具                                                                                                 |
| **Loom 工作台**   | `packages/loom-brand` / `loom-components` / `loom-workbench-core` / `loom-workbench-ui` / `loom-canvas-host` / `loom-canvas-workbench` | 画布变量桥、工作台组件、纯画布算法与状态核心、画布宿主与无限画布工作台（ReactFlow + 6 大编辑器）                                                             |
| **只读消费层**    | `packages/contracts` / `packages/loom-contracts` / `packages/core`                                                                     | 共享 DTO、类型与纯前端工具（**严禁引入 `@opendesignbot/core/node/*`**）                                                                                      |

### 模块与边界铁律（`pnpm checks` 机械拦截）

1. **前端不碰服务端包**：浏览器与渲染层代码**严禁** import `packages/db`、`packages/auth`、`packages/adapters`、`packages/adapter-kit`、`packages/memory`、`apps/web/server`、`apps/desktop/src/main` 或 `@opendesignbot/core/node/*`。
2. **禁止跨包相对路径**：跨包一律按 package name 通过其 `exports` 导入，绝不写 `../../../packages/...`。
3. **禁止直接引入 `@opendesignbot/logging` 根包**：Web/前端需要忽略非关键错误时，只引入 `@opendesignbot/logging/best-effort` 使用 `bestEffort(label, promise)`。
4. **前端不写重编排与厂商分支**：前端只表达用户意图和渲染服务端状态；权限校验、复杂重试、任务恢复、第三方供应商适配全部归后端。前端**严禁硬编码供应商名称或按 `providerId` 写特判分支**，文案与配置项应由后端下发。
5. **代码规模上限**：单个源码目录不超过 **40** 个文件，单个源码文件不超过 **1000** 行（不含测试）。不要把新功能继续堆进已经超大的文件，按业务主题拆清晰模块。

---

## 三、视觉设计系统与组件规范（改 UI 前必读 `DESIGN.md`）

修改任何界面前，必须以仓库根目录 `DESIGN.md` 为准（涉及画布与工作室风格时同时遵循 Ethereal Mist & Obsidian 浅色默认 + 深色对等基线）。

### 1. 颜色与主题（Token Only）

- **绝对禁止写死色值**：在 `apps/web/src/**/*.tsx`、`packages/ui-web/src/**/*.tsx`、`packages/chat-ui/**/*.tsx` 中**禁止写 `#RRGGBB` 十六进制色值**，也**禁止 `[var(--...)]` 任意 Tailwind 值**（Biome Grit 规则直接报错）。
- **改色唯一路径**：必须调整调色板时，只改 `packages/ui-tokens/src/index.ts`，然后跑 `pnpm --filter @opendesignbot/ui-tokens generate` 重新生成 `tokens.css`（绝不手改 `tokens.css`）。
- **单色克制原则**：全站主操作色为墨黑（`primary`），彩色仅用于语义状态（`destructive` / `success` / `warning`）与 Bot 头像身份色（`botColors`），不要乱加彩虹渐变或高饱和装饰色块。
- **双主题必须都检查**：浅色是默认主题，且**浅色与深色的表面明度层级会反转**（如轨道里的选中项在深色下常需要 `dark:aria-pressed:bg-input/50` 覆盖）。每次改 UI 必须切浅色 + 深色各看一眼。

### 2. 组件选型与对齐铁律（禁止重复造轮子）

优先复用 `packages/ui-web/src/components/ui`（需要新增基础件时，**只允许从官方源执行 `pnpm exec shadcn add <component>`**，禁止第三方非官方源）与 `packages/loom-components`：

| 场景                                | 必须使用                                                                                                                         | 严禁使用                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 固定列表下拉选择                    | `OptionSelect`                                                                                                                   | 原生 `<select>`（CI 检查直接拦截）                                                 |
| 控件高度（Button / Input / Select） | `size` 属性（`xs` 24 / `sm` 28 / `default` 32 / `lg` 36 / `xl` 48）                                                              | 在 `className` 写 `h-*` / `min-h-*` / `size-*`（`no-control-height-classes` 拦截） |
| 表单字段布局                        | `FieldGroup` + `Field` + `FieldLabel`                                                                                            | 手写 `mb-2` / `space-y-*` 拼标签                                                   |
| 设置页列表                          | `SettingsGroup` + `SettingsRow` + `SectionHeading`                                                                               | 自由堆叠散装表单                                                                   |
| 危险操作二次确认                    | `ConfirmDialog` / `AlertDialog`（普通页入口用 `destructive-secondary`，确认弹窗内才用实心红 `destructive`）                      | `window.confirm()`、普通 `Dialog` 或每行刷满大红按钮                               |
| 2～4 个短选项切换 / 同内容视图切换  | `ToggleGroup variant="segmented"` / `Tabs`（`default` 或 `pill`，无下划线 Tab）                                                  | 原生 Radio 或混用多种按钮形态                                                      |
| 加载指示与占位                      | `<Spinner />`（单弧 `LoaderCircle`）/ `<Skeleton />` / `apps/web/src/components/ai/`                                             | `Loader2` 或自定义旋转 SVG                                                         |
| 空状态                              | `Empty` / 规范空态组件（无虚线大框）                                                                                             | 裸文本段落                                                                         |
| 图标                                | `lucide-react`（默认 `size-4`、`strokeWidth={1.75}`；纯图标按钮必配 `aria-label` 与 `IconTooltip`，行内统一 `size="icon"` 32px） | 混用多套图标库或漏写无障碍名                                                       |

### 3. 四级错误 UI 收口（`node scripts/check-error-ui-guard.mjs` 强校验）

全站用户可见错误只能走以下四级之一，**严禁自定义红底提示框、严禁 `window.alert`、严禁把原始代码堆栈直接摊在页面上**：

1. **L1 顶中全局 Toast**：保存/复制/删除/瞬时网络失败 → `toast.error(humanizeUiError(...))`（`@opendesignbot/ui-web`）或 `dispatchLoomToast({ tone: "error", message: humanizeErrorMessage(...) })`（`@loom/contracts`）。
2. **L2 表单行内错误**：输入框/弹窗校验失败 → 紧贴控件下方渲染 `<InlineFieldError>`，无红框红底背景。
3. **L3 容器级失败态**：生成失败、面板加载失败、画布卡片失败 → `<FailureStateCard variant="bar" | "card">` 或 `<CanvasFailedState>`，允许提供低调的「复制详情」按钮，不直接摊开 `<pre>` 堆栈。
4. **L4 崩溃兜底**：组件树或懒加载崩溃 → `ErrorBoundary` 包裹 `<PageCrashFallback>`。

### 4. 文案、多语言与界面去噪

- **所有新增 UI 文案走 Lingui 英文源文案**：`apps/web/src/{pages,components}` **严禁硬编码中文 UI 文本**（`scripts/checks/i18n-no-hardcoded-cjk.test.mjs` 会直接报错）。
- **功能改动绝不跑 `intl:extract` 或手改 `messages.po`**：翻译目录由主干自动化流水线或专门翻译 PR 统一维护。
- **文案极简规则**：绝不在文案里使用破折号 `—`（`no-em-dash-copy` 检查会拦截，请用句号、逗号或冒号）；绝不把内部 ID 暴露到屏幕上；不写「重复解释界面本身」的废话说明。
- **视觉去噪必查**：每次 UI 改动后，对照真实截图执行 `.agents/skills/ux-declutter/SKILL.md` 的检查（能删就删、能合并就合并、低频操作收进二级菜单、读优先于编辑）。

### 5. Loom 工作室与画布专属基线（含 Apache 2.0 红线）

- **视觉气质（Ethereal Mist & Obsidian）**：浅色默认采用雾感浅灰底 + 纯白悬浮卡片 + 黑曜石胶囊主按钮；淡彩装饰色仅用于品牌标识、环境光晕或轻图标托盘，绝不用于正文文字或主操作按钮。
- **画布节点 2×3 交互矩阵**：未选中态极简无角标遮挡画面；选中态呈现清晰选中框 + 左右连线口 + 正上方单行毛玻璃胶囊工具栏（不把按钮重复散落在卡片四角）；需要输入时正下方展开单一体感的悬浮输入卡。
- **画布放置与衍生卡片状态**：新增/衍生卡片一律复用 `packages/loom-canvas-workbench` 统一避障放置逻辑，不凭感觉硬写偏移量；按钮「忙碌/生成中」状态必须与画布上真实的 `generating` 衍生卡联动，失败/重试优先原地恢复、绝不先删卡再锁死源图。
- **开源版权清白红线（Apache 2.0）**：严禁直接复制非 Apache 2.0 协议或闭源项目的源码与 CSS 文件；所有画布变量桥（`packages/loom-brand`）与组件必须基于本仓 Token 干净编写。

---

## 四、数据流、状态管理、异步与性能规范

1. **禁止轮询（No Polling）**：客户端读一次数据，后续依赖后端经由统一实时流 `notifications.subscribe` 推送的轻信号触发重新读取（并在重连与窗口重新聚焦时兜底刷新）。严禁写 `setInterval` 定时拉接口。
2. **保存操作统一用 `useSave`**：Web 组件保存数据使用 `apps/web/src/lib/query/query.ts` 中的 `useSave`，只通过回调传入的 `client` 写入，并在 `stale` 中声明需要失效的查询键；**禁止在组件里手写 `saving` / `pending` / `error` 三件套 `useState`**（`no-hand-rolled-save-state` 拦截）。
3. **定时器与事件监听必须用封装 Hook**：严禁在组件 `useEffect` 里裸写 `setTimeout`、`setInterval` 或 `addEventListener`/`removeEventListener`（`no-raw-timers-and-listeners-in-components` 拦截）。统一使用：
   - `useTimeout` / `useNow`（`@opendesignbot/chat-ui/hooks`）
   - `useEventListener`（`apps/web/src/lib/use-event-listener.ts`）
4. **首屏性能与打包体积**：仓库通过 `scripts/checks/bundle-size.mjs` 严控 Web 首屏 JS/CSS 体积。非首屏页面、重型编辑器和低频弹窗必须用 `lazyComponent` 或动态 `import()` 懒加载；多个独立异步请求用 `Promise.all` 并行，避免请求瀑布流。
5. **桌面端 IPC 边界**：渲染层只调用 preload 暴露的白名单方法，绝不直接触碰 `ipcMain`；新增跨进程能力必须先在 `apps/desktop/src/main/ipc/ipc-channels.ts` 登记权限边界。
6. **TypeScript 与代码洁癖（Biome 强校验）**：
   - **禁止 `any`**（`noExplicitAny: error`），用精确类型、泛型或 `unknown` + 类型守卫；
   - **类型导入必须顶层 `import type`**（`useImportType: separatedType`），禁止行内 `import { type Foo }`；
   - **禁止静默吞错 `.catch(() => undefined)`**：确实可忽略的失败必须显式用 `bestEffort("label", promise)`；
   - **格式化只用 Biome**：只对本次改动的文件跑 `pnpm exec biome check --write <改动文件>`（不要对全仓盲跑格式化以免弄脏无关文件），**绝不运行 Prettier**。

---

## 五、本地开发、前后端联调与测试验收闭环

### 1. 本地启动

- 根目录执行 `pnpm dev` 一键启动 API（默认 `3100`）、Worker、Web（默认 `5173`）与相关服务；多分支/worktree 可并行启动互不冲突。
- 单独预览组件画廊可用 `pnpm gallery`。

### 2. 前后端契约握手纪律（两人协作防踩坑）

- 凡是前端需要**新增或修改接口字段、错误码、事件结构**：
  1. 先查 `packages/contracts` 或 `packages/loom-contracts` 是否已有现成字段；
  2. 如果确实要改后端接口，先和协作者确认契约定义，**绝不在前端用 `as any` 猜字段或自己造假数据结构**；
  3. 交付汇报里必须明确写一条「🔗 后端联动说明」：是否已同步改好，或需要后端补哪一个字段。

### 3. 测试规范

- 新增测试前先搜索同类测试是否已覆盖，不写重复用例；每个 `it(...)` 只验证一个清晰行为。
- 异步测试必须用 `@opendesignbot/core/test-async` 的 `deferred()`、`flush()` 以及 `vi.waitFor` / `vi.waitUntil`（禁止手写 `setTimeout` 假等待和手工捕获 Promise resolver）。
- **日常开发不要在本地跑完整 Electron/Web E2E 套件**（桌面 E2E 会弹出真实窗口抢焦点），只跑与本次改动相关的单元测试和类型检查；完整 E2E 交给 CI。

### 4. 交付前强制自检清单（没跑完不准说「做完了」）

```bash
pnpm exec biome check --write <本次改动的文件>             # 1. 仅格式化并检查本次改动文件（禁 hex、禁 any、import type）
node scripts/check-error-ui-guard.mjs                       # 2. 四级错误 UI 守卫（动过提示/报错/弹窗时必跑）
node --test scripts/checks/i18n-no-hardcoded-cjk.test.mjs   # 3. 确认本次改动未引入硬编码中文 UI 文案
pnpm --filter <受影响的包名> check                          # 4. TypeScript 类型检查（@loom/* 包跑 typecheck）
pnpm --filter <受影响的包名> test                           # 5. 针对性单元测试（或 npx vitest run <测试文件>）
```

> **防误伤提示**：若运行全仓 `pnpm checks` 出现与本次改动无关的历史基线报错，先核对**你改动的文件零新增违规**即可，绝不要顺手去修改无关的历史文件或篡改基线。

同时必须完成 **真实界面验证**：

- [ ] 在本地浏览器真实打开改动页面，点击完整交互链路跑通（包括成功态、空态、失败态）；
- [ ] 切换**浅色模式 + 深色模式**确认文字清晰、背景层次不翻转错位、无遮挡重叠；
- [ ] 检查浏览器 Console 无新增红字报错；
- [ ] 检查 `git status` 与 `git diff`，确认无 `.env`、密钥、本机路径、临时文件或误改的无关代码。

---

## 六、提交与给协作者的汇报模板

### Git 与 PR 纪律

- **永远在独立功能分支开发**，绝不直接向 `main` 提交或强推；一个分支/PR 只做一件事，不把无关改动混在一起。
- 公开仓库原则：提交信息、PR 描述、截图、注释中**绝不出现**密钥、个人邮箱、本机绝对路径、账号/租户 ID 或任何私密业务数据。
- PR 标题用一句平实的自然语言说明改了什么（不要加 `feat:` / `[Bug]` 前缀）；PR 正文按 `## What` / `## Why` / `## Changes` / `## Tested` 精简写清，UI 改动附前后对比截图。

### 每次改完给协作者的大白话交付汇报（固定结构）

1. **改完后有什么变化**（1～3 句大白话，从界面操作和体验说，不倒代码细节）
2. **已经验证过什么**（列出跑过的检查与真实浏览器浅/深色实测结果）
3. **请你验收这 2～3 步**（具体到「打开哪个页面 → 点哪个按钮 → 看到什么就算对」）
4. **需要注意 / 联调提醒**（无风险就不写；有后端联动、需要重启或待拍板项才写）
