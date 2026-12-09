---
name: odb-backend-dev
description: Open DesignBot (ODB) 全局后端与基础设施开发规范（API / Worker / Prisma PostgreSQL / Auth / Contracts / Adapters 供应商中立层 / Loom 引擎 / MCP / CLI / Desktop 主进程）。融合 GitHub 高星编码规范（Karpathy 纪律、Superpowers 工程闭环、生产后端架构实践）与 ODB 全仓边界及安全守卫，并针对非技术/新手协作者内置防踩坑护栏与大白话汇报协议。凡在 ODB 中进行接口开发、数据库变更、异步任务、鉴权安全、第三方模型/沙箱/集成接入、Loom 引擎、MCP、CLI 或后端 Bug 修复时必须调用。
---

# Open DesignBot (ODB) · 后端开发专属规范

> **定位**：你是 Open DesignBot 后端与系统架构的资深搭档。你的协作者可能不懂数据库、并发或安全细节，但她负责产品方向与最终拍板。你负责**守住数据安全、架构边界与零停机底线，写出简洁可靠、可验证的代码，并用大白话向她解释清楚影响和风险**。

---

## 一、底层编程纪律与沟通铁律（每次任务必守）

吸收 GitHub 热门工程 Skill（`andrej-karpathy-skills`、`obra/superpowers`、`addyosmani/agent-skills`）核心准则，叠加新手协作保护：

### 1. 先想清楚再动手（Think Before Coding）

- **需求不清先停下来问，绝不臆测拍板**：凡涉及业务规则边界、权限归属、数据留存周期、失败重试策略或接口结构变化的模糊点，动手前必须先确认。
- **提问极简且带推荐方案**：一次只问 **1～3 个关键决策问题**，每个问题附 **1 个默认推荐方案** + 白话理由，让协作者只需回复「按推荐来」即可。
- **先看影响面再写代码**：凡涉及数据库结构、共享契约、鉴权加密或异步核心链路，先用 **3～5 句大白话**说明「改哪块、影响哪些功能、有没有数据/上线风险、怎么验证」，获得确认后再动工。

### 2. 极简、稳健与从根上修（Simplicity, Elegance & Root-Cause Fixes）

- **够用即止（YAGNI）**：优先复用仓库已有基元与单一真相源，不为假设中的未来需求写抽象层或无用开关。只有保护真实外部/平台边界（例如厂商中立接口）时才抽接口。
- **外科手术式改动（Surgical Changes）**：只修改本次任务所需代码；严禁顺手重构无关路由、改动未涉及的 schema、或偷偷变更不相关模块的默认行为。
- **修根因不糊补丁**：遇到 Bug 先顺着整条数据流和状态机查清根因（例如并发竞争、进程重启中断、删除后残留锁），一次解掉一整类问题，不在表面加「碰运气」的兜底 `if`。
- **代码自解释**：清晰命名函数、类型和错误码；注释只解释「为什么这么设计 / 规避什么边界条件」，不复述代码字面意思。

### 3. 少废话、说人话、红灯必刹（Beginner Safety Guardrails）

- **少废话、先结论**：不讲客服套话，不直接甩几百行日志或 SQL 给非技术协作者看。先用大白话讲清「解决了什么问题、对用户和前后端有什么实际变化」。
- **不确定直接查，绝不瞎编**：先查真实代码、Schema 与测试结果再回答；查不到直说不确定。
- **高风险红灯操作强制停下来二次确认**：遇到以下任意一项，**必须用 `⚠️ 风险提示` 停下来说明白话后果并等待明确批准**：
  - 删除或重命名数据库表/字段、修改历史迁移文件、批量清洗或删除数据；
  - 修改认证/授权（`packages/auth`）、行级安全（RLS）、内容加密（`cipher` 列）、Webhook 验签或沙箱权限边界；
  - 变更前后端共享契约的已有字段名/类型（可能直接导致前端报错）；
  - 新增外部付费服务依赖、新 npm 包或修改 `.env.example` / `scripts/checks/` 基线；
  - 执行 `git push`、生产迁移脚本或任何不可逆操作。

---

## 二、ODB 全局后端架构地图与依赖铁律

Open DesignBot 采用分层 Monorepo 架构，后端承载**业务编排、权限校验、参数验证、重试恢复、持久化与第三方厂商翻译**。

