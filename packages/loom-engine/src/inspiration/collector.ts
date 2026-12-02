import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  PROMPT_GALLERY_COLLECT_SOURCES,
  PROMPT_GALLERY_LIVE_SOURCE,
  type PromptGalleryCollectSource,
  type PromptGalleryCollectStatus,
} from "@loom/contracts/inspiration";
import { resolveInspirationResourceDir } from "./seed-import.js";
import { promptGalleryDbPath } from "./store.js";
import { rebuildTaxonomyFile } from "./taxonomy-persist.js";

export const PROMPT_GALLERY_COLLECT_CAPS: Record<PromptGalleryCollectSource, number | null> = {
  "sref-archive": null,
  designhint: 40,
  kajimelo: 40,
  promptsgalleryai: 40,
};
export const PROMPT_GALLERY_MAX_ROUNDS = 20;

export const PROMPT_GALLERY_SOURCE_LABEL: Record<PromptGalleryCollectSource, string> = {
  "sref-archive": "Sref Archive",
  kajimelo: "Kajimelo",
  promptsgalleryai: "Prompts Gallery",
  designhint: "DesignHint",
};

export function isCollectSource(v: unknown): v is PromptGalleryCollectSource {
  return typeof v === "string" && (PROMPT_GALLERY_COLLECT_SOURCES as readonly string[]).includes(v);
}

export function sourceConfigPath(inspirationDir: string): string {
  return path.join(inspirationDir, "source-config.json");
}

export function loadDisabledSources(inspirationDir: string): PromptGalleryCollectSource[] {
  try {
    const raw = JSON.parse(fs.readFileSync(sourceConfigPath(inspirationDir), "utf8")) as { disabled?: unknown };
    return Array.isArray(raw.disabled) ? raw.disabled.filter(isCollectSource) : [];
  } catch {
    return [];
  }
}

export function isJimengDisabled(inspirationDir: string): boolean {
  try {
    const raw = JSON.parse(fs.readFileSync(sourceConfigPath(inspirationDir), "utf8")) as { disabled?: unknown };
    return Array.isArray(raw.disabled) && raw.disabled.includes(PROMPT_GALLERY_LIVE_SOURCE);
  } catch {
    return false;
  }
}

