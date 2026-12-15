import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunDocker } from "./docker-cli.js";
import type { EmbeddedPostgresBinary } from "./embedded-postgres.js";
import {
  cleanStalePostmasterPid,
  embeddedPostgresArgs,
  ensureEmbeddedPgData,
  resolveEmbeddedPostgres,
} from "./embedded-postgres.js";
import { STACK_ENV_TEMPLATE } from "./local-stack.js";
import { readServerBundle, SERVER_BUNDLE_FILE } from "./mac-runtime.js";
import { NATIVE_PORTS_FILE, NativeStackController } from "./native-stack.js";
import type { SpawnProcess } from "./native-stack-processes.js";

const TEMPLATE = `POSTGRES_USER=odb
POSTGRES_PASSWORD=
POSTGRES_DB=odb
POSTGRES_APP_PASSWORD=
BETTER_AUTH_SECRET=
ENCRYPTION_KEY=
SCREEN_PROXY_SECRET=
SANDBOX_SUPERVISOR_TOKEN=
SANDBOX_PROVIDER=docker
`;

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: string | null = null;
  readonly signals: string[] = [];
  constructor(
    readonly pid: number,
    readonly command: string,
    readonly args: string[],
    readonly env: Record<string, string>,
  ) {
    super();
  }
  kill(signal = "SIGTERM") {
    this.signals.push(signal);
    if (this.exitCode === null) {
      this.exitCode = 0;
      queueMicrotask(() => this.emit("exit", 0, null));
    }
    return true;
  }
}

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "loom-embedded-pg-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function makeFakePgTree(dir: string): Promise<EmbeddedPostgresBinary> {
  await mkdir(path.join(dir, "bin"), { recursive: true });
  await mkdir(path.join(dir, "lib"), { recursive: true });
  await writeFile(path.join(dir, "bin", "initdb"), "");
  await writeFile(path.join(dir, "bin", "postgres"), "");
  return {
    rootDir: dir,
    initdb: path.join(dir, "bin", "initdb"),
    postgres: path.join(dir, "bin", "postgres"),
    libDir: path.join(dir, "lib"),
  };
}

describe("resolveEmbeddedPostgres", () => {
  it("resolves override, packaged resources, and dev build staging in priority order", async () => {
    const resources = path.join(root, "resources");
    const appPath = path.join(root, "app");
    const override = path.join(root, "override");

    expect(
      resolveEmbeddedPostgres({ resourcesPath: resources, appPath, exists: existsSync }),
    ).toBeNull();

    await makeFakePgTree(path.join(appPath, "build", "postgres"));
    expect(
      resolveEmbeddedPostgres({ resourcesPath: resources, appPath, exists: existsSync })?.rootDir,
    ).toBe(path.join(appPath, "build", "postgres"));

    await makeFakePgTree(path.join(resources, "postgres"));
    expect(
      resolveEmbeddedPostgres({ resourcesPath: resources, appPath, exists: existsSync })?.rootDir,
    ).toBe(path.join(resources, "postgres"));

    await makeFakePgTree(override);
    expect(
      resolveEmbeddedPostgres({ resourcesPath: resources, appPath, override, exists: existsSync })
        ?.rootDir,
    ).toBe(override);
  });
});

describe("ensureEmbeddedPgData", () => {
  it("runs initdb and single-user CREATE DATABASE once, then skips on subsequent boots", async () => {
    const binary = await makeFakePgTree(path.join(root, "pg"));
    const pgDataDir = path.join(root, "pgdata");
    const runDir = path.join(root, "run");
    const calls: { file: string; args: string[]; input?: string }[] = [];

    const run: RunDocker = async (file, args, options) => {
      calls.push({ file, args, input: options?.input });
      if (file === binary.initdb) {
        const pwArg = args.find((a) => a.startsWith("--pwfile="));
        expect(pwArg).toBeDefined();
        const pwPath = pwArg!.slice("--pwfile=".length);
        expect((await readFile(pwPath, "utf8")).trim()).toBe("secret-pass");
        await writeFile(path.join(pgDataDir, "PG_VERSION"), "16\n");
      }
      return { code: 0, stdout: "", stderr: "" };
    };

    await ensureEmbeddedPgData({
      binary,
      pgDataDir,
      runDir,
      owner: "odb",
      database: "odb",
      password: "secret-pass",
      baseEnv: {},
      exists: existsSync,
      run,
      signal: new AbortController().signal,
    });

    expect(calls).toHaveLength(2);
    expect(calls[0]?.file).toBe(binary.initdb);
    expect(calls[1]?.file).toBe(binary.postgres);
    expect(calls[1]?.args).toContain("--single");
    expect(calls[1]?.input).toContain('CREATE DATABASE "odb" OWNER "odb";');

    // Second launch skips initdb completely when PG_VERSION already exists.
    calls.length = 0;
    await ensureEmbeddedPgData({
      binary,
      pgDataDir,
      runDir,
      owner: "odb",
      database: "odb",
      password: "secret-pass",
      baseEnv: {},
      exists: existsSync,
      run,
      signal: new AbortController().signal,
    });
    expect(calls).toHaveLength(0);
  });

  it("removes stale postmaster.pid left by a dead PID", async () => {
    const pgDataDir = path.join(root, "pgdata-stale");
    await mkdir(pgDataDir, { recursive: true });
    const pidFile = path.join(pgDataDir, "postmaster.pid");
    // PID 99999999 is not a running process.
    await writeFile(pidFile, "99999999\n/tmp/pgdata\n");
    await cleanStalePostmasterPid(pgDataDir);
    expect(existsSync(pidFile)).toBe(false);
  });
});

