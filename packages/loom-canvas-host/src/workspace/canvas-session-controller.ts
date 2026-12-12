import { latestCanvasAgentReply } from "@designpod/canvas-contracts/chat";
import type {
  LoomCanvasFileEntry,
  LoomPersonalAsset,
  LoomPersonalAssetKind,
  LoomPersonalAssetPatchInput,
} from "@designpod/canvas-contracts/ipc";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import { getDefaultNewPresentationHtml } from "../presentation";
import type {
  LoomArtifactGenerationBinding,
  LoomCanvasArtifactGenerationResult,
  LoomCanvasTextGenerationResult,
  LoomTextGenerationBinding,
} from "../types";
import { getDefaultNewWebpageHtml } from "../webpage";
import { isReasoningFilePath } from "../whiteboard";

export interface PendingCanvasTextTask {
  binding: LoomTextGenerationBinding;
  baselineIds: ReadonlySet<string>;
  createdAt: number;
  sawWorking: boolean;
}

interface PersistedPendingCanvasTextTask {
  binding: LoomTextGenerationBinding;
  baselineIds: string[];
  createdAt: number;
}

export interface PendingCanvasArtifactTask {
  binding: LoomArtifactGenerationBinding;
  lastMtimeMs: number;
  revision: number;
  createdAt?: number | undefined;
  sawWorking?: boolean | undefined;
}

export interface PendingPersonalAssetSaveDraft {
  draftId: string;
  agentId: string;
  name: string;
  filename: string;
  kind: LoomPersonalAssetKind;
  mime: string;
  size?: number | undefined;
  sourcePath?: string | undefined;
  nodeId?: string | undefined;
  text?: string | undefined;
  url?: string | undefined;
  previewUrl?: string | undefined;
  fetchedBase64?: string | undefined;
  resolve?: ((saved: boolean) => void) | undefined;
  reject?: ((error: Error) => void) | undefined;
}

const PENDING_TEXT_STORAGE_PREFIX = "loom:pending-canvas-text:";
const PENDING_ARTIFACT_STORAGE_PREFIX = "loom:pending-canvas-artifact:";
const PENDING_TEXT_TTL_MS = 30 * 60 * 1000;

export function readPersistedPendingArtifacts(
  agentId: string,
  projectId: string,
): PendingCanvasArtifactTask[] {
  if (!agentId || !projectId) return [];
  try {
    const raw = window.sessionStorage.getItem(
      `${PENDING_ARTIFACT_STORAGE_PREFIX}${agentId}:${projectId}`,
    );
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    const tasks: PendingCanvasArtifactTask[] = [];
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const rec = item as {
        binding?: unknown;
        lastMtimeMs?: unknown;
        revision?: unknown;
        createdAt?: unknown;
      };
      const createdAt = typeof rec.createdAt === "number" ? rec.createdAt : 0;
      if (createdAt > 0 && now - createdAt > PENDING_TEXT_TTL_MS) continue;
      if (typeof rec.binding !== "object" || rec.binding === null) continue;
      const binding = rec.binding as LoomArtifactGenerationBinding;
      if (typeof binding.requestId !== "string" || typeof binding.nodeId !== "string") continue;
      tasks.push({
        binding,
        lastMtimeMs: typeof rec.lastMtimeMs === "number" ? rec.lastMtimeMs : 0,
        revision: typeof rec.revision === "number" ? rec.revision : 0,
        createdAt: createdAt || now,
        sawWorking: false,
      });
    }
    return tasks;
  } catch {
    return [];
  }
}

export function writePersistedPendingArtifacts(
  agentId: string,
  projectId: string,
  tasks: readonly PendingCanvasArtifactTask[],
): void {
  if (!agentId || !projectId) return;
  const key = `${PENDING_ARTIFACT_STORAGE_PREFIX}${agentId}:${projectId}`;
  try {
    if (tasks.length === 0) {
      window.sessionStorage.removeItem(key);
      return;
    }
    const serialized = tasks.map((task) => ({
      binding: task.binding,
      lastMtimeMs: task.lastMtimeMs,
      revision: task.revision,
      createdAt: task.createdAt ?? Date.now(),
    }));
    window.sessionStorage.setItem(key, JSON.stringify(serialized));
  } catch {
    // Ignore storage quota errors.
  }
}

