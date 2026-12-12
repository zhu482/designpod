// Container-free embedded PostgreSQL 16 runner for desktop local stacks.
// Uses relocatable PostgreSQL binaries bundled directly inside the desktop app resources
// (zero container VM, zero Docker, zero post-install image downloads).
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RunDocker } from "./docker-cli.js";

export interface EmbeddedPostgresBinary {
  readonly rootDir: string;
  readonly initdb: string;
  readonly postgres: string;
  readonly libDir: string;
}

const INITDB_TIMEOUT_MS = 120_000;
const SINGLE_USER_TIMEOUT_MS = 30_000;

/**
 * Resolves a bundled relocatable PostgreSQL binary tree from (in order):
 * 1. Explicit override directory (e.g. `DESIGNPOD_POSTGRES_DIR`)
 * 2. Packaged app resources (`<resourcesPath>/postgres`)
 * 3. Local development build staging (`<appPath>/build/postgres`)
 */
export function resolveEmbeddedPostgres(input: {
  resourcesPath: string;
  appPath?: string;
  override?: string;
  exists: (file: string) => boolean;
}): EmbeddedPostgresBinary | null {
  const candidates = [
    input.override?.trim() ? path.resolve(input.override.trim()) : null,
    path.join(input.resourcesPath, "postgres"),
    input.appPath ? path.join(input.appPath, "build", "postgres") : null,
  ].filter((dir): dir is string => Boolean(dir));

  for (const rootDir of candidates) {
    const initdb = path.join(rootDir, "bin", "initdb");
    const postgres = path.join(rootDir, "bin", "postgres");
    if (input.exists(initdb) && input.exists(postgres)) {
      return {
        rootDir,
        initdb,
        postgres,
        libDir: path.join(rootDir, "lib"),
      };
    }
  }
  return null;
}

/** Builds a clean process environment for bundled PostgreSQL executables. */
export function embeddedPostgresEnv(
  binary: EmbeddedPostgresBinary,
  baseEnv: Record<string, string>,
  extra: Record<string, string> = {},
): Record<string, string> {
  const env: Record<string, string> = {
    ...baseEnv,
    LC_ALL: "C",
    LANG: "C",
    ...extra,
  };
  if (binary.libDir) {
    const existingDyld = baseEnv.DYLD_LIBRARY_PATH;
    env.DYLD_LIBRARY_PATH = existingDyld ? `${binary.libDir}:${existingDyld}` : binary.libDir;
  }
  return env;
}

/**
 * Removes a stale `postmaster.pid` left behind by an unclean crash if its PID is no longer alive.
 * Leaves the file untouched if a live process still owns it.
 */
export async function cleanStalePostmasterPid(pgDataDir: string): Promise<void> {
  const pidFile = path.join(pgDataDir, "postmaster.pid");
  const raw = await readFile(pidFile, "utf8").catch(() => null);
  if (raw === null) return;
  const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() ?? "";
  const pid = Number.parseInt(firstLine, 10);
  if (!Number.isInteger(pid) || pid <= 1) {
    await rm(pidFile, { force: true });
    return;
  }
  try {
    process.kill(pid, 0);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ESRCH") {
      await rm(pidFile, { force: true });
    }
  }
}

/**
 * Initializes the local PGDATA cluster and application database on first run.
 * Safe to call on every launch: returns immediately once `PG_VERSION` is present.
 */
export async function ensureEmbeddedPgData(input: {
  binary: EmbeddedPostgresBinary;
  pgDataDir: string;
  runDir: string;
  owner: string;
  database: string;
  password: string;
  baseEnv: Record<string, string>;
  exists: (file: string) => boolean;
  run: RunDocker;
  signal: AbortSignal;
  onLine?: (line: string) => void;
}): Promise<void> {
  if (input.exists(path.join(input.pgDataDir, "PG_VERSION"))) {
    await cleanStalePostmasterPid(input.pgDataDir);
    return;
  }

  // Clear any partial directory from an interrupted previous initdb.
  await rm(input.pgDataDir, { recursive: true, force: true });
  await mkdir(input.pgDataDir, { recursive: true, mode: 0o700 });
  await mkdir(input.runDir, { recursive: true, mode: 0o700 });

  const env = embeddedPostgresEnv(input.binary, input.baseEnv);
  const pwFile = path.join(input.runDir, `pg-init-${randomUUID()}.pw`);
  await writeFile(pwFile, `${input.password}\n`, { mode: 0o600 });
  try {
    const init = await input.run(
      input.binary.initdb,
      [
        "-D",
        input.pgDataDir,
        "-U",
        input.owner,
        "--auth=scram-sha-256",
        `--pwfile=${pwFile}`,
        "--encoding=UTF8",
        "--no-locale",
      ],
      {
        cwd: input.runDir,
        env,
        timeoutMs: INITDB_TIMEOUT_MS,
        signal: input.signal,
        onLine: input.onLine,
      },
    );
    if (init.code !== 0) {
      throw new Error(
        `Embedded Postgres initdb exited with code ${init.code}: ${init.stderr.trim() || init.stdout.trim()}`,
      );
    }

    // Create the application database in single-user mode before multi-user startup so no `psql`
    // binary or TCP handshake is required during first-run cluster provisioning.
    const quotedDb = `"${input.database.replace(/"/g, '""')}"`;
    const quotedOwner = `"${input.owner.replace(/"/g, '""')}"`;
    const bootstrap = await input.run(
      input.binary.postgres,
      ["--single", "-D", input.pgDataDir, "-j", "postgres"],
      {
        cwd: input.runDir,
        env,
        timeoutMs: SINGLE_USER_TIMEOUT_MS,
        signal: input.signal,
        input: `CREATE DATABASE ${quotedDb} OWNER ${quotedOwner};\n`,
        onLine: input.onLine,
      },
    );
    if (bootstrap.code !== 0) {
      throw new Error(
        `Embedded Postgres database creation exited with code ${bootstrap.code}: ${bootstrap.stderr.trim() || bootstrap.stdout.trim()}`,
      );
    }
  } catch (error) {
    // Never leave a half-provisioned PGDATA directory with PG_VERSION but missing app database.
    await rm(input.pgDataDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  } finally {
    await rm(pwFile, { force: true }).catch(() => undefined);
  }
}

/**
 * Command-line arguments for launching embedded `postgres` directly on loopback TCP.
 * Disables Unix-domain sockets (`-k ""`) to avoid macOS 104-byte socket path length errors
 * and collisions with system Postgres instances.
 */
export function embeddedPostgresArgs(input: { pgDataDir: string; port: number }): string[] {
  return [
    "-D",
    input.pgDataDir,
    "-p",
    String(input.port),
    "-h",
    "127.0.0.1",
    "-k",
    "",
    "-c",
    "listen_addresses=127.0.0.1",
    "-c",
    "max_connections=100",
    "-c",
    "shared_buffers=128MB",
  ];
}
