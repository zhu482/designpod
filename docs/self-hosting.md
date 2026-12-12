# DesignPod Self-Hosting Guide

This guide covers deploying DesignPod on a single Linux/macOS host using Docker Compose.

## Architecture

`docker-compose.yml` runs 5 services from a shared multi-stage image (`Dockerfile`) plus PostgreSQL 17:

1. `postgres` — PostgreSQL 17 (`designpod_pgdata` volume).
2. `migrate` — Runs Prisma schema migrations, job-queue migrations, and provisions the restricted `odb_app` runtime role, then exits.
3. `api` — Hono/oRPC backend and agent runtime on internal port `3100` (`designpod_data` volume mounted at `/data`).
4. `worker` — Background job and media task worker sharing `/data`.
5. `web` — Standalone Node static server + API/WebSocket reverse proxy listening on container port `5173` (bound to `127.0.0.1:5173` on the host by default).

---

## 1. Quickstart (Local or SSH Tunnel)

```bash
git clone https://github.com/designpod-ai/designpod.git
cd designpod
node scripts/init-env.mjs
docker compose up -d --build
```

Verify all containers are healthy:

```bash
docker compose ps
```

Open `http://localhost:5173`, create the first account, and configure your model API keys under **Settings → Providers**.

---

## 2. Exposing Over HTTPS (Domain + Reverse Proxy)

When hosting behind a domain such as `https://studio.example.com`, update `.env`:

```dotenv
BETTER_AUTH_URL=https://studio.example.com
WEB_ORIGIN=https://studio.example.com
DESIGNPOD_HOST=studio.example.com
DESIGNPOD_ALLOWED_HOSTS=studio.example.com,localhost,127.0.0.1
DESIGNPOD_WEB_BIND=127.0.0.1
DESIGNPOD_WEB_PORT=5173
# Trust loopback reverse proxy on the same host (or Docker bridge gateway if proxied from another container)
TRUSTED_PROXIES=127.0.0.1,::1
```

Recreate the containers to apply `.env` changes:

```bash
docker compose up -d
```

### Option A: Caddy (automatic TLS)

```caddyfile
studio.example.com {
    reverse_proxy 127.0.0.1:5173
}
```

### Option B: Nginx (with WebSocket upgrade support)

```nginx
server {
    listen 443 ssl http2;
    server_name studio.example.com;

    # ssl_certificate ...
    # ssl_certificate_key ...

    client_max_body_size 100m;

    location / {
        proxy_pass http://127.0.0.1:5173;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

---

## 3. Data Persistence, Backups & Upgrades

DesignPod stores state in two named Docker volumes:
- `designpod_pgdata` — PostgreSQL database (users, bots, projects, workflows, encrypted keys)
- `designpod_data` — Uploaded assets, workspace artifacts, generated files

### Backup Postgres

```bash
docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-odb}" "${POSTGRES_DB:-odb}" > "designpod-backup-$(date +%F).sql"
```

### Backup Workspace Data Volume

```bash
docker run --rm \
  -v designpod_designpod_data:/data:ro \
  -v "$PWD":/backup \
  alpine tar czf "/backup/designpod-data-$(date +%F).tar.gz" -C /data .
```

*(Note: verify your exact volume prefix via `docker volume ls`.)*

### Upgrade to a Newer Version

```bash
git pull
docker compose build
docker compose up -d
```

`migrate` automatically runs pending migrations before `api` and `worker` start.

---

## 4. Security & Enterprise Notes

- Keep `.env` private (`chmod 600 .env`) and never commit it to Git.
- Do not change `POSTGRES_USER`, `POSTGRES_DB`, or `POSTGRES_PASSWORD` after Postgres initializes `designpod_pgdata` unless you also update the existing Postgres role or restore into a fresh volume.
- For additional options (SSO / OIDC, AWS KMS / Infisical secret wrapping, external sandbox providers, air-gapped mirror settings), inspect `.env.example`.
