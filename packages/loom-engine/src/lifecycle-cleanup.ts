import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { spacePrefixForBrowserSessions } from "@designpod/canvas-contracts/browser-protocol";
import { sanitizeLoomSegment, withAdvisoryFileLockSync, writeFileAtomicSync } from "./atomic-fs.js";

function readJsonRecord(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function writeJsonRecordAtomic(filePath: string, data: Record<string, unknown>): void {
  writeFileAtomicSync(filePath, JSON.stringify(data, null, 2));
}

function safeRm(targetPath: string): void {
  try {
    if (existsSync(targetPath)) {
      rmSync(targetPath, { recursive: true, force: true });
    }
  } catch {
    // Best-effort cleanup; never block core entity deletion on disk lock.
  }
}

function mutateRoutineExtrasLocked(
  dataDir: string,
  mutator: (routinesMap: Record<string, unknown>) => boolean,
): void {
  const extrasPath = join(resolve(dataDir), "loom", "routine-extras.json");
  if (!existsSync(extrasPath)) return;
  const lockPath = `${extrasPath}.lock`;
  withAdvisoryFileLockSync(lockPath, () => {
    const extras = readJsonRecord(extrasPath);
    const routinesMap =
      extras?.routines && typeof extras.routines === "object" && !Array.isArray(extras.routines)
        ? (extras.routines as Record<string, unknown>)
        : null;
    if (!extras || !routinesMap) return;
    const changed = mutator(routinesMap);
    if (changed) writeJsonRecordAtomic(extrasPath, extras);
  });
}

/**
 * Reads disabled skill names for a bot from `loom/bot-skills.json` so Chat (`run-assembly`),
 * `skill_read`, `bot-habits`, and Workflows (`LoomWorkflowRunner`) share one single source of truth.
 */
export function readLoomBotDisabledSkillsSync(
  dataDir: string | undefined,
  spaceId: string | undefined,
  botId: string | undefined,
): ReadonlySet<string> {
  if (!dataDir?.trim() || !spaceId?.trim() || !botId?.trim()) return new Set();
  const botSkillsPath = join(resolve(dataDir), "loom", "bot-skills.json");
  const parsed = readJsonRecord(botSkillsPath);
  const spaces =
    parsed?.spaces && typeof parsed.spaces === "object" && !Array.isArray(parsed.spaces)
      ? (parsed.spaces as Record<string, unknown>)
      : null;
  if (!spaces) return new Set();
  const spaceKey = sanitizeLoomSegment(spaceId);
  const botKey = sanitizeLoomSegment(botId);
  const spaceMap =
    spaces[spaceKey] && typeof spaces[spaceKey] === "object" && !Array.isArray(spaces[spaceKey])
      ? (spaces[spaceKey] as Record<string, unknown>)
      : null;
  if (!spaceMap) return new Set();
  const rawList = spaceMap[botKey];
  if (!Array.isArray(rawList)) return new Set();
  return new Set(
    rawList
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean),
  );
}