export function readPersistedPendingTexts(
  agentId: string,
  projectId: string,
): PendingCanvasTextTask[] {
  if (!agentId || !projectId) return [];
  try {
    const raw = window.sessionStorage.getItem(
      `${PENDING_TEXT_STORAGE_PREFIX}${agentId}:${projectId}`,
    );
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    const tasks: PendingCanvasTextTask[] = [];
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const rec = item as { createdAt?: unknown; binding?: unknown; baselineIds?: unknown };
      const createdAt = typeof rec.createdAt === "number" ? rec.createdAt : 0;
      if (now - createdAt > PENDING_TEXT_TTL_MS) continue;
      if (
        typeof rec.binding !== "object" ||
        rec.binding === null ||
        !Array.isArray(rec.baselineIds)
      )
        continue;
      const binding = rec.binding as LoomTextGenerationBinding;
      if (typeof binding.requestId !== "string" || typeof binding.nodeId !== "string") continue;
      tasks.push({
        binding,
        baselineIds: new Set(
          rec.baselineIds.filter((id: unknown): id is string => typeof id === "string"),
        ),
        createdAt,
        sawWorking: false,
      });
    }
    return tasks;
  } catch {
    return [];
  }
}

export function writePersistedPendingTexts(
  agentId: string,
  projectId: string,
  tasks: readonly PendingCanvasTextTask[],
): void {
  if (!agentId || !projectId) return;
  const key = `${PENDING_TEXT_STORAGE_PREFIX}${agentId}:${projectId}`;
  try {
    if (tasks.length === 0) {
      window.sessionStorage.removeItem(key);
      return;
    }
    const serialized: PersistedPendingCanvasTextTask[] = tasks.map((task) => ({
      binding: task.binding,
      baselineIds: [...task.baselineIds],
      createdAt: task.createdAt,
    }));
    window.sessionStorage.setItem(key, JSON.stringify(serialized));
  } catch {
    // Ignore storage quota errors.
  }
}

export function reconcilePendingTextTasks<
  TMessage extends {
    id: string;
    author: string;
    body: string;
    kind?: string | undefined;
    streaming?: boolean;
  },
>(input: {
  tasks: PendingCanvasTextTask[];
  messages: readonly TMessage[];
  working: boolean;
  wasWorking: boolean;
  now?: number | undefined;
  locale?: string | null;
}): {
  resolved: LoomCanvasTextGenerationResult[];
  remaining: PendingCanvasTextTask[];
} {
  const resolved: LoomCanvasTextGenerationResult[] = [];
  const remaining: PendingCanvasTextTask[] = [];
  const now = input.now ?? Date.now();

  for (const task of input.tasks) {
    if (input.working) task.sawWorking = true;
    const reply = latestCanvasAgentReply(input.messages, task.baselineIds);
    if (reply) {
      if (reply.kind === "error") {
        resolved.push({
          binding: task.binding,
          assistantMessageId: reply.id,
          status: "failed",
          error:
            reply.body.trim() ||
            pickLocaleText(input.locale, "生成失败，请重试", "Generation failed, please retry"),
        });
      } else {
        resolved.push({
          binding: task.binding,
          assistantMessageId: reply.id,
          status: "succeeded",
          content: reply.body,
        });
      }
      continue;
    }
    const turnEndedWithoutReply =
      !input.working && (input.wasWorking || task.sawWorking || now - task.createdAt > 12_000);
    if (turnEndedWithoutReply) {
      resolved.push({
        binding: task.binding,
        assistantMessageId: "interrupted",
        status: "failed",
        error: pickLocaleText(
          input.locale,
          "本次生成已中断或未返回有效内容，可直接重试",
          "Generation was interrupted or returned no content; please retry",
        ),
      });
    } else {
      remaining.push(task);
    }
  }

  return { resolved, remaining };
}

