import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const repo = path.resolve(import.meta.dirname, "../..");

test("root Docker self-hosting kit has all required files and service definitions", () => {
  for (const rel of [
    "Dockerfile",
    ".dockerignore",
    "docker-compose.yml",
    ".env.quickstart.example",
    "scripts/init-env.mjs",
    "scripts/build-web-server.mjs",
  ]) {
    assert.equal(existsSync(path.join(repo, rel)), true, `Missing required file: ${rel}`);
  }

  const compose = readFileSync(path.join(repo, "docker-compose.yml"), "utf8");
  for (const service of ["postgres:", "migrate:", "api:", "worker:", "web:"]) {
    assert.ok(compose.includes(service), `docker-compose.yml missing service ${service}`);
  }
  for (const entry of [
    "apps/api/dist/cli/migrate-database.js",
    "apps/api/dist/index.js",
    "apps/worker/dist/index.js",
    "apps/web/dist-server/index.js",
  ]) {
    assert.ok(compose.includes(entry), `docker-compose.yml missing entrypoint ${entry}`);
  }

  const envExample = readFileSync(path.join(repo, ".env.quickstart.example"), "utf8");
  for (const secretKey of [
    "POSTGRES_PASSWORD",
    "POSTGRES_APP_PASSWORD",
    "BETTER_AUTH_SECRET",
    "ENCRYPTION_KEY",
    "SCREEN_PROXY_SECRET",
  ]) {
    assert.match(
      envExample,
      new RegExp(`^${secretKey}=$`, "m"),
      `.env.quickstart.example must keep ${secretKey} blank`,
    );
  }
});
