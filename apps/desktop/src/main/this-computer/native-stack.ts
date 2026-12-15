// This computer without Docker: the API, worker and web run as the person's own processes on
// loopback, the database as the official Postgres image in a VM of its own, and bot computers as
// VMs through the `local-vm` sandbox provider, all through the same computer runtime.
// Drives the same state and events as the Docker controller, so the setup screen is unchanged.
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import type {
  DesktopLocalStackPhase,
  DesktopLocalStackState,
  DesktopUpdateState,
} from "@designpod/contracts";
import { discoverVersionManagerBinDirs } from "@designpod/core/node/cli-path";
import { bestEffort } from "@designpod/logging";
import { t } from "../i18n.js";
import { readPrivateFile, writePrivateFile } from "../setup/setup-store.js";
import type { RunDocker } from "./docker-cli.js";
import type { EmbeddedPostgresBinary } from "./embedded-postgres.js";
import {
  embeddedPostgresArgs,
  embeddedPostgresEnv,
  ensureEmbeddedPgData,
} from "./embedded-postgres.js";
import type { StackAliasDeps } from "./local-stack.js";
import {
  allocateLoopbackPort,
  defaultSleep,
  ensureStackEnv,
  ensureStackToken,
  initialStackState,
  parseStackEnv,
  portFreeOnLoopback,
  readStackEnvTemplate,
  readStackToken,
  STACK_ENV_FILE,
  STACK_HEALTH_TIMEOUT_MS,
  STACK_OUTPUT_LINES,
  STACK_WEB_URL_FILE,
  StackLifecycle,
  startInterrupted,
} from "./local-stack.js";
import type {
  ContainerRuntime,
  Fetch,
  RuntimeDeps,
  ServerBundle,
  ServerManifest,
} from "./mac-runtime.js";
import {
  CONTAINER_RUNTIME_VERSION,
  DownloadError,
  fetchServerBundle,
  installServerBundle,
  isInside,
  pruneRuntimes,
  RuntimeTooOldError,
  resolveContainerRuntime,
} from "./mac-runtime.js";

import type { ServiceSpec, SpawnProcess } from "./native-stack-processes.js";
import { Service, spawnProcess } from "./native-stack-processes.js";

/** Phases between `up-start` and a stop or failure, while the stack runs or restarts. */
const ACTIVE_PHASES = new Set<DesktopLocalStackPhase>(["starting", "waiting-healthy", "ready"]);
export const NATIVE_PORTS_FILE = ".native-ports";
/** The database VM, its network and its volume; computers are `odb-<uuid>` with a bot label. */
export const DATABASE_CONTAINER = "odb-postgres";
/** The image and digest Compose runs, so both stacks run the same database. */
export const POSTGRES_IMAGE =
  "postgres:16@sha256:e17e86066e5ef83e0952a9347f5c792b7ece00972e2aa787a6986f471b3dd3d5";
const POSTGRES_PLATFORM = "linux/arm64";
/** The owner and database. Fixed, so the owner can never be the runtime login whatever the `.env` names. */
const NATIVE_OWNER = "odb";
const NATIVE_DATABASE = "odb";
/** Written once a Docker move has copied everything, so a cut-short move reruns. */
const DOCKER_IMPORTED = ".docker-imported";
/** Stores the SHA-256 fingerprint of applied SQL migrations + DB identity to skip no-op migrate spawns. */
const MIGRATION_STAMP_FILE = ".migrations-applied";
const COMPUTER_IMAGE = "ghcr.io/designpod-ai/computer";
const POSTGRES_LISTENING = "listening on IPv4 address";
const POSTGRES_READY = "database system is ready to accept connections";
const HEALTH_POLL_INTERVAL_MS = 150;
const POSTGRES_READY_TIMEOUT_MS = 120_000;
/** The VM logs ready before its published port reliably carries connections, so the host asks too. */
const DATABASE_ANSWER_ATTEMPTS = 120;
const DATABASE_ANSWER_TIMEOUT_MS = 1_000;
/** Postgres's SSLRequest: a length of 8 and the code 80877103, answered with one byte, S or N. */
const SSL_REQUEST = Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]);
const MIGRATE_TIMEOUT_MS = 10 * 60_000;
const CLI_TIMEOUT_MS = 60_000;
const IMAGE_PULL_TIMEOUT_MS = 60 * 60_000;
const STOP_GRACE_MS = 10_000;

/** Resolves once Postgres itself answers on the loopback port; a forwarder that only accepts is not enough. */
export function postgresAnswers(port: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port, signal });
    const fail = (error: Error) => {
      socket.destroy();
      reject(error);
    };
    socket.setTimeout(DATABASE_ANSWER_TIMEOUT_MS, () => fail(new Error("Postgres did not answer")));
    socket.once("connect", () => socket.write(SSL_REQUEST));
    socket.once("data", (reply) => {
      socket.destroy();
      if (reply[0] === 0x4e || reply[0] === 0x53) resolve();
      else reject(new Error("Postgres sent an unexpected reply"));
    });
    socket.once("error", fail);
    socket.once("close", () => reject(new Error("Postgres closed the connection")));
  });
}

interface NativePorts {
  postgres?: number;
  api?: number;
  /** Which runtime holds the database's volume: our own copy, one the person runs, or embedded native PG. */
  database?: "ours" | "theirs" | "embedded";
}

export interface DockerImportTarget {
  /** The runtime CLI, which runs Postgres's own tools inside the database VM. */
  cli: string;
  container: string;
  env: Record<string, string>;
  user: string;
  database: string;
  dataDir: string;
  signal: AbortSignal;
  onLine: (line: string) => void;
}

