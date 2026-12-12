# DesignPod

Open-source AI design bot & infinite canvas studio for teams — bring your own model keys, brand design systems, and collaborative workflows.

Website: [designpod.cc](https://designpod.cc)

## Workspace Layout

- `apps/web` — Web Studio & Infinite Canvas Workbench (React + Vite)
- `apps/desktop` — Desktop Application (Electron)
- `apps/api` — Local API Server & Agent Runtime
- `apps/worker` — Background Job Worker
- `apps/cli` — Command-Line Client
- `packages/` — Shared Contracts, Core Runtime, Brand Config, Canvas Host & Workbench

## Development

Requires **Node.js 24+** and **pnpm**.

```bash
pnpm install
pnpm dev
```

## License & Acknowledgments

Licensed under the **Apache License 2.0** — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).

DesignPod builds upon the open-source Rakazo agent runtime architecture (Apache 2.0) and extends it with a dedicated visual design canvas, multi-modal creative workflows, and team-ready design system studio.