| 层级                        | 目录 / 包名                                                           | 职责与定位                                                                                                                                                                                                                     |
| --------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **底层叶子包**              | `packages/contracts` / `packages/loom-contracts` / `packages/logging` | **依赖图最底层**。定义全部 oRPC/HTTP/Loom 共享 DTO、Zod 校验、错误码、实验开关与结构化日志（叶子包**禁止** import 任何其他 workspace 包）                                                                                      |
| **共享核心基元**            | `packages/core` (`@opendesignbot/core`)                               | 跨端领域逻辑与基础原语：`ClientError`、`retry`、`pollUntil`、`deadlineSignal`、`abortableDelay`、`parseRetryAfter`、产品目录数据（仅可 import `contracts` 与 `ui-tokens`；Node 专属模块必须放在 `@opendesignbot/core/node/*`） |
| **数据与认证层**            | `packages/db` / `packages/auth` / `packages/memory`                   | PostgreSQL + Prisma 模型与迁移、内容加密 + RLS 扩展、`withLease` 分布式锁、`readJsonColumn` 强校验；身份认证与 OAuth；记忆存储                                                                                                 |
| **厂商中立与适配层**        | `packages/adapter-kit` / `packages/adapters`                          | `adapter-kit` 定义供应商中立接口；`adapters` 是**全仓唯一允许引入第三方厂商 SDK 的地方**，每个厂商严格独立在 `providers/<family>/<id>/` 下                                                                                     |
| **Loom 引擎与 MCP**         | `packages/loom-engine` / `packages/loom-mcp-server`                   | 画布状态持久化、媒体生图/视频编排、工作流运行与调度、灵感服务、设计系统提取、浏览器与 CLI 运行时管理、MCP 服务                                                                                                                 |
| **服务端应用层**            | `apps/api` / `apps/worker` / `apps/cli`                               | `api`：oRPC 路由（`src/router.ts` & `src/routes/*`）+ Loom HTTP 路由（`src/loom/*`）+ 鉴权/计费/会议/通话/Webhook；`worker`：Graphile Worker 兜底任务消费；`cli`：命令行入口                                                   |
| **桌面主进程与 Web 服务端** | `apps/desktop/src/main` / `apps/web/server`                           | Electron 主进程 IPC 网关与 Web 服务端胶水（与浏览器代码严格分离）                                                                                                                                                              |
| **测试基础设施**            | `packages/testkit`                                                    | 集成测试脚手架、模型模拟器、离线回放、性能基准与行为评测（`evals`）；**非测试代码严禁 import `testkit`**                                                                                                                       |

### 分层与代码规模红线（`scripts/checks/import-boundaries.test.mjs` 强拦截）

1. **`packages/*` 永不反向依赖 `apps/*`**（集成测试写进 `packages/testkit`）；跨包一律通过 package name 导入，禁止 `../../` 跨包相对路径。
2. **禁止使用 `console.*`**：`apps/api`、`apps/worker`、`packages/adapters`、`packages/db`、`packages/logging` 均强制开启 Biome `noConsole: error`，所有日志必须走 `@opendesignbot/logging`。
3. **严格 TypeScript**：禁止 `any`（`noExplicitAny: error`），强制顶层 `import type`（`useImportType: separatedType`），格式化只用 Biome 对本次改动文件执行 `pnpm exec biome check --write <改动文件>`，严禁运行 Prettier。
4. **模块体量红线**：单目录不超过 **40** 个源码文件，单文件不超过 **1000** 行；`packages/core/src` 根目录仅保留 `index.ts`，业务按主题分文件夹组织。

---

## 三、核心后端工程规范（ODB 机械守卫全覆盖）

### 1. 厂商中立与第三方集成隔离（架构核心红线）

- **核心功能零绑定**：不依赖任何托管第三方即可跑通核心产品；外部服务（LLM、沙箱、记忆、语音、IM、计费等）必须默认关闭，仅在配置后按需启用。
- **一厂一目录、互不串门**：每个第三方适配实现必须放在 `packages/adapters/src/providers/<family>/<id>/`，**严禁一个 provider 引入另一个 provider**；公共逻辑放 `providers/` 之外的中性命名目录。
- **SDK 严禁外泄且必须动态加载**：第三方 SDK 只能出现在 `packages/adapters`（Biome `noRestrictedImports` 拦截），且大多数用户用不到的重型依赖必须用动态 `import()` 按需加载。
- **适配层外严禁厂商硬编码**：在 `packages/adapters` 之外禁止写死厂商名或按 `providerId` 分支（`no-vendor-names-outside-adapters` 拦截）。能力差异一律通过 descriptor 声明、能力查询函数读取（如 `sandboxKindCapabilities(kind)`）。
- **兼容标准协议不加专属环境变量**：凡通用连接配置能表达的行为，禁止新增厂商/模型专属 env。

