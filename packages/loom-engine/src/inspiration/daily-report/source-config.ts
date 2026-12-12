import fs from "node:fs";
import path from "node:path";
import {
  DAILY_REPORT_KINDS,
  type DailyReportKind,
  type DailyReportSourceInfo,
  type DailyReportSourcesResponse,
  isDailyReportKind,
} from "@designpod/canvas-contracts/inspiration";
import { dailyReportSources } from "./sources.js";
import type { DailyReportSourceDef } from "./types.js";

export const SOURCE_CONFIG_VERSION = 1 as const;
export const USER_DISABLED_SKIP_REASON = "skipped: user disabled";
export const DEFAULT_OFF_SKIP_REASON = "skipped: default off";

export interface SourceConfigKindEntry {
  disabled: string[];
  optedIn?: string[];
  enabled?: boolean;
}

export interface SourceConfigFile {
  version: typeof SOURCE_CONFIG_VERSION;
  byKind: Partial<Record<string, SourceConfigKindEntry>>;
}

const EMPTY: SourceConfigFile = { version: SOURCE_CONFIG_VERSION, byKind: {} };

export function sourceConfigPath(reportDir: string): string {
  return path.join(reportDir, "source-config.json");
}

function normalizeIdList(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== "string") continue;
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function parseSourceConfig(raw: unknown): SourceConfigFile {
  if (!raw || typeof raw !== "object") return { ...EMPTY, byKind: {} };
  const obj = raw as Record<string, unknown>;
  const legacyDisabled = obj.enabled === false;
  const byKindRaw = obj.byKind && typeof obj.byKind === "object" ? (obj.byKind as Record<string, unknown>) : {};
  const byKind: SourceConfigFile["byKind"] = {};
  for (const [kind, entry] of Object.entries(byKindRaw)) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as { disabled?: unknown; optedIn?: unknown; enabled?: unknown };
    const out: SourceConfigKindEntry = { disabled: normalizeIdList(e.disabled) };
    const optedIn = normalizeIdList(e.optedIn);
    if (optedIn.length > 0) out.optedIn = optedIn;
    if (typeof e.enabled === "boolean") out.enabled = e.enabled;
    byKind[kind] = out;
  }
  if (legacyDisabled) {
    for (const kind of DAILY_REPORT_KINDS) {
      const cur = byKind[kind] ?? { disabled: [] };
      if (typeof cur.enabled !== "boolean") cur.enabled = false;
      byKind[kind] = cur;
    }
  }
  return { version: SOURCE_CONFIG_VERSION, byKind };
}

export function loadSourceConfig(reportDir: string): SourceConfigFile {
  try {
    const raw = JSON.parse(fs.readFileSync(sourceConfigPath(reportDir), "utf8"));
    return parseSourceConfig(raw);
  } catch {
    return { ...EMPTY, byKind: {} };
  }
}

export function saveSourceConfig(reportDir: string, config: SourceConfigFile): void {
  const file = sourceConfigPath(reportDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const byKind: SourceConfigFile["byKind"] = {};
  for (const [kind, entry] of Object.entries(config.byKind ?? {})) {
    if (!entry) continue;
    const out: SourceConfigKindEntry = { disabled: normalizeIdList(entry.disabled) };
    const optedIn = normalizeIdList(entry.optedIn);
    if (optedIn.length > 0) out.optedIn = optedIn;
    if (entry.enabled === false) out.enabled = false;
    byKind[kind] = out;
  }
  const payload: SourceConfigFile = { version: SOURCE_CONFIG_VERSION, byKind };
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, file);
}

export function disabledIdsForKind(config: SourceConfigFile, kind: string): string[] {
  return config.byKind[kind]?.disabled ?? [];
}

export function optedInIdsForKind(config: SourceConfigFile, kind: string): string[] {
  return config.byKind[kind]?.optedIn ?? [];
}

export function isUserDisabled(config: SourceConfigFile, kind: string, id: string): boolean {
  return disabledIdsForKind(config, kind).includes(id);
}

