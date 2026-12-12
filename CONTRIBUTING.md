# Contributing to DesignPod

Thank you for contributing to DesignPod!

## Prerequisites

- **Node.js**: `^24.15.0 || >=26.0.0` (Node 24 LTS recommended)
- **pnpm**: `12.18.0` (`corepack enable && corepack prepare pnpm@12.18.0 --activate`)
- **PostgreSQL**: PostgreSQL 16+ (or Docker via `postgres:17-alpine`)

## Local Setup

```bash
pnpm install
pnpm db:generate
cp .env.example .env
# Fill POSTGRES_PASSWORD, POSTGRES_APP_PASSWORD, BETTER_AUTH_SECRET, ENCRYPTION_KEY in .env
pnpm db:migrate
pnpm dev
```

## Verification Checks

Run the relevant checks before opening a pull request:

```bash
pnpm check      # Type-check all workspaces via Turborepo
pnpm lint       # Biome lint and format check
pnpm checks     # Repository boundary and structural invariant checks
pnpm test       # Unit tests (or filter a single workspace with `pnpm --filter <pkg> test`)
```

When modifying UI copy (`t` / `msg` macros):

```bash
pnpm intl:extract
pnpm intl:compile
```

## Pull Request Guidelines

- Keep PRs focused on a single feature, bugfix, or documentation improvement.
- Update or add unit tests alongside code changes.
- Keep commits clean and descriptive. Do not commit `.env` files, API keys, or local `.tmp/` scratch data.
- By submitting a contribution, you agree that your work will be licensed under the **Apache License 2.0** (see [LICENSE](./LICENSE)).