export function readLoomSpaceBotSkillsSync(
  dataDir: string | undefined,
  spaceId: string,
): Record<string, string[]> {
  if (!dataDir?.trim() || !spaceId.trim()) return {};
  const cleanSpace = sanitizeLoomSegment(spaceId);
  const botSkillsPath = join(resolve(dataDir), "loom", "bot-skills.json");
  const raw = readJsonRecord(botSkillsPath);
  const spaces = raw?.spaces;
  if (!spaces || typeof spaces !== "object" || Array.isArray(spaces)) return {};
  const spaceMap = (spaces as Record<string, unknown>)[cleanSpace];
  if (!spaceMap || typeof spaceMap !== "object" || Array.isArray(spaceMap)) return {};
  const out: Record<string, string[]> = {};
  for (const [botId, skillList] of Object.entries(spaceMap as Record<string, unknown>)) {
    const cleanBot = sanitizeLoomSegment(botId);
    if (!cleanBot || !Array.isArray(skillList)) continue;
    const cleaned = [
      ...new Set(
        skillList
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    ];
    if (cleaned.length > 0) out[cleanBot] = cleaned;
  }
  return out;
}

/**
 * Atomically persists the disabled skill names list for a bot inside `loom/bot-skills.json`.
 */
export function writeLoomBotDisabledSkillsSync(
  dataDir: string,
  spaceId: string,
  botId: string,
  disabledSkillNames: readonly string[],
): string[] {
  const cleanSpace = sanitizeLoomSegment(spaceId);
  const cleanBot = sanitizeLoomSegment(botId);
  const cleaned = [
    ...new Set(
      disabledSkillNames
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b));

  const botSkillsPath = join(resolve(dataDir), "loom", "bot-skills.json");
  const lockPath = `${botSkillsPath}.lock`;
  withAdvisoryFileLockSync(lockPath, () => {
    const existing = readJsonRecord(botSkillsPath) ?? {};
    const spaces =
      existing.spaces && typeof existing.spaces === "object" && !Array.isArray(existing.spaces)
        ? { ...(existing.spaces as Record<string, Record<string, unknown>>) }
        : {};
    const prevSpaceMap =
      spaces[cleanSpace] &&
      typeof spaces[cleanSpace] === "object" &&
      !Array.isArray(spaces[cleanSpace])
        ? { ...spaces[cleanSpace] }
        : {};

    if (cleaned.length > 0) {
      prevSpaceMap[cleanBot] = cleaned;
      spaces[cleanSpace] = prevSpaceMap;
    } else {
      delete prevSpaceMap[cleanBot];
      if (Object.keys(prevSpaceMap).length > 0) {
        spaces[cleanSpace] = prevSpaceMap;
      } else {
        delete spaces[cleanSpace];
      }
    }

    writeJsonRecordAtomic(botSkillsPath, { ...existing, spaces });
  });

  return cleaned;
}

/**
 * Removes specific routine IDs from `loom/routine-extras.json` under an advisory file lock.
 */
export function cleanupLoomRoutineExtrasByIds(
  dataDir: string | undefined,
  routineIds: readonly string[],
): void {
  if (!dataDir?.trim() || routineIds.length === 0) return;
  const targets = new Set(routineIds.map((id) => id.trim()).filter(Boolean));
  if (targets.size === 0) return;
  mutateRoutineExtrasLocked(dataDir, (routinesMap) => {
    let changed = false;
    for (const id of targets) {
      if (id in routinesMap) {
        delete routinesMap[id];
        changed = true;
      }
    }
    return changed;
  });
}

/**
 * Cleans all Loom-owned local files & references when a bot is permanently destroyed:
 * - `loom-workspaces/<space>/<botId>` (canvas state, projects, workspace files)
 * - `loom-engine/bot-habits/<space>/<botId>.json`
 * - `loom/bot-skills.json` entry for `[space][botId]`
 * - Dangling `handoff.toBotId` pointers AND the bot's own cascaded `routineIds` in `loom/routine-extras.json`
 */
export function cleanupLoomBotData(
  dataDir: string | undefined,
  spaceId: string,
  botId: string,
  deletedRoutineIds?: readonly string[],
): void {
  if (!dataDir?.trim() || !spaceId.trim() || !botId.trim()) return;
  const root = resolve(dataDir);
  const spaceKey = sanitizeLoomSegment(spaceId);
  const botKey = sanitizeLoomSegment(botId);

  safeRm(join(root, "loom-workspaces", spaceKey, botKey));
  safeRm(join(root, "loom-engine", "bot-habits", spaceKey, `${botKey}.json`));

  const botSkillsPath = join(root, "loom", "bot-skills.json");
  const botSkills = readJsonRecord(botSkillsPath);
  if (
    botSkills?.spaces &&
    typeof botSkills.spaces === "object" &&
    !Array.isArray(botSkills.spaces)
  ) {
    const spaces = botSkills.spaces as Record<string, unknown>;
    const spaceMap = spaces[spaceKey];
    if (
      spaceMap &&
      typeof spaceMap === "object" &&
      !Array.isArray(spaceMap) &&
      botKey in (spaceMap as Record<string, unknown>)
    ) {
      delete (spaceMap as Record<string, unknown>)[botKey];
      writeJsonRecordAtomic(botSkillsPath, botSkills);
    }
  }

  const deletedSet = new Set((deletedRoutineIds ?? []).map((id) => id.trim()).filter(Boolean));
  mutateRoutineExtrasLocked(root, (routinesMap) => {
    let changed = false;
    for (const id of deletedSet) {
      if (id in routinesMap) {
        delete routinesMap[id];
        changed = true;
      }
    }
    for (const entry of Object.values(routinesMap)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const cfg = (entry as Record<string, unknown>).config;
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) continue;
      const handoff = (cfg as Record<string, unknown>).handoff;
      if (
        handoff &&
        typeof handoff === "object" &&
        !Array.isArray(handoff) &&
        (handoff as Record<string, unknown>).kind === "bot" &&
        (handoff as Record<string, unknown>).toBotId === botId
      ) {
        (cfg as Record<string, unknown>).handoff = null;
        changed = true;
      }
    }
    return changed;
  });
}

