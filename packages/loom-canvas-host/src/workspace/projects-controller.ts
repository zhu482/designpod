import { isDynamicRecord } from "@loom/contracts/decoding";
import type { LoomProjectSummary } from "@loom/contracts/ipc";
import { isReasoningFilePath, reasoningDisplayName } from "../blocksuite";
import { isPresentationFilePath, presentationDisplayName } from "../presentation";
import { isWebPageFilePath, webPageDisplayName } from "../webpage";

export interface LoomSelectedCanvasNode {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
}

export type LoomFocusTarget =
  | {
      readonly kind: "project";
      readonly projectId: string;
      readonly projectTitle: string;
      readonly selectedNodes?: readonly LoomSelectedCanvasNode[];
    }
  | {
      readonly kind: "file";
      readonly projectId: string;
      readonly projectTitle: string;
      readonly fileName: string;
      readonly filePath: string;
    };

export interface LoomCanvasCardSummary {
  id: string;
  title: string;
  kindLabel: string;
}

export const LOOM_LOCAL_SERVER_ID = "local";
const OPEN_PROJECTS_KEY_PREFIX = "loom:open-projects:";
const ACTIVE_PROJECT_KEY_PREFIX = "loom:active-project:";

function scopedStorageKey(prefix: string, serverId: string, agentId: string): string {
  return `${prefix}${serverId}:${agentId}`;
}

export function readStoredOpenProjectIds(
  serverId: string,
  agentId: string,
  localServerId: string = LOOM_LOCAL_SERVER_ID,
): string[] | null {
  try {
    let raw = window.localStorage.getItem(scopedStorageKey(OPEN_PROJECTS_KEY_PREFIX, serverId, agentId));
    if (raw === null && serverId === localServerId) {
      raw = window.localStorage.getItem(`${OPEN_PROJECTS_KEY_PREFIX}${agentId}`);
    }
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.length > 0)
      : null;
  } catch {
    return null;
  }
}