export interface NativeStackDeps extends StackAliasDeps {
  stackDir: string;
  resourceDir: string;
  localWebUrl: string;
  imageTag: string;
  serverBundle: ServerBundle;
  /** Bundled relocatable PostgreSQL binary tree; when present, skips container VM and image pulls. */
  embeddedPostgres?: EmbeddedPostgresBinary | null;
  /** Runs the server's JavaScript: Electron's own binary as Node, or Node itself. */
  nodeBinary: string;
  env: NodeJS.ProcessEnv;
  uid: number;
  hostComputer?: { url: string; token: string };
  run: RunDocker;
  fetch: Fetch;
  exists: (file: string) => boolean;
  probe: (url: string, signal: AbortSignal, token: string) => Promise<string | null>;
  randomHex: (bytes: number) => string;
  onState?: (state: DesktopLocalStackState) => void;
  /** Set once the person agreed to move a Docker stack; reruns into a new database until it completes. */
  importFromDocker?: (target: DockerImportTarget) => Promise<void>;
  spawn?: SpawnProcess;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  databaseAnswers?: (port: number, signal: AbortSignal) => Promise<void>;
  portFree?: (port: number) => Promise<boolean>;
  allocatePort?: () => Promise<number>;
  healthTimeoutMs?: number;
  installers?: Partial<{
    server: (
      deps: RuntimeDeps,
      bundle: ServerBundle,
    ) => Promise<{ dir: string; manifest: ServerManifest }>;
    containerRuntime: (
      deps: RuntimeDeps & {
        uid: number;
        exists: (file: string) => boolean;
        appRoot: string;
        logRoot: string;
        keepOurs?: boolean;
      },
    ) => Promise<ContainerRuntime>;
  }>;
}

/** Process environment the services may inherit; everything else comes from the stack's `.env`. */
const INHERITED_ENV = [
  "HOME",
  "USER",
  "LOGNAME",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "NODE_USE_ENV_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
];
/** `.env` lines only Compose reads; the database owner login never reaches the API or worker. */
const COMPOSE_ONLY =
  /^(?:POSTGRES_\w+|DATABASE_MIGRATION_URL|SANDBOX_SUPERVISOR_TOKEN|(?:ODB|DESIGNPOD)_(?:COMPUTER_)?IMAGE(?:_TAG)?|BUSYBOX_IMAGE|DESIGNPOD_WEB_BIND)$/;
/** What Compose hands the web service from `.env`. */
const WEB_ENV = [
  "DESIGNPOD_HOST",
  "DESIGNPOD_ALLOWED_HOSTS",
  "DESIGNPOD_CSP_SCRIPT_SRC",
  "DESIGNPOD_CSP_CONNECT_SRC",
  "DESIGNPOD_THEME",
  "CRISP_WEBSITE_ID",
  "LOG_LEVEL",
  "LOG_FORMAT",
];

/**
 * A saved port is kept while it is free, so the web origin (and its sign-in) survives relaunches.
 * `taken` holds ports already chosen for this start that nothing has bound yet.
 */
export async function choosePort(
  saved: number | undefined,
  portFree: (port: number) => Promise<boolean>,
  allocate: () => Promise<number>,
  taken: number[] = [],
): Promise<number> {
  if (
    saved !== undefined &&
    saved >= 1024 &&
    saved <= 65535 &&
    !taken.includes(saved) &&
    (await portFree(saved))
  )
    return saved;
  let port = await allocate();
  while (taken.includes(port)) port = await allocate();
  return port;
}

class StartFailure extends Error {
  constructor(
    readonly userMessage: string,
    readonly output: string[] = [],
  ) {
    super(userMessage);
  }
}

const downloadFailed = () =>
  t("Downloading DesignPod failed. Check the internet connection, then retry.");
const servicesFailed = () =>
  t("DesignPod services did not start. Check the output below, then retry.");

export class NativeStackController extends StackLifecycle {
  private background: AbortController | null = null;
  private services: Service[] = [];
  private reclaimed = false;
  private quitStop: Promise<void> | "done" | null = null;
  /** The app version a downloaded update installs, whose server bundle is fetched ahead. */
  private nextVersion: string | null = null;
  private prefetch: { done: Promise<void>; abort: AbortController } | null = null;
  private pruning: Promise<void> = Promise.resolve();
  private activeServerBundle: ServerBundle;
  private activeImageTag: string;
  private activeRuntimeCli: string | null = null;
  private activeRuntimeRoot: string[] = [];
  private activeDatabasePort: number | null = null;
  private activeDatabaseUrl: string | null = null;
  private activeMigrationUrl: string | null = null;
  private activeStackToken: string | null = null;
  private activeStackEnv: Map<string, string> | null = null;
  private activeApiPort: number | null = null;
  private activeWebPort: number | null = null;
  private activeDatabaseIdentity: string | null = null;
  private activeServerDir: string | null = null;

  constructor(private readonly deps: NativeStackDeps) {
    super(deps.imageTag, deps.localWebUrl, deps.onState, deps);
    this.activeServerBundle = deps.serverBundle;
    this.activeImageTag = deps.imageTag;
  }

  /** True while any server process of this app is running, so quitting must stop them first. */
  hasProcesses(): boolean {
    return this.services.some((service) => service.alive);
  }

  /** Processes stop with the app, so only ones this session still runs need the off-switch.
   * From `up-start` until a stop or failure, the stack is up or coming back: Postgres may
   * start before the next phase change, and a crashed service waits out its restart delay
   * with no phase change at all. */
  managedStackRunning(): boolean {
    return this.reclaimed || this.hasProcesses() || ACTIVE_PHASES.has(this.current.phase);
  }

  stopBeforeQuit(): Promise<void> | null {
    if (this.quitStop === "done") return null;
    if (this.quitStop !== null) return this.quitStop;
    if (!this.reclaimed && !this.hasProcesses()) return null;
    // Let the app finish quitting after this stop attempt.
    this.quitStop = bestEffort("stop native stack before quitting", this.stop()).then(() => {
      this.quitStop = "done";
    });
    return this.quitStop;
  }

  protected recordAliasOwnership() {
    // A stack from this session is already stopped through its service handles.
    if (this.services.length === 0) this.reclaimed = true;
  }

  /** Only processes this app started count: an orphan from a crashed launch is replaced. */
  async matchesDesiredStack(): Promise<boolean> {
    const live = () =>
      !this.stopInFlight() &&
      this.current.phase === "ready" &&
      this.services.every((service) => service.alive);
    if (!live()) return false;
    const token = await readStackToken(this.deps.stackDir);
    if (token === null) return false;
    try {
      const probed = await this.deps.probe(this.currentWebUrl, AbortSignal.timeout(2_000), token);
      // A stop that began during the probe will end the server it answered from.
      return probed === this.activeImageTag && live();
    } catch {
      return false;
    }
  }

  /**
   * Fetches the server bundle a downloaded app update will run, once this stack is up, so the
   * first start after the update finds it unpacked. A failure leaves that start to download it.
   */
  prefetchServerBundle(version: string) {
    if (version === this.deps.serverBundle.version || version === this.nextVersion) return;
    this.nextVersion = version;
    if (this.current.phase === "ready") this.startPrefetch();
  }