export function saveDisabledSources(
  inspirationDir: string,
  disabled: PromptGalleryCollectSource[],
  jimengDisabled = isJimengDisabled(inspirationDir),
): PromptGalleryCollectSource[] {
  const uniq = PROMPT_GALLERY_COLLECT_SOURCES.filter((s) => disabled.includes(s));
  const file = sourceConfigPath(inspirationDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(
    tmp,
    `${JSON.stringify({ version: 1, disabled: jimengDisabled ? [...uniq, PROMPT_GALLERY_LIVE_SOURCE] : uniq }, null, 2)}\n`,
  );
  fs.renameSync(tmp, file);
  return uniq;
}

export function resolveNsfwScript(resourcesDir?: string | null): string | null {
  const override = process.env.LOOM_PROMPT_GALLERY_NSFW?.trim();
  if (override) return fs.existsSync(override) ? path.resolve(override) : null;
  const base = resolveInspirationResourceDir(resourcesDir);
  if (!base) return null;
  const cand = path.join(base, "nsfw_scan.py");
  return fs.existsSync(cand) ? cand : null;
}

export function resolveCollectScript(resourcesDir?: string | null): string | null {
  const override = process.env.LOOM_PROMPT_GALLERY_COLLECTOR?.trim();
  if (override) return fs.existsSync(override) ? path.resolve(override) : null;
  const base = resolveInspirationResourceDir(resourcesDir);
  if (!base) return null;
  const cand = path.join(base, "collect.py");
  return fs.existsSync(cand) ? cand : null;
}

const pythonCache = new Map<string, boolean>();
export function pythonAvailable(python: string): boolean {
  const hit = pythonCache.get(python);
  if (hit) return true;
  const r = spawnSync(python, ["--version"], { stdio: "ignore", timeout: 5000 });
  const ok = !r.error && r.status === 0;
  if (ok) pythonCache.set(python, true);
  return ok;
}

export interface CollectSpawnArgs {
  python: string;
  script: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}
export type CollectSpawner = (a: CollectSpawnArgs) => ChildProcess;

export interface PromptGalleryCollectorDeps {
  inspirationDir: string;
  resourcesDir?: string | null | undefined;
  python?: string | undefined;
  script?: string | null | undefined;
  spawner?: CollectSpawner | undefined;
  now?: (() => Date) | undefined;
}

export class PromptGalleryCollectorError extends Error {
  constructor(
    readonly code: "COLLECTOR_UNAVAILABLE" | "NO_SOURCES",
    message: string,
  ) {
    super(message);
  }
}

const defaultSpawner: CollectSpawner = ({ python, script, args, env }) =>
  spawn(python, [script, ...args], { env, stdio: ["ignore", "pipe", "pipe"], cwd: path.dirname(script) });

export function parseProgressLine(
  line: string,
): { source: PromptGalleryCollectSource; stored: number; errors: number; skipped: number; total?: number; remaining?: number } | null {
  const m = /^@progress\s+(\{.*\})\s*$/.exec(line.trim());
  if (!m) return null;
  try {
    const o = JSON.parse(m[1]!) as Record<string, unknown>;
    if (!isCollectSource(o.source)) return null;
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    return {
      source: o.source,
      stored: n(o.stored),
      errors: n(o.errors),
      skipped: n(o.skipped),
      ...(typeof o.total === "number" ? { total: o.total } : {}),
      ...(typeof o.remaining === "number" ? { remaining: o.remaining } : {}),
    };
  } catch {
    return null;
  }
}

export function upstreamFailureNotes(notes: readonly string[]): string[] {
  return notes.filter((n) => /HTTP Error|URLError|timed out|Connection|SSL|refused|unreachable/i.test(n));
}

export function parseSummaryLine(
  line: string,
): { source: PromptGalleryCollectSource; stored: number; errors: number; skipped: number; seconds?: number; notes?: string[] } | null {
  const m = /^([a-z-]+)\s+(\{.*\})\s*$/.exec(line.trim());
  if (!m || !isCollectSource(m[1])) return null;
  try {
    const o = JSON.parse(m[2]!) as Record<string, unknown>;
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    const notes = Array.isArray(o.notes) ? o.notes.filter((x): x is string => typeof x === "string") : undefined;
    return {
      source: m[1],
      stored: n(o.stored),
      errors: n(o.errors),
      skipped: n(o.skipped),
      ...(typeof o.seconds === "number" ? { seconds: o.seconds } : {}),
      ...(notes ? { notes } : {}),
    };
  } catch {
    return null;
  }
}

export class PromptGalleryCollector {
  private status: PromptGalleryCollectStatus = {
    state: "idle",
    currentSource: null,
    sources: [],
    startedAt: null,
    finishedAt: null,
    error: null,
  };
  private children = new Set<ChildProcess>();
  private runPromise: Promise<void> | null = null;

  constructor(private readonly deps: PromptGalleryCollectorDeps) {}

  getStatus(): PromptGalleryCollectStatus {
    return { ...this.status, sources: this.status.sources.map((s) => ({ ...s })) };
  }

  isRunning(): boolean {
    return this.status.state === "running";
  }

  whenIdle(): Promise<void> {
    return this.runPromise ?? Promise.resolve();
  }

  start(): { started: boolean; status: PromptGalleryCollectStatus } {
    if (this.isRunning()) return { started: false, status: this.getStatus() };
    const script = this.deps.script === undefined ? resolveCollectScript(this.deps.resourcesDir) : this.deps.script;
    if (!script) {
      throw new PromptGalleryCollectorError("COLLECTOR_UNAVAILABLE", "找不到采集脚本 resources/inspiration/collect.py");
    }
    const python = this.deps.python ?? process.env.LOOM_PYTHON ?? "python3";
    if (!this.deps.spawner && !pythonAvailable(python)) {
      throw new PromptGalleryCollectorError(
        "COLLECTOR_UNAVAILABLE",
        `未找到 ${python}：采集器需要 Python 3（macOS 可安装 Xcode Command Line Tools 或 Python 3）`,
      );
    }
    const disabled = loadDisabledSources(this.deps.inspirationDir);
    const queue = PROMPT_GALLERY_COLLECT_SOURCES.filter((s) => !disabled.includes(s));
    if (!queue.length) {
      throw new PromptGalleryCollectorError("NO_SOURCES", "所有来源都已关闭，请先在「调整内容与来源」中开启");
    }
    const now = (this.deps.now ?? (() => new Date()))();
    this.status = {
      state: "running",
      currentSource: null,
      sources: [],
      startedAt: now.toISOString(),
      finishedAt: null,
      error: null,
      message: null,
    };
    this.runPromise = this.runQueue(script, queue).finally(() => {
      this.runPromise = null;
    });
    return { started: true, status: this.getStatus() };
  }

  private async runQueue(script: string, queue: PromptGalleryCollectSource[]): Promise<void> {
    const errors: string[] = [];
    const upstream: string[] = [];
    const mutableSources = queue.map((source) => ({
      source,
      stored: 0,
      errors: 0,
      skipped: 0,
      total: undefined as number | undefined,
      remaining: undefined as number | undefined,
      seconds: undefined as number | undefined,
    }));
    this.status = {
      ...this.status,
      sources: mutableSources,
      currentSource: queue[0] ?? null,
    };
    const active = new Set<PromptGalleryCollectSource>();
    await Promise.all(
      queue.map(async (source) => {
        const entry = mutableSources.find((x) => x.source === source)!;
        const rounds = PROMPT_GALLERY_COLLECT_CAPS[source] ? PROMPT_GALLERY_MAX_ROUNDS : 1;
        let lastNotes: string[] = [];
        active.add(source);
        for (let round = 0; round < rounds; round++) {
          if (loadDisabledSources(this.deps.inspirationDir).includes(source)) break;
          const before = { stored: entry.stored, errors: entry.errors, skipped: entry.skipped };
          const e = await this.runOne(script, source, (c) => {
            entry.stored = before.stored + c.stored;
            entry.errors = before.errors + c.errors;
            entry.skipped = before.skipped + c.skipped;
            if (c.seconds !== undefined) entry.seconds = (entry.seconds ?? 0) + c.seconds;
            if (c.total !== undefined) entry.total = c.total;
            if (c.remaining !== undefined) entry.remaining = c.remaining;
            if (c.notes) lastNotes = c.notes;
            this.status = { ...this.status, currentSource: source, sources: mutableSources.map((s) => ({ ...s })) };
          });
          if (e) {
            errors.push(`${PROMPT_GALLERY_SOURCE_LABEL[source]}：${e}`);
            break;
          }
          if (entry.stored === before.stored) break;
        }
        if (entry.stored === 0) {
          const bad = upstreamFailureNotes(lastNotes);
          if (bad.length) upstream.push(`${PROMPT_GALLERY_SOURCE_LABEL[source]}：${bad.join("，").slice(0, 200)}`);
        }
        active.delete(source);
        this.status = {
          ...this.status,
          currentSource: this.status.currentSource === source ? [...active][0] ?? null : this.status.currentSource,
          sources: mutableSources.map((s) => ({ ...s })),
        };
      }),
    );
    const done = (this.deps.now ?? (() => new Date()))().toISOString();
    const anyStored = mutableSources.some((s) => s.stored > 0);
    this.status = {
      state: errors.length && !anyStored ? "error" : "done",
      currentSource: null,
      sources: mutableSources.map((s) => ({ ...s })),
      startedAt: this.status.startedAt,
      finishedAt: done,
      error: errors.length ? errors.join("；") : null,
      message: anyStored
        ? null
        : [
            ...(errors.length ? [] : ["已采完，没有新内容"]),
            ...(upstream.length ? [`来源异常：${upstream.join("；")}`] : []),
          ].join("。") || null,
    };
    try {
      rebuildTaxonomyFile(promptGalleryDbPath(this.deps.inspirationDir), { all: false });
    } catch {
      // best-effort
    }
    this.kickNsfwScan();
  }

  private kickNsfwScan(): void {
    const script = resolveNsfwScript(this.deps.resourcesDir);
    if (!script) return;
    const python = this.deps.python ?? process.env.LOOM_PYTHON ?? "python3";
    const models = path.join(this.deps.inspirationDir, "models");
    const db = promptGalleryDbPath(this.deps.inspirationDir);
    try {
      const child = spawn(python, [script, "--db", db, "--models", models, "--limit", "200"], {
        env: { ...process.env, LOOM_INSPIRATION_DIR: this.deps.inspirationDir, PYTHONUNBUFFERED: "1" },
        stdio: ["ignore", "ignore", "ignore"],
        detached: true,
      });
      child.unref();
      child.on("error", () => {});
    } catch {
      // ignore
    }
  }

  private runOne(
    script: string,
    source: PromptGalleryCollectSource,
    onCounts: (c: {
      stored: number;
      errors: number;
      skipped: number;
      seconds?: number;
      total?: number;
      remaining?: number;
      notes?: string[];
    }) => void,
  ): Promise<string | null> {
    const cap = PROMPT_GALLERY_COLLECT_CAPS[source];
    const args = ["--source", source, "--delay", "1", ...(cap ? ["--cap", String(cap)] : [])];
    const env = { ...process.env, LOOM_INSPIRATION_DIR: this.deps.inspirationDir, PYTHONUNBUFFERED: "1" };
    const python = this.deps.python ?? process.env.LOOM_PYTHON ?? "python3";
    return new Promise((resolve) => {
      let child: ChildProcess;
      try {
        child = (this.deps.spawner ?? defaultSpawner)({ python, script, args, env });
      } catch (e) {
        resolve(`python3 unavailable: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
      this.children.add(child);
      let buf = "";
      let stderr = "";
      let settled = false;
      const finish = (msg: string | null) => {
        if (settled) return;
        settled = true;
        this.children.delete(child);
        resolve(msg);
      };
      child.stdout?.on("data", (d: Buffer) => {
        buf += d.toString("utf8");
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          const s = parseProgressLine(line) ?? parseSummaryLine(line);
          if (s && s.source === source) onCounts(s);
        }
      });
      child.stderr?.on("data", (d: Buffer) => {
        stderr = (stderr + d.toString("utf8")).slice(-2000);
      });
      child.on("error", (e: NodeJS.ErrnoException) => {
        finish(e.code === "ENOENT" ? `python3 not found（未找到 ${python}，请先安装 Python 3）` : e.message);
      });
      child.on("close", (code) => {
        if (buf) {
          const s = parseSummaryLine(buf);
          if (s && s.source === source) onCounts(s);
        }
        if (code === 0) finish(null);
        else finish((stderr.trim().split("\n").pop() || `退出码 ${code}`).slice(0, 300));
      });
    });
  }

  stop(): void {
    for (const c of this.children) {
      try {
        c.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
  }

  pause(): PromptGalleryCollectStatus {
    this.stop();
    if (this.status.state === "running") {
      this.status = {
        ...this.status,
        state: "done",
        finishedAt: (this.deps.now ?? (() => new Date()))().toISOString(),
        currentSource: null,
        error: this.status.error ?? "已暂停；可点「继续采集」从断点接着抓。",
      };
    }
    return this.getStatus();
  }
}