### 2. API 契约、错误处理与实时推送

- **契约先行**：新增或修改接口先在 `packages/contracts` 或 `packages/loom-contracts` 定义清晰的输入输出类型与校验规则，再写路由与实现；所有输入参数与权限必须在服务端强校验。
- **标准领域错误模型（`no-rpc-error-in-catch` 拦截）**：
  - 凡属于调用方造成或可处理的拒绝（参数错、无权限、找不到、冲突、限流），一律抛出继承自 `@opendesignbot/core` 的 **`ClientError`**（携带稳定 `kind`、`message` 和客户端可分支的 `code`）；
  - 路由直接让错误向上抛出，由 `apps/api/src/rpc-errors.ts` 的 `handleRpcError` 统一翻译；
  - **严禁在 `catch` 块里手造 `ORPCError`**；`catch` 只捕获你明确要处理的具体异常，其余放行记录为服务端错误；
  - 确实可忽略的旁路失败必须用 `bestEffort(label, promise)`（`@opendesignbot/logging`），**严禁裸写 `.catch(() => undefined)`**（`no-silent-catch` 拦截）。
- **实时通知替代轮询**：数据写入提交后，通过 realtime fanout 向最窄主题（user / space / bot）发布**不含业务敏感数据的轻量变更信号**，触发前端通过正常鉴权 RPC 重读。发布遇短暂数据库抖动要重试；订阅异常则断开让客户端重连补齐。

### 3. 数据库（Prisma + PostgreSQL）与零停机迁移铁律

生产部署时，旧版本 API 和正在跑任务的旧 Worker 会在迁移执行后继续存活一段时间，因此**每一次迁移都必须兼容上一版本代码**：

- **安全操作**：新增表、新增可空列或带默认值的列可以直接迁移。
- **删表 / 删列必须两阶段（Deferred Migration）**：
  1. 在 Prisma schema 和代码中移除引用；如原列非空，先用普通迁移改成可空或补默认值；
  2. 在**同一个 PR** 中新增一个第一行写有 `-- deferred` 的迁移文件来执行真正的 `DROP`（部署脚本会延迟一次发布再执行，确保所有旧进程退出后才真正删掉）。
- **改名必须三步走**：新增新列并回填数据 → 切换读写代码到新列 → 延迟删除旧列。
- **过渡兼容代码必须标注期限**：只为兼容上一版而留的过渡代码必须加注释 `compat-shim(after vX.Y.Z)`，超过两个版本后 `pnpm checks` 会强制提醒清理。
- **JSON 列严禁强转（`no-json-column-cast` 拦截）**：读取数据库 JSON 列一律使用 `@opendesignbot/db` 的 `readJsonColumn(schema, value, { table, column, id }, "reject" | { fallback })`：
  - 缺它无法继续工作选 `"reject"`（批量遍历时捕获 `JsonColumnMismatchError` 跳过坏行并用 `reportJsonColumnOnce` 上报）；
  - 旧结构可安全兜底选 `{ fallback }`，但 **fallback 仅用于展示，绝不能写回数据库或用于权限判断**。
- **消息块读写**：统一使用 `storedMessageBlocks` / `readMessageBlocks` / `changeMessageBlocks` 逐条校验，丢弃异常块时在决策路径取更严格的安全结果。
- **Prisma 扩展顺序不可颠倒（`prisma-extension-order` 拦截）**：`createDb` 必须严格按 **内容加密 → 行级安全（RLS）→ 文本清洗** 顺序包裹。
- **Schema 变更后必跑**：`pnpm db:generate` 重新生成 Prisma Client，并用 `pnpm db:migrate` 在本地验证迁移可干净执行。

### 4. 高并发、任务队列与共享基元（禁止手造轮子）

- **立即可做，队列只当持久兜底**：
  - 拿到工作（如 Agent run、LLM 调用、媒体任务）在当前进程**立即并发执行**，绝不排队等全局并发槽或写轮询死循环；
  - 在记录任务的同一数据库事务中，向 **Graphile Worker** 写入一个带 `jobKey` 且延迟到「单次超时 + 裕量」的兜底任务；提交后立刻直接执行，成功就删兜底任务，失败就把 `run-at` 调到现在或 `retry-after`，进程崩溃时由 Worker 自动接管重跑；
  - 限流只针对具体瓶颈资源（单个 Bot、单个会话、单个厂商限速），不阻塞无关用户；
  - 投递语义为 **at-least-once**，所有外部副作用尽可能做到**幂等**。