export function writeStoredOpenProjectIds(serverId: string, agentId: string, ids: readonly string[]): void {
  try {
    window.localStorage.setItem(scopedStorageKey(OPEN_PROJECTS_KEY_PREFIX, serverId, agentId), JSON.stringify(ids));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function readStoredActiveProjectId(serverId: string, agentId: string): string | null {
  try {
    const raw = window.localStorage.getItem(scopedStorageKey(ACTIVE_PROJECT_KEY_PREFIX, serverId, agentId));
    return typeof raw === "string" && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function writeStoredActiveProjectId(serverId: string, agentId: string, projectId: string): void {
  try {
    window.localStorage.setItem(scopedStorageKey(ACTIVE_PROJECT_KEY_PREFIX, serverId, agentId), projectId);
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function sanitizeOpenProjectIds(
  candidates: readonly string[] | null,
  projects: readonly LoomProjectSummary[],
  activeId: string,
  ensureActiveIfEmpty: boolean,
): string[] {
  const valid = new Set(projects.map((item) => item.id));
  const seen = new Set<string>();
  const ordered: string[] = [];
  if (candidates !== null) {
    for (const id of candidates) {
      if (valid.has(id) && !seen.has(id)) {
        seen.add(id);
        ordered.push(id);
      }
    }
    if (ensureActiveIfEmpty && valid.has(activeId) && !seen.has(activeId)) {
      ordered.push(activeId);
    }
    return ordered;
  }
  if (valid.has(activeId)) {
    ordered.push(activeId);
  } else if (projects[0]) {
    ordered.push(projects[0].id);
  }
  return ordered;
}

export function basenameOfWorkspacePath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const leaf = normalized.split("/").filter(Boolean).at(-1);
  return leaf || filePath;
}

export function resolveWorkspaceFileDisplayName(filePath: string, fallbackName?: string): string {
  const rawName = fallbackName || basenameOfWorkspacePath(filePath);
  if (isReasoningFilePath(filePath)) return reasoningDisplayName(filePath);
  if (isPresentationFilePath(filePath)) return presentationDisplayName(filePath);
  if (isWebPageFilePath(filePath)) return webPageDisplayName(filePath);
  return rawName;
}

export function projectCanvasStateRelativePath(projectId: string): string {
  return projectId === "default" ? ".loom/canvas-state.json" : `.loom/projects/${projectId}/canvas-state.json`;
}

export function parseCanvasCardsFromStateJson(projectId: string, rawJson: string): LoomCanvasCardSummary[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!isDynamicRecord(parsed)) return [];
    const cards: LoomCanvasCardSummary[] = [];
    const seen = new Set<string>();
    const pushCard = (id: unknown, title: unknown, kindLabel: string) => {
      if (typeof id !== "string" || !id.trim() || seen.has(id)) return;
      seen.add(id);
      const cleanTitle = typeof title === "string" && title.trim() ? title.trim() : id;
      cards.push({ id: `${projectId}/${id}`, title: cleanTitle, kindLabel });
    };
    const kindMap = (kind: unknown, format: unknown) => {
      if (format === "presentation") return "演示文稿";
      if (kind === "page" || kind === "artifact") return "网页";
      if (kind === "text") return "文档";
      if (kind === "sketch") return "白板";
      if (kind === "image") return "图片";
      if (kind === "video") return "视频";
      if (kind === "storyboard") return "分镜";
      return "卡片";
    };
    if (Array.isArray(parsed.workbenchBasicNodes)) {
      for (const item of parsed.workbenchBasicNodes) {
        if (!isDynamicRecord(item)) continue;
        pushCard(item.id, item.title, kindMap(item.kind, item.format));
      }
    }
    if (Array.isArray(parsed.workbenchInstances)) {
      for (const item of parsed.workbenchInstances) {
        if (!isDynamicRecord(item)) continue;
        pushCard(item.id, item.title, kindMap("page", item.format));
      }
    }
    if (Array.isArray(parsed.workbenchImages)) {
      for (const item of parsed.workbenchImages) {
        if (!isDynamicRecord(item)) continue;
        pushCard(item.id, item.title ?? item.caption ?? "图片", "图片");
      }
    }
    return cards;
  } catch {
    return [];
  }
}

export function parseCanvasSelectionEvent(event: Event): LoomSelectedCanvasNode[] | null {
  if (!(event instanceof CustomEvent) || typeof event.detail !== "object" || event.detail === null) return null;
  const rawNodes = "selectedNodes" in event.detail ? (event.detail as { selectedNodes?: unknown }).selectedNodes : undefined;
  if (!Array.isArray(rawNodes)) return null;
  const next: LoomSelectedCanvasNode[] = [];
  for (const item of rawNodes) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as { id?: unknown; title?: unknown; kind?: unknown };
    const id = typeof rec.id === "string" ? rec.id : "";
    const title = typeof rec.title === "string" ? rec.title : "";
    const kind = typeof rec.kind === "string" ? rec.kind : "card";
    if (id) next.push({ id, title: title || id, kind });
  }
  return next;
}

export function parseOpenFocusTargetEvent(event: Event): { projectId: string; filePath: string } | null {
  if (!(event instanceof CustomEvent) || typeof event.detail !== "object" || event.detail === null) return null;
  const rec = event.detail as { projectId?: unknown; filePath?: unknown };
  const projectId = typeof rec.projectId === "string" ? rec.projectId : "";
  const filePath = typeof rec.filePath === "string" ? rec.filePath : "";
  if (!projectId) return null;
  return { projectId, filePath };
}

export function formatLoomFocusPrefix(target: LoomFocusTarget | null): string | null {
  if (!target) return null;
  if (target.kind === "file") {
    return `[聚焦项目：${target.projectTitle} (projectId: ${target.projectId}) / 作品：${target.filePath}]`;
  }
  return `[聚焦项目：${target.projectTitle} (projectId: ${target.projectId})]`;
}