describe("readServerBundle with bundledFile", () => {
  it("resolves a locally bundled archive inside resources without requiring a remote URL", async () => {
    const resources = path.join(root, "resources");
    const archiveRel = "server-bundle/designpod-server-darwin-arm64-0.16.0.tar.xz";
    await mkdir(path.join(resources, "server-bundle"), { recursive: true });
    await writeFile(path.join(resources, archiveRel), "fake-archive");
    await writeFile(
      path.join(resources, SERVER_BUNDLE_FILE),
      JSON.stringify({ version: "0.16.0", bundledFile: archiveRel }),
    );

    const bundle = await readServerBundle({ resourcesPath: resources, packaged: true });
    expect(bundle).toEqual({
      version: "0.16.0",
      file: path.join(resources, archiveRel),
    });
  });
});

describe("NativeStackController with embedded Postgres (container-free)", () => {
  it("starts directly without calling containerRuntime or pulling any images", async () => {
    const stackDir = path.join(root, "stack");
    const resourceDir = path.join(root, "resources");
    await mkdir(resourceDir, { recursive: true });
    await writeFile(path.join(resourceDir, STACK_ENV_TEMPLATE), TEMPLATE);
    const binary = await makeFakePgTree(path.join(root, "bundled-pg"));

    const containerInstaller = vi.fn();
    const spawned: FakeChild[] = [];
    const runCalls: { file: string; args: string[] }[] = [];
    let nextPid = 5000;

    const run: RunDocker = async (file, args) => {
      runCalls.push({ file, args });
      if (file === binary.initdb) {
        const dIndex = args.indexOf("-D");
        if (dIndex >= 0 && args[dIndex + 1]) {
          await writeFile(path.join(args[dIndex + 1]!, "PG_VERSION"), "16\n");
        }
      }
      return { code: 0, stdout: "", stderr: "" };
    };

    const spawn: SpawnProcess = (command, args, options) => {
      const child = new FakeChild(nextPid++, command, args, options.env);
      spawned.push(child);
      if (command === binary.postgres) {
        queueMicrotask(() => {
          child.stderr.write("LOG:  database system is ready to accept connections\n");
        });
      }
      return child as unknown as ChildProcess;
    };

    const ports = [41100, 41101, 41102];
    const controller = new NativeStackController({
      stackDir,
      resourceDir,
      localWebUrl: "http://127.0.0.1:45173",
      imageTag: "v0.16.0",
      serverBundle: { version: "0.16.0", file: "/bundled/server.tar.xz" },
      embeddedPostgres: binary,
      nodeBinary: "/usr/local/bin/node",
      env: {},
      uid: 501,
      run,
      exists: existsSync,
      fetch: async () => new Response("ok", { status: 200 }),
      probe: async () => "v0.16.0",
      verifyAlias: async () => true,
      randomHex: (n) => "ab".repeat(n),
      spawn,
      sleep: async () => undefined,
      databaseAnswers: async () => undefined,
      portFree: async () => true,
      allocatePort: async () => ports.shift() ?? 41199,
      installers: {
        server: async () => ({
          dir: path.join(stackDir, "runtime", "server-0.16.0", "designpod-server"),
          manifest: {
            version: "0.16.0",
            entrypoints: {
              api: "apps/api/dist/index.js",
              worker: "apps/worker/dist/index.js",
              web: "apps/web/dist-server/index.js",
              migrate: "apps/api/dist/cli/migrate-database.js",
            },
          },
        }),
        containerRuntime: containerInstaller,
      },
    });

    const finalState = await controller.start();
    expect(finalState.phase).toBe("ready");
    expect(containerInstaller).not.toHaveBeenCalled();

    // Embedded Postgres was initialized and spawned directly (no container CLI).
    expect(runCalls.some((c) => c.file === binary.initdb)).toBe(true);
    const pgProc = spawned.find((p) => p.command === binary.postgres);
    expect(pgProc).toBeDefined();
    expect(pgProc?.args).toEqual(
      embeddedPostgresArgs({ pgDataDir: path.join(stackDir, "pgdata"), port: 41100 }),
    );

    // API/Worker receive SANDBOX_PROVIDER=none and never reference LOCAL_VM_CLI.
    const apiProc = spawned.find((p) => p.args.some((a) => a.includes("apps/api/dist/index.js")));
    expect(apiProc?.env.SANDBOX_PROVIDER).toBe("none");
    expect(apiProc?.env.LOCAL_VM_CLI).toBeUndefined();

    // Ports record reflects embedded database mode.
    const savedPorts = JSON.parse(await readFile(path.join(stackDir, NATIVE_PORTS_FILE), "utf8"));
    expect(savedPorts.database).toBe("embedded");
    expect(savedPorts.postgres).toBe(41100);

    await controller.stop();
    expect(pgProc?.signals).toContain("SIGINT");
  });

  it("hot-swaps server bundle without stopping embedded Postgres and passes the new version tag", async () => {
    const stackDir = path.join(root, "stack");
    const resourceDir = path.join(root, "resources");
    await mkdir(resourceDir, { recursive: true });
    await writeFile(path.join(resourceDir, STACK_ENV_TEMPLATE), TEMPLATE);
    const binary = await makeFakePgTree(path.join(root, "bundled-pg"));

    const hotDir = path.join(root, "hot-updates", "0.16.2");
    await mkdir(hotDir, { recursive: true });
    await writeFile(
      path.join(hotDir, "manifest.json"),
      JSON.stringify({
        version: "0.16.2",
        entrypoints: {
          api: "apps/api/dist/index.js",
          worker: "apps/worker/dist/index.js",
          web: "apps/web/dist-server/index.js",
          migrate: "apps/api/dist/cli/migrate-database.js",
        },
      }),
    );

    const spawned: FakeChild[] = [];
    const runCalls: { file: string; args: string[] }[] = [];
    let nextPid = 6000;
    let currentTag = "v0.16.0";

    const run: RunDocker = async (file, args) => {
      runCalls.push({ file, args });
      if (file === binary.initdb) {
        const dIndex = args.indexOf("-D");
        if (dIndex >= 0 && args[dIndex + 1]) {
          await writeFile(path.join(args[dIndex + 1]!, "PG_VERSION"), "16\n");
        }
      }
      return { code: 0, stdout: "", stderr: "" };
    };

    const spawn: SpawnProcess = (command, args, options) => {
      const child = new FakeChild(nextPid++, command, args, options.env);
      spawned.push(child);
      if (command === binary.postgres) {
        queueMicrotask(() => {
          child.stderr.write("LOG:  database system is ready to accept connections\n");
        });
      }
      return child as unknown as ChildProcess;
    };

    const ports = [42100, 42101, 42102];
    const controller = new NativeStackController({
      stackDir,
      resourceDir,
      localWebUrl: "http://127.0.0.1:45174",
      imageTag: "v0.16.0",
      serverBundle: { version: "0.16.0", file: "/bundled/server.tar.xz" },
      embeddedPostgres: binary,
      nodeBinary: "/usr/local/bin/node",
      env: {},
      uid: 501,
      run,
      exists: existsSync,
      fetch: async () => new Response("ok", { status: 200 }),
      probe: async () => currentTag,
      verifyAlias: async () => true,
      randomHex: (n) => "ab".repeat(n),
      spawn,
      sleep: async () => undefined,
      databaseAnswers: async () => undefined,
      portFree: async () => true,
      allocatePort: async () => ports.shift() ?? 42199,
      installers: {
        server: async () => ({
          dir: path.join(stackDir, "runtime", "server-0.16.0", "designpod-server"),
          manifest: {
            version: "0.16.0",
            entrypoints: {
              api: "apps/api/dist/index.js",
              worker: "apps/worker/dist/index.js",
              web: "apps/web/dist-server/index.js",
              migrate: "apps/api/dist/cli/migrate-database.js",
            },
          },
        }),
        containerRuntime: vi.fn(),
      },
    });

    await controller.start();
    const pgProcs = spawned.filter((p) => p.command === binary.postgres);
    expect(pgProcs).toHaveLength(1);
    const pgPid = pgProcs[0]!;

    currentTag = "v0.16.2";
    await controller.hotSwapServerBundle({ dir: hotDir, version: "0.16.2" });

    // Postgres stayed running untouched (no SIGINT, no second postgres process).
    expect(pgPid.signals).toEqual([]);
    expect(spawned.filter((p) => p.command === binary.postgres)).toHaveLength(1);

    // Migration + new api/worker/web processes were spawned from `hotDir` with `v0.16.2`.
    const migrateCall = runCalls.find((c) => c.args.some((a) => a.startsWith(hotDir)));
    expect(migrateCall).toBeDefined();
    const newWeb = spawned
      .filter((p) => p.args.some((a) => a.startsWith(path.join(hotDir, "apps/web"))))
      .pop();
    expect(newWeb?.env.DESIGNPOD_IMAGE_TAG).toBe("v0.16.2");

    await controller.stop();
  });
});
