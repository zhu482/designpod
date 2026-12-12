#!/usr/bin/env node
// Generate a ready-to-run .env from .env.quickstart.example with fresh cryptographic secrets.
// Usage: node scripts/init-env.mjs [--out .env] [--force]
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");
const templatePath = path.join(repo, ".env.quickstart.example");

const args = process.argv.slice(2);
const force = args.includes("--force");
let outArg = ".env";
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--out" && args[i + 1]) {
    outArg = args[i + 1];
    i += 1;
  } else if (args[i].startsWith("--out=")) {
    outArg = args[i].slice("--out=".length);
  }
}

const targetPath = path.isAbsolute(outArg) ? outArg : path.resolve(repo, outArg);
if (fs.existsSync(targetPath) && !force) {
  process.stderr.write(
    `${targetPath} already exists. Pass --force to overwrite, or --out <path> to write elsewhere.\n`,
  );
  process.exit(1);
}

const SECRET_BYTES = {
  POSTGRES_PASSWORD: 16,
  POSTGRES_APP_PASSWORD: 16,
  BETTER_AUTH_SECRET: 32,
  ENCRYPTION_KEY: 32,
  SCREEN_PROXY_SECRET: 32,
};

const template = fs.readFileSync(templatePath, "utf8");
const generated = template
  .split("\n")
  .map((line) => {
    const match = /^([A-Z0-9_]+)=$/.exec(line);
    if (!match) return line;
    const key = match[1];
    const bytes = SECRET_BYTES[key];
    if (!bytes) return line;
    return `${key}=${randomBytes(bytes).toString("hex")}`;
  })
  .join("\n");

fs.mkdirSync(path.dirname(targetPath), { recursive: true });
fs.writeFileSync(targetPath, generated, { encoding: "utf8", mode: 0o600 });
fs.chmodSync(targetPath, 0o600);

process.stdout.write(`Wrote ${targetPath} with generated secrets (mode 600).\n`);
process.stdout.write("Next steps:\n");
process.stdout.write("  1. docker compose up -d --build\n");
process.stdout.write("  2. Open http://localhost:5173\n");
