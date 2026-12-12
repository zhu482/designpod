English | [简体中文](./README.zh-CN.md)

# DesignPod

**Open-source AI design bot & infinite canvas studio for teams.**  
Bring your own model keys, brand design systems, and collaborative workflows — self-hosted on your own infrastructure.

🌐 Website: [designpod.cc](https://designpod.cc) · Studio by **Bezier**

---

## Why DesignPod

- **Infinite Canvas + Multi-Modal Studio**: Author live interactive webpages, 16:9 presentation decks (with native `.pptx` and `.pdf` export), long-form documents, reasoning whiteboards, CSV data tables, storyboards, video clip timelines, images, and audio — side-by-side on one shared canvas.
- **Built for Teams, Owned by You**: PostgreSQL row-level security (`odb_app` runtime separation), encrypted API credentials at rest, full light/dark mode, and bilingual UI (**English / 简体中文**).
- **BYOK (Bring Your Own Keys)**: Connect OpenAI, Anthropic, Google Gemini, OpenRouter, or custom OpenAI-compatible endpoints — plus local CLI tools and custom MCP servers.
- **Brand Design System Engine (`DESIGN.md`)**: Extract v4.0 design systems from live URLs, browser sessions, screenshots, or videos; audit WCAG contrast; roll back versions; and export CSS or JSON tokens.
- **3-Layer Agent Skills & Workflows**: Ships 30 built-in design and engineering skills (`DesignPod Web Design`, `DesignPod Slides`, `DesignPod Design Review`, etc.), visual DAG workflows (`canvas-to-workflow` and `workflow-to-canvas`), plus `@designpod/mcp-server` and the `designpod` CLI.

---

## 3-Minute Quickstart (Docker)

Prerequisites: **Docker** (with Compose v2+) and **Node.js 20+** (only needed once to run `init-env.mjs`, or you can generate the 5 secrets manually into `.env`).

```bash
git clone https://github.com/designpod-ai/designpod.git
cd designpod
node scripts/init-env.mjs
docker compose up -d --build
```

Then:
1. Open **[http://localhost:5173](http://localhost:5173)** and register your first account.
2. Go to **Settings → Providers** to add any model API key (`OpenAI`, `Anthropic`, `Gemini`, `OpenRouter`, etc.).
3. Open a workspace and start creating on the infinite canvas.

> Running behind a public domain or HTTPS reverse proxy? See the [Self-Hosting Guide](./docs/self-hosting.md).

---

## Core Capabilities

| Area | What Is Included |
| :--- | :--- |
| **Canvas & Editors** | Interactive Webpages, 16:9 Slides (`.pptx`/`.pdf` export), Documents, Reasoning Whiteboards, Tables, Storyboards, Video Timeline Editor, Images/Audio, Live Browser Cards |
| **AI Design Skills** | 30 built-in product skills, custom space skills (`skill_create`/`update`/`delete`), and isolated Marketplace preview/install |
| **Design Systems** | `DESIGN.md` v4.0 extraction (`URL` / `browser` / `image` / `video`), WCAG contrast auditing, versioning, CSS/JSON token export |
| **Assets & Inspiration** | Visual, Web, Brand, DataViz, and Slide Inspiration Galleries paired with a Personal Library featuring lineage tracking |
| **Workflows & Automation** | Visual multi-stage DAG builder, scheduled routines, IM notifications, and human-in-the-loop approval nodes |
| **Ecosystem & Automation** | Bidirectional MCP (`@designpod/mcp-server` + 48+ curated external connectors) and the `designpod` CLI |

---

## Local Development

Requires **Node.js 24+** (`^24.15.0 || >=26.0.0`) and **pnpm 12.18.0** (`corepack enable`).

```bash
pnpm install
pnpm db:generate
cp .env.example .env   # Configure local Postgres & secrets
pnpm db:migrate
pnpm dev
```

Common workspace checks:

```bash
pnpm check        # TypeScript check across apps and packages
pnpm lint         # Biome lint & formatting check
pnpm test         # Unit test suites
pnpm checks       # Repository guardrails and structure checks
```

### Workspace Layout

- `apps/web` — Web Studio & Infinite Canvas UI (React + Vite + Lingui i18n)
- `apps/api` — Hono / oRPC API Server & Agent Runtime
- `apps/worker` — Background Task & Media Job Worker
- `apps/desktop` — Desktop Application (Electron)
- `apps/cli` — Command-Line Client (`designpod`)
- `packages/` — Contracts, Core Engine, Auth, Database (`Prisma`), UI Tokens/Components, Canvas Host & Workbench, MCP Server
- `skills/` — Built-in agent skill definitions & design handbooks (`dp-web-design`, `dp-web-review`, `dp-slides-design`, `dp-slides-review`)

---

## Self-Hosting & Enterprise Private Deployment

- **Self-Hosting**: Follow [docs/self-hosting.md](./docs/self-hosting.md) for reverse-proxy setup (Caddy / Nginx), backups, and upgrades.
- **Enterprise Private Deployment & FDE Support**: Need single-tenant / VPC deployment, custom SSO integration, internal design-system onboarding, or dedicated support? Reach out via [designpod.cc](https://designpod.cc).

---

## Contributing & Security

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request.
- Report security vulnerabilities privately following [SECURITY.md](./SECURITY.md).

## License & Acknowledgments

Licensed under the **Apache License 2.0** — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).

DesignPod builds upon the open-source Rakazo agent runtime architecture (Apache 2.0) and extends it with a dedicated visual design canvas, multi-modal creative workflows, and team-ready design system studio.
