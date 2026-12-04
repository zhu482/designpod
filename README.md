# Open DesignBot

Open-source AI design partner & infinite canvas studio running locally on your machine — bring your own model keys, design workflows, and visual canvas.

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

Open DesignBot builds upon the open-source Rakazo agent runtime architecture (Apache 2.0) and extends it with a dedicated visual design canvas, multi-modal creative workflows, and local-first studio experience.