/**
 * Cleans group workspace directory (`loom-workspaces/<space>/group-<groupId>`) and dangling
 * `deliveryTarget.groupId` references in `loom/routine-extras.json` when a group is deleted or dissolved.
 */
export function cleanupLoomGroupData(
  dataDir: string | undefined,
  spaceId: string,
  groupId: string,
): void {
  if (!dataDir?.trim() || !spaceId.trim() || !groupId.trim()) return;
  const root = resolve(dataDir);
  const spaceKey = sanitizeLoomSegment(spaceId);
  const groupAgentKey = sanitizeLoomSegment(`group-${groupId}`);
  safeRm(join(root, "loom-workspaces", spaceKey, groupAgentKey));

  mutateRoutineExtrasLocked(root, (routinesMap) => {
    let changed = false;
    for (const entry of Object.values(routinesMap)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const cfg = (entry as Record<string, unknown>).config;
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) continue;
      const target = (cfg as Record<string, unknown>).deliveryTarget;
      if (
        target &&
        typeof target === "object" &&
        !Array.isArray(target) &&
        (target as Record<string, unknown>).kind === "group" &&
        (target as Record<string, unknown>).groupId === groupId
      ) {
        (cfg as Record<string, unknown>).deliveryTarget = null;
        changed = true;
      }
    }
    return changed;
  });
}

/**
 * Cleans all Loom-owned per-space directories and JSON slices when a Space (or Account/Org) is deleted.
 */
export function cleanupLoomSpaceData(
  dataDir: string | undefined,
  spaceId: string,
  deletedRoutineIds?: readonly string[],
): void {
  if (!dataDir?.trim() || !spaceId.trim()) return;
  const root = resolve(dataDir);
  const spaceKey = sanitizeLoomSegment(spaceId);

  safeRm(join(root, "loom-workspaces", spaceKey));
  safeRm(join(root, "loom-engine", "workflows", spaceKey));
  safeRm(join(root, "loom-engine", "personal-assets", spaceKey));
  safeRm(join(root, "loom-engine", "personal-asset-thumbs", spaceKey));
  safeRm(join(root, "loom-engine", "workflow-asset-cache", spaceKey));
  safeRm(join(root, "loom-engine", "design-systems", spaceKey));
  safeRm(join(root, "loom-engine", "bot-habits", spaceKey));
  safeRm(join(root, "loom-engine", "web-audits", spaceKey));
  safeRm(join(root, "loom", "workspace-settings", `${spaceKey}.json`));

  // Clean per-space browser profile dirs and _control sidecars (`browser-profiles/<prefix>-*`)
  const profilesDir = join(root, "loom-engine", "browser-profiles");
  if (existsSync(profilesDir)) {
    const normalizedPrefix = `${spacePrefixForBrowserSessions(spaceId)}-`;
    const legacyPrefix = `${spaceKey.slice(0, 16)}-`;
    const matchesSpace = (name: string) =>
      name.startsWith(normalizedPrefix) ||
      name.startsWith(legacyPrefix) ||
      name.startsWith(`${spaceKey}-`);
    try {
      for (const entry of readdirSync(profilesDir)) {
        if (entry === "_control") continue;
        if (matchesSpace(entry)) {
          safeRm(join(profilesDir, entry));
        }
      }
      const controlDir = join(profilesDir, "_control");
      if (existsSync(controlDir)) {
        for (const entry of readdirSync(controlDir)) {
          if (matchesSpace(entry)) {
            safeRm(join(controlDir, entry));
          }
        }
      }
    } catch {
      // Best-effort cleanup.
    }
  }

  const botSkillsPath = join(root, "loom", "bot-skills.json");
  const botSkills = readJsonRecord(botSkillsPath);
  if (
    botSkills?.spaces &&
    typeof botSkills.spaces === "object" &&
    !Array.isArray(botSkills.spaces)
  ) {
    const spaces = botSkills.spaces as Record<string, unknown>;
    if (spaceKey in spaces) {
      delete spaces[spaceKey];
      writeJsonRecordAtomic(botSkillsPath, botSkills);
    }
  }

  const notifPath = join(root, "loom-engine", "notification-channels.json");
  const notif = readJsonRecord(notifPath);
  if (notif?.spaces && typeof notif.spaces === "object" && !Array.isArray(notif.spaces)) {
    const spaces = notif.spaces as Record<string, unknown>;
    if (spaceKey in spaces) {
      delete spaces[spaceKey];
      writeJsonRecordAtomic(notifPath, notif);
    }
  }

  // Clean space calendar feeds from `loom/routine-feeds.json`
  const feedsPath = join(root, "loom", "routine-feeds.json");
  const feedsDoc = readJsonRecord(feedsPath);
  if (feedsDoc && Array.isArray(feedsDoc.feeds)) {
    const filtered = feedsDoc.feeds.filter(
      (f) =>
        !(
          f &&
          typeof f === "object" &&
          !Array.isArray(f) &&
          (f as Record<string, unknown>).spaceId === spaceId
        ),
    );
    if (filtered.length !== feedsDoc.feeds.length) {
      writeJsonRecordAtomic(feedsPath, { ...feedsDoc, feeds: filtered });
    }
  }

  if (deletedRoutineIds?.length) {
    cleanupLoomRoutineExtrasByIds(root, deletedRoutineIds);
  }
}

