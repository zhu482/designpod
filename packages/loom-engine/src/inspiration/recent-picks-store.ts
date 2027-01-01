import fs from "node:fs";
import path from "node:path";
import { recordRecentPoolPicks } from "../design-query-engine.js";

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_MAX_PER_POOL = 120;

interface RecentPickEntry {
  readonly id: string;
  readonly ts: number;
}

type PersistedRecentPicks = Record<string, RecentPickEntry[]>;

/**
 * Lightweight disk-persisted cooldown ledger shared across poster reference searches
 * and AI gallery searches so repeated runs / restarts do not recycle the same top items.
 */
export class RecentPicksStore {
  private readonly filePath: string;
  private readonly ttlMs: number;
  private readonly maxPerPool: number;
  private cache: PersistedRecentPicks | null = null;

  constructor(
    inspirationDir: string,
    options?: { readonly ttlMs?: number | undefined; readonly maxPerPool?: number | undefined },
  ) {
    this.filePath = path.join(inspirationDir, "recent-picks.json");
    this.ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
    this.maxPerPool = options?.maxPerPool ?? DEFAULT_MAX_PER_POOL;
  }

  private load(now: number): PersistedRecentPicks {
    if (this.cache !== null) {
      return this.pruneInPlace(this.cache, now);
    }
    try {
      if (!fs.existsSync(this.filePath)) {
        this.cache = {};
        return this.cache;
      }
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        this.cache = {};
        return this.cache;
      }
      const out: PersistedRecentPicks = {};
      for (const [poolKey, entries] of Object.entries(parsed as Record<string, unknown>)) {
        if (!Array.isArray(entries)) continue;
        const clean: RecentPickEntry[] = [];
        for (const entry of entries) {
          if (
            entry &&
            typeof entry === "object" &&
            typeof (entry as { id?: unknown }).id === "string" &&
            typeof (entry as { ts?: unknown }).ts === "number" &&
            Number.isFinite((entry as { ts: number }).ts)
          ) {
            const id = (entry as { id: string }).id.trim();
            const ts = (entry as { ts: number }).ts;
            if (id && now - ts <= this.ttlMs) {
              clean.push({ id, ts });
            }
          }
        }
        if (clean.length > 0) {
          out[poolKey] = clean.slice(-this.maxPerPool);
        }
      }
      this.cache = out;
      return out;
    } catch {
      this.cache = {};
      return this.cache;
    }
  }

  private pruneInPlace(data: PersistedRecentPicks, now: number): PersistedRecentPicks {
    for (const poolKey of Object.keys(data)) {
      const entries = data[poolKey];
      if (!entries) continue;
      const fresh = entries.filter((e) => now - e.ts <= this.ttlMs);
      if (fresh.length === 0) {
        delete data[poolKey];
      } else if (fresh.length !== entries.length) {
        data[poolKey] = fresh;
      }
    }
    return data;
  }

  private persist(data: PersistedRecentPicks): void {
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(data), "utf8");
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Non-blocking: cooldown persistence must never fail a search.
    }
  }

  getRecentIds(poolKey: string, limit = this.maxPerPool): string[] {
    if (!poolKey || limit <= 0) return [];
    const data = this.load(Date.now());
    const entries = data[poolKey];
    if (!entries || entries.length === 0) return [];
    return entries.slice(-limit).map((e) => e.id);
  }

  recordPicks(poolKey: string, ids: readonly string[]): void {
    if (!poolKey || ids.length === 0) return;
    const cleanIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    if (cleanIds.length === 0) return;

    const now = Date.now();
    const data = this.load(now);
    const prev = data[poolKey] ?? [];
    const incomingSet = new Set(cleanIds);
    const retained = prev.filter((e) => !incomingSet.has(e.id));
    const appended = cleanIds.map((id) => ({ id, ts: now }));
    data[poolKey] = [...retained, ...appended].slice(-this.maxPerPool);
    this.cache = data;
    recordRecentPoolPicks(poolKey, cleanIds);
    this.persist(data);
  }
}
