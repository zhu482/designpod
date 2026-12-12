import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  LoomCanvasRecord,
  LoomProjectBrief,
  LoomProjectCoverPreview,
  LoomProjectDecision,
  LoomProjectDecisionSource,
  LoomProjectDeliverable,
  LoomProjectDeliverableBreakdown,
  LoomProjectDeliverableKind,
  LoomProjectMeta,
  LoomProjectMetaPatchInput,
  LoomProjectStage,
  LoomProjectTodo,
} from "@designpod/canvas-contracts/ipc";
import { isDynamicRecord, isMissingFileError } from "./fs-utils.js";

export const PROJECT_META_FILE = "project-meta.json";

export const DESIGNPOD_PROJECT_STAGES: readonly LoomProjectStage[] = [
  "brief",
  "explore",
  "review",
  "deliver",
  "archived",
];

export const DESIGNPOD_PROJECT_STAGE_LABELS: Readonly<Record<LoomProjectStage, string>> = {
  brief: "立项对齐",
  explore: "方案探索",
  review: "评审打磨",
  deliver: "交付上线",
  archived: "复盘归档",
};

const VALID_STAGES = new Set<string>(DESIGNPOD_PROJECT_STAGES);
const VALID_DELIVERABLE_KINDS = new Set<string>([
  "doc",
  "page",
  "presentation",
  "image",
  "video",
  "storyboard",
  "sketch",
  "clip",
  "other",
]);

export function parseProjectStage(value: unknown): LoomProjectStage | null {
  if (typeof value !== "string") return null;
  const clean = value.trim().toLowerCase();
  if (VALID_STAGES.has(clean)) return clean as LoomProjectStage;
  switch (value.trim()) {
    case "立项":
    case "立项对齐":
      return "brief";
    case "探索":
    case "方案探索":
      return "explore";
    case "评审":
    case "评审打磨":
      return "review";
    case "交付":
    case "交付上线":
      return "deliver";
    case "归档":
    case "复盘":
    case "复盘归档":
      return "archived";
    default:
      return null;
  }
}

export function parseDeliverableKind(value: unknown): LoomProjectDeliverableKind {
  if (typeof value === "string" && VALID_DELIVERABLE_KINDS.has(value)) {
    return value as LoomProjectDeliverableKind;
  }
  if (value === "text") return "doc";
  if (value === "visual" || value === "artifact") return "image";
  return "other";
}

export function inferDeliverableKindFromCanvasNode(
  kind: string,
  artifactFormat?: string,
): LoomProjectDeliverableKind {
  if (kind === "page" || kind === "artifact") {
    return artifactFormat === "presentation" ? "presentation" : "page";
  }
  switch (kind) {
    case "text":
      return "doc";
    case "image":
    case "visual":
      return "image";
    case "video":
      return "video";
    case "storyboard":
      return "storyboard";
    case "sketch":
      return "sketch";
    case "clip":
      return "clip";
    default:
      return "other";
  }
}

export function createDefaultProjectMeta(projectId: string, cardCount = 0): LoomProjectMeta {
  return {
    version: 1,
    projectId,
    stage: cardCount > 0 ? "explore" : "brief",
    brief: {
      goal: "",
      audience: "",
      styleNotes: "",
      targetDeliverables: [],
    },
    todos: [],
    deliverables: [],
    decisions: [],
    updatedAt: new Date(0).toISOString(),
  };
}

function cleanStr(value: unknown, maxLen = 400): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function normalizeBrief(value: unknown): LoomProjectBrief {
  const rec = isDynamicRecord(value) ? value : {};
  const rawTargets = Array.isArray(rec.targetDeliverables) ? rec.targetDeliverables : [];
  const targetDeliverables = rawTargets
    .map((item) => cleanStr(item, 120))
    .filter((item) => item.length > 0)
    .slice(0, 40);
  return {
    goal: cleanStr(rec.goal, 800),
    audience: cleanStr(rec.audience, 300),
    styleNotes: cleanStr(rec.styleNotes, 600),
    targetDeliverables,
  };
}