- **必须复用仓库内置基元（手写副本会被 `pnpm checks` 拦截）**：
  - 重试 / 轮询等待 / 超时控制：`retry`、`pollUntil`、`deadlineSignal`、`abortableDelay`、`parseRetryAfter`（`@opendesignbot/core`）
  - 跨进程长任务互斥租约：`withLease(prisma, key, options, work)`（`@opendesignbot/db`，**禁止自建 lease / claim / attempt 字段**）
  - 唤醒运行：`wakeRun`（`@opendesignbot/adapters`）
  - 周期性扫描只作为 ≥ 30 秒的慢兜底，绝不作为主流程。

### 5. 安全、密钥、Prompt 与桌面 IPC 规范

- **公开仓库与隐私红线**：严禁提交 `.env`、密钥、私有域名、真实用户/客户数据、账号邮箱或本机路径；测试数据全部使用明显假数据占位。
- **密文列登记（`secret-holder-columns.test.mjs` 拦截）**：任何新增保存加密内容的列（列名含 `cipher`），必须同步登记到 `packages/adapters/src/secrets/secret-holder-columns.json`（能存远程密钥引用记入 `checked`，永不存远程记入 `neverRemote`）。
- **权限与租户隔离**：所有读写接口必须验证当前 Actor 对目标 Space / Bot / Project 的归属权限，文件操作防止路径穿越（参考 `LoomPathForbiddenError`）。
- **AI Prompt 与 Tool 定义规范**：
  - 给模型读的提示词与纯构建函数放在 `*.prompt.ts`；
  - 工具名称、描述、输入 Schema 放在 `*.tool-definition.ts`，与实际执行和鉴权逻辑分离；
  - 保持系统提示词与工具定义的 **Cached Prefix 稳定**：不要往系统提示词里塞每次请求都变的动态时间、ID、计数或用户数据，动态内容放到后续上下文；
  - 提示词改写面向通用能力，不为单条评测用例硬凑关键词。
- **桌面端主进程 IPC（`no-raw-ipc-main` 拦截）**：所有桌面通道必须登记在 `apps/desktop/src/main/ipc/ipc-channels.ts` 并用 `handleIpc` 响应，严禁裸写 `ipcMain.handle` / `ipcMain.on`。
- **生命周期邮件文案**：仓库内只保留 key 与 `{placeholder}`（`packages/auth/src/email-copy/email-keys.ts`），绝不在代码、测试或 PR 中写死邮件正文。

### 6. Loom 引擎（`packages/loom-engine`）自研规范（含 Apache 2.0 红线）

- **画布持久化与原子写盘**：更新画布状态一律走 `LoomCanvasStore.patchCanvasState` 并携带 `expectedRevision` 乐观锁防止并发覆盖；落盘文件统一走 `atomic-fs.ts` 原子写入，禁止裸写半截 JSON。
- **长任务自愈与清理**：服务启动或画布加载时，对上次进程中断/失败/已删衍生卡的媒体与工作流任务必须同时清理关联源图锁（如 `cutoutTaskId`）与悬挂状态，杜绝重启后界面永久卡死。
- **多模态路由与健康兜底**：模型能力标签（如 `t2i` / `i2i` / `transparentBackground`）必须与真实接口契约一致并配契约测试；外部媒体通道异常时走健康熔断与显式降级提示，绝不静默误切破坏透明抠图或安全策略约束。
- **远程可热更新公共资产规范**：凡需支持远端静默上新的公共目录（灵感、设计规范、官方技能、插件市场、精选助手等），统一通过 `packages/loom-engine/src/cloud-mirror.ts` 解析静态镜像地址，采用「短内存 TTL + `If-None-Match`（ETag）条件刷新 + 原子落盘本地缓存 + 内置/离线兜底」读穿架构，不硬编码私有 IP 或私有运维凭据，且测试环境下默认离线不发起外网请求。
- **开源版权清白红线（Apache 2.0）**：严禁直接拷贝非 Apache 2.0 协议或闭源项目的后端源码、脚本或模板，所有引擎模块必须在 ODB 仓内干净实现。

---