export function isUserOptedIn(config: SourceConfigFile, kind: string, id: string): boolean {
  return optedInIdsForKind(config, kind).includes(id);
}

export function registryDefaultEnabled(def: DailyReportSourceDef): boolean {
  if (typeof def.defaultEnabled === "boolean") return def.defaultEnabled;
  return def.enabled === true;
}

export function isSourceEffectivelyEnabled(def: DailyReportSourceDef, config: SourceConfigFile): boolean {
  if (isUserDisabled(config, def.category, def.id)) return false;
  if (registryDefaultEnabled(def)) return true;
  return isUserOptedIn(config, def.category, def.id);
}

export function applySourceConfig(
  defs: DailyReportSourceDef[],
  config: SourceConfigFile,
  kind?: DailyReportKind,
): DailyReportSourceDef[] {
  return defs
    .filter((d) => !kind || d.category === kind)
    .map((d) => {
      if (isSourceEffectivelyEnabled(d, config)) return d;
      if (isUserDisabled(config, d.category, d.id)) {
        return { ...d, enabled: false, skipReason: USER_DISABLED_SKIP_REASON };
      }
      return { ...d, enabled: false, skipReason: d.skipReason ?? DEFAULT_OFF_SKIP_REASON };
    });
}

export function describeSourcesForKind(
  reportDir: string,
  kind: DailyReportKind,
  env: NodeJS.ProcessEnv = process.env,
  now: number = Date.now(),
): DailyReportSourcesResponse {
  const config = loadSourceConfig(reportDir);
  const disabled = disabledIdsForKind(config, kind);
  const optedIn = optedInIdsForKind(config, kind);
  const disabledSet = new Set(disabled);
  const optedInSet = new Set(optedIn);
  const defs = dailyReportSources(env, now).filter((d) => d.category === kind);
  const sources: DailyReportSourceInfo[] = defs.map((d) => {
    const defaultEnabled = registryDefaultEnabled(d);
    const userDisabled = disabledSet.has(d.id);
    const userOptedIn = optedInSet.has(d.id);
    const enabled = defaultEnabled ? !userDisabled : userOptedIn && !userDisabled;
    const envBlock = d.skipReason;
    const fetchable = enabled && !envBlock && !!d.url;
    const skipReason = !fetchable
      ? userDisabled
        ? envBlock ?? USER_DISABLED_SKIP_REASON
        : envBlock
      : undefined;
    return {
      id: d.id,
      name: d.name,
      mark: d.mark,
      bg: d.bg,
      fg: d.fg,
      category: d.category,
      weight: d.weight,
      kind: d.kind,
      enabled,
      defaultEnabled,
      userDisabled,
      fetchable,
      ...(d.domain ? { domain: d.domain } : {}),
      ...(d.sourceClass ? { sourceClass: d.sourceClass } : {}),
      ...(d.dailyCap !== undefined ? { dailyCap: d.dailyCap } : {}),
      ...(d.url ? { url: d.url } : {}),
      ...(skipReason ? { skipReason } : {}),
    };
  });
  return { kind, sources, disabled, optedIn };
}

export type SetDisabledResult = { ok: true; response: DailyReportSourcesResponse };
export type SetDisabledError = { ok: false; code: "BAD_REQUEST"; message: string };