export async function pollPendingArtifactTasks(input: {
  tasks: readonly PendingCanvasArtifactTask[];
  working: boolean;
  statFile: (path: string) => Promise<{ exists: boolean; mtimeMs: number } | null>;
  isAborted?: () => boolean;
  now?: number | undefined;
  locale?: string | null;
}): Promise<{
  aborted: boolean;
  remaining: PendingCanvasArtifactTask[];
  progressUpdates: LoomCanvasArtifactGenerationResult[];
  settledResults: LoomCanvasArtifactGenerationResult[];
}> {
  const settledResults: LoomCanvasArtifactGenerationResult[] = [];
  const progressUpdates: LoomCanvasArtifactGenerationResult[] = [];
  const remaining: PendingCanvasArtifactTask[] = [];
  const now = input.now ?? Date.now();

  for (const rawItem of input.tasks) {
    const item: PendingCanvasArtifactTask = { ...rawItem };
    if (input.working) item.sawWorking = true;
    const outputPath = item.binding.outputPath;
    const turnFinished =
      !input.working &&
      (item.sawWorking === true || (item.createdAt !== undefined && now - item.createdAt > 15_000));
    if (!outputPath) {
      if (turnFinished || (!input.working && item.createdAt === undefined)) {
        settledResults.push({
          binding: item.binding,
          assistantMessageId: item.binding.requestId,
          status: "succeeded",
        });
      } else {
        remaining.push(item);
      }
      continue;
    }

    const stat = await input.statFile(outputPath).catch(() => null);
    if (input.isAborted?.()) {
      return {
        aborted: true,
        remaining: [...input.tasks],
        progressUpdates: [],
        settledResults: [],
      };
    }

    if (stat?.exists) {
      const changed = stat.mtimeMs !== item.lastMtimeMs;
      if (changed) {
        item.lastMtimeMs = stat.mtimeMs;
        item.revision += 1;
      }
      if (turnFinished || (!input.working && item.createdAt === undefined)) {
        settledResults.push({
          binding: item.binding,
          assistantMessageId: item.binding.requestId,
          status: "succeeded",
          previewRevision: Math.max(1, item.revision),
          outputPath,
        });
        continue;
      }
      if (changed) {
        progressUpdates.push({
          binding: item.binding,
          assistantMessageId: item.binding.requestId,
          status: "running",
          previewRevision: item.revision,
          outputPath,
        });
      }
    } else if (turnFinished) {
      settledResults.push({
        binding: item.binding,
        assistantMessageId: item.binding.requestId,
        status: "failed",
        error: pickLocaleText(
          input.locale,
          "本次未生成目标文件，可在对话中查看原因或直接重试",
          "Target file was not generated; check the chat for details or retry",
        ),
        outputPath,
      });
      continue;
    }
    remaining.push(item);
  }

  return { aborted: false, remaining, progressUpdates, settledResults };
}

export function toHostLocale(appLocale: string): string {
  if (appLocale === "zh") return "zh-CN";
  return appLocale || "zh-CN";
}

export function isVisibleWorkspaceFile(filePath: string): boolean {
  const segments = filePath.replace(/\\/g, "/").split("/").filter(Boolean);
  return segments.length > 0 && !segments.some((segment) => segment.startsWith("."));
}

export function topRecentVisibleWorkspaceFiles(
  files: readonly LoomCanvasFileEntry[],
  limit = 7,
): LoomCanvasFileEntry[] {
  return files
    .filter((entry) => isVisibleWorkspaceFile(entry.path))
    .slice()
    .sort((left, right) => right.mtimeMs - left.mtimeMs)
    .slice(0, limit);
}

export function toCanvasFileKind(
  asset: LoomPersonalAsset,
): "image" | "video" | "audio" | "text" | "html" | "presentation" | "document" | "sketch" {
  const latestName = asset.versions.at(-1)?.filename ?? asset.source.filename ?? "";
  if (isReasoningFilePath(latestName) || /\.(?:reasoning|sketch)\.json$/i.test(latestName)) {
    return "sketch";
  }
  if (
    asset.kind === "image" ||
    asset.kind === "video" ||
    asset.kind === "audio" ||
    asset.kind === "text"
  ) {
    return asset.kind;
  }
  if (asset.kind === "webpage") return "html";
  if (asset.kind === "slides") return "presentation";
  return "document";
}

import { arrayBufferToBase64Chunked } from "../panels/shared";

export { arrayBufferToBase64Chunked };

export function mergeDraftAssetPatch(
  current: LoomPersonalAsset,
  patch: LoomPersonalAssetPatchInput,
): LoomPersonalAsset {
  const nextSource =
    patch.agentId === null
      ? (() => {
          const { projectId: _removed, ...rest } = current.source;
          return rest;
        })()
      : patch.agentId !== undefined
        ? { ...current.source, projectId: patch.agentId }
        : current.source;
  return {
    ...current,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.parentId !== undefined ? { parentId: patch.parentId } : {}),
    ...(patch.spaceId !== undefined ? { spaceId: patch.spaceId } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.style !== undefined ? { style: patch.style } : {}),
    ...(patch.usage !== undefined ? { usage: patch.usage } : {}),
    ...(patch.ocrText !== undefined ? { ocrText: patch.ocrText } : {}),
    ...(patch.tags !== undefined ? { tags: [...patch.tags] } : {}),
    ...(patch.aiTags !== undefined ? { aiTags: [...patch.aiTags] } : {}),
    ...(patch.favorite !== undefined ? { favorite: patch.favorite } : {}),
    ...(patch.rating !== undefined ? { rating: patch.rating } : {}),
    ...(patch.prompt !== undefined ? { prompt: patch.prompt } : {}),
    source: nextSource,
    updatedAt: Date.now(),
    revision: current.revision + 1,
  };
}