function transformSkillList(
  list: unknown,
  trimmedOld: string,
  trimmedNew: string | null,
): { changed: boolean; next: string[] } {
  if (!Array.isArray(list)) return { changed: false, next: [] };
  let changed = false;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    if (item === trimmedOld) {
      changed = true;
      if (trimmedNew && !seen.has(trimmedNew)) {
        seen.add(trimmedNew);
        out.push(trimmedNew);
      }
      continue;
    }
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return { changed, next: out };
}

function syncBotHabitsDirForSkill(
  habitsDir: string,
  trimmedOld: string,
  trimmedNew: string | null,
): void {
  if (!existsSync(habitsDir)) return;
  try {
    for (const entry of readdirSync(habitsDir)) {
      if (!entry.endsWith(".json")) continue;
      const filePath = join(habitsDir, entry);
      const doc = readJsonRecord(filePath);
      const toolbox =
        doc?.toolbox && typeof doc.toolbox === "object" && !Array.isArray(doc.toolbox)
          ? (doc.toolbox as Record<string, unknown>)
          : null;
      if (!doc || !toolbox) continue;
      const pinnedRes = transformSkillList(toolbox.pinnedSkills, trimmedOld, trimmedNew);
      const mutedRes = transformSkillList(toolbox.mutedSkills, trimmedOld, trimmedNew);
      let freqChanged = false;
      if (Array.isArray(toolbox.observedFrequentSkills)) {
        const nextFreq: unknown[] = [];
        const seenFreq = new Set<string>();
        for (const item of toolbox.observedFrequentSkills) {
          if (typeof item === "string") {
            if (item === trimmedOld) {
              freqChanged = true;
              if (trimmedNew && !seenFreq.has(trimmedNew)) {
                seenFreq.add(trimmedNew);
                nextFreq.push(trimmedNew);
              }
            } else if (!seenFreq.has(item)) {
              seenFreq.add(item);
              nextFreq.push(item);
            }
          } else if (item && typeof item === "object" && !Array.isArray(item)) {
            const rec = item as Record<string, unknown>;
            const id = typeof rec.id === "string" ? rec.id : "";
            if (id === trimmedOld) {
              freqChanged = true;
              if (trimmedNew && !seenFreq.has(trimmedNew)) {
                seenFreq.add(trimmedNew);
                nextFreq.push({
                  ...rec,
                  id: trimmedNew,
                  ...(rec.label === trimmedOld ? { label: trimmedNew } : {}),
                });
              }
            } else {
              if (id) seenFreq.add(id);
              nextFreq.push(item);
            }
          }
        }
        if (freqChanged) toolbox.observedFrequentSkills = nextFreq;
      }
      let labelsChanged = false;
      if (
        toolbox.skillLabels &&
        typeof toolbox.skillLabels === "object" &&
        !Array.isArray(toolbox.skillLabels)
      ) {
        const labels = toolbox.skillLabels as Record<string, unknown>;
        if (trimmedOld in labels) {
          const prevLabel = labels[trimmedOld];
          delete labels[trimmedOld];
          if (trimmedNew && !(trimmedNew in labels) && typeof prevLabel === "string") {
            labels[trimmedNew] = prevLabel;
          }
          labelsChanged = true;
        }
      }
      if (pinnedRes.changed || mutedRes.changed || freqChanged || labelsChanged) {
        if (pinnedRes.changed) toolbox.pinnedSkills = pinnedRes.next;
        if (mutedRes.changed) toolbox.mutedSkills = mutedRes.next;
        writeJsonRecordAtomic(filePath, doc);
      }
    }
  } catch {
    // Best-effort sync.
  }
}