function normalizeTodos(value: unknown, fallbackTime: string): LoomProjectTodo[] {
  if (!Array.isArray(value)) return [];
  const out: LoomProjectTodo[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!isDynamicRecord(item)) continue;
    const text = cleanStr(item.text, 240);
    if (!text) continue;
    const id = cleanStr(item.id, 64) || `todo-${randomUUID().slice(0, 8)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const cardId = cleanStr(item.cardId, 120);
    out.push({
      id,
      text,
      done: item.done === true,
      ...(cardId ? { cardId } : {}),
      createdAt: cleanStr(item.createdAt, 64) || fallbackTime,
      updatedAt: cleanStr(item.updatedAt, 64) || fallbackTime,
    });
    if (out.length >= 100) break;
  }
  return out;
}

function normalizeDeliverables(value: unknown, fallbackTime: string): LoomProjectDeliverable[] {
  if (!Array.isArray(value)) return [];
  const out: LoomProjectDeliverable[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!isDynamicRecord(item)) continue;
    const cardId = cleanStr(item.cardId, 120);
    if (!cardId || seen.has(cardId)) continue;
    seen.add(cardId);
    const title = cleanStr(item.title, 200) || cardId;
    const filePath = cleanStr(item.filePath, 500);
    const note = cleanStr(item.note, 300);
    out.push({
      cardId,
      title,
      kind: parseDeliverableKind(item.kind),
      ...(filePath ? { filePath } : {}),
      markedAt: cleanStr(item.markedAt, 64) || fallbackTime,
      ...(note ? { note } : {}),
    });
    if (out.length >= 200) break;
  }
  return out;
}

function parseDecisionSource(value: unknown): LoomProjectDecisionSource | undefined {
  if (
    value === "conversation" ||
    value === "canvas" ||
    value === "doc" ||
    value === "feedback" ||
    value === "manual"
  ) {
    return value;
  }
  return undefined;
}

function normalizeDecisions(value: unknown, fallbackTime: string): LoomProjectDecision[] {
  if (!Array.isArray(value)) return [];
  const out: LoomProjectDecision[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!isDynamicRecord(item)) continue;
    const summary = cleanStr(item.summary, 400);
    if (!summary) continue;
    const id = cleanStr(item.id, 64) || `dec-${randomUUID().slice(0, 8)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const kind =
      item.kind === "conclusion" || item.kind === "avoid" || item.kind === "decision"
        ? item.kind
        : "decision";
    const status = item.status === "deprecated" ? "deprecated" : "active";
    const source = parseDecisionSource(item.source);
    const evidenceCardId = cleanStr(item.evidenceCardId, 120);
    out.push({
      id,
      summary,
      kind,
      status,
      ...(source ? { source } : {}),
      ...(evidenceCardId ? { evidenceCardId } : {}),
      createdAt: cleanStr(item.createdAt, 64) || fallbackTime,
    });
    if (out.length >= 100) break;
  }
  return out;
}

export function normalizeProjectMeta(
  raw: unknown,
  projectId: string,
  cardCount = 0,
): LoomProjectMeta {
  const fallback = createDefaultProjectMeta(projectId, cardCount);
  if (!isDynamicRecord(raw)) return fallback;
  const now = new Date().toISOString();
  const updatedAt = cleanStr(raw.updatedAt, 64) || fallback.updatedAt;
  const stage = parseProjectStage(raw.stage) ?? fallback.stage;
  return {
    version: 1,
    projectId,
    stage,
    brief: normalizeBrief(raw.brief),
    todos: normalizeTodos(raw.todos, updatedAt === fallback.updatedAt ? now : updatedAt),
    deliverables: normalizeDeliverables(raw.deliverables, updatedAt === fallback.updatedAt ? now : updatedAt),
    decisions: normalizeDecisions(raw.decisions, updatedAt === fallback.updatedAt ? now : updatedAt),
    updatedAt,
  };
}