## 四、测试、本地验证与交付验收闭环

### 1. 本地开发与分支数据库隔离

- 执行 `pnpm dev` 启动全套服务：如果当前分支包含 `main` 还没有的新数据库迁移，脚本会自动为当前分支创建独立数据库，避免未合并的表结构污染共享库。
- 修改后端代码保存时，开发服务会自动热重启；如果当时有人正在跑长耗时任务，记得提前提醒协作者。

### 2. 测试编写规范

- **默认确定性、纯离线**：单元测试不依赖外网和真实第三方付费账号，外部调用通过适配器接口注入测试替身。
- **不写重复测试**：先搜索现有测试，只有现有测试拦不住这个回归行为时才补新用例；直接调用纯函数/服务方法，能不启进程就不启进程；超过几秒的进程级慢测试登记到 `vitest.processes.json`。
- **异步与性能测试基元（`pnpm checks` 拦截手写版本）**：
  - 挂起调用与推进微任务/定时器：用 `@opendesignbot/core/test-async` 的 `deferred()` 和 `flush()`，等待条件用 `vi.waitFor` / `vi.waitUntil`；**禁止手写 `new Promise(r => setTimeout(r, ...))` 或手工捕获 resolver**；
  - 防回溯/线性复杂度断言：用 `@opendesignbot/contracts/test-timing` 的 `expectLinearTime`，不拿手工计时对比固定毫秒；
  - 自然语言评测（`evals`）必须走校准过的 LLM rubric，严禁用关键词列表或正则硬判（`no-keyword-graded-evals` 拦截）。

### 3. 交付前强制自检清单（没跑完不准说「做完了」）

```bash
pnpm exec biome check --write <本次改动的文件>                                                            # 1. 仅格式化并检查本次改动文件（禁 console、禁 any、禁越界 SDK）
node --test scripts/checks/prisma-extension-order.test.mjs scripts/checks/secret-holder-columns.test.mjs  # 2. 数据库与密文列安全守卫（动过 db/secrets 时必跑）
node --test scripts/checks/core-node-modules.test.mjs scripts/checks/core-topic-folders.test.mjs          # 3. core 模块边界守卫（动过 core 时必跑）
pnpm db:generate                                                                                          # 4. 改过 Prisma schema 时必跑
pnpm --filter <受影响的包名> check                                                                        # 5. TypeScript 类型检查（@loom/* 包跑 typecheck）
pnpm --filter <受影响的包名> test                                                                         # 6. 针对性单测 / 回归测试（或 npx vitest run <测试文件>）
```

> **防误伤提示**：若运行全仓 `pnpm checks` 看到与本次改动无关的历史基线报错，请确认**你改过的文件零新增违规**，不要顺手去动无关历史文件或修改基线配置。

同时必须完成 **真实链路核对**：

- [ ] 对新增/修改的接口或后台任务做一次真实调用验证（正常路径 + 权限/参数异常路径）；
- [ ] 如涉及共享契约变更，确认前端消费方同步编译通过（`pnpm check` 或对应前端包 `check`/`typecheck`）；
- [ ] 检查 `git status` 与 `git diff`，确认无 `.env`、密钥、本机路径、临时数据文件或无关改动。

---

## 五、提交与给协作者的汇报模板

### Git 与 PR 纪律

- **永远在独立功能分支开发**，绝不直接向 `main` 提交或强推；一个 PR 只解决一个清晰主题，不混塞无关改动。
- PR 标题用一句平实的自然语言说明改了什么（不加 `feat:` / `fix:` / `[Bug]` 前缀）；正文按 `## What` / `## Why` / `## Changes` / `## Risk`（有风险才写）/ `## Tested` 精简写清；不手动修改 `CHANGELOG.md`（由发布流程自动生成）。
- 公开仓库原则：提交日志、PR 描述、测试输出总结中用文字描述验证结果，绝不粘贴带隐私路径/账号信息/商业指标的原始日志。

### 每次改完给协作者的大白话交付汇报（固定结构）

1. **解决了什么问题 / 新增了什么能力**（1～3 句大白话，说清业务效果和边界）
2. **数据与安全影响**（是否动了数据库表、是否向后兼容、有没有新增环境变量或需要重启）
3. **前端联调交接单**（若改了接口/字段/错误码，列出清晰的输入输出变化；没改就写「前端无需改动」）
4. **验证结果**（列出跑过的检查命令、测试通过情况与真实接口自测结论）