  private startPrefetch() {
    const version = this.nextVersion;
    if (version === null || this.prefetch !== null) return;
    const abort = new AbortController();
    const deps: RuntimeDeps = {
      dir: this.dir("runtime"),
      run: this.deps.run,
      fetch: this.deps.fetch,
      env: this.baseEnv(),
      signal: abort.signal,
      onBytes: () => undefined,
      onLine: () => undefined,
    };
    const install = this.deps.installers?.server ?? installServerBundle;
    const work = this.pruning.then(async () => {
      const bundle = await fetchServerBundle(deps, this.deps.serverBundle, version);
      if (bundle !== null) await install(deps, bundle);
    });
    const done = bestEffort("download the next server bundle", work).then(() => {
      if (this.prefetch?.done !== done) return;
      this.prefetch = null;
      // A newer update, or a restart that cut this one short, fetches again while the stack runs.
      if (abort.signal.aborted || this.nextVersion !== version) {
        if (this.current.phase === "ready") this.startPrefetch();
      }
    });
    this.prefetch = { done, abort };
  }

  /** Stops every process; the database, data and downloads stay for the next start. */
  protected async shutdown() {
    await this.stopServices();
    if (this.reclaimed) {
      await this.stopOrphans(new AbortController().signal);
      this.reclaimed = false;
    }
    this.prefetch?.abort.abort();
    this.setState(initialStackState(this.deps.imageTag));
  }

  protected async attemptFailed(error: unknown, signal: AbortSignal) {
    await this.stopServices();
    if (signal.aborted) {
      this.push({ type: "failed", message: startInterrupted() });
    } else if (error instanceof StartFailure) {
      this.push({ type: "failed", message: error.userMessage, output: error.output });
    } else {
      this.push({
        type: "failed",
        message: servicesFailed(),
        output: [error instanceof Error ? error.message : String(error)],
      });
    }
  }

  private dir(...parts: string[]) {
    return path.join(this.deps.stackDir, ...parts);
  }