export function applyProjectMetaPatch(
  current: LoomProjectMeta,
  patch: Omit<LoomProjectMetaPatchInput, "serverId" | "agentId" | "projectId">,
): LoomProjectMeta {
  const now = new Date().toISOString();
  let stage = current.stage;
  let brief = current.brief;
  let todos = [...current.todos];
  let deliverables = [...current.deliverables];
  let decisions = [...current.decisions];

  if (patch.stage !== undefined) {
    const parsedStage = parseProjectStage(patch.stage);
    if (parsedStage) stage = parsedStage;
  }

  if (patch.brief !== undefined) {
    brief = normalizeBrief({
      goal: patch.brief.goal !== undefined ? patch.brief.goal : brief.goal,
      audience: patch.brief.audience !== undefined ? patch.brief.audience : brief.audience,
      styleNotes: patch.brief.styleNotes !== undefined ? patch.brief.styleNotes : brief.styleNotes,
      targetDeliverables:
        patch.brief.targetDeliverables !== undefined
          ? patch.brief.targetDeliverables
          : brief.targetDeliverables,
    });
  }

  if (patch.todos !== undefined) {
    todos = normalizeTodos(patch.todos, now);
  }
  if (patch.addTodo !== undefined) {
    const text = cleanStr(patch.addTodo.text, 240);
    if (text) {
      const cardId = cleanStr(patch.addTodo.cardId, 120);
      todos.push({
        id: `todo-${randomUUID().slice(0, 8)}`,
        text,
        done: false,
        ...(cardId ? { cardId } : {}),
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  if (patch.toggleTodoId !== undefined) {
    todos = todos.map((item) =>
      item.id === patch.toggleTodoId ? { ...item, done: !item.done, updatedAt: now } : item,
    );
  }
  if (patch.removeTodoId !== undefined) {
    todos = todos.filter((item) => item.id !== patch.removeTodoId);
  }

  if (patch.deliverables !== undefined) {
    deliverables = normalizeDeliverables(patch.deliverables, now);
  }
  if (patch.upsertDeliverable !== undefined) {
    const cardId = cleanStr(patch.upsertDeliverable.cardId, 120);
    if (cardId) {
      const title = cleanStr(patch.upsertDeliverable.title, 200) || cardId;
      const kind = parseDeliverableKind(patch.upsertDeliverable.kind);
      const filePath = cleanStr(patch.upsertDeliverable.filePath, 500);
      const note = cleanStr(patch.upsertDeliverable.note, 300);
      const existing = deliverables.find((item) => item.cardId === cardId);
      const nextItem: LoomProjectDeliverable = {
        cardId,
        title,
        kind,
        ...(filePath ? { filePath } : existing?.filePath ? { filePath: existing.filePath } : {}),
        markedAt: existing?.markedAt ?? now,
        ...(note ? { note } : existing?.note ? { note: existing.note } : {}),
      };
      deliverables = [...deliverables.filter((item) => item.cardId !== cardId), nextItem];
    }
  }
  if (patch.removeDeliverableCardId !== undefined) {
    deliverables = deliverables.filter((item) => item.cardId !== patch.removeDeliverableCardId);
  }

  if (patch.decisions !== undefined) {
    decisions = normalizeDecisions(patch.decisions, now);
  }
  if (patch.addDecision !== undefined) {
    const summary = cleanStr(patch.addDecision.summary, 400);
    if (summary) {
      const kind: LoomProjectDecision["kind"] =
        patch.addDecision.kind === "conclusion" || patch.addDecision.kind === "avoid"
          ? patch.addDecision.kind
          : "decision";
      const source = parseDecisionSource(patch.addDecision.source);
      const evidenceCardId = cleanStr(patch.addDecision.evidenceCardId, 120);
      const nextDecision: LoomProjectDecision = {
        id: `dec-${randomUUID().slice(0, 8)}`,
        summary,
        kind,
        status: "active",
        ...(source ? { source } : {}),
        ...(evidenceCardId ? { evidenceCardId } : {}),
        createdAt: now,
      };
      decisions = [nextDecision, ...decisions].slice(0, 100);
    }
  }
  if (patch.updateDecisionStatus !== undefined) {
    const { id, status } = patch.updateDecisionStatus;
    decisions = decisions.map((item) => (item.id === id ? { ...item, status } : item));
  }

  return {
    version: 1,
    projectId: current.projectId,
    stage,
    brief,
    todos,
    deliverables,
    decisions,
    updatedAt: now,
  };
}

export function countCanvasOutputsBreakdown(state: LoomCanvasRecord): LoomProjectDeliverableBreakdown {
  let doc = 0;
  let page = 0;
  let presentation = 0;
  let image = 0;
  let video = 0;
  let storyboard = 0;
  let sketch = 0;
  let clip = 0;
  let other = 0;

  const bump = (kind: LoomProjectDeliverableKind) => {
    switch (kind) {
      case "doc":
        doc += 1;
        break;
      case "page":
        page += 1;
        break;
      case "presentation":
        presentation += 1;
        break;
      case "image":
        image += 1;
        break;
      case "video":
        video += 1;
        break;
      case "storyboard":
        storyboard += 1;
        break;
      case "sketch":
        sketch += 1;
        break;
      case "clip":
        clip += 1;
        break;
      default:
        other += 1;
        break;
    }
  };

  const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
  for (const raw of basicNodes) {
    if (!isDynamicRecord(raw)) continue;
    const rawKind = typeof raw.kind === "string" ? raw.kind : "text";
    const format = typeof raw.artifactFormat === "string" ? raw.artifactFormat : undefined;
    bump(inferDeliverableKindFromCanvasNode(rawKind, format));
  }

  const instances = Array.isArray(state.workbenchInstances) ? state.workbenchInstances : [];
  const instanceIds = new Set<string>();
  for (const raw of instances) {
    if (!isDynamicRecord(raw)) continue;
    if (typeof raw.id === "string" && raw.id) instanceIds.add(raw.id);
    bump(raw.kind === "video" ? "video" : "image");
  }

  const images = Array.isArray(state.workbenchImages) ? state.workbenchImages : [];
  for (const raw of images) {
    if (!isDynamicRecord(raw)) continue;
    const srcInst = typeof raw.sourceInstanceId === "string" ? raw.sourceInstanceId : "";
    // Embedded primary outputs live inside their visual generator card rather than as a second card.
    if (raw.embeddedInSource === true && srcInst && instanceIds.has(srcInst)) continue;
    bump("image");
  }

  const total = doc + page + presentation + image + video + storyboard + sketch + clip + other;
  return { total, doc, page, presentation, image, video, storyboard, sketch, clip, other };
}

function isImageFilePath(p: string): boolean {
  return /\.(png|jpe?g|webp|gif|avif|svg)(\?.*)?$/i.test(p.trim());
}

function isDirectVisualSrc(s: string): boolean {
  const trimmed = s.trim();
  return (
    trimmed.startsWith("data:image/") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("/api/loom/") ||
    trimmed.startsWith("loom-file://")
  );
}

function cleanExcerpt(raw: string): string {
  const collapsed = raw
    .replace(/<[^>]+>/g, " ")
    .replace(/[#>*_`~-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!collapsed) return "";
  return collapsed.length > 90 ? `${collapsed.slice(0, 89)}…` : collapsed;
}

function extractLatestCoverPreview(
  meta: LoomProjectMeta,
  state: LoomCanvasRecord | undefined,
): LoomProjectCoverPreview | undefined {
  if (state) {
    const images = Array.isArray(state.workbenchImages) ? state.workbenchImages : [];
    for (let i = images.length - 1; i >= 0; i -= 1) {
      const raw = images[i];
      if (!isDynamicRecord(raw) || raw.status === "failed") continue;
      const title =
        (typeof raw.name === "string" && raw.name.trim()) ||
        (typeof raw.title === "string" && raw.title.trim()) ||
        (typeof raw.prompt === "string" && cleanExcerpt(raw.prompt)) ||
        undefined;
      const directPath = typeof raw.path === "string" && raw.path.trim() ? raw.path.trim() : "";
      const directSrc = typeof raw.src === "string" && raw.src.trim() ? raw.src.trim() : "";
      if (directPath) {
        return { kind: "image", imagePath: directPath, ...(title ? { title } : {}) };
      }
      if (directSrc && isDirectVisualSrc(directSrc)) {
        return { kind: "image", imageUrl: directSrc, ...(title ? { title } : {}) };
      }
      const history = Array.isArray(raw.resultHistory) ? raw.resultHistory : [];
      for (let h = history.length - 1; h >= 0; h -= 1) {
        const entry = history[h];
        if (!isDynamicRecord(entry)) continue;
        const hPath = typeof entry.path === "string" && entry.path.trim() ? entry.path.trim() : "";
        const hSrc = typeof entry.src === "string" && entry.src.trim() ? entry.src.trim() : "";
        if (hPath) {
          return { kind: "image", imagePath: hPath, ...(title ? { title } : {}) };
        }
        if (hSrc && isDirectVisualSrc(hSrc)) {
          return { kind: "image", imageUrl: hSrc, ...(title ? { title } : {}) };
        }
      }
    }

    const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
    for (let i = basicNodes.length - 1; i >= 0; i -= 1) {
      const node = basicNodes[i];
      if (!isDynamicRecord(node)) continue;
      const title =
        (typeof node.title === "string" && node.title.trim()) ||
        (typeof node.name === "string" && node.name.trim()) ||
        undefined;
      const rawKind = typeof node.kind === "string" ? node.kind : "";
      const format = typeof node.artifactFormat === "string" ? node.artifactFormat : "";
      const kind: LoomProjectCoverPreview["kind"] =
        rawKind === "video"
          ? "video"
          : rawKind === "webpage" || rawKind === "presentation" || format === "html"
            ? "html"
            : "image";
      const thumb = isDynamicRecord(node.thumbnail) ? node.thumbnail : null;
      const candidatePath =
        (thumb && typeof thumb.path === "string" && thumb.path.trim()) ||
        (typeof node.projectFilePath === "string" && isImageFilePath(node.projectFilePath)
          ? node.projectFilePath.trim()
          : "") ||
        (typeof node.filePath === "string" && isImageFilePath(node.filePath)
          ? node.filePath.trim()
          : "") ||
        "";
      const candidateUrl =
        (thumb && typeof thumb.url === "string" && thumb.url.trim()) ||
        (typeof node.poster === "string" && node.poster.trim()) ||
        (typeof node.coverImage === "string" && node.coverImage.trim()) ||
        (typeof node.previewImage === "string" && node.previewImage.trim()) ||
        (typeof node.previewUrl === "string" && node.previewUrl.trim()) ||
        "";
      if (candidatePath) {
        return { kind, imagePath: candidatePath, ...(title ? { title } : {}) };
      }
      if (candidateUrl && isDirectVisualSrc(candidateUrl)) {
        return { kind, imageUrl: candidateUrl, ...(title ? { title } : {}) };
      }
    }
  }

  for (let i = meta.deliverables.length - 1; i >= 0; i -= 1) {
    const deliverable = meta.deliverables[i];
    if (deliverable?.filePath && isImageFilePath(deliverable.filePath)) {
      return {
        kind: "image",
        imagePath: deliverable.filePath,
        ...(deliverable.title ? { title: deliverable.title } : {}),
      };
    }
  }

  if (state) {
    const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
    for (let i = basicNodes.length - 1; i >= 0; i -= 1) {
      const node = basicNodes[i];
      if (!isDynamicRecord(node)) continue;
      const title =
        (typeof node.title === "string" && node.title.trim()) ||
        (typeof node.name === "string" && node.name.trim()) ||
        undefined;
      const rawText =
        (typeof node.text === "string" && node.text) ||
        (typeof node.content === "string" && node.content) ||
        (typeof node.markdown === "string" && node.markdown) ||
        (typeof node.summary === "string" && node.summary) ||
        "";
      const excerpt = cleanExcerpt(rawText);
      const filePath =
        (typeof node.projectFilePath === "string" && node.projectFilePath.trim()) ||
        (typeof node.filePath === "string" && node.filePath.trim()) ||
        "";
      if (!title && !excerpt && !filePath) continue;
      const rawKind = typeof node.kind === "string" ? node.kind : "";
      const format = typeof node.artifactFormat === "string" ? node.artifactFormat : "";
      const kind: LoomProjectCoverPreview["kind"] =
        rawKind === "webpage" || rawKind === "presentation" || format === "html" ? "html" : "doc";
      return {
        kind,
        ...(title ? { title } : {}),
        ...(excerpt ? { excerpt } : {}),
      };
    }
  }

  return undefined;
}

export function summarizeProjectMeta(
  meta: LoomProjectMeta,
  canvasState?: LoomCanvasRecord,
): {
  stage: LoomProjectStage;
  goal: string;
  outputBreakdown?: LoomProjectDeliverableBreakdown;
  deliverableCount: number;
  targetDeliverableCount: number;
  deliverableBreakdown: LoomProjectDeliverableBreakdown;
  openTodoCount: number;
  decisionCount: number;
  latestConclusion?: string;
  latestConclusionSource?: LoomProjectDecisionSource;
  coverPreview?: LoomProjectCoverPreview;
} {
  let doc = 0;
  let page = 0;
  let presentation = 0;
  let image = 0;
  let video = 0;
  let storyboard = 0;
  let sketch = 0;
  let clip = 0;
  let other = 0;

  for (const item of meta.deliverables) {
    switch (item.kind) {
      case "doc":
        doc += 1;
        break;
      case "page":
        page += 1;
        break;
      case "presentation":
        presentation += 1;
        break;
      case "image":
        image += 1;
        break;
      case "video":
        video += 1;
        break;
      case "storyboard":
        storyboard += 1;
        break;
      case "sketch":
        sketch += 1;
        break;
      case "clip":
        clip += 1;
        break;
      default:
        other += 1;
        break;
    }
  }

  const activeDecisions = meta.decisions.filter((item) => item.status === "active");
  const latest = activeDecisions[0];
  const outputBreakdown = canvasState ? countCanvasOutputsBreakdown(canvasState) : undefined;
  const coverPreview = extractLatestCoverPreview(meta, canvasState);

  return {
    stage: meta.stage,
    goal: meta.brief.goal,
    ...(outputBreakdown ? { outputBreakdown } : {}),
    deliverableCount: meta.deliverables.length,
    targetDeliverableCount: meta.brief.targetDeliverables.length,
    deliverableBreakdown: {
      total: meta.deliverables.length,
      doc,
      page,
      presentation,
      image,
      video,
      storyboard,
      sketch,
      clip,
      other,
    },
    openTodoCount: meta.todos.filter((item) => !item.done).length,
    decisionCount: activeDecisions.length,
    ...(latest?.summary ? { latestConclusion: latest.summary } : {}),
    ...(latest?.source ? { latestConclusionSource: latest.source } : {}),
    ...(coverPreview ? { coverPreview } : {}),
  };
}

export function resolveCardInfoForDeliverable(
  state: LoomCanvasRecord,
  cardId: string,
): { title: string; kind: LoomProjectDeliverableKind; filePath?: string } | null {
  const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
  for (const raw of basicNodes) {
    if (!isDynamicRecord(raw) || raw.id !== cardId) continue;
    const rawKind = typeof raw.kind === "string" ? raw.kind : "text";
    const format = typeof raw.artifactFormat === "string" ? raw.artifactFormat : undefined;
    const filePath =
      (typeof raw.projectFilePath === "string" && raw.projectFilePath) ||
      (typeof raw.filePath === "string" && raw.filePath) ||
      undefined;
    const title = (typeof raw.title === "string" && raw.title.trim()) || cardId;
    return {
      title,
      kind: inferDeliverableKindFromCanvasNode(rawKind, format),
      ...(filePath ? { filePath } : {}),
    };
  }

  const instances = Array.isArray(state.workbenchInstances) ? state.workbenchInstances : [];
  const drafts = isDynamicRecord(state.workbenchTaskDrafts) ? state.workbenchTaskDrafts : {};
  const images = Array.isArray(state.workbenchImages) ? state.workbenchImages : [];
  for (const raw of instances) {
    if (!isDynamicRecord(raw) || raw.id !== cardId) continue;
    const draft = isDynamicRecord(drafts[cardId]) ? drafts[cardId] : null;
    const embedded = images.find(
      (img) => isDynamicRecord(img) && img.sourceInstanceId === cardId && typeof img.path === "string" && img.path,
    );
    const filePath = isDynamicRecord(embedded) && typeof embedded.path === "string" ? embedded.path : undefined;
    const label = typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : "";
    const draftText = draft && typeof draft.text === "string" ? draft.text.trim().slice(0, 28) : "";
    return {
      title: label || draftText || "图片生成",
      kind: raw.kind === "video" ? "video" : "image",
      ...(filePath ? { filePath } : {}),
    };
  }

  for (const raw of images) {
    if (!isDynamicRecord(raw) || raw.id !== cardId) continue;
    const filePath = typeof raw.path === "string" && raw.path ? raw.path : undefined;
    const title =
      (typeof raw.title === "string" && raw.title.trim()) ||
      (typeof raw.name === "string" && raw.name.trim()) ||
      (typeof raw.prompt === "string" && raw.prompt.trim().slice(0, 28)) ||
      "图片";
    return {
      title,
      kind: "image",
      ...(filePath ? { filePath } : {}),
    };
  }

  return null;
}

export function projectMetaFilePath(workspaceRoot: string, projectId: string): string {
  return projectId === "default"
    ? join(workspaceRoot, ".loom", PROJECT_META_FILE)
    : join(workspaceRoot, ".loom", "projects", projectId, PROJECT_META_FILE);
}

export async function readProjectMetaFile(
  workspaceRoot: string,
  projectId: string,
  cardCount = 0,
): Promise<LoomProjectMeta> {
  const file = projectMetaFilePath(workspaceRoot, projectId);
  try {
    const raw = await readFile(file, "utf8");
    return normalizeProjectMeta(JSON.parse(raw), projectId, cardCount);
  } catch (error) {
    if (!isMissingFileError(error)) {
      // Malformed JSON falls back safely to defaults instead of crashing UI.
    }
    return createDefaultProjectMeta(projectId, cardCount);
  }
}

export async function writeProjectMetaFile(
  workspaceRoot: string,
  projectId: string,
  meta: LoomProjectMeta,
): Promise<void> {
  const file = projectMetaFilePath(workspaceRoot, projectId);
  const dir = dirname(file);
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.${PROJECT_META_FILE}.${randomUUID().slice(0, 8)}.tmp`);
  await writeFile(tmp, `${JSON.stringify(meta, null, 2)}\n`, "utf8");
  await rename(tmp, file);
}
