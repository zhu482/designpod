[English](./README.md) | 简体中文

# DesignPod

**开源团队 AI 设计 Bot 与无限画布工作台。**  
自带模型 Key（BYOK）、沉淀团队品牌设计规范、在自有基础设施上一键私有化部署。

🌐 官网：[designpod.cc](https://designpod.cc) · **Bezier** 出品

---

## 核心能力

- **无限画布 + 多模态创作工作台**：在同一张协同画布上生成与精修可交互网页、16:9 演示文稿（支持导出原生 `.pptx` / `.pdf`）、长文档、逻辑白板、结构化表格、分镜脚本、视频剪辑时间轴、图片/音频以及内置实时浏览器卡片。
- **自带模型与私有部署（BYOK）**：支持接入 OpenAI、Anthropic、Google Gemini、OpenRouter 或任意自定义兼容端点，也支持连接本机 CLI 与外部 MCP 服务。
- **设计系统引擎（`DESIGN.md` v4.0）**：支持从官网链接、已登录浏览器、参考截图或视频自动提取设计规范，提供 WCAG 对比度审计、版本回滚，并可导出 CSS / JSON Token。
- **三层 AI 技能与可视化工作流**：内置 30 个设计与工程技能（`DesignPod Web Design`、`DesignPod Slides`、`DesignPod Design Review` 等），支持自定义技能与隔离的技能广场；画布可一键转工作流（`canvas-to-workflow`），工作流产物直落画布。
- **面向工程与团队交付**：PostgreSQL 行级权限隔离（`odb_app` 运行时角色分离）、静态凭据加密、完整亮暗模式与中英双语界面，并提供 `@designpod/mcp-server` 与 `designpod` 命令行工具。

---

## 3 分钟 Docker 一键启动

环境要求：**Docker**（含 Compose v2+）以及 **Node.js 20+**（仅用于执行初始化脚本自动生成安全密钥；也可手动填写 `.env`）。

```bash
git clone https://github.com/designpod-ai/designpod.git
cd designpod
node scripts/init-env.mjs
docker compose up -d --build
```

启动后：
1. 浏览器打开 **[http://localhost:5173](http://localhost:5173)**，注册首个账号。
2. 进入 **设置 → 服务商**，填入你的模型 API Key（如 OpenAI / Anthropic / Gemini / OpenRouter 等）。
3. 回到工作区和画布即可直接开始创作。

> 需要绑定公网域名、配置 HTTPS 反向代理或做数据备份？请查看 [自托管部署指南](./docs/self-hosting.md)。

---

## 功能全景

| 模块 | 说明 |
| :--- | :--- |
| **画布与编辑器** | 交互式网页、16:9 PPT（导出 `.pptx`/`.pdf`）、长文档、架构/思维白板、表格、分镜脚本、视频剪辑时间轴、图像/音乐、内置实时浏览器 |
| **内建设计技能** | 30 个产品级设计/工程技能、用户自定义技能（`skill_create`/`update`/`delete`）与严格隔离的技能市场 |
| **设计系统中心** | `DESIGN.md` v4.0 提取（网页/浏览器/截图/视频）、WCAG 对比度检查、版本历史回滚、Token 导出 |
| **灵感库与资料库** | 网页 / 品牌 / 图表 / PPT 灵感发现中心，搭配支持 AI 打标与跨画布血缘追踪的个人创作资料库 |
| **工作流与自动化** | 多阶段可视化 DAG 工作流、定时任务、外部消息推送（飞书 / 钉钉 / 企业微信 / Slack 等）与人工拍板节点 |
| **开放生态** | 双向 MCP 支持（`@designpod/mcp-server` 与 48+ 精选连接器）及 `designpod` CLI |

---

## 本地研发

需要 **Node.js 24+**（`^24.15.0 || >=26.0.0`）与 **pnpm 12.18.0**（`corepack enable`）。

```bash
pnpm install
pnpm db:generate
cp .env.example .env   # 配置本地 Postgres 与安全密钥
pnpm db:migrate
pnpm dev
```

常用校验命令：

```bash
pnpm check        # 全仓 TypeScript 类型检查
pnpm lint         # Biome 代码规范与格式校验
pnpm test         # 单元测试套件
pnpm checks       # 仓库边界与结构守卫检查
```

### 仓库目录

- `apps/web` — Web 工作台与无限画布界面（React + Vite + Lingui 多语言）
- `apps/api` — API 服务端与 Agent 运行时
- `apps/worker` — 后台任务与多媒体生成 Worker
- `apps/desktop` — 桌面端应用（Electron）
- `apps/cli` — 命令行客户端（`designpod`）
- `packages/` — 共享契约、核心引擎、鉴权、数据库（Prisma）、设计 Token/组件库、画布宿主与工作台、MCP 服务端
- `skills/` — 内置设计工作流规范与参考手册（`dp-web-design`、`dp-web-review`、`dp-slides-design`、`dp-slides-review`）

---

## 自托管与企业私有化

- **自托管部署**：参考 [docs/self-hosting.md](./docs/self-hosting.md) 配置域名、反向代理（Caddy / Nginx）、定期备份与升级。
- **企业私有化与定制交付**：如需内网/VPC 整套交付、企业 SSO 对接、专属品牌设计系统落地与专属运维支持，请通过 [designpod.cc](https://designpod.cc) 联系。

---

## 参与贡献与安全反馈

- 提交代码前请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- 发现安全漏洞请按 [SECURITY.md](./SECURITY.md) 的私密通道反馈，切勿公开提交 Issue。

## 开源协议与致谢

本项目基于 **Apache License 2.0** 协议开源，详见 [LICENSE](./LICENSE) 与 [NOTICE](./NOTICE)。

DesignPod 基于开源的 Rakazo Agent 运行时架构（Apache 2.0）演进，并在其之上构建了专属视觉设计画布、多模态创作工作流与团队设计系统工作台。