  protected async attempt(signal: AbortSignal) {
    this.push({ type: "check-start" });
    await this.stopServices();
    for (const sub of ["runtime", "logs", "run", "data"]) {
      await mkdir(this.dir(sub), { recursive: true, mode: 0o700 });
    }
    this.push({ type: "prepare" });
    const template = await readStackEnvTemplate(this.deps.resourceDir);
    await ensureStackEnv(this.deps.stackDir, template, this.deps.randomHex);
    const stackToken = await ensureStackToken(this.deps.stackDir, this.deps.randomHex);
    const stackEnv = parseStackEnv(await readFile(this.dir(STACK_ENV_FILE), "utf8"));
    await this.stopOrphans(signal);
    this.reclaimed = false;
    await this.rotateLogs();

    this.push({ type: "pull-start" });
    // One failed install cancels the others, so a retry never races them over the same files.
    const installing = new AbortController();
    const runtimeDeps: RuntimeDeps = {
      dir: this.dir("runtime"),
      run: this.deps.run,
      fetch: this.deps.fetch,
      env: this.baseEnv(),
      signal: AbortSignal.any([signal, installing.signal]),
      onBytes: (name, bytes, total) => this.push({ type: "download", name, bytes, total }),
      onLine: (line) => this.push({ type: "output", line }),
    };
    const installers = this.deps.installers ?? {};
    const ports = await this.ports();
    const embeddedPg = this.deps.embeddedPostgres ?? null;
    let server: { dir: string; manifest: ServerManifest };
    let runtime: ContainerRuntime | null = null;
    if (embeddedPg !== null) {
      try {
        server = await (installers.server ?? installServerBundle)(
          runtimeDeps,
          this.activeServerBundle,
        );
      } catch (error) {
        if (signal.aborted) throw error;
        const detail = error instanceof Error ? error.message : String(error);
        if (error instanceof DownloadError) throw new StartFailure(downloadFailed(), [detail]);
        throw new StartFailure(servicesFailed(), [detail]);
      }
    } else {
      const installs = [
        (installers.server ?? installServerBundle)(runtimeDeps, this.activeServerBundle),
        (installers.containerRuntime ?? resolveContainerRuntime)({
          ...runtimeDeps,
          uid: this.deps.uid,
          exists: this.deps.exists,
          appRoot: this.dir("vm"),
          logRoot: this.dir("vm-logs"),
          keepOurs: ports.database === "ours",
        }).then(async (resolved) => {
          await this.pullDatabaseImage(resolved.cli, runtimeDeps.signal);
          return resolved;
        }),
      ] as const;
      try {
        [server, runtime] = await Promise.all(installs);
      } catch (error) {
        installing.abort();
        await Promise.allSettled(installs);
        if (signal.aborted) throw error;
        const detail = error instanceof Error ? error.message : String(error);
        if (error instanceof DownloadError) throw new StartFailure(downloadFailed(), [detail]);
        if (error instanceof RuntimeTooOldError)
          throw new StartFailure(
            t("The computer runtime already running is too old. Update or quit it, then retry."),
            [detail],
          );
        throw new StartFailure(servicesFailed(), [detail]);
      }
    }

    this.push({ type: "up-start" });
    const user = NATIVE_OWNER;
    const database = NATIVE_DATABASE;
    const password = stackEnv.get("POSTGRES_PASSWORD") ?? "";
    const appPassword = stackEnv.get("POSTGRES_APP_PASSWORD") ?? "";
    const imported = this.dir(DOCKER_IMPORTED);
    const moving =
      runtime !== null && this.deps.importFromDocker !== undefined && !this.deps.exists(imported);
    if (moving) {
      // Without the marker, files copied by a move that was cut short are copied again.
      await rm(this.dir("data"), { recursive: true, force: true });
      await mkdir(this.dir("data"), { recursive: true, mode: 0o700 });
    }
    const portFree = this.deps.portFree ?? portFreeOnLoopback;
    const allocate = this.deps.allocatePort ?? allocateLoopbackPort;
    let databasePort: number;
    if (embeddedPg !== null) {
      databasePort = await choosePort(ports.postgres, portFree, allocate);
      ports.postgres = databasePort;
      ports.database = "embedded";
      await writePrivateFile(this.dir(NATIVE_PORTS_FILE), JSON.stringify(ports));
      const pgDataDir = this.dir("pgdata");
      try {
        await ensureEmbeddedPgData({
          binary: embeddedPg,
          pgDataDir,
          runDir: this.dir("run"),
          owner: user,
          database,
          password,
          baseEnv: this.baseEnv(),
          exists: this.deps.exists,
          run: this.deps.run,
          signal,
          onLine: (line) => this.push({ type: "output", line }),
        });
      } catch (error) {
        if (signal.aborted) throw error;
        throw new StartFailure(servicesFailed(), [
          error instanceof Error ? error.message : String(error),
        ]);
      }
      const postgres = this.service({
        name: "postgres",
        command: embeddedPg.postgres,
        args: embeddedPostgresArgs({ pgDataDir, port: databasePort }),
        cwd: this.deps.stackDir,
        env: embeddedPostgresEnv(embeddedPg, this.baseEnv()),
        stopSignal: "SIGINT",
      });
      postgres.start();
      await postgres
        .waitForLine((line) => line.includes(POSTGRES_READY), POSTGRES_READY_TIMEOUT_MS, signal)
        .catch((error: Error) => {
          throw new StartFailure(servicesFailed(), [...postgres.tail, error.message]);
        });
    } else {
      databasePort = await this.ensureDatabase(
        runtime!,
        ports,
        password,
        portFree,
        allocate,
        signal,
      );
      const postgres = this.service({
        name: "postgres",
        command: runtime!.cli,
        args: ["start", "--attach", DATABASE_CONTAINER],
        cwd: this.deps.stackDir,
        env: this.baseEnv(),
        stopSignal: "SIGINT",
      });
      postgres.start();
      // On first start the image initializes the database on a socket-only server, which reports
      // ready too; the real server is the one that then listens on the network.
      let listening = false;
      await postgres
        .waitForLine(
          (line) => {
            listening ||= line.includes(POSTGRES_LISTENING);
            return listening && line.includes(POSTGRES_READY);
          },
          POSTGRES_READY_TIMEOUT_MS,
          signal,
        )
        .catch((error: Error) => {
          throw new StartFailure(servicesFailed(), [...postgres.tail, error.message]);
        });
    }
    await this.waitForDatabasePort(databasePort, signal);

    const at = (login: string, secret: string) =>
      `postgres://${encodeURIComponent(login)}:${encodeURIComponent(secret)}@127.0.0.1:${databasePort}/${encodeURIComponent(database)}`;
    if (moving && runtime !== null && this.deps.importFromDocker) {
      try {
        // A retry restores into an empty database again; the Docker stack is untouched.
        await this.psql(
          runtime.cli,
          "postgres",
          `DROP DATABASE IF EXISTS ${database} WITH (FORCE);\nCREATE DATABASE ${database};\n`,
          signal,
        );
        await this.deps.importFromDocker({
          cli: runtime.cli,
          container: DATABASE_CONTAINER,
          env: this.baseEnv(),
          user,
          database,
          dataDir: this.dir("data"),
          signal,
          onLine: (line) => this.push({ type: "output", line }),
        });
        await writeFile(imported, "", { mode: 0o600 });
      } catch (error) {
        if (signal.aborted) throw error;
        throw new StartFailure(
          t("Could not move your data from Docker. Check the output below, then retry."),
          [error instanceof Error ? error.message : String(error)],
        );
      }
    }

    const databaseUrl = at("odb_app", appPassword);
    const migrationUrl = at(user, password);
    ports.api = await choosePort(ports.api, portFree, allocate, [databasePort]);
    await writePrivateFile(this.dir(NATIVE_PORTS_FILE), JSON.stringify(ports));
    const webPort = Number(new URL(this.currentWebUrl).port);
    const chosenWeb = await choosePort(webPort, portFree, allocate, [databasePort, ports.api]);
    if (chosenWeb !== webPort) this.currentWebUrl = `http://127.0.0.1:${chosenWeb}`;
    await writePrivateFile(this.dir(STACK_WEB_URL_FILE), this.currentWebUrl);

    const runtimeRoot = runtime !== null ? await this.runtimeRoot(runtime.cli) : [];
    this.activeRuntimeCli = runtime?.cli ?? null;
    this.activeRuntimeRoot = runtimeRoot;
    this.activeDatabasePort = databasePort;
    this.activeDatabaseUrl = databaseUrl;
    this.activeMigrationUrl = migrationUrl;
    this.activeStackToken = stackToken;
    this.activeStackEnv = stackEnv;
    this.activeApiPort = ports.api;
    this.activeWebPort = chosenWeb;
    this.activeDatabaseIdentity = await this.computeDatabaseIdentity(embeddedPg !== null);

    await this.runMigrationsAndStartAppServices(server, signal, true, {
      forceMigrate: moving,
    });
  }

  private async computeDatabaseIdentity(isEmbedded: boolean): Promise<string> {
    if (!isEmbedded) return `container:${DATABASE_CONTAINER}`;
    const pgVersionPath = path.join(this.dir("pgdata"), "PG_VERSION");
    const info = await stat(pgVersionPath).catch(() => null);
    if (!info) return "embedded:uninitialized";
    return `embedded:${info.ino}:${Math.trunc(info.birthtimeMs)}:${Math.trunc(info.mtimeMs)}`;
  }

