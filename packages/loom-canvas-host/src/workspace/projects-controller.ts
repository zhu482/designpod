import { isDynamicRecord } from "@designpod/canvas-contracts/decoding";
import type { LoomProjectSummary } from "@designpod/canvas-contracts/ipc";
import { pickLocaleText } from "../locale-utils";
import { isPresentationFilePath, presentationDisplayName } from "../presentation";
import { isWebPageFilePath, webPageDisplayName } from "../webpage";
import { isReasoningFilePath, reasoningDisplayName } from "../whiteboard";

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

export const DESIGNPOD_LOCAL_SERVER_ID = "local";
const OPEN_PROJECTS_KEY_PREFIX = "loom:open-projects:";
const ACTIVE_PROJECT_KEY_PREFIX = "loom:active-project:";

function scopedStorageKey(prefix: string, serverId: string, agentId: string): string {
  return `${prefix}${serverId}:${agentId}`;
}

export function readStoredOpenProjectIds(
  serverId: string,
  agentId: string,
  localServerId: string = DESIGNPOD_LOCAL_SERVER_ID,
): string[] | null {
  try {
    let raw = window.localStorage.getItem(
      scopedStorageKey(OPEN_PROJECTS_KEY_PREFIX, serverId, agentId),
    );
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

export function writeStoredOpenProjectIds(
  serverId: string,
  agentId: string,
  ids: readonly string[],
): void {
  try {
    window.localStorage.setItem(
      scopedStorageKey(OPEN_PROJECTS_KEY_PREFIX, serverId, agentId),
      JSON.stringify(ids),
    );
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function readStoredActiveProjectId(serverId: string, agentId: string): string | null {
  try {
    const raw = window.localStorage.getItem(
      scopedStorageKey(ACTIVE_PROJECT_KEY_PREFIX, serverId, agentId),
    );
    return typeof raw === "string" && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function writeStoredActiveProjectId(
  serverId: string,
  agentId: string,
  projectId: string,
): void {
  try {
    window.localStorage.setItem(
      scopedStorageKey(ACTIVE_PROJECT_KEY_PREFIX, serverId, agentId),
      projectId,
    );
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

export function resolveWorkspaceFileDisplayName(
  filePath: string,
  fallbackName?: string,
  locale?: string | null,
): string {
  const rawName = fallbackName || basenameOfWorkspacePath(filePath);
  if (isReasoningFilePath(filePath)) return reasoningDisplayName(filePath, locale);
  if (isPresentationFilePath(filePath)) return presentationDisplayName(filePath, locale);
  if (isWebPageFilePath(filePath)) return webPageDisplayName(filePath, locale);
  return rawName;
}

export function projectCanvasStateRelativePath(projectId: string): string {
  return projectId === "default"
    ? ".loom/canvas-state.json"
    : `.loom/projects/${projectId}/canvas-state.json`;
}

export function parseCanvasCardsFromStateJson(
  projectId: string,
  rawJson: string,
  locale?: string | null,
): LoomCanvasCardSummary[] {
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
      if (format === "presentation") return pickLocaleText(locale, "演示文稿", "Presentation");
      if (kind === "page" || kind === "artifact") return pickLocaleText(locale, "网页", "Webpage");
      if (kind === "text") return pickLocaleText(locale, "文档", "Document");
      if (kind === "sketch") return pickLocaleText(locale, "白板", "Whiteboard");
      if (kind === "image") return pickLocaleText(locale, "图片", "Image");
      if (kind === "video") return pickLocaleText(locale, "视频", "Video");
      if (kind === "storyboard") return pickLocaleText(locale, "分镜", "Storyboard");
      return pickLocaleText(locale, "卡片", "Card");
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
      const imageLabel = pickLocaleText(locale, "图片", "Image");
      for (const item of parsed.workbenchImages) {
        if (!isDynamicRecord(item)) continue;
        pushCard(item.id, item.title ?? item.caption ?? imageLabel, imageLabel);
      }
    }
    return cards;
  } catch {
    return [];
  }
}

export function parseCanvasSelectionEvent(event: Event): LoomSelectedCanvasNode[] | null {
  if (!(event instanceof CustomEvent) || typeof event.detail !== "object" || event.detail === null)
    return null;
  const rawNodes =
    "selectedNodes" in event.detail
      ? (event.detail as { selectedNodes?: unknown }).selectedNodes
      : undefined;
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

export function parseOpenFocusTargetEvent(
  event: Event,
): { projectId: string; filePath: string } | null {
  if (!(event instanceof CustomEvent) || typeof event.detail !== "object" || event.detail === null)
    return null;
  const rec = event.detail as { projectId?: unknown; filePath?: unknown };
  const projectId = typeof rec.projectId === "string" ? rec.projectId : "";
  const filePath = typeof rec.filePath === "string" ? rec.filePath : "";
  if (!projectId) return null;
  return { projectId, filePath };
}

export function formatLoomFocusPrefix(
  target: LoomFocusTarget | null,
  locale?: string | null,
): string | null {
  if (!target) return null;
  if (target.kind === "file") {
    return pickLocaleText(
      locale,
      `[聚焦项目：${target.projectTitle} (projectId: ${target.projectId}) / 作品：${target.filePath}]`,
      `[Focused Project: ${target.projectTitle} (projectId: ${target.projectId}) / Artifact: ${target.filePath}]`,
    );
  }
  return pickLocaleText(
    locale,
    `[聚焦项目：${target.projectTitle} (projectId: ${target.projectId})]`,
    `[Focused Project: ${target.projectTitle} (projectId: ${target.projectId})]`,
  );
}
