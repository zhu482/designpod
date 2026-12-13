import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import type { WriteStream } from "node:fs";
import { createWriteStream, openSync, renameSync, statSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { bestEffort } from "@designpod/logging";

const STOP_GRACE_MS = 10_000;
const STABLE_RUN_MS = 60_000;
const LOG_TAIL_LINES = 12;
const DEFAULT_MAX_LOG_BYTES = 20 * 1024 * 1024;

/** Doubles from one second up to thirty, so a crash loop never spins. */
export function restartDelay(attempt: number): number {
  return Math.min(1_000 * 2 ** attempt, 30_000);
}

export type SpawnProcess = (
  command: string,
  args: string[],
  options: { cwd: string; env: Record<string, string> },
) => ChildProcess;

export const spawnProcess: SpawnProcess = (command, args, options) =>
  spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"], shell: false });

export interface ServiceSpec {
  name: string;
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** The runtime CLI passes SIGINT to Postgres, which then shuts down fast and cleanly. */
  stopSignal: NodeJS.Signals;
}

/** One supervised process: output to its log file, restarted with backoff while the stack is up. */
export class Service {
  private child: ChildProcess | null = null;
  private log: WriteStream | null = null;
  private logBytes = 0;
  private readonly maxLogBytes: number;
  private stopping = false;
  private attempts = 0;
  private restartTimer: NodeJS.Timeout | undefined;
  private lineListeners = new Set<(line: string) => void>();
  private exitListeners = new Set<() => void>();
  readonly tail: string[] = [];

  constructor(
    readonly spec: ServiceSpec,
    private readonly ctx: {
      spawn: SpawnProcess;
      logDir: string;
      runDir: string;
      /** Maximum active log size before rotating to `.previous.log`. */
      maxLogBytes?: number;
      /** Called when the process exits unexpectedly; returns whether to restart it. */
      onCrash: (service: Service) => boolean;
    },
  ) {
    this.maxLogBytes = ctx.maxLogBytes ?? DEFAULT_MAX_LOG_BYTES;
  }

  get alive(): boolean {
    return this.child !== null;
  }

  private openLogStream(flags: "a" | "w"): WriteStream {
    const filePath = path.join(this.ctx.logDir, `${this.spec.name}.log`);
    let fd: number | undefined;
    try {
      fd = openSync(filePath, flags, 0o600);
      this.logBytes = flags === "a" ? statSync(filePath).size : 0;
    } catch {
      this.logBytes = 0;
    }
    if (fd !== undefined) {
      return createWriteStream(filePath, { fd, autoClose: true });
    }
    return createWriteStream(filePath, { flags, mode: 0o600 });
  }

  private writeLog(text: string): void {
    if (!this.log) return;
    const chunkBytes = Buffer.byteLength(text, "utf8");
    if (this.logBytes > 0 && this.logBytes + chunkBytes > this.maxLogBytes) {
      const prevStream = this.log;
      prevStream.end();
      const activePath = path.join(this.ctx.logDir, `${this.spec.name}.log`);
      const backupPath = path.join(this.ctx.logDir, `${this.spec.name}.previous.log`);
      try {
        renameSync(activePath, backupPath);
      } catch {
        // Ignore rotation race (e.g., log directory removed during shutdown).
      }
      this.log = this.openLogStream("w");
    }
    this.log.write(text);
    this.logBytes += chunkBytes;
  }

  start() {
    this.stopping = false;
    const startedAt = Date.now();
    this.log ??= this.openLogStream("a");
    const child = this.ctx.spawn(this.spec.command, this.spec.args, {
      cwd: this.spec.cwd,
      env: this.spec.env,
    });
    this.child = child;
    if (child.pid)
      void bestEffort(
        "write native stack PID",
        writeFile(this.pidFile(), `${child.pid}\n`, { mode: 0o600 }),
      );
    for (const stream of [child.stdout, child.stderr]) {
      let pending = "";
      stream?.setEncoding("utf8");
      stream?.on("data", (text: string) => {
        this.writeLog(text);
        const parts = (pending + text).split(/\r?\n/);
        pending = parts.pop() ?? "";
        for (const line of parts) this.line(line);
      });
    }
    child.once("error", (error) => this.line(error.message));
    // A process that fails to spawn emits `close` but never `exit`.
    child.once("exit", () => this.settle(child, startedAt));
    child.once("close", () => this.settle(child, startedAt));
  }

  /** Runs once per child, whichever of its exit events comes first. */
  private settle(child: ChildProcess, startedAt: number) {
    if (this.child !== child) return;
    this.child = null;
    for (const listener of this.exitListeners) listener();
    if (this.stopping || !this.ctx.onCrash(this)) return;
    if (Date.now() - startedAt >= STABLE_RUN_MS) this.attempts = 0;
    const delay = restartDelay(this.attempts++);
    this.line(`${this.spec.name} exited; restarting in ${delay / 1000}s`);
    this.restartTimer = setTimeout(() => {
      if (!this.stopping) this.start();
    }, delay);
  }

  /** Resolves on the first line `matches` accepts; rejects if the process exits or time runs out. */
  waitForLine(
    matches: (line: string) => boolean,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const done = (error?: Error) => {
        clearTimeout(timer);
        this.lineListeners.delete(onLine);
        this.exitListeners.delete(onExit);
        signal.removeEventListener("abort", onAbort);
        if (error) reject(error);
        else resolve();
      };
      const onLine = (line: string) => {
        if (matches(line)) done();
      };
      const onExit = () => done(new Error(`${this.spec.name} exited while starting`));
      const onAbort = () => done(new Error("aborted"));
      const timer = setTimeout(() => done(new Error(`${this.spec.name} did not start`)), timeoutMs);
      this.lineListeners.add(onLine);
      this.exitListeners.add(onExit);
      signal.addEventListener("abort", onAbort, { once: true });
      if (!this.alive) onExit();
    });
  }

  async stop(graceMs = STOP_GRACE_MS) {
    this.stopping = true;
    clearTimeout(this.restartTimer);
    const child = this.child;
    if (child && (child.pid === undefined || child.exitCode !== null || child.signalCode !== null))
      this.settle(child, 0);
    else if (child) {
      const exited = new Promise<void>((resolve) => this.exitListeners.add(resolve));
      child.kill(this.spec.stopSignal);
      const timer = setTimeout(() => child.kill("SIGKILL"), graceMs);
      await exited;
      clearTimeout(timer);
    }
    await rm(this.pidFile(), { force: true });
    await new Promise<void>((resolve) => (this.log ? this.log.end(resolve) : resolve()));
    this.log = null;
  }

  private line(line: string) {
    this.tail.push(line);
    if (this.tail.length > LOG_TAIL_LINES) this.tail.shift();
    for (const listener of this.lineListeners) listener(line);
  }

  private pidFile() {
    return path.join(this.ctx.runDir, `${this.spec.name}.pid`);
  }
}