/**
 * Keeps `loom/bot-skills.json` and `bot-habits/<space>/*.json` (`pinnedSkills`, `mutedSkills`,
 * `observedFrequentSkills`, `skillLabels`) synchronized whenever an AgentSkill is renamed,
 * deleted, or removed from specific spaces.
 *
 * Callers MUST pass explicit authorized `spaceId` or `spaceIds` (never a global wildcard) so one
 * tenant's skill mutation can never affect another tenant's disk state.
 */
export function syncLoomSkillRenameOrDelete(
  dataDir: string | undefined,
  spaceIds: string | readonly string[],
  oldName: string,
  newName: string | null,
): void {
  if (!dataDir?.trim() || !oldName.trim()) return;
  const rawList = typeof spaceIds === "string" ? [spaceIds] : spaceIds;
  const targetSpaceKeys = [
    ...new Set(
      rawList
        .map((id) => id.trim())
        .filter((id) => Boolean(id) && id !== "*")
        .map((id) => sanitizeLoomSegment(id))
        .filter(Boolean),
    ),
  ];
  if (targetSpaceKeys.length === 0) return;

  const trimmedOld = oldName.trim();
  const trimmedNew = newName?.trim() || null;
  if (trimmedNew === trimmedOld) return;

  const root = resolve(dataDir);

  // 1. Sync loom/bot-skills.json under advisory file lock
  const botSkillsPath = join(root, "loom", "bot-skills.json");
  if (existsSync(botSkillsPath)) {
    withAdvisoryFileLockSync(`${botSkillsPath}.lock`, () => {
      const botSkills = readJsonRecord(botSkillsPath);
      if (
        !botSkills?.spaces ||
        typeof botSkills.spaces !== "object" ||
        Array.isArray(botSkills.spaces)
      ) {
        return;
      }
      const spaces = botSkills.spaces as Record<string, Record<string, unknown>>;
      let dirty = false;
      for (const spaceKey of targetSpaceKeys) {
        const spaceMap = spaces[spaceKey];
        if (!spaceMap || typeof spaceMap !== "object" || Array.isArray(spaceMap)) continue;
        for (const [botId, skillList] of Object.entries(spaceMap)) {
          const res = transformSkillList(skillList, trimmedOld, trimmedNew);
          if (!res.changed) continue;
          dirty = true;
          if (res.next.length > 0) spaceMap[botId] = res.next;
          else delete spaceMap[botId];
        }
      }
      if (dirty) writeJsonRecordAtomic(botSkillsPath, botSkills);
    });
  }

  // 2. Sync bot-habits/<space>/*.json toolbox lists for authorized spaces only
  const habitsRoot = join(root, "loom-engine", "bot-habits");
  for (const spaceKey of targetSpaceKeys) {
    syncBotHabitsDirForSkill(join(habitsRoot, spaceKey), trimmedOld, trimmedNew);
  }
}

/**
 * Clears any dangling `handoff.workflowId` entries in `loom/routine-extras.json` when a workflow is deleted.
 */
export function cleanupLoomWorkflowReferences(
  dataDir: string | undefined,
  workflowId: string,
): void {
  if (!dataDir?.trim() || !workflowId.trim()) return;
  mutateRoutineExtrasLocked(dataDir, (routinesMap) => {
    let changed = false;
    for (const entry of Object.values(routinesMap)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const cfg = (entry as Record<string, unknown>).config;
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) continue;
      const handoff = (cfg as Record<string, unknown>).handoff;
      if (
        handoff &&
        typeof handoff === "object" &&
        !Array.isArray(handoff) &&
        (handoff as Record<string, unknown>).kind === "workflow" &&
        (handoff as Record<string, unknown>).workflowId === workflowId
      ) {
        (cfg as Record<string, unknown>).handoff = null;
        changed = true;
      }
    }
    return changed;
  });
}

/**
 * Clears dangling `deliveryTarget.channelId` references in `loom/routine-extras.json` when a
 * notification channel is removed.
 */
export function cleanupLoomNotificationChannelReferences(
  dataDir: string | undefined,
  channelId: string,
): void {
  if (!dataDir?.trim() || !channelId.trim()) return;
  mutateRoutineExtrasLocked(dataDir, (routinesMap) => {
    let changed = false;
    for (const entry of Object.values(routinesMap)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const cfg = (entry as Record<string, unknown>).config;
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) continue;
      const target = (cfg as Record<string, unknown>).deliveryTarget;
      if (
        target &&
        typeof target === "object" &&
        !Array.isArray(target) &&
        (target as Record<string, unknown>).kind === "notification_channel" &&
        (target as Record<string, unknown>).channelId === channelId
      ) {
        (cfg as Record<string, unknown>).deliveryTarget = null;
        changed = true;
      }
    }
    return changed;
  });
}