export function buildInitialDraftPersonalAsset(
  draft: PendingPersonalAssetSaveDraft,
  existing?: LoomPersonalAsset | undefined,
  now = Date.now(),
): LoomPersonalAsset {
  return {
    id: existing?.id ?? draft.draftId,
    owner: "local-personal",
    kind: draft.kind,
    name: existing?.name || draft.name,
    parentId: existing?.parentId ?? null,
    spaceId: existing?.spaceId ?? "default",
    description: existing?.description ?? "",
    ...(existing?.style ? { style: existing.style } : {}),
    ...(existing?.usage ? { usage: existing.usage } : {}),
    ...(existing?.ocrText ? { ocrText: existing.ocrText } : {}),
    tags: existing ? [...existing.tags] : [],
    ...(existing?.aiTags ? { aiTags: [...existing.aiTags] } : {}),
    ...(existing?.prompt ? { prompt: existing.prompt } : {}),
    favorite: existing?.favorite ?? false,
    source: {
      projectId: draft.agentId,
      ...(draft.sourcePath ? { filename: draft.sourcePath } : { filename: draft.filename }),
      ...(draft.nodeId ? { nodeId: draft.nodeId } : {}),
      ...(draft.url && /^https?:\/\//i.test(draft.url) ? { url: draft.url } : {}),
    },
    versions: [
      {
        id: existing?.versions.at(-1)?.id ?? "draft-v1",
        hash: "draft",
        filename: draft.filename,
        mime: draft.mime,
        size: draft.size ?? (draft.text !== undefined ? draft.text.length : 0),
        createdAt: now,
      },
    ],
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
    revision: 1,
  };
}

export type NewWorkspaceArtifactKind =
  | "document"
  | "reasoning"
  | "webpage"
  | "presentation"
  | "clip";

export async function createUniqueWorkspaceArtifactFile(input: {
  kind: NewWorkspaceArtifactKind;
  locale: string;
  listExistingPaths: () => Promise<readonly string[]>;
  writeTextFile: (path: string, content: string) => Promise<void>;
}): Promise<string> {
  const isEn = !isZhLocale(input.locale);
  let dir = "";
  let baseName = "";
  let ext = "";
  let initialContent = "";

  switch (input.kind) {
    case "document":
      baseName = isEn ? "Untitled" : "未命名文档";
      ext = ".md";
      initialContent = "";
      break;
    case "reasoning":
      baseName = isEn ? "Whiteboard" : "未命名白板";
      ext = ".reasoning.json";
      initialContent = "{}\n";
      break;
    case "webpage":
      dir = "outputs/pages/";
      baseName = isEn ? "Untitled-Page" : "未命名网页";
      ext = ".html";
      initialContent = getDefaultNewWebpageHtml(input.locale);
      break;
    case "presentation":
      dir = "outputs/presentations/";
      baseName = isEn ? "Untitled-Deck" : "未命名演示";
      ext = ".html";
      initialContent = getDefaultNewPresentationHtml(input.locale);
      break;
    case "clip":
      dir = "outputs/videos/";
      baseName = isEn ? "Untitled-Clip" : "未命名剪辑";
      ext = ".timeline.json";
      break;
  }

  const existingPaths = new Set((await input.listExistingPaths()).map((p) => p.toLowerCase()));
  let finalStem = baseName;
  let candidate = `${dir}${finalStem}${ext}`;
  let suffix = 2;
  while (existingPaths.has(candidate.toLowerCase())) {
    finalStem = `${baseName}-${suffix}`;
    candidate = `${dir}${finalStem}${ext}`;
    suffix += 1;
  }
  if (input.kind === "clip") {
    initialContent = JSON.stringify(
      {
        kind: "loom-timeline-manifest",
        version: 1,
        nodeId: "",
        title: finalStem,
        width: 1920,
        height: 1080,
        clips: [],
      },
      null,
      2,
    );
  }
  await input.writeTextFile(candidate, initialContent);
  return candidate;
}