export function setDisabledForKind(
  reportDir: string,
  kind: DailyReportKind,
  disabled: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  now: number = Date.now(),
  optedIn?: readonly string[],
): SetDisabledResult | SetDisabledError {
  if (!isDailyReportKind(kind)) {
    return { ok: false, code: "BAD_REQUEST", message: `invalid kind: ${kind}` };
  }
  const config = loadSourceConfig(reportDir);
  const defs = dailyReportSources(env, now).filter((d) => d.category === kind);
  const known = new Set(defs.map((d) => d.id));
  const normalized = normalizeIdList(disabled);
  const normalizedOptIn = optedIn !== undefined ? normalizeIdList(optedIn) : undefined;
  const unknown = [
    ...normalized.filter((id) => !known.has(id)),
    ...(normalizedOptIn ?? []).filter((id) => !known.has(id)),
  ];
  if (unknown.length > 0) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: `unknown source id(s) for kind ${kind}: ${[...new Set(unknown)].join(", ")}`,
    };
  }
  const cur = config.byKind[kind] ?? { disabled: [] };
  const next: SourceConfigKindEntry = { ...cur, disabled: normalized };
  if (normalizedOptIn !== undefined) {
    if (normalizedOptIn.length > 0) next.optedIn = normalizedOptIn;
    else delete next.optedIn;
  }
  config.byKind[kind] = next;
  saveSourceConfig(reportDir, config);
  return { ok: true, response: describeSourcesForKind(reportDir, kind, env, now) };
}

export function overridesFromSourcesMap(
  kind: DailyReportKind,
  sourcesMap: Readonly<Record<string, boolean>>,
  config: SourceConfigFile,
  env: NodeJS.ProcessEnv = process.env,
  now: number = Date.now(),
): { ok: true; disabled: string[]; optedIn: string[] } | SetDisabledError {
  const defs = dailyReportSources(env, now).filter((d) => d.category === kind);
  const known = new Set(defs.map((d) => d.id));
  const byId = new Map(defs.map((d) => [d.id, d]));
  const unknown = Object.keys(sourcesMap).filter((id) => !known.has(id));
  if (unknown.length > 0) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: `unknown source id(s) for kind ${kind}: ${unknown.join(", ")}`,
    };
  }
  const disabled = new Set(disabledIdsForKind(config, kind));
  const optedIn = new Set(optedInIdsForKind(config, kind));
  for (const [id, on] of Object.entries(sourcesMap)) {
    const def = byId.get(id)!;
    const defaultOn = registryDefaultEnabled(def);
    if (on) {
      disabled.delete(id);
      if (!defaultOn) optedIn.add(id);
    } else {
      disabled.add(id);
      optedIn.delete(id);
    }
  }
  return {
    ok: true,
    disabled: normalizeIdList([...disabled]),
    optedIn: normalizeIdList([...optedIn]),
  };
}

export function isKindEnabledInConfig(config: SourceConfigFile, kind: string): boolean {
  return config.byKind[kind]?.enabled !== false;
}

export function isDailyReportKindEnabled(reportDir: string, kind: DailyReportKind): boolean {
  return isKindEnabledInConfig(loadSourceConfig(reportDir), kind);
}

export interface DailyReportAllSettings {
  enabled: boolean;
  byKind: Record<string, { enabled: boolean }>;
}

export function getDailyReportSettings(reportDir: string): DailyReportAllSettings {
  const config = loadSourceConfig(reportDir);
  const byKind: Record<string, { enabled: boolean }> = {};
  for (const k of DAILY_REPORT_KINDS) byKind[k] = { enabled: isKindEnabledInConfig(config, k) };
  return { enabled: Object.values(byKind).every((v) => v.enabled), byKind };
}

export function setDailyReportKindEnabled(
  reportDir: string,
  kind: DailyReportKind,
  enabled: boolean,
): { kind: DailyReportKind; enabled: boolean } {
  const config = loadSourceConfig(reportDir);
  const cur = config.byKind[kind] ?? { disabled: [] };
  config.byKind[kind] = { ...cur, enabled: enabled === true };
  saveSourceConfig(reportDir, config);
  return { kind, enabled: enabled === true };
}

export function setDailyReportEnabled(reportDir: string, enabled: boolean): DailyReportAllSettings {
  const config = loadSourceConfig(reportDir);
  for (const k of DAILY_REPORT_KINDS) {
    const cur = config.byKind[k] ?? { disabled: [] };
    config.byKind[k] = { ...cur, enabled: enabled === true };
  }
  saveSourceConfig(reportDir, config);
  return getDailyReportSettings(reportDir);
}