  private async computeMigrationStamp(
    server: { dir: string; manifest: ServerManifest },
    databaseUrl: string,
  ): Promise<string | null> {
    const migrationsDir = path.join(server.dir, "packages", "db", "prisma", "migrations");
    const entries = await readdir(migrationsDir, { withFileTypes: true }).catch(() => null);
    if (!entries) return null;
    const dirs = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    const hash = createHash("sha256");
    hash.update(this.activeDatabaseIdentity ?? "unknown");
    hash.update(`\0v:${server.manifest.version}\0d:${server.manifest.depsHash ?? ""}`);
    // Strip transient port from databaseUrl while keeping login/password/database so a
    // regenerated runtime password always re-runs `provisionRuntimeRole`.
    const normalizedDbUrl = databaseUrl.replace(/@127\.0\.0\.1:\d+\//, "@127.0.0.1/");
    hash.update(`\0u:${normalizedDbUrl}`);
    let count = 0;
    for (const dirName of dirs) {
      const sql = await readFile(path.join(migrationsDir, dirName, "migration.sql"), "utf8").catch(
        () => null,
      );
      if (sql === null) continue;
      hash.update(`\0${dirName}\0${sql}`);
      count++;
    }
    return count > 0 ? hash.digest("hex") : null;
  }

  /**
   * Hot-swaps only the Node services (`api`, `worker`, `web`) + database migrations onto a new
   * compatible `serverDir` while keeping the running embedded Postgres warm and untouched.
   */
  async hotSwapServerBundle(next: { dir: string; version: string }): Promise<void> {
    const manifest = JSON.parse(
      await readFile(path.join(next.dir, "manifest.json"), "utf8"),
    ) as ServerManifest;
    for (const key of ["api", "worker", "web", "migrate"] as const) {
      const rel = manifest.entrypoints?.[key];
      const resolved = typeof rel === "string" ? path.resolve(next.dir, rel) : "";
      if (!resolved.startsWith(`${next.dir}${path.sep}`)) {
        throw new Error(`Invalid hot-swap entrypoint for ${key}`);
      }
    }

    const nextTag = `v${next.version}`;
    this.activeServerBundle = { version: next.version, dir: next.dir };
    this.activeImageTag = nextTag;
    this.current = { ...this.current, imageTag: nextTag };

    const postgresAlive = this.services.some(
      (service) => service.spec.name === "postgres" && service.alive,
    );
    if (
      this.current.phase !== "ready" ||
      !postgresAlive ||
      this.activeDatabasePort === null ||
      this.activeDatabaseUrl === null ||
      this.activeMigrationUrl === null ||
      this.activeStackToken === null ||
      this.activeStackEnv === null ||
      this.activeApiPort === null ||
      this.activeWebPort === null
    ) {
      return;
    }

    const swapController = new AbortController();
    await this.stopAppServicesOnly();
    try {
      await this.runMigrationsAndStartAppServices(
        { dir: next.dir, manifest },
        swapController.signal,
        false,
        { forceMigrate: false },
      );
    } catch (error) {
      await this.stopAppServicesOnly();
      throw error;
    }
  }

  private async runMigrationsAndStartAppServices(
    server: { dir: string; manifest: ServerManifest },
    signal: AbortSignal,
    emitLifecyclePhases: boolean,
    options: { forceMigrate?: boolean } = {},
  ): Promise<void> {
    const databaseUrl = this.activeDatabaseUrl!;
    const migrationUrl = this.activeMigrationUrl!;
    const stackToken = this.activeStackToken!;
    const stackEnv = this.activeStackEnv!;
    const apiPort = this.activeApiPort!;
    const chosenWeb = this.activeWebPort!;
    const runtimeCli = this.activeRuntimeCli;

    const entry = (name: keyof ServerManifest["entrypoints"]) =>
      path.join(server.dir, server.manifest.entrypoints[name]);
    const node = (name: string, args: string[], env: Record<string, string>) =>
      this.service({
        name,
        command: this.deps.nodeBinary,
        args,
        cwd: server.dir,
        env,
        stopSignal: "SIGTERM",
      });

    // When the desktop shell ships `Contents/Resources/web` without duplicating `apps/web/dist`
    // inside `designpod-server`, point the standalone web server at `Resources/web`. Hot-update
    // bundles keep their own `apps/web/dist` symlink so they naturally take precedence.
    // Note: `this.deps.resourceDir` is `Contents/Resources/stack` in packaged builds, so check
    // sibling `../web` next to `server.dir` and `resourceDir` before falling back to `resourceDir/web`.
    const webDistCandidates = [
      path.join(path.dirname(server.dir), "web"),
      path.join(path.dirname(this.deps.resourceDir), "web"),
      path.join(this.deps.resourceDir, "web"),
    ];
    const bundledWebDist = !this.deps.exists(
      path.join(server.dir, "apps", "web", "dist", "index.html"),
    )
      ? webDistCandidates.find((dir) => this.deps.exists(path.join(dir, "index.html")))
      : undefined;
    const web = node("web", [entry("web")], {
      ...this.nodeEnv(),
      ...Object.fromEntries(
        WEB_ENV.flatMap((name) => {
          const value = stackEnv.get(name);
          return value ? [[name, value]] : [];
        }),
      ),
      API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
      SCREEN_PROXY_SECRET: stackEnv.get("SCREEN_PROXY_SECRET") ?? "",
      WEB_HOST: stackEnv.get("WEB_HOST") || "0.0.0.0",
      WEB_PORT: String(chosenWeb),
      DESIGNPOD_ALLOWED_HOSTS: [stackEnv.get("DESIGNPOD_ALLOWED_HOSTS"), ".trycloudflare.com"]
        .filter(Boolean)
        .join(","),
      DESIGNPOD_DESKTOP_STACK_TOKEN: stackToken,
      DESIGNPOD_IMAGE_TAG: this.activeImageTag,
      ...(bundledWebDist ? { DESIGNPOD_WEB_DIST_DIR: bundledWebDist } : {}),
    });

    const migrationStamp = await this.computeMigrationStamp(server, databaseUrl);
    const savedStamp =
      migrationStamp !== null && !options.forceMigrate
        ? (await readPrivateFile(this.dir(MIGRATION_STAMP_FILE), 256))?.trim()
        : null;
    const needsMigrate = migrationStamp === null || options.forceMigrate || savedStamp !== migrationStamp;

    // `web` only serves static assets and proxies `/api`; boot it in parallel with migrations.
    web.start();
    if (needsMigrate) {
      let migrated: { code: number | null };
      try {
        migrated = await this.deps.run(
          this.deps.nodeBinary,
          [entry("migrate")],
          {
            cwd: server.dir,
            env: {
              ...this.nodeEnv(),
              DATABASE_URL: databaseUrl,
              DATABASE_MIGRATION_URL: migrationUrl,
              DESIGNPOD_DB_PACKAGE_DIR: path.join(server.dir, "packages", "db"),
            },
            timeoutMs: MIGRATE_TIMEOUT_MS,
            signal,
            onLine: (line) => this.push({ type: "output", line }),
          },
        );
      } catch (error) {
        await web.stop();
        this.services = this.services.filter((service) => service !== web);
        throw error;
      }
      if (migrated.code !== 0) {
        await web.stop();
        this.services = this.services.filter((service) => service !== web);
        throw new StartFailure(servicesFailed());
      }
      if (migrationStamp !== null) {
        await writePrivateFile(this.dir(MIGRATION_STAMP_FILE), `${migrationStamp}\n`);
      }
    }

    const computerImage = `${stackEnv.get("DESIGNPOD_COMPUTER_IMAGE") || COMPUTER_IMAGE}:${this.activeImageTag}`;
    const appEnv = this.appEnv(stackEnv, {
      DATABASE_URL: databaseUrl,
      ...(runtimeCli !== null
        ? {
            SANDBOX_PROVIDER: "local-vm",
            LOCAL_VM_CLI: runtimeCli,
            LOCAL_VM_COMPUTER_IMAGE: computerImage,
          }
        : {
            SANDBOX_PROVIDER: "none",
          }),
      DESIGNPOD_DESKTOP_STACK_TOKEN: stackToken,
    });
    const api = node("api", [entry("api")], {
      ...appEnv,
      API_HOST: "127.0.0.1",
      API_PORT: String(apiPort),
      AUTH_PASSWORD_ENABLED: stackEnv.get("AUTH_PASSWORD_ENABLED") || "true",
      AUTH_BREACHED_PASSWORD_CHECK_ENABLED:
        stackEnv.get("AUTH_BREACHED_PASSWORD_CHECK_ENABLED") || "false",
    });
    // Busy runs allocate fast; a larger young generation cuts the worker's garbage collection.
    const worker = node("worker", ["--max-semi-space-size=64", entry("worker")], appEnv);
    for (const service of [api, worker]) service.start();

    if (emitLifecyclePhases) this.push({ type: "wait-start" });
    const sleep = this.deps.sleep ?? defaultSleep;
    const deadline = Date.now() + (this.deps.healthTimeoutMs ?? STACK_HEALTH_TIMEOUT_MS);
    const appServices = [api, worker, web];
    const crashed = () => {
      const deadDb = this.services.find(
        (service) => service.spec.name === "postgres" && !service.alive,
      );
      if (deadDb) return deadDb;
      return appServices.find((service) => !service.alive);
    };
    let apiHealthy = false;
    while (!signal.aborted) {
      const down = crashed();
      if (down)
        throw new StartFailure(servicesFailed(), [...down.tail, `${down.spec.name} exited`]);
      apiHealthy ||= await this.deps
        .fetch(`http://127.0.0.1:${apiPort}/health`, { signal })
        .then((response) => response.ok)
        .catch(() => false);
      if (
        apiHealthy &&
        (await this.deps.probe(this.currentWebUrl, signal, stackToken)) === this.activeImageTag
      ) {
        // A service that exits while the probe resolves is not restarted, so fail, not report ready.
        const down = crashed();
        if (down)
          throw new StartFailure(servicesFailed(), [...down.tail, `${down.spec.name} exited`]);
        this.activeServerDir = server.dir;
        if (emitLifecyclePhases) {
          this.push({ type: "ready" });
          // A prefetch in flight keeps its partial files; the next start prunes instead.
          if (this.prefetch === null) {
            this.pruning = pruneRuntimes(this.dir("runtime"), [
              ...(runtimeCli !== null ? [`container-${CONTAINER_RUNTIME_VERSION}`] : []),
              path.basename(path.dirname(server.dir)),
              ...(this.nextVersion === null ? [] : [`server-${this.nextVersion}`]),
              ...this.activeRuntimeRoot,
            ]).catch(() => undefined);
            await this.pruning;
          }
          this.startPrefetch();
          if (runtimeCli !== null) {
            this.pullComputerImage(runtimeCli, computerImage);
          }
        }
        return;
      }
      if (Date.now() >= deadline) break;
      await sleep(HEALTH_POLL_INTERVAL_MS, signal);
    }
    if (signal.aborted) throw new Error("aborted");
    throw new StartFailure(
      t("The stack started but the web app did not answer. Retry, and check the output below."),
      [...api.tail, ...web.tail].slice(-STACK_OUTPUT_LINES),
    );
  }

  private async stopAppServicesOnly() {
    const database = this.services.filter((service) => service.spec.name === "postgres");
    const appServices = this.services.filter((service) => !database.includes(service));
    this.services = database;
    await Promise.all(appServices.map((service) => service.stop()));
  }

  /** Our own runtime copy may be an older pinned version still running; keep its directory. */
  private async runtimeRoot(cli: string): Promise<string[]> {
    const root = path.dirname(path.dirname(cli));
    return (await isInside(this.dir("runtime"), root)) ? [path.basename(root)] : [];
  }

  /**
   * Leaves the database VM created and stopped, publishing the saved port while it is free. A VM
   * left running by a launch that crashed is stopped first, since the runtime only attaches to a
   * VM it starts. A taken port recreates the VM on a new one; the volume, and so the data, stays.
   * Which runtime holds the database is recorded before anything is created in it, so a launch cut
   * short part-way still points later launches at that runtime.
   */
  private async ensureDatabase(
    runtime: ContainerRuntime,
    ports: NativePorts,
    password: string,
    portFree: (port: number) => Promise<boolean>,
    allocate: () => Promise<number>,
    signal: AbortSignal,
  ) {
    const cli = runtime.cli;
    const holder = runtime.ours ? "ours" : "theirs";
    let existing = await this.inspectDatabase(cli, signal);
    if (existing === null && ports.database !== undefined && ports.database !== holder) {
      throw new StartFailure(
        t(
          "Your DesignPod data is in a different computer runtime. Quit the one running, then retry.",
        ),
      );
    }
    if (ports.database === undefined) {
      ports.database = holder;
      await writePrivateFile(this.dir(NATIVE_PORTS_FILE), JSON.stringify(ports));
    }
    if (existing?.running)
      await this.runtimeCommand(cli, ["stop", "--time", "30", DATABASE_CONTAINER], signal);
    const port = await choosePort(existing?.port ?? ports.postgres, portFree, allocate);
    ports.postgres = port;
    if (existing && existing.port !== port) {
      await this.runtimeCommand(cli, ["rm", DATABASE_CONTAINER], signal);
      existing = null;
    }
    if (existing === null) {
      for (const kind of ["network", "volume"]) {
        await this.runtimeCommand(cli, [kind, "create", DATABASE_CONTAINER], signal, {
          exists: true,
        });
      }
      await this.runtimeCommand(
        cli,
        [
          "create",
          "--name",
          DATABASE_CONTAINER,
          "--platform",
          POSTGRES_PLATFORM,
          "--network",
          DATABASE_CONTAINER,
          "--volume",
          `${DATABASE_CONTAINER}:/var/lib/postgresql/data`,
          // The volume's root holds lost+found, which initdb refuses.
          "--env",
          "PGDATA=/var/lib/postgresql/data/pgdata",
          "--env",
          `POSTGRES_USER=${NATIVE_OWNER}`,
          "--env",
          `POSTGRES_DB=${NATIVE_DATABASE}`,
          // Named only, so the value comes from the CLI's environment instead of its arguments.
          "--env",
          "POSTGRES_PASSWORD",
          "--publish",
          `127.0.0.1:${port}:5432`,
          "--memory",
          "1g",
          POSTGRES_IMAGE,
        ],
        signal,
        { env: { POSTGRES_PASSWORD: password } },
      );
    }
    await writePrivateFile(this.dir(NATIVE_PORTS_FILE), JSON.stringify(ports));
    return port;
  }

  private async inspectDatabase(
    cli: string,
    signal: AbortSignal,
  ): Promise<{ running: boolean; port: number | undefined } | null> {
    const result = await this.deps.run(cli, ["inspect", DATABASE_CONTAINER], {
      cwd: this.deps.stackDir,
      env: this.baseEnv(),
      timeoutMs: CLI_TIMEOUT_MS,
      signal,
    });
    if (result.code !== 0) {
      if (/not found/i.test(result.stderr)) return null;
      throw new Error(`container inspect exited with code ${result.code}: ${result.stderr.trim()}`);
    }
    const [record] = JSON.parse(result.stdout || "[]") as {
      configuration?: { publishedPorts?: { containerPort?: number; hostPort?: number }[] };
      status?: { state?: string };
    }[];
    if (!record) return null;
    return {
      running: record.status?.state === "running",
      port: record.configuration?.publishedPorts?.find((entry) => entry.containerPort === 5432)
        ?.hostPort,
    };
  }

  /** Fetches only the image's Apple silicon variant; one already present is not fetched again. */
  private async pullDatabaseImage(cli: string, signal: AbortSignal) {
    const options = { cwd: this.deps.stackDir, env: this.baseEnv(), signal };
    const present = await this.deps.run(cli, ["image", "inspect", POSTGRES_IMAGE], {
      ...options,
      timeoutMs: CLI_TIMEOUT_MS,
    });
    if (present.code === 0) return;
    const pulled = await this.deps.run(
      cli,
      ["image", "pull", "--platform", POSTGRES_PLATFORM, "--progress", "plain", POSTGRES_IMAGE],
      {
        ...options,
        timeoutMs: IMAGE_PULL_TIMEOUT_MS,
        onLine: (line) => this.push({ type: "output", line }),
      },
    );
    if (pulled.code !== 0 && !signal.aborted)
      throw new DownloadError(`Pulling the database image exited with code ${pulled.code}`);
  }

  private async waitForDatabasePort(port: number, signal: AbortSignal) {
    const answers = this.deps.databaseAnswers ?? postgresAnswers;
    const sleep = this.deps.sleep ?? defaultSleep;
    for (let attempt = 1; ; attempt++) {
      try {
        return await answers(port, signal);
      } catch (error) {
        if (signal.aborted) throw error;
        if (attempt === DATABASE_ANSWER_ATTEMPTS)
          throw new StartFailure(servicesFailed(), [
            `Postgres did not answer on 127.0.0.1:${port}: ${error instanceof Error ? error.message : String(error)}`,
          ]);
        await sleep(HEALTH_POLL_INTERVAL_MS, signal);
      }
    }
  }

  private async runtimeCommand(
    cli: string,
    args: string[],
    signal: AbortSignal,
    options: { env?: Record<string, string>; exists?: boolean } = {},
  ) {
    const result = await this.deps.run(cli, args, {
      cwd: this.deps.stackDir,
      env: { ...this.baseEnv(), ...options.env },
      timeoutMs: CLI_TIMEOUT_MS,
      signal,
    });
    if (result.code === 0 || (options.exists && /already exists/i.test(result.stderr))) return;
    throw new StartFailure(servicesFailed(), [
      ...result.stderr.trim().split("\n").slice(-3),
      `container ${args.slice(0, 2).join(" ")} exited with code ${result.code}`,
    ]);
  }

  /** Runs SQL as the owner over the VM's own socket, so no password is needed or passed. */
  private async psql(cli: string, database: string, sql: string, signal: AbortSignal) {
    const result = await this.deps.run(
      cli,
      [
        "exec",
        "--interactive",
        DATABASE_CONTAINER,
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-q",
        "-U",
        NATIVE_OWNER,
        "-d",
        database,
      ],
      {
        cwd: this.deps.stackDir,
        env: this.baseEnv(),
        timeoutMs: CLI_TIMEOUT_MS,
        signal,
        input: sql,
      },
    );
    if (result.code !== 0)
      throw new Error(`psql exited with code ${result.code}: ${result.stderr.trim()}`);
  }

  private async ports(): Promise<NativePorts> {
    const raw = await readPrivateFile(this.dir(NATIVE_PORTS_FILE), 256);
    try {
      const parsed = JSON.parse(raw ?? "{}") as NativePorts;
      return {
        postgres: Number.isInteger(parsed.postgres) ? parsed.postgres : undefined,
        api: Number.isInteger(parsed.api) ? parsed.api : undefined,
        database:
          parsed.database === "ours" ||
          parsed.database === "theirs" ||
          parsed.database === "embedded"
            ? parsed.database
            : undefined,
      };
    } catch {
      return {};
    }
  }

  private service(spec: ServiceSpec): Service {
    const service = new Service(spec, {
      spawn: this.deps.spawn ?? spawnProcess,
      logDir: this.dir("logs"),
      runDir: this.dir("run"),
      // Before the stack is ready a crash fails the start instead.
      onCrash: () => this.current.phase === "ready",
    });
    this.services.push(service);
    return service;
  }

  private async stopServices() {
    this.background?.abort();
    this.background = null;
    const services = this.services;
    this.services = [];
    const database = services.filter((service) => service.spec.name === "postgres");
    await Promise.all(
      services.filter((service) => !database.includes(service)).map((service) => service.stop()),
    );
    await Promise.all(database.map((service) => service.stop(30_000)));
  }

  /** A launch that crashed can leave its processes running; stop any whose command is ours. */
  private async stopOrphans(signal: AbortSignal) {
    const files = await readdir(this.dir("run")).catch(() => [] as string[]);
    // As in a normal stop, the database goes last: a worker that loses it first stops slowly.
    files.sort((a, b) => Number(a === "postgres.pid") - Number(b === "postgres.pid"));
    for (const file of files) {
      if (!file.endsWith(".pid")) continue;
      const pidFile = this.dir("run", file);
      const pid = Number.parseInt((await readPrivateFile(pidFile, 32)) ?? "", 10);
      if (Number.isInteger(pid) && pid > 1) {
        const command = await this.deps.run(
          "/bin/ps",
          ["-ww", "-o", "command=", "-p", String(pid)],
          {
            cwd: this.deps.stackDir,
            env: this.baseEnv(),
            timeoutMs: 5_000,
            signal,
          },
        );
        if (command.code === 0 && command.stdout.includes(this.deps.stackDir + path.sep)) {
          const stopSignal = file === "postgres.pid" ? "SIGINT" : "SIGTERM";
          await this.killAndWait(pid, stopSignal, signal);
        }
      }
      await rm(pidFile, { force: true });
    }
  }

  private async killAndWait(pid: number, stopSignal: NodeJS.Signals, signal: AbortSignal) {
    const alive = () => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    const sleep = this.deps.sleep ?? defaultSleep;
    try {
      process.kill(pid, stopSignal);
    } catch {
      return;
    }
    for (let waited = 0; alive() && waited < STOP_GRACE_MS && !signal.aborted; waited += 250) {
      await sleep(250, signal);
    }
    if (alive()) process.kill(pid, "SIGKILL");
  }

  private async rotateLogs() {
    for (const name of ["postgres", "api", "worker", "web"]) {
      await rename(this.dir("logs", `${name}.log`), this.dir("logs", `${name}.previous.log`)).catch(
        () => undefined,
      );
    }
  }

  /** Background download so the first computer starts quickly; the stack does not wait for it. */
  private pullComputerImage(cli: string, image: string) {
    const controller = new AbortController();
    this.background = controller;
    void this.deps
      .run(cli, ["image", "pull", "--progress", "plain", image], {
        cwd: this.deps.stackDir,
        env: this.baseEnv(),
        timeoutMs: IMAGE_PULL_TIMEOUT_MS,
        signal: controller.signal,
      })
      .catch(() => undefined);
  }

  private baseEnv(): Record<string, string> {
    // A GUI launch may omit the directories where the user installs CLIs.
    const home = this.deps.env.HOME || homedir();
    const directories = [
      ...(this.deps.env.PATH ?? "").split(":"),
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
      path.posix.join(home, ".local", "bin"),
      ...discoverVersionManagerBinDirs(home),
      "/opt/homebrew/bin",
      "/usr/local/bin",
    ];
    const env: Record<string, string> = {
      PATH: [...new Set(directories.filter(Boolean))].join(":"),
    };
    for (const name of INHERITED_ENV) {
      const value = this.deps.env[name];
      if (value) env[name] = value;
    }
    const seen = new Set<string>();
    const noProxyEntries: string[] = [];
    for (const raw of [env.NO_PROXY, env.no_proxy]) {
      if (!raw) continue;
      for (const part of raw.split(",")) {
        const trimmed = part.trim();
        // Drop IPv6 CIDR bypass entries (e.g. `fe80::/10`, `fc00::/7`) injected by macOS VPN/proxy tools.
        if (!trimmed || (trimmed.includes(":") && trimmed.includes("/"))) continue;
        const key = trimmed.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        noProxyEntries.push(trimmed);
      }
    }
    for (const host of ["127.0.0.1", "localhost", "::1"]) {
      if (!seen.has(host)) {
        seen.add(host);
        noProxyEntries.push(host);
      }
    }
    const mergedNoProxy = noProxyEntries.join(",");
    env.NO_PROXY = mergedNoProxy;
    env.no_proxy = mergedNoProxy;
    return env;
  }

  /** Electron's binary runs as Node, and the server reads no `.env` of its own. */
  private nodeEnv(): Record<string, string> {
    const base = this.baseEnv();
    const hasHttpProxy = Boolean(
      base.HTTP_PROXY || base.HTTPS_PROXY || base.http_proxy || base.https_proxy,
    );
    return {
      ...base,
      ...(hasHttpProxy && this.deps.env.NODE_USE_ENV_PROXY === undefined
        ? { NODE_USE_ENV_PROXY: "1" }
        : {}),
      ELECTRON_RUN_AS_NODE: "1",
      DESIGNPOD_ENV_FILE: "none",
      NODE_ENV: "production",
      NODE_COMPILE_CACHE: this.deps.env.NODE_COMPILE_CACHE ?? this.dir("cache", "v8-compile"),
    };
  }

  /** The API and worker: the person's `.env` (as Compose passes it), then what this stack fixes. */
  private appEnv(
    stackEnv: Map<string, string>,
    fixed: Record<string, string>,
  ): Record<string, string> {
    const fromFile = Object.fromEntries(
      [...stackEnv].filter(([name, value]) => value !== "" && !COMPOSE_ONLY.test(name)),
    );
    const configuredPath = stackEnv.get("PATH");
    return {
      ...fromFile,
      ...this.nodeEnv(),
      ...(configuredPath === undefined ? {} : { PATH: configuredPath }),
      DATA_DIR: this.dir("data"),
      WAKEUP_DRIVER: "graphile",
      AGENT_RUNTIME: "pi",
      SANDBOX_PROVIDER: "local-vm",
      SANDBOX_HOST_URL: this.deps.hostComputer?.url ?? "",
      SANDBOX_HOST_TOKEN: this.deps.hostComputer?.token ?? "",
      // As on Docker: content stays on this computer, under its own disk encryption.
      CONTENT_ENCRYPTION: "off",
      // Only this computer can reach the stack, so its own model and tool servers are fair game.
      MCP_ALLOW_PRIVATE_ENDPOINT: "true",
      BETTER_AUTH_URL: this.currentWebUrl,
      WEB_ORIGIN: this.currentWebUrl,
      API_URL: this.currentWebUrl,
      ...fixed,
    };
  }
}

/** Once an app update is downloaded, a native stack fetches the server bundle it will run. */
export function prefetchForUpdate(stack: unknown, update: DesktopUpdateState) {
  if (update.phase !== "ready" || update.availableVersion === null) return;
  if (stack instanceof NativeStackController) stack.prefetchServerBundle(update.availableVersion);
}
