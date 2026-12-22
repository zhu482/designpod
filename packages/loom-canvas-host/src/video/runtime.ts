import type { VideoStorylineProject } from "@designpod/canvas-contracts";
import { pickLocaleText } from "../locale-utils";

export function isVideoFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").trim().toLowerCase();
  return /\.(mp4|webm|mov|m4v)$/i.test(normalized);
}

export function isTimelineManifestPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").trim().toLowerCase();
  return /\.(?:timeline|clip)\.json$/i.test(normalized);
}

export function videoDisplayName(filePath: string, locale?: string | null): string {
  const leaf = filePath.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? filePath;
  return (
    leaf.replace(/(\.(?:timeline|clip)\.json|\.[^.]+)$/i, "") ||
    pickLocaleText(locale, "未命名视频", "Untitled Video")
  );
}

function stablePathHash(raw: string): string {
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function videoProjectIdForPath(agentId: string, filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").trim();
  return `loom-video-${stablePathHash(`${agentId}::${normalized}`)}`;
}

export function timelineManifestPathForNode(nodeId: string): string {
  const safeId =
    nodeId
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "timeline";
  return `.loom/video-edits/timeline-${safeId}.timeline.json`;
}

export function videoProjectJsonPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").trim();
  const base =
    videoDisplayName(normalized)
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "video";
  return `.loom/video-edits/${base}-${stablePathHash(normalized)}.video-edit.json`;
}

export interface LoomTimelineManifestClip {
  id: string;
  kind: "image" | "video" | "audio";
  name: string;
  path: string;
  mimeType: string;
  sourceNodeId?: string;
  sourceMemberId?: string;
  sourceHtmlPath?: string;
  derivedFromNodeIds?: string[];
  story?: string;
  subtitle?: string;
  nextFlow?: string;
  start: number;
  sourceIn: number;
  duration: number;
  sourceDuration?: number;
  volume?: number;
  muted?: boolean;
  fit?: "contain" | "cover";
  track?: number;
  playbackRate?: number;
  loop?: boolean;
  fadeIn?: number;
  fadeOut?: number;
}

export interface LoomTimelineManifest {
  kind: "loom-timeline-manifest";
  version: 1;
  nodeId: string;
  title: string;
  width: number;
  height: number;
  clips: LoomTimelineManifestClip[];
  trackStates?: Array<{
    kind: "visual" | "audio";
    index: number;
    locked?: boolean;
    muted?: boolean;
    solo?: boolean;
  }>;
  autoAction?: "export" | "saveToCanvas";
  /** Linked canvas script text card ID synced bidirectionally with storyline prose. */
  scriptNodeId?: string;
  /** Unified v2 storyline embedded alongside manifest clips for lossless round-trip editing. */
  storyline?: VideoStorylineProject;
}

export interface LoomProjectMediaItem {
  path: string;
  name: string;
  kind: "image" | "video" | "audio";
  mimeType: string;
  thumbUrl?: string;
}

export const DESIGNPOD_VIDEO_EXPORTED_EVENT = "loom:video-exported-to-canvas";

export interface LoomVideoExportedDetail {
  agentId: string;
  projectId: string;
  sourceVideoPath: string;
  sourceNodeId?: string;
  exportedPath: string;
  title: string;
  mimeType: string;
  width?: number;
  height?: number;
  createdAt: number;
}

export function dispatchVideoExportedToCanvas(detail: LoomVideoExportedDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<LoomVideoExportedDetail>(DESIGNPOD_VIDEO_EXPORTED_EVENT, { detail }),
  );
}

export const DESIGNPOD_TIMELINE_SAVED_EVENT = "loom:timeline-saved";

export interface LoomTimelineSavedDetail {
  agentId: string;
  filePath: string;
  nodeId?: string;
  title: string;
  width: number;
  height: number;
  clips: LoomTimelineManifestClip[];
  trackStates?: LoomTimelineManifest["trackStates"];
  scriptNodeId?: string;
  scriptMarkdown?: string;
  savedAt: number;
}

export function dispatchTimelineSavedToCanvas(detail: LoomTimelineSavedDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<LoomTimelineSavedDetail>(DESIGNPOD_TIMELINE_SAVED_EVENT, { detail }),
  );
}
