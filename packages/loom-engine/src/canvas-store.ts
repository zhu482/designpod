import { createHash, randomUUID } from "node:crypto";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import type { CanvasVisualBriefData } from "@designpod/canvas-contracts";
import {
  buildFallbackVisualBrief,
  normalizeStoryboardAspectRatio,
  normalizeStoryboardCameraMovement,
  normalizeStoryboardShotSize,
  parseVisualBriefData,
  serializeVisualBriefSummary,
  storyboardAssetId,
} from "@designpod/canvas-contracts";
import type {
  CanvasArtifactGroup,
  CanvasViewportHint,
  FlowBandLayoutNode,
} from "@designpod/canvas-contracts/canvas-layout";
import {
  computeCreationZonePlacement,
  computeDesignSystemShelfPlacement,
  computeDownwardPushShifts,
  computeFlowBandMatrixLayout,
  estimateCanvasImageDisplaySize,
  extractCanvasObstacleBoxes,
  extractCanvasViewportHint,
  inferArtifactGroupFromNodeKind,
  isCanvasCardAspectMismatched,
  resolveCanonicalImageCardSize,
  resolveCanvasCardDefaultSize,
  resolveImageAspectSize,
  resolveVideoAspectSize,
} from "@designpod/canvas-contracts/canvas-layout";
import type {
  LoomCanvasFileEntry,
  LoomCanvasFileStatResult,
  LoomCanvasJsonValue,
  LoomCanvasReadTextResult,
  LoomCanvasRecord,
  LoomCanvasStateResult,
  LoomProjectListResult,
  LoomProjectMeta,
  LoomProjectMetaPatchInput,
  LoomProjectSummary,
} from "@designpod/canvas-contracts/ipc";
import { withAdvisoryFileLock } from "./atomic-fs.js";
import { isDynamicRecord, isMissingFileError, isPathInside } from "./fs-utils.js";
import { isLoomZhLocale, pickLoomText } from "./locale-utils.js";
import {
  applyProjectMetaPatch,
  createDefaultProjectMeta,
  PROJECT_META_FILE,
  readProjectMetaFile,
  resolveCardInfoForDeliverable,
  summarizeProjectMeta,
  writeProjectMetaFile,
} from "./project-meta.js";
import { buildUpsertedVideoStorylineNodes } from "./video/storyline-store.js";
import {
  cleanDisplayFileName,
  enrichWorkspaceFiles,
  extractFileTitleAndExcerpt,
  isGenericOrInternalTitle,
} from "./workspace-file-meta.js";

export { cleanDisplayFileName, extractFileTitleAndExcerpt, isGenericOrInternalTitle };

const DESIGNPOD_DIR = ".loom";
const CANVAS_STATE_FILE = "canvas-state.json";
const CANVAS_OPS_DIR = "ops";
const CANVAS_TOOL_FILE = "canvas-tool.mjs";

function resolveBriefCardHeight(brief: CanvasVisualBriefData): number {
  let fieldsCount = 0;
  let beatsCount = 0;
  for (const block of brief.blocks) {
    if (block.type === "fields") fieldsCount += block.items.length;
    if (block.type === "beats") beatsCount += block.items.length;
  }
  if (beatsCount === 0 && fieldsCount === 0) return 580;
  const estimated = 220 + (fieldsCount > 0 ? 32 + fieldsCount * 38 : 0) + beatsCount * 108;
  return Math.max(640, Math.min(780, estimated));
}
const PROJECTS_INDEX_FILE = "projects.json";
const PROJECTS_DIR = "projects";
const DEFAULT_PROJECT_ID = "default";
const DEFAULT_PROJECT_TITLE = "默认项目";
const DEFAULT_PROJECT_TITLE_EN = "Default Project";

function localizeProjectTitle(title: string, isDefault: boolean, locale?: string | null): string {
  if (isDefault && title === DEFAULT_PROJECT_TITLE && !isLoomZhLocale(locale)) {
    return DEFAULT_PROJECT_TITLE_EN;
  }
  return title;
}
const MAX_LISTED_FILES = 1000;
const SKIP_SCAN_DIRS = new Set([".git", "node_modules", ".agents", ".claude", ".loom"]);

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".pdf": "application/pdf",
};

const CANVAS_TOOL_SCRIPT = `#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const WORKSPACE_ROOT = resolve(import.meta.dirname, "..");
const PROJECTS_INDEX_PATH = join(WORKSPACE_ROOT, ".loom", "projects.json");
const LIVE_FOCUS_PATH = join(WORKSPACE_ROOT, ".loom", "live-focus.json");

function sanitizeProjectId(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return /^[a-zA-Z0-9_-]{1,64}$/.test(trimmed) ? trimmed : null;
}

function sanitizeRelPath(raw) {
  if (typeof raw !== "string") return null;
  const clean = raw.replaceAll("\\\\", "/").replace(/^\\/+/, "");
  if (!clean || clean.includes("\\0") || /^[a-z]:/i.test(clean)) return null;
  const parts = clean.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === "." || p === "..")) return null;
  return parts.join("/");
}

async function resolveProjectPaths(requestedProjectId) {
  let projectId = sanitizeProjectId(requestedProjectId);
  if (!projectId) {
    try {
      const raw = await readFile(PROJECTS_INDEX_PATH, "utf8");
      const parsed = JSON.parse(raw);
      projectId = sanitizeProjectId(parsed?.activeProjectId) || "default";
    } catch {
      projectId = "default";
    }
  }
  const baseDir =
    projectId === "default" ? join(WORKSPACE_ROOT, ".loom") : join(WORKSPACE_ROOT, ".loom", "projects", projectId);
  return {
    projectId,
    statePath: join(baseDir, "canvas-state.json"),
    opsDir: join(baseDir, "ops"),
  };
}

function parseArgs(argv) {
  const [command = "read", ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (token && token.startsWith("--")) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = "true";
      }
    }
  }
  return { command, flags };
}

function stripTags(html) {
  return String(html || "")
    .replace(/<style[\\s\\S]*?<\\/style>/gi, " ")
    .replace(/<script[\\s\\S]*?<\\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/\\s+/g, " ")
    .trim();
}

function briefText(raw, limit = 120) {
  const clean = String(raw || "").replace(/\\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > limit ? \`\${clean.slice(0, limit - 1)}…\` : clean;
}

function escapeAttr(v) {
  return String(v || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function parseSlidesFromDeck(html) {
  const regex = /<section\\b([^>]*)>([\\s\\S]*?)<\\/section>/gi;
  const slides = [];
  let match;
  while ((match = regex.exec(html)) !== null) {
    const attrs = match[1] || "";
    const body = match[2] || "";
    if (!/data-loom-slide|class=["'][^"']*\\bloom-slide\\b/i.test(attrs)) continue;
    const idx = slides.length + 1;
    const titleAttr = attrs.match(/data-slide-title=["']([^"']+)["']/i)?.[1]?.trim();
    const heading = body.match(/<h[1-3][^>]*>([\\s\\S]*?)<\\/h[1-3]>/i)?.[1];
    const notesAttr = attrs.match(/data-speaker-notes=["']([^"']*)["']/i)?.[1] ?? "";
    const slideId = attrs.match(/data-slide-id=["']([^"']+)["']/i)?.[1] ?? \`slide-\${idx}\`;
    slides.push({
      index: idx,
      id: slideId,
      title: briefText(titleAttr || (heading ? stripTags(heading) : ""), 40) || \`第 \${idx} 页\`,
      notes: notesAttr.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"),
      summary: briefText(stripTags(body), 160),
      bodyHtml: body.trim(),
      fullMatch: match[0],
      start: match.index,
      end: match.index + match[0].length,
      attrs,
    });
  }
  return slides;
}

async function readWorkspaceFile(relPath) {
  const clean = sanitizeRelPath(relPath);
  if (!clean) return null;
  const full = resolve(WORKSPACE_ROOT, clean);
  if (!full.startsWith(WORKSPACE_ROOT)) return null;
  try {
    return await readFile(full, "utf8");
  } catch {
    return null;
  }
}

async function writeWorkspaceFile(relPath, content) {
  const clean = sanitizeRelPath(relPath);
  if (!clean) throw new Error(\`Invalid workspace file path: \${relPath}\`);
  const full = resolve(WORKSPACE_ROOT, clean);
  if (!full.startsWith(WORKSPACE_ROOT)) throw new Error("Path escapes workspace");
  await mkdir(dirname(full), { recursive: true });
  const tmp = join(dirname(full), \`.loom-tool-\${randomUUID().slice(0, 8)}.tmp\`);
  await writeFile(tmp, content, "utf8");
  await rename(tmp, full);
  return clean;
}

async function readCurrentState(statePath) {
  try {
    const raw = await readFile(statePath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && parsed.state && typeof parsed.state === "object") {
      return parsed.state;
    }
  } catch {
    // No persisted snapshot yet.
  }
  return { workbenchBasicNodes: [], workbenchImages: [], workbenchEdges: [], workbenchOrganizationGroups: [] };
}

async function queueOp(opsDir, op) {
  await mkdir(opsDir, { recursive: true });
  const id = \`\${Date.now()}-\${randomUUID().slice(0, 8)}.json\`;
  const tmp = join(opsDir, \`.\${id}.tmp\`);
  const dst = join(opsDir, id);
  await writeFile(tmp, \`\${JSON.stringify({ ...op, queuedAt: new Date().toISOString() }, null, 2)}\\n\`, "utf8");
  await rename(tmp, dst);
  return { ok: true, queued: id, op };
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const paths = await resolveProjectPaths(flags.project);

  if (command === "read") {
    const state = await readCurrentState(paths.statePath);
    let pending = 0;
    try {
      const files = await readdir(paths.opsDir);
      pending = files.filter((name) => name.endsWith(".json")).length;
    } catch {
      pending = 0;
    }
    let liveFocus = null;
    try {
      liveFocus = JSON.parse(await readFile(LIVE_FOCUS_PATH, "utf8"));
    } catch {
      liveFocus = null;
    }
    const nodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
    const instances = Array.isArray(state.workbenchInstances) ? state.workbenchInstances : [];
    const taskDrafts = state.workbenchTaskDrafts && typeof state.workbenchTaskDrafts === "object" ? state.workbenchTaskDrafts : {};
    const images = Array.isArray(state.workbenchImages) ? state.workbenchImages : [];
    const edges = Array.isArray(state.workbenchEdges) ? state.workbenchEdges : [];
    const groups = Array.isArray(state.workbenchOrganizationGroups) ? state.workbenchOrganizationGroups : [];
    const imageGroups = Array.isArray(state.workbenchImageGroups) ? state.workbenchImageGroups : [];

    const enrichedNodes = await Promise.all(
      nodes.map(async (n) => {
        const filePath = n.projectFilePath || n.filePath || n.path || "";
        let summary = "";
        let slideCount;
        if (n.kind === "text") {
          const text = n.text || (filePath ? await readWorkspaceFile(filePath) : "") || "";
          summary = briefText(text, 120);
        } else if (n.kind === "brief") {
          summary = briefText(n.text || n.title || "", 120);
        } else if (n.kind === "page" && n.artifactFormat === "presentation" && filePath) {
          const html = await readWorkspaceFile(filePath);
          if (html) {
            const slides = parseSlidesFromDeck(html);
            slideCount = slides.length;
            summary = slides.map((s) => \`\${s.index}.\${s.title}\`).join(" / ");
          }
        } else if (n.kind === "page" && filePath) {
          const html = await readWorkspaceFile(filePath);
          if (html) summary = briefText(stripTags(html), 120);
        } else if (n.kind === "sketch" && filePath) {
          const raw = await readWorkspaceFile(filePath);
          if (raw) {
            try {
              const env = JSON.parse(raw);
              summary = briefText(env?.aiContextMarkdown || env?.title || "", 120);
            } catch {}
          }
        } else if (n.kind === "clip") {
          const clips = Array.isArray(n.clipTimeline?.clips) ? n.clipTimeline.clips : [];
          let totalSec = 0;
          for (const clip of clips) {
            const end = (Number(clip.start) || 0) + (Number(clip.duration) || 0);
            if (end > totalSec) totalSec = end;
          }
          summary = clips.length > 0
            ? \`\${clips.length}个片段(\${Math.round(totalSec * 10) / 10}s): \${clips.slice(0, 4).map((c) => c.name || c.kind).join(" / ")}\`
            : "空时间线";
        } else {
          summary = briefText(n.prompt || n.text || "", 120);
        }
        return {
          id: n.id,
          kind: n.kind,
          title: n.title,
          artifactFormat: n.artifactFormat,
          status: n.status,
          projectFilePath: filePath || undefined,
          ...(slideCount !== undefined ? { slideCount } : {}),
          ...(summary ? { summary } : {}),
          x: n.x,
          y: n.y,
        };
      }),
    );

    const enrichedInstances = instances.map((inst) => {
      const draft = taskDrafts[inst.id] && typeof taskDrafts[inst.id] === "object" ? taskDrafts[inst.id] : {};
      const childOutputs = images.filter((img) => img.sourceInstanceId === inst.id && img.path).map((img) => img.path);
      return {
        id: inst.id,
        kind: inst.kind || "visual",
        title: inst.label || briefText(draft.text || "", 32) || "图片生成",
        prompt: draft.text || "",
        models: Array.isArray(draft.models) ? draft.models : [],
        ratio: draft.imageRatio || (Array.isArray(draft.imageRatios) ? draft.imageRatios[0] : undefined),
        resolution: draft.imageResolution,
        attachmentCount: Array.isArray(draft.attachments) ? draft.attachments.length : 0,
        outputs: childOutputs,
        x: inst.x,
        y: inst.y,
      };
    });

    process.stdout.write(
      \`\${JSON.stringify(
        {
          projectId: paths.projectId,
          pendingOps: pending,
          liveFocus,
          nodes: enrichedNodes,
          instances: enrichedInstances,
          images: images.map((img) => ({
            id: img.id,
            title: img.title || img.name || briefText(img.prompt || "", 40),
            prompt: img.prompt,
            status: img.status,
            path: img.path,
            sourceInstanceId: img.sourceInstanceId,
            embeddedInSource: Boolean(img.embeddedInSource),
            x: img.x,
            y: img.y,
          })),
          groups: groups.map((g) => ({ id: g.id, name: g.name, memberIds: g.memberIds })),
          imageGroups: imageGroups.map((g) => ({ id: g.id, name: g.name || "参考图组", memberIds: g.memberIds })),
          edges: edges.map((e) => ({
            id: e.id,
            source: e.source,
            target: e.target,
            paused: Boolean(e.data?.paused || e.paused),
          })),
        },
        null,
        2,
      )}\\n\`,
    );
    return;
  }

  if (command === "inspect") {
    if (!flags.id) throw new Error("--id is required");
    const state = await readCurrentState(paths.statePath);
    const nodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
    const instances = Array.isArray(state.workbenchInstances) ? state.workbenchInstances : [];
    const taskDrafts = state.workbenchTaskDrafts && typeof state.workbenchTaskDrafts === "object" ? state.workbenchTaskDrafts : {};
    const images = Array.isArray(state.workbenchImages) ? state.workbenchImages : [];
    const imageGroups = Array.isArray(state.workbenchImageGroups) ? state.workbenchImageGroups : [];
    const edges = Array.isArray(state.workbenchEdges) ? state.workbenchEdges : [];
    const isPausedEdge = (e) => Boolean(e.data?.paused || e.paused);
    const upstreamEdges = edges.filter((e) => e.target === flags.id);
    const downstreamEdges = edges.filter((e) => e.source === flags.id);
    const upstream = upstreamEdges.map((e) => e.source);
    const downstream = downstreamEdges.map((e) => e.target);
    const pausedUpstream = upstreamEdges.filter(isPausedEdge).map((e) => e.source);
    const pausedDownstream = downstreamEdges.filter(isPausedEdge).map((e) => e.target);

    const node = nodes.find((n) => n.id === flags.id);
    if (node) {
      const filePath = node.projectFilePath || node.filePath || node.path || "";
      const out = {
        projectId: paths.projectId,
        id: node.id,
        kind: node.kind,
        artifactFormat: node.artifactFormat,
        title: node.title,
        status: node.status,
        filePath: filePath || undefined,
        absolutePath: filePath ? resolve(WORKSPACE_ROOT, filePath) : undefined,
        upstream,
        downstream,
        ...(pausedUpstream.length > 0 ? { pausedUpstream } : {}),
        ...(pausedDownstream.length > 0 ? { pausedDownstream } : {}),
      };
      if (node.kind === "text") {
        const fileText = filePath ? await readWorkspaceFile(filePath) : null;
        out.content = fileText ?? node.text ?? "";
      } else if (node.kind === "brief") {
        out.briefData = node.briefData;
        out.content = node.text ?? "";
      } else if (node.kind === "page" && node.artifactFormat === "presentation" && filePath) {
        const html = (await readWorkspaceFile(filePath)) || "";
        const slides = parseSlidesFromDeck(html);
        const slideNum = flags.slide ? Number(flags.slide) : 0;
        if (slideNum >= 1 && slideNum <= slides.length) {
          const target = slides[slideNum - 1];
          out.slideCount = slides.length;
          out.slide = {
            index: target.index,
            id: target.id,
            title: target.title,
            notes: target.notes,
            bodyHtml: target.bodyHtml,
          };
        } else {
          out.slideCount = slides.length;
          out.slides = slides.map((s) => ({
            index: s.index,
            id: s.id,
            title: s.title,
            notes: s.notes,
            summary: s.summary,
          }));
        }
      } else if (node.kind === "page" && filePath) {
        const html = (await readWorkspaceFile(filePath)) || "";
        out.content = html.length > 36000 ? \`\${html.slice(0, 36000)}\\n<!-- truncated -->\` : html;
      } else if (node.kind === "sketch" && filePath) {
        const raw = await readWorkspaceFile(filePath);
        if (raw) {
          try {
            const env = JSON.parse(raw);
            out.markdown = env?.aiContextMarkdown || "";
            out.previewImagePath = env?.previewPngPath || undefined;
            if (env?.previewPngPath) {
              out.previewImageAbsolutePath = resolve(WORKSPACE_ROOT, env.previewPngPath);
            }
          } catch {
            out.content = raw.slice(0, 12000);
          }
        }
      } else if (node.kind === "clip") {
        const clips = Array.isArray(node.clipTimeline?.clips) ? node.clipTimeline.clips : [];
        let totalSec = 0;
        for (const clip of clips) {
          const end = (Number(clip.start) || 0) + (Number(clip.duration) || 0);
          if (end > totalSec) totalSec = end;
        }
        out.clipCount = clips.length;
        out.totalDurationSec = Math.round(totalSec * 100) / 100;
        out.clips = clips.map((c) => ({
          id: c.id,
          kind: c.kind,
          name: c.name,
          path: c.path,
          start: c.start,
          duration: c.duration,
          muted: Boolean(c.muted),
        }));
      } else if (node.kind === "storyboard") {
        const sb = node.storyboard && typeof node.storyboard === "object" ? node.storyboard : {};
        const shots = Array.isArray(sb.shots) ? sb.shots : [];
        const projectAssets = Array.isArray(state.workbenchStoryboardAssets) ? state.workbenchStoryboardAssets : [];
        const localAssets = Array.isArray(sb.assets) ? sb.assets : [];
        const mergedAssetMap = new Map();
        for (const a of [...localAssets, ...projectAssets]) {
          if (a && typeof a.id === "string") mergedAssetMap.set(a.id, a);
        }
        const shotNum = flags.shot ? Number(flags.shot) : 0;
        out.aspectRatio = sb.aspectRatio || "16:9";
        out.visualStyle = sb.visualStyle || "";
        out.shotCount = shots.length;
        out.assets = [...mergedAssetMap.values()].map((a) => ({
          id: a.id,
          kind: a.kind,
          name: a.name,
          description: a.description,
          variants: Array.isArray(a.variants)
            ? a.variants.map((v) => ({
                id: v.id,
                name: v.name,
                description: v.description,
                hasReference: Boolean(v.referencePath || v.generationNodeId),
              }))
            : [],
        }));
        const formatShot = (s, idx) => ({
          index: idx + 1,
          id: s.id,
          description: s.description || "",
          shotSize: s.shotSize || "中景",
          cameraMovement: s.cameraMovement || "固定",
          durationSec: s.durationSec ?? 4,
          dialogue: s.dialogue || "",
          lighting: s.lighting || "",
          sound: s.sound || "",
          characters: s.characters || [],
          scene: s.scene || null,
          hasFirstFrame: Boolean(s.selectedImagePath || s.imageNodeId),
          hasLastFrame: Boolean(s.tailFrame?.selectedImagePath || s.tailFrame?.imageNodeId),
          videoNodeId: s.videoNodeId || null,
        });
        if (shotNum >= 1 && shotNum <= shots.length) {
          out.shot = formatShot(shots[shotNum - 1], shotNum - 1);
        } else {
          out.shots = shots.map(formatShot);
        }
      } else {
        out.text = node.text;
        out.prompt = node.prompt;
        if (Array.isArray(node.shots)) out.shots = node.shots;
      }
      process.stdout.write(\`\${JSON.stringify(out, null, 2)}\\n\`);
      return;
    }

    const instance = instances.find((inst) => inst.id === flags.id);
    if (instance) {
      const draft = taskDrafts[instance.id] && typeof taskDrafts[instance.id] === "object" ? taskDrafts[instance.id] : {};
      const childImages = images
        .filter((img) => img.sourceInstanceId === instance.id)
        .map((img) => {
          const abs = img.path ? resolve(WORKSPACE_ROOT, img.path) : undefined;
          return {
            id: img.id,
            title: img.title || img.name || "",
            status: img.status,
            embeddedInSource: Boolean(img.embeddedInSource),
            filePath: img.path,
            absolutePath: abs && existsSync(abs) ? abs : undefined,
          };
        });
      process.stdout.write(
        \`\${JSON.stringify(
          {
            projectId: paths.projectId,
            id: instance.id,
            kind: instance.kind || "visual",
            title: instance.label || "",
            prompt: draft.text || "",
            negativePrompt: draft.negativePrompt || "",
            models: Array.isArray(draft.models) ? draft.models : [],
            ratio: draft.imageRatio || (Array.isArray(draft.imageRatios) ? draft.imageRatios[0] : undefined),
            resolution: draft.imageResolution,
            imageCount: draft.imageCount,
            attachments: Array.isArray(draft.attachments)
              ? draft.attachments.map((att) => ({ name: att.name, path: att.path, mimeType: att.mimeType }))
              : [],
            outputs: childImages,
            x: instance.x,
            y: instance.y,
            upstream,
            downstream,
            ...(pausedUpstream.length > 0 ? { pausedUpstream } : {}),
            ...(pausedDownstream.length > 0 ? { pausedDownstream } : {}),
          },
          null,
          2,
        )}\\n\`,
      );
      return;
    }

    const image = images.find((img) => img.id === flags.id);
    if (image) {
      const abs = image.path ? resolve(WORKSPACE_ROOT, image.path) : undefined;
      process.stdout.write(
        \`\${JSON.stringify(
          {
            projectId: paths.projectId,
            id: image.id,
            kind: "image",
            title: image.title || image.name || "",
            prompt: image.prompt || "",
            status: image.status,
            sourceInstanceId: image.sourceInstanceId,
            filePath: image.path,
            absolutePath: abs && existsSync(abs) ? abs : undefined,
            width: image.width,
            height: image.height,
            upstream,
            downstream,
            ...(pausedUpstream.length > 0 ? { pausedUpstream } : {}),
            ...(pausedDownstream.length > 0 ? { pausedDownstream } : {}),
          },
          null,
          2,
        )}\\n\`,
      );
      return;
    }

    const imgGroup = imageGroups.find((g) => g.id === flags.id);
    if (imgGroup) {
      const memberIds = Array.isArray(imgGroup.memberIds) ? imgGroup.memberIds : [];
      const memberImages = images
        .filter((img) => memberIds.includes(img.id) || img.groupId === imgGroup.id)
        .map((img) => ({ id: img.id, title: img.title || img.name || "", filePath: img.path }));
      process.stdout.write(
        \`\${JSON.stringify(
          {
            projectId: paths.projectId,
            id: imgGroup.id,
            kind: "image-group",
            name: imgGroup.name || "参考图组",
            memberIds,
            members: memberImages,
            upstream,
            downstream,
            ...(pausedUpstream.length > 0 ? { pausedUpstream } : {}),
            ...(pausedDownstream.length > 0 ? { pausedDownstream } : {}),
          },
          null,
          2,
        )}\\n\`,
      );
      return;
    }

    throw new Error(\`Card not found on canvas: \${flags.id}\`);
  }

  if (command === "add-text") {
    const text = flags["text-file"] ? (await readWorkspaceFile(flags["text-file"])) ?? "" : flags.text || "";
    let file = flags.file ? sanitizeRelPath(flags.file) : null;
    if (file && text) {
      await writeWorkspaceFile(file, text);
    }
    const res = await queueOp(paths.opsDir, {
      type: "add-text",
      id: flags.id || \`basic-text-\${randomUUID().slice(0, 8)}\`,
      title: flags.title || "未命名卡片",
      text,
      ...(file ? { file } : {}),
      ...(flags.x !== undefined ? { x: Number(flags.x) } : {}),
      ...(flags.y !== undefined ? { y: Number(flags.y) } : {}),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "update-text") {
    if (!flags.id) throw new Error("--id is required");
    const nextText = flags["text-file"] ? (await readWorkspaceFile(flags["text-file"])) ?? "" : flags.text;
    const state = await readCurrentState(paths.statePath);
    const existing = (Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : []).find(
      (n) => n.id === flags.id,
    );
    const linkedFile = flags.file || existing?.projectFilePath;
    if (linkedFile && typeof nextText === "string") {
      await writeWorkspaceFile(linkedFile, nextText);
    }
    const res = await queueOp(paths.opsDir, {
      type: "update-text",
      id: flags.id,
      ...(flags.title !== undefined ? { title: flags.title } : {}),
      ...(nextText !== undefined ? { text: nextText } : {}),
      ...(flags.file !== undefined ? { file: flags.file } : {}),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "add-page") {
    if (!flags.file) throw new Error("--file is required");
    const res = await queueOp(paths.opsDir, {
      type: "add-page",
      id: flags.id || \`basic-page-\${randomUUID().slice(0, 8)}\`,
      title: flags.title || (flags.format === "presentation" ? "演示文稿" : "网页成果"),
      file: flags.file,
      format: flags.format === "presentation" ? "presentation" : "html",
      ...(flags.x !== undefined ? { x: Number(flags.x) } : {}),
      ...(flags.y !== undefined ? { y: Number(flags.y) } : {}),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "update-card") {
    if (!flags.id) throw new Error("--id is required");
    const nextText = flags["text-file"] ? (await readWorkspaceFile(flags["text-file"])) ?? "" : flags.text;
    const res = await queueOp(paths.opsDir, {
      type: "update-card",
      id: flags.id,
      ...(flags.title !== undefined ? { title: flags.title } : {}),
      ...(flags.file !== undefined ? { file: flags.file } : {}),
      ...(nextText !== undefined ? { text: nextText } : {}),
      ...(flags.x !== undefined ? { x: Number(flags.x) } : {}),
      ...(flags.y !== undefined ? { y: Number(flags.y) } : {}),
      ...(flags.width !== undefined ? { width: Number(flags.width) } : {}),
      ...(flags.height !== undefined ? { height: Number(flags.height) } : {}),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "update-slide") {
    if (!flags.id) throw new Error("--id is required");
    const state = await readCurrentState(paths.statePath);
    const node = (Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : []).find(
      (n) => n.id === flags.id,
    );
    const filePath = flags.file || node?.projectFilePath;
    if (!filePath) throw new Error("Presentation card has no linked HTML file");
    const html = await readWorkspaceFile(filePath);
    if (!html) throw new Error(\`Cannot read presentation file: \${filePath}\`);
    const slides = parseSlidesFromDeck(html);
    if (slides.length === 0) throw new Error("No <section data-loom-slide> slides found in deck");
    const action = flags.action || "update";
    const slideNum = flags.slide ? Number(flags.slide) : slides.length;
    let nextHtml = html;

    if (action === "add") {
      const body = flags["body-file"] ? (await readWorkspaceFile(flags["body-file"])) ?? "" : flags.body || "";
      if (!body.trim()) throw new Error("--body or --body-file is required when --action add");
      const newIndex = slides.length + 1;
      const newTitle = flags.title || \`第 \${newIndex} 页\`;
      const newNotes = flags.notes || "";
      const slideTag = \`<section class="loom-slide" data-loom-slide="1" data-slide-id="slide-\${randomUUID().slice(0, 8)}" data-slide-title="\${escapeAttr(newTitle)}"\${newNotes ? \` data-speaker-notes="\${escapeAttr(newNotes)}"\` : ""}>\\n\${body.trim()}\\n</section>\`;
      const anchor = slides[Math.min(Math.max(slideNum, 1), slides.length) - 1];
      nextHtml = \`\${html.slice(0, anchor.end)}\\n\${slideTag}\${html.slice(anchor.end)}\`;
    } else if (action === "delete") {
      if (slides.length <= 1) throw new Error("Cannot delete the last remaining slide");
      if (slideNum < 1 || slideNum > slides.length) throw new Error(\`Invalid slide index: \${slideNum}\`);
      const target = slides[slideNum - 1];
      nextHtml = \`\${html.slice(0, target.start)}\${html.slice(target.end)}\`;
    } else {
      if (slideNum < 1 || slideNum > slides.length) throw new Error(\`Invalid slide index: \${slideNum}\`);
      const target = slides[slideNum - 1];
      const nextBody = flags["body-file"]
        ? (await readWorkspaceFile(flags["body-file"])) ?? target.bodyHtml
        : flags.body !== undefined
          ? flags.body
          : target.bodyHtml;
      let nextAttrs = target.attrs;
      if (flags.title !== undefined) {
        if (/data-slide-title=/i.test(nextAttrs)) {
          nextAttrs = nextAttrs.replace(/data-slide-title=["'][^"']*["']/i, \`data-slide-title="\${escapeAttr(flags.title)}"\`);
        } else {
          nextAttrs += \` data-slide-title="\${escapeAttr(flags.title)}"\`;
        }
      }
      if (flags.notes !== undefined) {
        if (/data-speaker-notes=/i.test(nextAttrs)) {
          nextAttrs = nextAttrs.replace(/data-speaker-notes=["'][^"']*["']/i, \`data-speaker-notes="\${escapeAttr(flags.notes)}"\`);
        } else {
          nextAttrs += \` data-speaker-notes="\${escapeAttr(flags.notes)}"\`;
        }
      }
      const replacement = \`<section\${nextAttrs}>\\n\${nextBody.trim()}\\n</section>\`;
      nextHtml = \`\${html.slice(0, target.start)}\${replacement}\${html.slice(target.end)}\`;
    }

    await writeWorkspaceFile(filePath, nextHtml);
    const res = await queueOp(paths.opsDir, {
      type: "touch-card",
      id: flags.id,
      note: \`slide:\${action}:\${slideNum}\`,
    });
    process.stdout.write(\`\${JSON.stringify({ ...res, filePath, slide: slideNum, action }, null, 2)}\\n\`);
    return;
  }

  if (command === "add-storyboard") {
    let plan = { version: 1, aspectRatio: flags.aspect || "16:9", visualStyle: flags.style || "", referenceRoles: {}, assets: [], shots: [] };
    if (flags["plan-file"]) {
      const raw = await readWorkspaceFile(flags["plan-file"]);
      if (!raw) throw new Error(\`Storyboard plan file not found: \${flags["plan-file"]}\`);
      plan = JSON.parse(raw);
    } else if (flags.plan) {
      plan = JSON.parse(flags.plan);
    }
    const res = await queueOp(paths.opsDir, {
      type: "add-storyboard",
      id: flags.id || \`basic-storyboard-\${randomUUID().slice(0, 8)}\`,
      title: flags.title || "分镜脚本",
      plan,
      ...(flags.x !== undefined ? { x: Number(flags.x) } : {}),
      ...(flags.y !== undefined ? { y: Number(flags.y) } : {}),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "update-storyboard") {
    if (!flags.id) throw new Error("--id <storyboardCardId> is required");
    const action = flags.action || "update";
    const shotData = flags["shot-file"]
      ? JSON.parse((await readWorkspaceFile(flags["shot-file"])) || "{}")
      : {
          ...(flags.description !== undefined ? { description: flags.description } : {}),
          ...(flags["shot-size"] !== undefined ? { shotSize: flags["shot-size"] } : {}),
          ...(flags.camera !== undefined ? { cameraMovement: flags.camera } : {}),
          ...(flags.duration !== undefined ? { durationSec: Number(flags.duration) } : {}),
          ...(flags.dialogue !== undefined ? { dialogue: flags.dialogue } : {}),
          ...(flags.lighting !== undefined ? { lighting: flags.lighting } : {}),
          ...(flags.sound !== undefined ? { sound: flags.sound } : {}),
        };
    const assetData = flags["asset-file"]
      ? JSON.parse((await readWorkspaceFile(flags["asset-file"])) || "{}")
      : flags.name
        ? {
            id: flags["asset-id"] || \`asset-\${randomUUID().slice(0, 8)}\`,
            kind: flags.kind === "scene" ? "scene" : "character",
            name: flags.name,
            description: flags.description || "",
          }
        : undefined;
    const res = await queueOp(paths.opsDir, {
      type: "update-storyboard",
      id: flags.id,
      action,
      ...(flags.shot !== undefined ? { shotIndex: Number(flags.shot) } : {}),
      ...(flags["shot-id"] ? { shotId: flags["shot-id"] } : {}),
      ...(flags.title ? { title: flags.title } : {}),
      ...(flags.aspect ? { aspectRatio: flags.aspect } : {}),
      ...(flags.style !== undefined ? { visualStyle: flags.style } : {}),
      shot: shotData,
      ...(assetData ? { asset: assetData } : {}),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "add-image") {
    if (!flags.file) throw new Error("--file is required");
    const res = await queueOp(paths.opsDir, {
      type: "add-image",
      id: flags.id || \`image-\${randomUUID().slice(0, 8)}\`,
      title: flags.title || "",
      file: flags.file,
      ...(flags.x !== undefined ? { x: Number(flags.x) } : {}),
      ...(flags.y !== undefined ? { y: Number(flags.y) } : {}),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "add-video") {
    if (!flags.file) throw new Error("--file is required");
    const res = await queueOp(paths.opsDir, {
      type: "add-video",
      id: flags.id || \`basic-video-\${randomUUID().slice(0, 8)}\`,
      title: flags.title || "视频成果",
      file: flags.file,
      ...(flags.x !== undefined ? { x: Number(flags.x) } : {}),
      ...(flags.y !== undefined ? { y: Number(flags.y) } : {}),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "add-sketch") {
    if (!flags.file) throw new Error("--file is required");
    const res = await queueOp(paths.opsDir, {
      type: "add-sketch",
      id: flags.id || \`basic-sketch-\${randomUUID().slice(0, 8)}\`,
      title: flags.title || "思考白板",
      file: flags.file,
      ...(flags.x !== undefined ? { x: Number(flags.x) } : {}),
      ...(flags.y !== undefined ? { y: Number(flags.y) } : {}),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "move") {
    if (!flags.id || flags.x === undefined || flags.y === undefined) {
      throw new Error("--id, --x and --y are required");
    }
    const res = await queueOp(paths.opsDir, {
      type: "move",
      id: flags.id,
      x: Number(flags.x),
      y: Number(flags.y),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "group") {
    if (!flags.ids) throw new Error("--ids <id1,id2,...> is required");
    const memberIds = flags.ids.split(",").map((s) => s.trim()).filter(Boolean);
    if (memberIds.length === 0) throw new Error("At least one member id is required");
    const res = await queueOp(paths.opsDir, {
      type: "group",
      id: flags.id || \`group-\${randomUUID().slice(0, 8)}\`,
      name: flags.name || "新建分组",
      memberIds,
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "connect") {
    if (!flags.from || !flags.to) throw new Error("--from and --to are required");
    const res = await queueOp(paths.opsDir, {
      type: "connect",
      id: flags.id || \`edge-\${randomUUID().slice(0, 8)}\`,
      from: flags.from,
      to: flags.to,
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "disconnect") {
    if (!flags.from || !flags.to) throw new Error("--from and --to are required");
    const res = await queueOp(paths.opsDir, {
      type: "disconnect",
      from: flags.from,
      to: flags.to,
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "delete") {
    if (!flags.id) throw new Error("--id is required");
    const res = await queueOp(paths.opsDir, {
      type: "delete",
      id: flags.id,
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "ungroup") {
    if (!flags.id) throw new Error("--id <groupId> is required");
    const res = await queueOp(paths.opsDir, {
      type: "ungroup",
      id: flags.id,
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "rename-group") {
    if (!flags.id || !flags.name) throw new Error("--id <groupId> and --name <newName> are required");
    const res = await queueOp(paths.opsDir, {
      type: "rename-group",
      id: flags.id,
      name: flags.name,
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "auto-layout") {
    const res = await queueOp(paths.opsDir, {
      type: "auto-layout",
      mode: flags.mode || "type",
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "update-visual") {
    if (!flags.id) throw new Error("--id <instanceId> is required");
    const nextPrompt = flags["prompt-file"] ? (await readWorkspaceFile(flags["prompt-file"])) ?? "" : flags.prompt;
    const models = flags.model
      ? String(flags.model).split(",").map((s) => s.trim()).filter(Boolean)
      : undefined;
    const res = await queueOp(paths.opsDir, {
      type: "update-visual",
      id: flags.id,
      ...(flags.title !== undefined ? { title: flags.title } : {}),
      ...(nextPrompt !== undefined ? { prompt: nextPrompt } : {}),
      ...(flags.negative !== undefined ? { negativePrompt: flags.negative } : {}),
      ...(models && models.length > 0 ? { models } : {}),
      ...(flags.ratio !== undefined ? { ratio: flags.ratio } : {}),
      ...(flags.resolution !== undefined ? { resolution: flags.resolution } : {}),
      ...(flags.count !== undefined ? { imageCount: Number(flags.count) } : {}),
      ...(flags.run === "true" || flags.run === true ? { run: true } : {}),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "pause-edge" || command === "resume-edge") {
    if (!flags.id && (!flags.from || !flags.to)) {
      throw new Error("Provide --id <edgeId> or --from <sourceId> --to <targetId>");
    }
    const res = await queueOp(paths.opsDir, {
      type: command,
      ...(flags.id ? { id: flags.id } : {}),
      ...(flags.from ? { from: flags.from } : {}),
      ...(flags.to ? { to: flags.to } : {}),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "refresh-downstream") {
    if (!flags.id) throw new Error("--id <sourceNodeId> is required");
    const res = await queueOp(paths.opsDir, {
      type: "refresh-downstream",
      id: flags.id,
      onlyStale: !(flags.all === "true" || flags.all === true),
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "align") {
    if (!flags.ids || !flags.mode) throw new Error("--ids <id1,id2,...> and --mode <left|center-x|right|top|center-y|bottom|distribute-x|distribute-y> are required");
    const ids = String(flags.ids).split(",").map((s) => s.trim()).filter(Boolean);
    if (ids.length < 2) throw new Error("At least 2 card ids are required for align");
    const res = await queueOp(paths.opsDir, {
      type: "align",
      ids,
      mode: flags.mode,
    });
    process.stdout.write(\`\${JSON.stringify(res, null, 2)}\\n\`);
    return;
  }

  if (command === "patch-webpage") {
    if (!flags.id) throw new Error("--id <cardId> is required");
    const state = await readCurrentState(paths.statePath);
    const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
    const target = basicNodes.find((item) => item && item.id === flags.id);
    const relPath = (flags.file || target?.projectFilePath || "").trim();
    if (!relPath) throw new Error("Webpage card has no linked HTML file");
    const fullPath = resolve(WORKSPACE_ROOT, relPath);
    if (!fullPath.startsWith(WORKSPACE_ROOT)) throw new Error("Path outside workspace");
    let html = await readFile(fullPath, "utf8");
    const replacement = flags["replace-file"] ? await readFile(resolve(WORKSPACE_ROOT, flags["replace-file"]), "utf8") : (flags.replace ?? "");
    if (flags.find) {
      if (!html.includes(flags.find)) throw new Error("Target snippet not found in webpage HTML");
      html = html.replace(flags.find, replacement);
    } else if (flags["append-body"] || flags["append-body-file"]) {
      const snippet = flags["append-body-file"] ? await readFile(resolve(WORKSPACE_ROOT, flags["append-body-file"]), "utf8") : flags["append-body"];
      html = html.includes("</body>") ? html.replace("</body>", \`\${snippet}\\n</body>\`) : \`\${html}\\n\${snippet}\`;
    } else {
      throw new Error("Provide --find + --replace/--replace-file, or --append-body/--append-body-file");
    }
    await writeFile(fullPath, html, "utf8");
    await queueOp(paths.opsDir, { type: "touch-card", id: flags.id });
    process.stdout.write(\`\${JSON.stringify({ ok: true, id: flags.id, file: relPath }, null, 2)}\\n\`);
    return;
  }

  if (command === "update-reasoning") {
    if (!flags.id) throw new Error("--id <cardId> is required");
    const state = await readCurrentState(paths.statePath);
    const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
    const target = basicNodes.find((item) => item && item.id === flags.id);
    const relPath = (flags.file || target?.projectFilePath || "").trim();
    if (!relPath) throw new Error("Reasoning whiteboard card has no linked file");
    const fullPath = resolve(WORKSPACE_ROOT, relPath);
    if (!fullPath.startsWith(WORKSPACE_ROOT)) throw new Error("Path outside workspace");
    let doc = {};
    try { doc = JSON.parse(await readFile(fullPath, "utf8")); } catch { doc = {}; }
    if (typeof doc !== "object" || doc === null) doc = {};
    const existingMd = typeof doc.aiContextMarkdown === "string" ? doc.aiContextMarkdown : "";
    const notes = Array.isArray(doc.aiAddedNotes) ? [...doc.aiAddedNotes] : [];
    if (flags["add-note"]) {
      const noteText = String(flags["add-note"]).trim();
      if (noteText) {
        notes.push({ id: \`note-\${randomUUID().slice(0, 8)}\`, text: noteText, createdAt: new Date().toISOString() });
        doc.aiAddedNotes = notes;
        doc.aiContextMarkdown = existingMd ? \`\${existingMd}\\n- \${noteText}\` : \`# \${flags.title || target?.title || "思考白板"}\\n\\n- \${noteText}\`;
      }
    }
    if (flags["markdown-file"] || flags.markdown) {
      doc.aiContextMarkdown = flags["markdown-file"] ? await readFile(resolve(WORKSPACE_ROOT, flags["markdown-file"]), "utf8") : String(flags.markdown);
    }
    doc.updatedAt = new Date().toISOString();
    await writeFile(fullPath, \`\${JSON.stringify(doc, null, 2)}\\n\`, "utf8");
    await queueOp(paths.opsDir, {
      type: "update-card",
      id: flags.id,
      ...(flags.title ? { title: flags.title } : {}),
    });
    process.stdout.write(\`\${JSON.stringify({ ok: true, id: flags.id, file: relPath, addedNotes: notes.length }, null, 2)}\\n\`);
    return;
  }

  if (
    command === "project-meta" ||
    command === "update-project" ||
    command === "mark-deliverable" ||
    command === "unmark-deliverable"
  ) {
    const projectId = paths.projectId;
    const isRead = command === "project-meta";
    const patch = {};
    if (command === "update-project") {
      if (flags.stage !== undefined) patch.stage = flags.stage;
      const briefPatch = {};
      if (flags.goal !== undefined) briefPatch.goal = flags.goal;
      if (flags.audience !== undefined) briefPatch.audience = flags.audience;
      if (flags.style !== undefined) briefPatch.styleNotes = flags.style;
      if (flags.targets !== undefined) {
        briefPatch.targetDeliverables = String(flags.targets)
          .split(/[,，\\n]/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
      if (Object.keys(briefPatch).length > 0) patch.brief = briefPatch;
      if (flags["add-todo"]) {
        patch.addTodo = { text: flags["add-todo"], ...(flags["card-id"] ? { cardId: flags["card-id"] } : {}) };
      }
      if (flags["toggle-todo"]) patch.toggleTodoId = flags["toggle-todo"];
      if (flags["remove-todo"]) patch.removeTodoId = flags["remove-todo"];
      if (flags["add-decision"]) {
        patch.addDecision = {
          summary: flags["add-decision"],
          ...(flags["decision-kind"] ? { kind: flags["decision-kind"] } : {}),
          ...(flags["decision-source"] ? { source: flags["decision-source"] } : {}),
          ...(flags["evidence-card"] ? { evidenceCardId: flags["evidence-card"] } : {}),
        };
      }
    } else if (command === "mark-deliverable") {
      if (!flags.id) throw new Error("--id <cardId> is required");
      patch.upsertDeliverable = {
        cardId: flags.id,
        title: flags.title || "",
        kind: flags.kind || "other",
        ...(flags.file ? { filePath: flags.file } : {}),
        ...(flags.note ? { note: flags.note } : {}),
      };
    } else if (command === "unmark-deliverable") {
      if (!flags.id) throw new Error("--id <cardId> is required");
      patch.removeDeliverableCardId = flags.id;
    }

    let bridge = null;
    try {
      const bridgeRaw = await readFile(join(WORKSPACE_ROOT, ".loom", "media-bridge.json"), "utf8");
      const parsed = JSON.parse(bridgeRaw);
      if (parsed && typeof parsed.port === "number" && typeof parsed.token === "string" && typeof parsed.agentId === "string") {
        bridge = parsed;
      }
    } catch {
      bridge = null;
    }

    if (bridge) {
      try {
        const resp = await fetch(\`http://127.0.0.1:\${bridge.port}/project-meta\`, {
          method: "POST",
          headers: {
            authorization: \`Bearer \${bridge.token}\`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            agentId: bridge.agentId,
            projectId,
            action: isRead ? "get" : "update",
            ...(isRead ? {} : { patch }),
          }),
        });
        const data = await resp.json();
        if (!resp.ok || data.ok === false) throw new Error(data.error || \`HTTP \${resp.status}\`);
        process.stdout.write(\`\${JSON.stringify(data, null, 2)}\\n\`);
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/ECONNREFUSED|fetch failed|ENOTFOUND|ETIMEDOUT/i.test(msg)) throw err;
      }
    }

    // Offline / test fallback reading & writing project-meta.json directly.
    const metaPath =
      projectId === "default"
        ? join(WORKSPACE_ROOT, ".loom", "project-meta.json")
        : join(WORKSPACE_ROOT, ".loom", "projects", projectId, "project-meta.json");
    let meta = {
      version: 1,
      projectId,
      stage: "brief",
      brief: { goal: "", audience: "", styleNotes: "", targetDeliverables: [] },
      todos: [],
      deliverables: [],
      decisions: [],
      updatedAt: new Date(0).toISOString(),
    };
    try {
      const raw = await readFile(metaPath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") meta = { ...meta, ...parsed, projectId };
    } catch {}
    if (isRead) {
      process.stdout.write(\`\${JSON.stringify({ ok: true, meta }, null, 2)}\\n\`);
      return;
    }
    const now = new Date().toISOString();
    if (patch.stage) meta.stage = patch.stage;
    if (patch.brief) meta.brief = { ...meta.brief, ...patch.brief };
    if (patch.addTodo) {
      meta.todos = [...(meta.todos || []), { id: \`todo-\${randomUUID().slice(0, 8)}\`, text: patch.addTodo.text, done: false, createdAt: now, updatedAt: now }];
    }
    if (patch.toggleTodoId) {
      meta.todos = (meta.todos || []).map((t) => (t.id === patch.toggleTodoId ? { ...t, done: !t.done, updatedAt: now } : t));
    }
    if (patch.removeTodoId) {
      meta.todos = (meta.todos || []).filter((t) => t.id !== patch.removeTodoId);
    }
    if (patch.upsertDeliverable) {
      const d = patch.upsertDeliverable;
      const item = { cardId: d.cardId, title: d.title || d.cardId, kind: d.kind || "other", ...(d.filePath ? { filePath: d.filePath } : {}), markedAt: now, ...(d.note ? { note: d.note } : {}) };
      meta.deliverables = [...(meta.deliverables || []).filter((x) => x.cardId !== d.cardId), item];
    }
    if (patch.removeDeliverableCardId) {
      meta.deliverables = (meta.deliverables || []).filter((x) => x.cardId !== patch.removeDeliverableCardId);
    }
    if (patch.addDecision) {
      meta.decisions = [
        {
          id: \`dec-\${randomUUID().slice(0, 8)}\`,
          summary: patch.addDecision.summary,
          kind: patch.addDecision.kind || "decision",
          status: "active",
          ...(patch.addDecision.source ? { source: patch.addDecision.source } : {}),
          ...(patch.addDecision.evidenceCardId ? { evidenceCardId: patch.addDecision.evidenceCardId } : {}),
          createdAt: now,
        },
        ...(meta.decisions || []),
      ];
    }
    meta.updatedAt = now;
    await mkdir(dirname(metaPath), { recursive: true });
    const tmp = join(dirname(metaPath), \`.project-meta-\${randomUUID().slice(0, 8)}.tmp\`);
    await writeFile(tmp, \`\${JSON.stringify(meta, null, 2)}\\n\`, "utf8");
    await rename(tmp, metaPath);
    process.stdout.write(\`\${JSON.stringify({ ok: true, meta }, null, 2)}\\n\`);
    return;
  }

  if (
    command === "list-projects" ||
    command === "create-project" ||
    command === "select-project" ||
    command === "rename-project" ||
    command === "delete-project"
  ) {
    const action = command.replace(/-projects?$/, "");
    const requestedId = flags.project || flags.id || "";
    const requestedTitle = flags.title || flags.name || "";

    // Prefer live Electron loopback bridge so the UI updates instantaneously under store lock.
    let bridge = null;
    try {
      const bridgeRaw = await readFile(join(WORKSPACE_ROOT, ".loom", "media-bridge.json"), "utf8");
      const parsed = JSON.parse(bridgeRaw);
      if (parsed && typeof parsed.port === "number" && typeof parsed.token === "string" && typeof parsed.agentId === "string") {
        bridge = parsed;
      }
    } catch {
      bridge = null;
    }

    if (bridge) {
      try {
        const resp = await fetch(\`http://127.0.0.1:\${bridge.port}/projects\`, {
          method: "POST",
          headers: {
            authorization: \`Bearer \${bridge.token}\`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            agentId: bridge.agentId,
            action,
            ...(requestedId ? { projectId: requestedId } : {}),
            ...(requestedTitle ? { title: requestedTitle } : {}),
          }),
        });
        const data = await resp.json();
        if (!resp.ok || data.ok === false) {
          throw new Error(data.error || \`HTTP \${resp.status}\`);
        }
        process.stdout.write(\`\${JSON.stringify(data, null, 2)}\\n\`);
        return;
      } catch (err) {
        // Fall back to direct file manipulation only when the local bridge is unreachable.
        const msg = err instanceof Error ? err.message : String(err);
        if (!/ECONNREFUSED|fetch failed|ENOTFOUND|ETIMEDOUT/i.test(msg)) {
          throw err;
        }
      }
    }

    // Offline / test fallback manipulating .loom/projects.json directly.
    const loadIndex = async () => {
      try {
        const raw = await readFile(PROJECTS_INDEX_PATH, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.projects) && parsed.projects.length > 0) {
          return {
            version: 1,
            activeProjectId: typeof parsed.activeProjectId === "string" ? parsed.activeProjectId : parsed.projects[0].id,
            projects: parsed.projects,
          };
        }
      } catch {}
      const now = new Date().toISOString();
      return {
        version: 1,
        activeProjectId: "default",
        projects: [{ id: "default", title: "默认项目", createdAt: now, updatedAt: now, isDefault: true }],
      };
    };
    const saveIndex = async (index) => {
      await mkdir(join(WORKSPACE_ROOT, ".loom"), { recursive: true });
      const tmp = join(WORKSPACE_ROOT, ".loom", \`.projects-\${randomUUID().slice(0, 8)}.tmp\`);
      await writeFile(tmp, \`\${JSON.stringify(index, null, 2)}\\n\`, "utf8");
      await rename(tmp, PROJECTS_INDEX_PATH);
    };
    const resolveTarget = (index) => {
      if (requestedId) {
        const byId = index.projects.find((p) => p.id === requestedId);
        if (byId) return byId;
      }
      if (requestedTitle) {
        const clean = requestedTitle.trim();
        const byTitle = index.projects.find((p) => p.title === clean);
        if (byTitle) return byTitle;
      }
      return null;
    };

    const index = await loadIndex();
    if (action === "list") {
      process.stdout.write(\`\${JSON.stringify({ ok: true, activeProjectId: index.activeProjectId, projects: index.projects }, null, 2)}\\n\`);
      return;
    }
    if (action === "create") {
      let title = requestedTitle.trim();
      if (!title) {
        const existing = new Set(index.projects.map((p) => p.title));
        let counter = 1;
        while (existing.has(\`未命名项目 \${counter}\`)) counter += 1;
        title = \`未命名项目 \${counter}\`;
      }
      const id = \`proj-\${randomUUID().slice(0, 8)}\`;
      const now = new Date().toISOString();
      const projDir = join(WORKSPACE_ROOT, ".loom", "projects", id);
      await mkdir(projDir, { recursive: true });
      await writeFile(
        join(projDir, "canvas-state.json"),
        \`\${JSON.stringify({ version: 1, projectId: id, updatedAt: now, revision: 0, state: {} }, null, 2)}\\n\`,
        "utf8",
      );
      const record = { id, title, createdAt: now, updatedAt: now, isDefault: false, cardCount: 0 };
      const nextIndex = { version: 1, activeProjectId: id, projects: [record, ...index.projects] };
      await saveIndex(nextIndex);
      process.stdout.write(\`\${JSON.stringify({ ok: true, project: record, activeProjectId: id }, null, 2)}\\n\`);
      return;
    }
    if (action === "select") {
      const target = resolveTarget(index);
      if (!target) throw new Error(\`找不到项目: \${requestedId || requestedTitle}\`);
      const nextIndex = { ...index, activeProjectId: target.id };
      await saveIndex(nextIndex);
      process.stdout.write(\`\${JSON.stringify({ ok: true, activeProjectId: target.id, projects: nextIndex.projects }, null, 2)}\\n\`);
      return;
    }
    if (action === "rename") {
      const target = index.projects.find((p) => p.id === (requestedId || index.activeProjectId));
      const newTitle = requestedTitle.trim();
      if (!target) throw new Error(\`找不到项目: \${requestedId}\`);
      if (!newTitle) throw new Error("--title is required");
      const now = new Date().toISOString();
      const updated = { ...target, title: newTitle, updatedAt: now };
      const nextIndex = { ...index, projects: index.projects.map((p) => (p.id === target.id ? updated : p)) };
      await saveIndex(nextIndex);
      process.stdout.write(\`\${JSON.stringify({ ok: true, project: updated }, null, 2)}\\n\`);
      return;
    }
    if (action === "delete") {
      const target = resolveTarget(index);
      if (!target) throw new Error(\`找不到项目: \${requestedId || requestedTitle}\`);
      if (index.projects.length <= 1) throw new Error("至少需要保留一个项目");
      const nextProjects = index.projects.filter((p) => p.id !== target.id);
      const nextActive = index.activeProjectId === target.id ? nextProjects[0].id : index.activeProjectId;
      const nextIndex = { version: 1, activeProjectId: nextActive, projects: nextProjects };
      await saveIndex(nextIndex);
      process.stdout.write(\`\${JSON.stringify({ ok: true, activeProjectId: nextActive, projects: nextProjects }, null, 2)}\\n\`);
      return;
    }
  }

  if (command === "generate-image" || command === "generate-video") {
    if (!flags.prompt) throw new Error("--prompt is required");
    const bridgeRaw = await readFile(join(WORKSPACE_ROOT, ".loom", "media-bridge.json"), "utf8");
    const bridge = JSON.parse(bridgeRaw);
    const surface = command === "generate-video" ? "video" : "image";
    const payload = {
      agentId: bridge.agentId,
      projectId: targetProjectId,
      surface,
      prompt: flags.prompt,
      ...(flags.title ? { title: flags.title } : {}),
      ...(flags.aspect ? { aspect: flags.aspect } : {}),
      ...(flags.resolution ? { resolution: flags.resolution } : {}),
      ...(flags.length ? { length: Number(flags.length) } : {}),
      ...(flags.mode ? { videoMode: flags.mode } : {}),
      ...(flags.model ? { model: flags.model } : {}),
      ...(flags.image ? { images: flags.image.split(",").map((s) => s.trim()).filter(Boolean) } : {}),
      placeOnCanvas: true,
    };
    const resp = await fetch(\`http://127.0.0.1:\${bridge.port}/generate\`, {
      method: "POST",
      headers: {
        authorization: \`Bearer \${bridge.token}\`,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    const data = await resp.json();
    if (!resp.ok || data.ok === false) throw new Error(data.error || \`HTTP \${resp.status}\`);
    process.stdout.write(\`\${JSON.stringify(data, null, 2)}\\n\`);
    return;
  }

  throw new Error(\`Unknown canvas-tool command: \${command}\`);
}

main().catch((error) => {
  process.stderr.write(\`\${error instanceof Error ? error.message : String(error)}\\n\`);
  process.exitCode = 1;
});
`;

interface PersistedCanvasFile {
  version: 1;
  projectId: string;
  updatedAt: string;
  revision: number;
  state: LoomCanvasRecord;
}

interface PersistedProjectRecord {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  isDefault: boolean;
}

interface PersistedProjectsIndex {
  version: 1;
  activeProjectId: string;
  projects: PersistedProjectRecord[];
}

export class LoomPathForbiddenError extends Error {
  constructor(message?: string, locale?: string | null) {
    super(
      message ??
        pickLoomText(
          locale,
          "拒绝访问工作区以外的路径",
          "Access denied to paths outside the workspace",
        ),
    );
    this.name = "LoomPathForbiddenError";
  }
}

function toJsonValue(value: unknown): LoomCanvasJsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (Array.isArray(value)) return value.map((item) => toJsonValue(item));
  if (isDynamicRecord(value)) {
    const out: { [key: string]: LoomCanvasJsonValue } = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) out[key] = toJsonValue(item);
    }
    return out;
  }
  return String(value);
}

function toCanvasRecord(value: unknown): LoomCanvasRecord {
  if (!isDynamicRecord(value)) return {};
  const out: LoomCanvasRecord = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) out[key] = toJsonValue(item);
  }
  return out;
}

function canonicalJson(value: LoomCanvasJsonValue | undefined): string {
  if (value === undefined) return "undefined";
  return JSON.stringify(value, (_key, item) => {
    if (isDynamicRecord(item)) {
      const sorted: { [key: string]: unknown } = {};
      for (const k of Object.keys(item).sort()) {
        sorted[k] = item[k];
      }
      return sorted;
    }
    return item;
  });
}

function sameJsonValue(
  a: LoomCanvasJsonValue | undefined,
  b: LoomCanvasJsonValue | undefined,
): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

function recordId(value: LoomCanvasJsonValue): string | null {
  if (!isDynamicRecord(value)) return null;
  return typeof value.id === "string" ? value.id : null;
}

function mergeJsonValues(
  base: LoomCanvasJsonValue | undefined,
  local: LoomCanvasJsonValue | undefined,
  remote: LoomCanvasJsonValue | undefined,
): LoomCanvasJsonValue {
  if (sameJsonValue(base, local)) return remote ?? null;
  if (local === undefined) return remote ?? null;

  if (Array.isArray(base) && Array.isArray(local) && Array.isArray(remote)) {
    const allIdentified = [...base, ...local, ...remote].every((item) => recordId(item) !== null);
    if (!allIdentified) return local;

    const baseById = new Map<string, LoomCanvasJsonValue>();
    const localById = new Map<string, LoomCanvasJsonValue>();
    const remoteById = new Map<string, LoomCanvasJsonValue>();
    for (const item of base) {
      const id = recordId(item);
      if (id !== null) baseById.set(id, item);
    }
    for (const item of local) {
      const id = recordId(item);
      if (id !== null) localById.set(id, item);
    }
    for (const item of remote) {
      const id = recordId(item);
      if (id !== null) remoteById.set(id, item);
    }

    const mergedById = new Map(remoteById);
    for (const [id, baseItem] of baseById) {
      if (!localById.has(id)) {
        mergedById.delete(id);
        continue;
      }
      const localItem = localById.get(id);
      if (sameJsonValue(baseItem, localItem)) continue;
      mergedById.set(id, mergeJsonValues(baseItem, localItem, remoteById.get(id)));
    }
    for (const [id, localItem] of localById) {
      if (!baseById.has(id)) mergedById.set(id, localItem);
    }

    const ordered: LoomCanvasJsonValue[] = [];
    for (const item of local) {
      const id = recordId(item);
      if (id !== null) {
        const value = mergedById.get(id);
        if (value !== undefined) ordered.push(value);
      }
    }
    for (const item of remote) {
      const id = recordId(item);
      if (id !== null && !localById.has(id) && !baseById.has(id)) {
        const value = mergedById.get(id);
        if (value !== undefined) ordered.push(value);
      }
    }
    return ordered;
  }

  if (isDynamicRecord(base) && isDynamicRecord(local) && isDynamicRecord(remote)) {
    const merged = toCanvasRecord(remote);
    const localRecord = toCanvasRecord(local);
    const baseRecord = toCanvasRecord(base);
    const remoteRecord = toCanvasRecord(remote);
    for (const key of Object.keys(baseRecord)) {
      if (!Object.hasOwn(localRecord, key)) {
        delete merged[key];
      }
    }
    for (const [key, localVal] of Object.entries(localRecord)) {
      if (!Object.hasOwn(baseRecord, key)) {
        merged[key] = localVal;
        continue;
      }
      if (sameJsonValue(baseRecord[key], localVal)) {
        if (!Object.hasOwn(remoteRecord, key)) {
          delete merged[key];
        }
        continue;
      }
      merged[key] = mergeJsonValues(baseRecord[key], localVal, remoteRecord[key]);
    }
    return merged;
  }

  return local;
}

export function sanitizeWorkspaceRelativePath(rawPath: string): string | null {
  const normalized = rawPath.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("\0") || /^[a-z]:/i.test(normalized)) {
    return null;
  }
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((segment) => segment === "." || segment === "..")) {
    return null;
  }
  return segments.join("/");
}

export function sanitizeProjectId(rawProjectId: string): string | null {
  const trimmed = rawProjectId.trim();
  return /^[a-zA-Z0-9_-]{1,64}$/.test(trimmed) ? trimmed : null;
}

function countCanvasCards(state: LoomCanvasRecord): number {
  const keys = [
    "workbenchBasicNodes",
    "workbenchImages",
    "workbenchInstances",
    "workbenchPromptCards",
  ] as const;
  let count = 0;
  for (const key of keys) {
    const val = state[key];
    if (Array.isArray(val)) count += val.length;
  }
  return count;
}

function validTimestamp(raw: unknown, fallback: string): string {
  if (typeof raw === "string") {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return new Date(parsed).toISOString();
  }
  return fallback;
}

function inferMimeType(filePath: string): string {
  return MIME_BY_EXT[extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

function asNodeList(value: LoomCanvasJsonValue | undefined): LoomCanvasRecord[] {
  if (!Array.isArray(value)) return [];
  const rows: LoomCanvasRecord[] = [];
  for (const item of value) {
    if (isDynamicRecord(item)) rows.push(toCanvasRecord(item));
  }
  return rows;
}

function computeNextGridPosition(
  basicNodes: readonly LoomCanvasRecord[],
  images: readonly LoomCanvasRecord[],
  instances: readonly LoomCanvasRecord[] = [],
  size: { width: number; height: number } = { width: 420, height: 360 },
  options: {
    edges?: readonly LoomCanvasRecord[];
    organizationGroups?: readonly LoomCanvasRecord[];
    imageGroups?: readonly LoomCanvasRecord[];
    artifactGroup?: CanvasArtifactGroup;
    upstreamNodeId?: string;
    viewport?: CanvasViewportHint;
    preserveBottomClearance?: boolean;
    reserveLeftWidth?: number;
  } = {},
) {
  return computeCreationZonePlacement(
    {
      basicNodes,
      images,
      instances,
      organizationGroups: options.organizationGroups,
      imageGroups: options.imageGroups,
      edges: options.edges,
    },
    size,
    {
      artifactGroup: options.artifactGroup,
      upstreamNodeId: options.upstreamNodeId,
      viewport: options.viewport,
      ...(options.preserveBottomClearance !== undefined
        ? { preserveBottomClearance: options.preserveBottomClearance }
        : {}),
      ...(typeof options.reserveLeftWidth === "number" && options.reserveLeftWidth > 0
        ? { reserveLeftWidth: options.reserveLeftWidth }
        : {}),
    },
  );
}

function applyDownwardPushToCanvasState(
  state: LoomCanvasRecord,
  expanded: {
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly chatSyncZone?: "creation" | "moodboard" | undefined;
  },
): LoomCanvasRecord {
  const basicNodes = asNodeList(state.workbenchBasicNodes);
  const images = asNodeList(state.workbenchImages);
  const instances = asNodeList(state.workbenchInstances);
  const organizationGroups = asNodeList(state.workbenchOrganizationGroups);
  const imageGroups = asNodeList(state.workbenchImageGroups);
  const edges = asNodeList(state.workbenchEdges);

  const obstacles = extractCanvasObstacleBoxes({
    basicNodes,
    images,
    instances,
    organizationGroups,
    imageGroups,
  });
  const shifts = computeDownwardPushShifts({
    expandedBox: expanded,
    obstacles,
    edges,
  });
  if (shifts.length === 0) return state;

  const shiftMap = new Map(shifts.map((entry) => [entry.id, entry.deltaY]));
  const shiftRecord = (item: LoomCanvasRecord): LoomCanvasRecord => {
    const id = typeof item.id === "string" ? item.id : "";
    const deltaY = shiftMap.get(id);
    if (!deltaY) return item;
    return { ...item, y: Math.round(finiteNumber(item.y, 0) + deltaY) };
  };

  return {
    ...state,
    workbenchBasicNodes: basicNodes.map(shiftRecord),
    workbenchImages: images.map(shiftRecord),
    workbenchInstances: instances.map(shiftRecord),
    ...(organizationGroups.length > 0
      ? { workbenchOrganizationGroups: organizationGroups.map(shiftRecord) }
      : {}),
    ...(imageGroups.length > 0 ? { workbenchImageGroups: imageGroups.map(shiftRecord) } : {}),
  };
}

function resolveUpstreamNodeId(rawOp: LoomCanvasRecord): string | undefined {
  for (const key of ["upstreamNodeId", "sourceNodeId", "fromNodeId", "parentNodeId"]) {
    const value = rawOp[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

function withOptionalUpstreamEdge(
  edges: readonly LoomCanvasRecord[],
  upstreamNodeId: string | undefined,
  targetId: string,
): LoomCanvasRecord[] | undefined {
  if (!upstreamNodeId || upstreamNodeId === targetId) return undefined;
  if (edges.some((edge) => edge.source === upstreamNodeId && edge.target === targetId)) {
    return undefined;
  }
  return [
    ...edges,
    { id: `edge-${randomUUID().slice(0, 8)}`, source: upstreamNodeId, target: targetId },
  ];
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

type AiTouchPhase = "creating" | "updated" | "failed";

function resolveAiPhase(
  rawOp: LoomCanvasRecord,
  fallback?: AiTouchPhase,
): AiTouchPhase | undefined {
  if (rawOp.phase === "creating" || rawOp.phase === "updated" || rawOp.phase === "failed") {
    return rawOp.phase;
  }
  return fallback;
}

function resolveOpCardStatus(
  rawOp: LoomCanvasRecord,
): "generating" | "done" | "failed" | undefined {
  if (rawOp.status === "generating" || rawOp.status === "done" || rawOp.status === "failed") {
    return rawOp.status;
  }
  return undefined;
}

const VALID_VIDEO_ASPECTS = new Set(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]);

function omitRecordKey(record: LoomCanvasRecord, key: string): LoomCanvasRecord {
  if (!Object.hasOwn(record, key)) return record;
  const copy: LoomCanvasRecord = { ...record };
  delete copy[key];
  return copy;
}

const STALE_AI_GENERATING_MS = 6 * 60 * 1000;

function expireStaleAiGeneratingCards(
  state: LoomCanvasRecord,
  nowMs: number,
  locale?: string | null,
  isCardActive?: (cardId: string) => boolean,
): LoomCanvasRecord | null {
  const basicNodes = Array.isArray(state.workbenchBasicNodes)
    ? (state.workbenchBasicNodes as LoomCanvasRecord[])
    : null;
  if (!basicNodes || basicNodes.length === 0) return null;

  const lastAiEdit = isDynamicRecord(state.loomLastAiEdit) ? state.loomLastAiEdit : null;
  const fallbackAt =
    lastAiEdit && typeof lastAiEdit.at === "number" && Number.isFinite(lastAiEdit.at)
      ? lastAiEdit.at
      : 0;

  let changed = false;
  const nextNodes = basicNodes.map((node) => {
    if (!isDynamicRecord(node)) return node;
    const gen = isDynamicRecord(node.generation) ? node.generation : null;
    if (gen?.status !== "running") return node;
    const requestId = typeof gen.requestId === "string" ? gen.requestId : "";
    if (!requestId.startsWith("ai-")) return node;

    const nodeId = typeof node.id === "string" ? node.id : "";
    if (nodeId && isCardActive?.(nodeId)) {
      return node;
    }

    const startedAt =
      typeof gen.startedAt === "number" && Number.isFinite(gen.startedAt)
        ? gen.startedAt
        : fallbackAt;
    const heartbeatAt =
      typeof gen.heartbeatAt === "number" && Number.isFinite(gen.heartbeatAt) ? gen.heartbeatAt : 0;
    const lastActiveAt = Math.max(startedAt, heartbeatAt);
    if (lastActiveAt > 0 && nowMs - lastActiveAt < STALE_AI_GENERATING_MS) {
      return node;
    }

    changed = true;
    return {
      ...node,
      generation: {
        requestId,
        status: "failed",
        error: pickLoomText(
          locale,
          "后台生成已中断或超时，请重新生成",
          "Background generation interrupted or timed out. Please regenerate.",
        ),
      },
    };
  });

  if (!changed) return null;
  return {
    ...state,
    workbenchBasicNodes: nextNodes,
  };
}

/**
 * Removes empty 0-live-member organizationGroups / imageGroups left behind by earlier bugs
 * and cleans up any stale edges referencing those removed container IDs.
 */
function pruneEmptyGhostGroups(state: LoomCanvasRecord): LoomCanvasRecord | null {
  const orgGroups = asNodeList(state.workbenchOrganizationGroups);
  const imgGroups = asNodeList(state.workbenchImageGroups);
  if (orgGroups.length === 0 && imgGroups.length === 0) return null;

  const liveIds = new Set<string>();
  for (const list of [
    asNodeList(state.workbenchBasicNodes),
    asNodeList(state.workbenchImages),
    asNodeList(state.workbenchInstances),
  ]) {
    for (const item of list) {
      if (typeof item.id === "string" && item.id) liveIds.add(item.id);
    }
  }

  let changed = false;
  const removedGroupIds = new Set<string>();
  const cleanGroupList = (groups: readonly LoomCanvasRecord[]): LoomCanvasRecord[] => {
    const kept: LoomCanvasRecord[] = [];
    for (const group of groups) {
      if (!Array.isArray(group.memberIds)) {
        kept.push(group);
        continue;
      }
      const nextMembers = group.memberIds.filter(
        (member): member is string => typeof member === "string" && liveIds.has(member),
      );
      if (nextMembers.length !== group.memberIds.length) {
        changed = true;
      }
      if (nextMembers.length === 0) {
        changed = true;
        if (typeof group.id === "string" && group.id) {
          removedGroupIds.add(group.id);
        }
        continue;
      }
      kept.push(
        nextMembers.length === group.memberIds.length
          ? group
          : { ...group, memberIds: nextMembers },
      );
    }
    return kept;
  };

  const nextOrgGroups = orgGroups.length > 0 ? cleanGroupList(orgGroups) : orgGroups;
  const nextImgGroups = imgGroups.length > 0 ? cleanGroupList(imgGroups) : imgGroups;
  if (!changed) return null;

  const edges = asNodeList(state.workbenchEdges);
  const nextEdges =
    removedGroupIds.size > 0
      ? edges.filter(
          (edge) =>
            !removedGroupIds.has(String(edge.source ?? "")) &&
            !removedGroupIds.has(String(edge.target ?? "")),
        )
      : edges;

  return {
    ...state,
    ...(orgGroups.length > 0 ? { workbenchOrganizationGroups: nextOrgGroups } : {}),
    ...(imgGroups.length > 0 ? { workbenchImageGroups: nextImgGroups } : {}),
    ...(edges.length !== nextEdges.length ? { workbenchEdges: nextEdges } : {}),
  };
}

function buildGenerationRecord(
  id: string,
  status: "generating" | "failed",
  options: {
    previewPath?: string | null;
    statusText?: string;
    error?: string;
    baseText?: string;
    locale?: string | null;
  } = {},
): LoomCanvasRecord {
  if (status === "generating") {
    return {
      requestId: `ai-${id}`,
      status: "running",
      startedAt: Date.now(),
      ...(options.baseText !== undefined ? { baseText: options.baseText } : {}),
      ...(options.previewPath ? { previewPath: options.previewPath } : {}),
      ...(options.statusText ? { detail: options.statusText } : {}),
    };
  }
  return {
    requestId: `ai-${id}`,
    status: "failed",
    error: options.error || pickLoomText(options.locale, "生成失败", "Generation failed"),
  };
}

function stampAiTouched(
  state: LoomCanvasRecord,
  nodeIds: readonly string[],
  phase?: AiTouchPhase,
): LoomCanvasRecord {
  const cleanIds = nodeIds.filter(Boolean);
  if (cleanIds.length === 0) return state;
  return {
    ...state,
    loomLastAiEdit: {
      nodeIds: cleanIds,
      at: Date.now(),
      ...(phase ? { phase } : {}),
    },
  };
}

type QueuedAiCanvasAction =
  | { type: "refresh-downstream" | "run-node"; nodeId: string; onlyStale?: boolean }
  | {
      type: "viewport";
      mode: "fit_view" | "zoom_in" | "zoom_out" | "zoom_to" | "focus";
      zoom?: number;
      nodeIds?: string[];
      select?: boolean;
    }
  | {
      type: "view-settings";
      background?: "dots" | "grid" | "none";
      tone?: "default" | "warm-gray" | "cool-gray";
      connectionsVisible?: boolean;
    };

function enqueueAiCanvasAction(
  state: LoomCanvasRecord,
  action: QueuedAiCanvasAction,
): LoomCanvasRecord {
  const existing = Array.isArray(state.loomAiActionQueue)
    ? state.loomAiActionQueue.filter((item): item is LoomCanvasRecord => isDynamicRecord(item))
    : [];
  const nextEntry: LoomCanvasRecord = {
    id: `act-${randomUUID().slice(0, 8)}`,
    ...action,
    at: Date.now(),
  };
  return {
    ...state,
    loomAiActionQueue: [...existing.slice(-9), nextEntry],
  };
}

function parseDelimitedTextToTableData(raw: string, locale?: string | null): LoomCanvasRecord {
  const colPrefix = pickLoomText(locale, "列", "Column");
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (!text) return { columns: [`${colPrefix} 1`, `${colPrefix} 2`], rows: [["", ""]] };
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const tabCount = (firstLine.match(/\t/g) ?? []).length;
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  const delimiter = tabCount > commaCount ? "\t" : ",";

  const parsedRows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const maxRows = 501;
  const maxCols = 50;

  for (let i = 0; i < text.length && parsedRows.length < maxRows; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      if (row.length < maxCols) row.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      if (row.length < maxCols) row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) parsedRows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (parsedRows.length < maxRows) {
    if (row.length < maxCols) row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) parsedRows.push(row);
  }

  if (parsedRows.length === 0) {
    return { columns: [`${colPrefix} 1`, `${colPrefix} 2`], rows: [["", ""]] };
  }
  const colCount = Math.min(maxCols, Math.max(1, ...parsedRows.map((r) => r.length)));
  const header = parsedRows[0]!;
  const columns = Array.from(
    { length: colCount },
    (_, idx) => header[idx] || `${colPrefix} ${idx + 1}`,
  );
  const rows = parsedRows
    .slice(1)
    .map((r) => Array.from({ length: colCount }, (_, idx) => r[idx] ?? ""));
  return {
    columns,
    rows: rows.length > 0 ? rows : [Array.from({ length: colCount }, () => "")],
  };
}

type StoryboardAssetLookup = {
  readonly byId: Map<string, string>;
  readonly byOriginId: Map<string, string>;
  readonly byKindName: Map<string, string>;
};

function buildStoryboardAssetLookup(assets: readonly LoomCanvasRecord[]): StoryboardAssetLookup {
  const byId = new Map<string, string>();
  const byOriginId = new Map<string, string>();
  const byKindName = new Map<string, string>();
  for (const asset of assets) {
    const id = typeof asset.id === "string" ? asset.id.trim() : "";
    if (!id) continue;
    byId.set(id, id);
    const kind = asset.kind === "scene" ? "scene" : "character";
    const name = typeof asset.name === "string" ? asset.name.trim() : "";
    if (name) {
      byKindName.set(`${kind}:${name.toLowerCase()}`, id);
      byOriginId.set(storyboardAssetId(kind, name), id);
    }
    if (typeof asset.originAssetId === "string" && asset.originAssetId.trim()) {
      byOriginId.set(asset.originAssetId.trim(), id);
    }
  }
  return { byId, byOriginId, byKindName };
}

function normalizeStoryboardShotAssetRef(
  raw: unknown,
  kind: "character" | "scene",
  lookup?: StoryboardAssetLookup,
): LoomCanvasRecord | null {
  let rawId = "";
  let variantId: string | undefined;
  let extra: LoomCanvasRecord = {};
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    rawId = trimmed;
  } else if (isDynamicRecord(raw)) {
    const candId =
      (typeof raw.assetId === "string" && raw.assetId.trim()) ||
      (typeof raw.id === "string" && raw.id.trim()) ||
      (typeof raw.name === "string" && raw.name.trim()) ||
      "";
    if (!candId) return null;
    rawId = candId;
    if (typeof raw.variantId === "string" && raw.variantId.trim()) {
      variantId = raw.variantId.trim();
    }
    extra = toCanvasRecord(raw);
  } else {
    return null;
  }

  const resolvedId =
    lookup?.byId.get(rawId) ??
    lookup?.byOriginId.get(rawId) ??
    lookup?.byKindName.get(`${kind}:${rawId.toLowerCase()}`) ??
    lookup?.byOriginId.get(storyboardAssetId(kind, rawId)) ??
    (rawId.includes(":") ? rawId : storyboardAssetId(kind, rawId));

  return {
    ...extra,
    assetId: resolvedId,
    ...(variantId ? { variantId } : {}),
  };
}

function normalizeStoryboardShotCharacters(
  raw: unknown,
  lookup?: StoryboardAssetLookup,
): LoomCanvasRecord[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: LoomCanvasRecord[] = [];
  for (const entry of raw) {
    const normalized = normalizeStoryboardShotAssetRef(entry, "character", lookup);
    if (!normalized) continue;
    const key = `${String(normalized.assetId)}::${String(normalized.variantId ?? "")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}

function normalizeStoryboardShotRecord(
  item: Record<string, unknown>,
  lookup?: StoryboardAssetLookup,
): LoomCanvasRecord {
  const base = toCanvasRecord(item);
  const normalizedCharacters = Array.isArray(item.characters)
    ? normalizeStoryboardShotCharacters(item.characters, lookup)
    : undefined;
  const normalizedScene =
    item.scene === null || item.scene === ""
      ? null
      : item.scene !== undefined
        ? normalizeStoryboardShotAssetRef(item.scene, "scene", lookup)
        : undefined;
  let shot: LoomCanvasRecord = {
    ...base,
    id: typeof item.id === "string" && item.id ? item.id : `shot-${randomUUID().slice(0, 8)}`,
    description: typeof item.description === "string" ? item.description : "",
    shotSize: normalizeStoryboardShotSize(item.shotSize),
    cameraMovement: normalizeStoryboardCameraMovement(item.cameraMovement),
    durationSec:
      typeof item.durationSec === "number" &&
      Number.isFinite(item.durationSec) &&
      item.durationSec > 0
        ? item.durationSec
        : 4,
    dialogue: typeof item.dialogue === "string" ? item.dialogue : "",
    lighting: typeof item.lighting === "string" ? item.lighting : "",
    sound: typeof item.sound === "string" ? item.sound : "",
    ...(normalizedCharacters !== undefined ? { characters: normalizedCharacters } : {}),
    ...(normalizedScene && normalizedScene !== null ? { scene: normalizedScene } : {}),
  };
  if (normalizedScene === null) {
    shot = omitRecordKey(shot, "scene");
  }
  return shot;
}

function normalizeStoryboardAssetRecord(
  item: Record<string, unknown>,
  ownerStoryboardId: string | undefined,
  defaultVariantName: string,
): LoomCanvasRecord | null {
  if (typeof item.name !== "string" || !item.name.trim()) return null;
  const kind = item.kind === "scene" ? "scene" : "character";
  const name = item.name.trim();
  const assetId =
    typeof item.id === "string" && item.id
      ? item.id
      : ownerStoryboardId
        ? `storyboard-asset:${encodeURIComponent(ownerStoryboardId)}:${encodeURIComponent(storyboardAssetId(kind, name))}`
        : storyboardAssetId(kind, name);
  const desc = typeof item.description === "string" ? item.description : "";
  const rawImagePath =
    typeof item.referencePath === "string" && item.referencePath.trim()
      ? item.referencePath.trim()
      : typeof item.imagePath === "string" && item.imagePath.trim()
        ? item.imagePath.trim()
        : "";
  const variants =
    Array.isArray(item.variants) && item.variants.length > 0
      ? item.variants.map((v) => {
          if (!isDynamicRecord(v)) return v;
          const vRef =
            typeof v.referencePath === "string" && v.referencePath.trim()
              ? v.referencePath.trim()
              : typeof v.imagePath === "string" && v.imagePath.trim()
                ? v.imagePath.trim()
                : "";
          return {
            ...toCanvasRecord(v),
            ...(vRef ? { referencePath: vRef } : {}),
          };
        })
      : [
          {
            id: "default",
            name: defaultVariantName,
            description: desc,
            ...(rawImagePath
              ? {
                  referencePath: rawImagePath,
                  history: [{ id: `hist-${randomUUID().slice(0, 6)}`, path: rawImagePath }],
                }
              : {}),
          },
        ];
  const revision =
    typeof item.revision === "number" && Number.isFinite(item.revision) && item.revision > 0
      ? item.revision
      : 1;
  return {
    ...toCanvasRecord(item),
    id: assetId,
    ...(ownerStoryboardId && !item.ownerStoryboardId
      ? { ownerStoryboardId, originAssetId: storyboardAssetId(kind, name) }
      : {}),
    kind,
    name,
    description: desc,
    revision,
    variants,
  };
}

function normalizeStoryboardPlan(
  rawPlan: Record<string, unknown>,
  locale?: string | null,
  ownerStoryboardId?: string,
): LoomCanvasRecord {
  const defaultVariantName = pickLoomText(locale, "默认", "Default");
  const aspectRatio = normalizeStoryboardAspectRatio(rawPlan.aspectRatio, "16:9");
  const visualStyle = typeof rawPlan.visualStyle === "string" ? rawPlan.visualStyle : "";
  const rawAssets = Array.isArray(rawPlan.assets) ? rawPlan.assets : [];
  const assets: LoomCanvasRecord[] = [];
  const seenAssetIds = new Set<string>();
  for (const item of rawAssets) {
    if (!isDynamicRecord(item)) continue;
    const normalized = normalizeStoryboardAssetRecord(item, ownerStoryboardId, defaultVariantName);
    const idKey = typeof normalized?.id === "string" ? normalized.id : "";
    if (normalized && idKey && !seenAssetIds.has(idKey)) {
      seenAssetIds.add(idKey);
      assets.push(normalized);
    }
  }
  const assetLookup = buildStoryboardAssetLookup(assets);
  const rawShots = Array.isArray(rawPlan.shots) ? rawPlan.shots : [];
  const shots: LoomCanvasJsonValue[] = rawShots
    .filter((item) => isDynamicRecord(item))
    .map((item) => normalizeStoryboardShotRecord(item, assetLookup));
  if (shots.length === 0) {
    shots.push({
      id: `shot-${randomUUID().slice(0, 8)}`,
      description: "",
      shotSize: "中景",
      cameraMovement: "固定",
      durationSec: 4,
      dialogue: "",
      lighting: "",
      sound: "",
    });
  }
  return {
    version: 1,
    aspectRatio,
    visualStyle,
    referenceRoles: isDynamicRecord(rawPlan.referenceRoles)
      ? toCanvasRecord(rawPlan.referenceRoles)
      : {},
    assets,
    shots,
  };
}

function parseClipTimelineJson(raw: string): LoomCanvasRecord {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (isDynamicRecord(parsed)) {
      if (isDynamicRecord(parsed.clipTimeline)) return toCanvasRecord(parsed.clipTimeline);
      if (Array.isArray(parsed.clips)) return toCanvasRecord(parsed);
    }
  } catch {
    // Non-JSON fallback
  }
  return { version: 1, clips: [] };
}

export function applyQueuedOp(
  state: LoomCanvasRecord,
  rawOp: LoomCanvasRecord,
  locale?: string | null,
): LoomCanvasRecord | null {
  const opType = typeof rawOp.type === "string" ? rawOp.type : "";
  const defaultVariantName = pickLoomText(locale, "默认", "Default");
  const colPrefix = pickLoomText(locale, "列", "Column");
  const basicNodes = asNodeList(state.workbenchBasicNodes);
  const instances = asNodeList(state.workbenchInstances);
  const images = asNodeList(state.workbenchImages);
  const edges = asNodeList(state.workbenchEdges);
  const groups = asNodeList(state.workbenchOrganizationGroups);
  const imageGroups = asNodeList(state.workbenchImageGroups);
  const viewport = extractCanvasViewportHint(state.workbenchViewport);
  const groupOpts = { organizationGroups: groups, imageGroups };

  if (opType === "add-text") {
    const id =
      typeof rawOp.id === "string" && rawOp.id
        ? rawOp.id
        : `basic-text-${randomUUID().slice(0, 8)}`;
    const width = finiteNumber(rawOp.width, 420);
    const height = finiteNumber(rawOp.height, 520);
    const upstreamNodeId = resolveUpstreamNodeId(rawOp);
    const fallback = computeNextGridPosition(
      basicNodes,
      images,
      instances,
      { width, height },
      {
        edges,
        ...groupOpts,
        artifactGroup: "text",
        upstreamNodeId,
        viewport,
      },
    );
    const file = typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    const status = resolveOpCardStatus(rawOp);
    const statusText = typeof rawOp.statusText === "string" ? rawOp.statusText : undefined;
    const errorText = typeof rawOp.error === "string" ? rawOp.error : undefined;
    const promptText =
      typeof rawOp.prompt === "string" && rawOp.prompt.trim()
        ? rawOp.prompt.trim().slice(0, 2000)
        : undefined;
    const node: LoomCanvasRecord = {
      id,
      kind: "text",
      chatSyncZone: "creation",
      title:
        typeof rawOp.title === "string" && rawOp.title
          ? rawOp.title
          : pickLoomText(locale, "文字卡片", "Text Card"),
      text: typeof rawOp.text === "string" ? rawOp.text : "",
      ...(promptText ? { textInstruction: promptText } : {}),
      ...(file ? { projectFilePath: file, sourceMime: "text/markdown" } : {}),
      ...(status === "generating"
        ? {
            generation: buildGenerationRecord(id, "generating", {
              statusText,
              baseText: "",
              locale,
            }),
          }
        : status === "failed"
          ? { generation: buildGenerationRecord(id, "failed", { error: errorText, locale }) }
          : {}),
      x: finiteNumber(rawOp.x, fallback.x),
      y: finiteNumber(rawOp.y, fallback.y),
      width,
      height,
    };
    const filtered = basicNodes.filter((item) => item.id !== id);
    const nextEdges = withOptionalUpstreamEdge(edges, upstreamNodeId, id);
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: [...filtered, node],
        ...(nextEdges ? { workbenchEdges: nextEdges } : {}),
      },
      [id],
      resolveAiPhase(rawOp, status === "failed" ? "failed" : "creating"),
    );
  }

  if (opType === "update-text") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    if (!id) return null;
    const file = typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    let changed = false;
    const nextNodes = basicNodes.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return {
        ...item,
        ...(typeof rawOp.title === "string" ? { title: rawOp.title } : {}),
        ...(typeof rawOp.text === "string" ? { text: rawOp.text } : {}),
        ...(file ? { projectFilePath: file } : {}),
      };
    });
    return changed
      ? stampAiTouched(
          { ...state, workbenchBasicNodes: nextNodes },
          [id],
          resolveAiPhase(rawOp, "updated"),
        )
      : null;
  }

  if (opType === "update-card") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    if (!id) return null;
    const file = typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    const status = resolveOpCardStatus(rawOp);
    const statusText = typeof rawOp.statusText === "string" ? rawOp.statusText : undefined;
    const errorText = typeof rawOp.error === "string" ? rawOp.error : undefined;
    const promptText = typeof rawOp.prompt === "string" ? rawOp.prompt : undefined;
    const aspectRatio =
      typeof rawOp.aspectRatio === "string" ? rawOp.aspectRatio.trim() : undefined;
    const taskId = typeof rawOp.taskId === "string" ? rawOp.taskId : undefined;
    const phase = resolveAiPhase(rawOp, status === "failed" ? "failed" : "updated");

    let changed = false;
    const nextNodes = basicNodes.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      let updated: LoomCanvasRecord = {
        ...item,
        ...(typeof rawOp.title === "string" ? { title: rawOp.title } : {}),
        ...(typeof rawOp.text === "string" ? { text: rawOp.text } : {}),
        ...(item.kind !== "video" && promptText && promptText.trim()
          ? { textInstruction: promptText.trim().slice(0, 2000) }
          : {}),
        ...(typeof rawOp.x === "number" && Number.isFinite(rawOp.x) ? { x: rawOp.x } : {}),
        ...(typeof rawOp.y === "number" && Number.isFinite(rawOp.y) ? { y: rawOp.y } : {}),
        ...(typeof rawOp.width === "number" && Number.isFinite(rawOp.width)
          ? { width: rawOp.width }
          : {}),
        ...(typeof rawOp.height === "number" && Number.isFinite(rawOp.height)
          ? { height: rawOp.height }
          : {}),
      };

      if (item.kind === "video") {
        const prevTask = isDynamicRecord(item.videoTask) ? toCanvasRecord(item.videoTask) : {};
        const validAspect =
          aspectRatio && VALID_VIDEO_ASPECTS.has(aspectRatio) ? aspectRatio : undefined;
        if (validAspect) {
          updated.videoAspect = validAspect;
          if (typeof rawOp.width !== "number" && typeof rawOp.height !== "number") {
            const targetSize = resolveVideoAspectSize(validAspect);
            const prevW = typeof item.width === "number" ? item.width : undefined;
            const prevH = typeof item.height === "number" ? item.height : undefined;
            const wasGeneratingOrEmpty =
              item.status === "generating" ||
              typeof item.projectFilePath !== "string" ||
              !item.projectFilePath;
            if (
              wasGeneratingOrEmpty ||
              isCanvasCardAspectMismatched(prevW, prevH, targetSize.width, targetSize.height)
            ) {
              updated.width = targetSize.width;
              updated.height = targetSize.height;
            }
          }
        }
        if (promptText !== undefined) updated.videoPrompt = promptText;
        if (status === "generating") {
          updated.status = "generating";
          updated.videoTask = {
            ...prevTask,
            id: taskId || (typeof prevTask.id === "string" ? prevTask.id : `ai-vid-${id}`),
            status: "running",
            aspect: validAspect || (typeof prevTask.aspect === "string" ? prevTask.aspect : "16:9"),
            createdAt: typeof prevTask.createdAt === "number" ? prevTask.createdAt : Date.now(),
            progress: [statusText || pickLoomText(locale, "正在生成视频…", "Generating video...")],
          };
        } else if (status === "failed") {
          updated.status = "failed";
          updated.videoTask = {
            ...prevTask,
            id: taskId || (typeof prevTask.id === "string" ? prevTask.id : `ai-vid-${id}`),
            status: "failed",
            error: errorText || pickLoomText(locale, "视频生成失败", "Video generation failed"),
            createdAt: typeof prevTask.createdAt === "number" ? prevTask.createdAt : Date.now(),
          };
        } else {
          if (file) {
            updated.projectFilePath = file;
            updated.sourceMime = inferMimeType(file);
            const prevResults = Array.isArray(item.videoResults)
              ? item.videoResults.filter((entry): entry is LoomCanvasRecord =>
                  isDynamicRecord(entry),
                )
              : [];
            if (!prevResults.some((entry) => entry.path === file)) {
              updated.videoResults = [
                {
                  id: `vid-${randomUUID().slice(0, 8)}`,
                  path: file,
                  prompt:
                    promptText ??
                    (typeof item.videoPrompt === "string"
                      ? item.videoPrompt
                      : (updated.title ?? "")),
                  aspect:
                    validAspect ||
                    (typeof item.videoAspect === "string" ? item.videoAspect : "16:9"),
                  createdAt: Date.now(),
                },
                ...prevResults,
              ];
            }
          }
          if (status === "done" || file) {
            updated.status = "done";
            if (isDynamicRecord(updated.videoTask) || taskId) {
              updated.videoTask = {
                ...prevTask,
                id: taskId || (typeof prevTask.id === "string" ? prevTask.id : `ai-vid-${id}`),
                status: "done",
                createdAt: typeof prevTask.createdAt === "number" ? prevTask.createdAt : Date.now(),
              };
            }
          }
        }
        return updated;
      }

      if (item.kind === "table") {
        const parsedTable = isDynamicRecord(rawOp.tableData)
          ? toCanvasRecord(rawOp.tableData)
          : typeof rawOp.text === "string" && rawOp.text.trim()
            ? parseDelimitedTextToTableData(rawOp.text)
            : null;
        if (parsedTable) {
          updated.tableData = parsedTable;
        }
      } else if (
        item.kind === "brief" ||
        rawOp.kind === "brief" ||
        isDynamicRecord(rawOp.briefData)
      ) {
        const fallbackTitle =
          typeof updated.title === "string" && updated.title.trim() ? updated.title : "视觉简报";
        updated.kind = "brief";
        const parsedBrief = isDynamicRecord(rawOp.briefData)
          ? parseVisualBriefData(rawOp.briefData, fallbackTitle)
          : typeof rawOp.text === "string" && rawOp.text.trim()
            ? (parseVisualBriefData(rawOp.text, fallbackTitle) ??
              buildFallbackVisualBrief(fallbackTitle, rawOp.text))
            : null;
        if (parsedBrief) {
          updated.briefData = toCanvasRecord(parsedBrief);
          updated.text = serializeVisualBriefSummary(parsedBrief, fallbackTitle);
          const targetHeight = resolveBriefCardHeight(parsedBrief);
          if (
            typeof item.height === "number" &&
            item.height < 640 &&
            item.height < targetHeight &&
            typeof rawOp.height !== "number"
          ) {
            updated.height = targetHeight;
          }
        }
        if (
          typeof item.width === "number" &&
          item.width <= 440 &&
          typeof rawOp.width !== "number"
        ) {
          updated.width = 560;
        }
      } else if (item.kind === "storyboard" && isDynamicRecord(rawOp.plan)) {
        const plan = normalizeStoryboardPlan(rawOp.plan, locale, id);
        updated.storyboardEntryMode = "edit";
        updated.storyboard = plan;
        const hasPopulatedShots = Array.isArray(rawOp.plan.shots) && rawOp.plan.shots.length > 0;
        const wasCompactPlaceholder =
          typeof item.width === "number" &&
          item.width <= 520 &&
          typeof item.height === "number" &&
          item.height <= 400;
        if (
          hasPopulatedShots &&
          wasCompactPlaceholder &&
          typeof rawOp.width !== "number" &&
          typeof rawOp.height !== "number"
        ) {
          updated.width = 980;
          updated.height = 460;
        }
      } else if (item.kind === "clip") {
        const parsedClip = isDynamicRecord(rawOp.clipTimeline)
          ? toCanvasRecord(rawOp.clipTimeline)
          : typeof rawOp.text === "string" && rawOp.text.trim()
            ? parseClipTimelineJson(rawOp.text)
            : null;
        if (parsedClip) {
          updated.clipTimeline = parsedClip;
        }
      } else if (item.kind === "audio" && file) {
        updated.sourceMime = inferMimeType(file);
        updated.status = "done";
      }

      const applyCardFile = (target: LoomCanvasRecord, filePath: string): LoomCanvasRecord => {
        if (item.kind === "clip") {
          if (/\.json$/i.test(filePath)) {
            return { ...target, timelineFilePath: filePath };
          }
          return {
            ...target,
            projectFilePath: filePath,
            sourceMime: inferMimeType(filePath),
          };
        }
        return { ...target, projectFilePath: filePath };
      };

      if (status === "generating") {
        if (file && item.kind !== "page") updated = applyCardFile(updated, file);
        updated.generation = buildGenerationRecord(id, "generating", {
          previewPath: file ?? undefined,
          statusText,
          ...(item.kind === "text"
            ? { baseText: typeof updated.text === "string" ? updated.text : "" }
            : {}),
        });
      } else if (status === "failed") {
        if (file) updated = applyCardFile(updated, file);
        updated.generation = buildGenerationRecord(id, "failed", { error: errorText });
      } else {
        if (file) updated = applyCardFile(updated, file);
        if (status === "done" || file) {
          updated = omitRecordKey(updated, "generation");
          if (item.kind === "sketch") {
            updated = omitRecordKey(updated, "sketchPending");
            updated.updatedAt = new Date().toISOString();
          }
          if (item.kind === "page") {
            const prevArtifact = isDynamicRecord(updated.artifact)
              ? toCanvasRecord(updated.artifact)
              : {};
            updated.artifact = {
              ...prevArtifact,
              status: "ready",
            };
          }
        }
      }

      if (isDynamicRecord(rawOp.versionEntry)) {
        const entry = toCanvasRecord(rawOp.versionEntry);
        const entryId = typeof entry.id === "string" ? entry.id.trim() : "";
        const entryPath =
          typeof entry.projectFilePath === "string" ? entry.projectFilePath.trim() : "";
        if (entryId && entryPath) {
          const prevHistory = Array.isArray(updated.resultHistory)
            ? updated.resultHistory.filter((r): r is LoomCanvasRecord => isDynamicRecord(r))
            : [];
          const withoutDup = prevHistory.filter(
            (r) => r.id !== entryId && r.projectFilePath !== entryPath,
          );
          updated.resultHistory = [...withoutDup, entry].slice(-20);
          updated.activeVersionId = entryId;
        }
      }
      if (typeof rawOp.activeVersionId === "string" && rawOp.activeVersionId.trim()) {
        updated.activeVersionId = rawOp.activeVersionId.trim();
      }
      return updated;
    });
    if (changed) {
      let nextState: LoomCanvasRecord = { ...state, workbenchBasicNodes: nextNodes };
      const prevNode = basicNodes.find((item) => item.id === id);
      const updatedNode = nextNodes.find((item) => item.id === id);
      if (
        updatedNode?.kind === "storyboard" &&
        isDynamicRecord(updatedNode.storyboard) &&
        Array.isArray(updatedNode.storyboard.assets) &&
        updatedNode.storyboard.assets.length > 0
      ) {
        const planAssets = updatedNode.storyboard.assets.filter((a): a is LoomCanvasRecord =>
          isDynamicRecord(a),
        );
        const existingGlobal = Array.isArray(state.workbenchStoryboardAssets)
          ? state.workbenchStoryboardAssets.filter((a): a is LoomCanvasRecord => isDynamicRecord(a))
          : [];
        const mergedGlobal = new Map<string, LoomCanvasRecord>();
        for (const a of existingGlobal) {
          if (typeof a.id === "string" && a.id) mergedGlobal.set(a.id, a);
        }
        for (const a of planAssets) {
          if (typeof a.id === "string" && a.id && !mergedGlobal.has(a.id)) {
            mergedGlobal.set(a.id, a);
          }
        }
        nextState = {
          ...nextState,
          workbenchStoryboardAssets: [...mergedGlobal.values()],
        };
      }
      if (prevNode && updatedNode) {
        const defaultSize = resolveCanvasCardDefaultSize(updatedNode.kind);
        const prevH = finiteNumber(prevNode.height, defaultSize.height);
        const nextH = finiteNumber(updatedNode.height, defaultSize.height);
        if (nextH > prevH) {
          nextState = applyDownwardPushToCanvasState(nextState, {
            id,
            x: finiteNumber(updatedNode.x, 0),
            y: finiteNumber(updatedNode.y, 0),
            width: finiteNumber(updatedNode.width, defaultSize.width),
            height: nextH,
            chatSyncZone: updatedNode.chatSyncZone === "moodboard" ? "moodboard" : "creation",
          });
        }
      }
      return stampAiTouched(nextState, [id], phase);
    }

    const opNaturalWidth =
      typeof rawOp.naturalWidth === "number" &&
      Number.isFinite(rawOp.naturalWidth) &&
      rawOp.naturalWidth > 0
        ? Math.round(rawOp.naturalWidth)
        : undefined;
    const opNaturalHeight =
      typeof rawOp.naturalHeight === "number" &&
      Number.isFinite(rawOp.naturalHeight) &&
      rawOp.naturalHeight > 0
        ? Math.round(rawOp.naturalHeight)
        : undefined;
    const nextImages = images.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      const replacedFileWithoutNewDims =
        Boolean(file) &&
        file !== item.path &&
        (opNaturalWidth === undefined || opNaturalHeight === undefined);
      const effectiveNaturalWidth =
        opNaturalWidth ??
        (replacedFileWithoutNewDims ||
        typeof item.naturalWidth !== "number" ||
        !Number.isFinite(item.naturalWidth) ||
        item.naturalWidth <= 0
          ? undefined
          : Math.round(item.naturalWidth));
      const effectiveNaturalHeight =
        opNaturalHeight ??
        (replacedFileWithoutNewDims ||
        typeof item.naturalHeight !== "number" ||
        !Number.isFinite(item.naturalHeight) ||
        item.naturalHeight <= 0
          ? undefined
          : Math.round(item.naturalHeight));
      const effectiveAspectRatio =
        aspectRatio || (typeof item.ratio === "string" ? item.ratio.trim() : undefined);
      const canonicalSize =
        typeof rawOp.width !== "number" && typeof rawOp.height !== "number"
          ? resolveCanonicalImageCardSize({
              naturalWidth: effectiveNaturalWidth,
              naturalHeight: effectiveNaturalHeight,
              aspectRatio: effectiveAspectRatio,
            })
          : undefined;
      const prevW = typeof item.width === "number" ? item.width : undefined;
      const prevH = typeof item.height === "number" ? item.height : undefined;
      const wasGeneratingOrEmpty =
        item.status === "generating" || typeof item.path !== "string" || !item.path;
      const shouldSyncAspectSize =
        canonicalSize !== undefined &&
        (wasGeneratingOrEmpty ||
          isCanvasCardAspectMismatched(prevW, prevH, canonicalSize.width, canonicalSize.height));

      let nextImage: LoomCanvasRecord = {
        ...item,
        ...(typeof rawOp.title === "string"
          ? {
              title: rawOp.title,
              name: rawOp.title,
              ...(promptText === undefined ? { prompt: rawOp.title } : {}),
            }
          : {}),
        ...(promptText !== undefined ? { prompt: promptText } : {}),
        ...(aspectRatio ? { ratio: aspectRatio } : {}),
        ...(taskId ? { taskId } : {}),
        ...(file ? { path: file } : {}),
        ...(opNaturalWidth ? { naturalWidth: opNaturalWidth } : {}),
        ...(opNaturalHeight ? { naturalHeight: opNaturalHeight } : {}),
        ...(typeof rawOp.x === "number" && Number.isFinite(rawOp.x) ? { x: rawOp.x } : {}),
        ...(typeof rawOp.y === "number" && Number.isFinite(rawOp.y) ? { y: rawOp.y } : {}),
        ...(typeof rawOp.width === "number" && Number.isFinite(rawOp.width)
          ? { width: rawOp.width }
          : shouldSyncAspectSize
            ? { width: canonicalSize.width }
            : {}),
        ...(typeof rawOp.height === "number" && Number.isFinite(rawOp.height)
          ? { height: rawOp.height }
          : shouldSyncAspectSize
            ? { height: canonicalSize.height }
            : {}),
      };
      if (replacedFileWithoutNewDims) {
        nextImage = omitRecordKey(omitRecordKey(nextImage, "naturalWidth"), "naturalHeight");
      }
      if (status === "generating") {
        nextImage.status = "generating";
        nextImage.generatingStartedAt = Date.now();
        nextImage = omitRecordKey(nextImage, "error");
      } else if (status === "failed") {
        nextImage.status = "failed";
        nextImage.error = errorText || pickLoomText(locale, "生图失败", "Image generation failed");
        nextImage = omitRecordKey(nextImage, "generatingStartedAt");
      } else if (status === "done" || file) {
        nextImage.status = "ready";
        nextImage = omitRecordKey(nextImage, "error");
        nextImage = omitRecordKey(nextImage, "generatingStartedAt");
      }
      return nextImage;
    });
    if (changed) {
      let nextState: LoomCanvasRecord = { ...state, workbenchImages: nextImages };
      const prevImage = images.find((item) => item.id === id);
      const updatedImage = nextImages.find((item) => item.id === id);
      if (prevImage && updatedImage) {
        const prevH = finiteNumber(prevImage.height, 240);
        const nextH = finiteNumber(updatedImage.height, 240);
        if (nextH > prevH) {
          nextState = applyDownwardPushToCanvasState(nextState, {
            id,
            x: finiteNumber(updatedImage.x, 0),
            y: finiteNumber(updatedImage.y, 0),
            width: finiteNumber(updatedImage.width, 320),
            height: nextH,
            chatSyncZone: updatedImage.chatSyncZone === "moodboard" ? "moodboard" : "creation",
          });
        }
      }
      return stampAiTouched(nextState, [id], phase);
    }

    const nextInstances = instances.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return {
        ...item,
        ...(typeof rawOp.title === "string" ? { label: rawOp.title } : {}),
        ...(typeof rawOp.x === "number" && Number.isFinite(rawOp.x) ? { x: rawOp.x } : {}),
        ...(typeof rawOp.y === "number" && Number.isFinite(rawOp.y) ? { y: rawOp.y } : {}),
      };
    });
    return changed
      ? stampAiTouched({ ...state, workbenchInstances: nextInstances }, [id], phase)
      : null;
  }

  if (opType === "touch-card") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    if (!id) return null;
    const nextNodes = basicNodes.map((item) =>
      item.id === id ? { ...item, updatedAt: new Date().toISOString() } : item,
    );
    return stampAiTouched({ ...state, workbenchBasicNodes: nextNodes }, [id]);
  }

  if (opType === "add-page") {
    const status = resolveOpCardStatus(rawOp);
    const file = typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    if (!file && status !== "generating") return null;
    const id =
      typeof rawOp.id === "string" && rawOp.id
        ? rawOp.id
        : `basic-page-${randomUUID().slice(0, 8)}`;
    const format = rawOp.format === "presentation" ? "presentation" : "html";
    const defaultPageSize = resolveCanvasCardDefaultSize(
      format === "presentation" ? "presentation" : "page",
    );
    const width = finiteNumber(rawOp.width, defaultPageSize.width);
    const height = finiteNumber(rawOp.height, defaultPageSize.height);
    const upstreamNodeId = resolveUpstreamNodeId(rawOp);
    const reserveLeftWidth =
      typeof rawOp.reserveLeftWidth === "number" &&
      Number.isFinite(rawOp.reserveLeftWidth) &&
      rawOp.reserveLeftWidth > 0
        ? Math.round(rawOp.reserveLeftWidth)
        : undefined;
    const fallback = computeNextGridPosition(
      basicNodes,
      images,
      instances,
      { width, height },
      {
        edges,
        ...groupOpts,
        artifactGroup: format === "presentation" ? "presentation" : "page",
        upstreamNodeId,
        viewport,
        preserveBottomClearance: format !== "presentation",
        ...(reserveLeftWidth !== undefined ? { reserveLeftWidth } : {}),
      },
    );
    const statusText = typeof rawOp.statusText === "string" ? rawOp.statusText : undefined;
    const errorText = typeof rawOp.error === "string" ? rawOp.error : undefined;
    const node: LoomCanvasRecord = {
      id,
      kind: "page",
      chatSyncZone: "creation",
      artifactFormat: format,
      title:
        typeof rawOp.title === "string" && rawOp.title
          ? rawOp.title
          : format === "presentation"
            ? pickLoomText(locale, "演示文稿", "Presentation")
            : pickLoomText(locale, "网页成果", "Webpage"),
      text: typeof rawOp.text === "string" ? rawOp.text : "",
      ...(typeof rawOp.prompt === "string" && rawOp.prompt.trim()
        ? { textInstruction: rawOp.prompt.trim().slice(0, 2000) }
        : {}),
      ...(file && status !== "generating" ? { projectFilePath: file } : {}),
      ...(file && status !== "generating" && status !== "failed"
        ? { artifact: { status: "ready" } }
        : {}),
      sourceMime: "text/html",
      ...(status === "generating"
        ? {
            generation: buildGenerationRecord(id, "generating", {
              previewPath: file,
              statusText,
              locale,
            }),
          }
        : status === "failed"
          ? { generation: buildGenerationRecord(id, "failed", { error: errorText, locale }) }
          : {}),
      x: finiteNumber(rawOp.x, fallback.x),
      y: finiteNumber(rawOp.y, fallback.y),
      width,
      height,
    };
    const filtered = basicNodes.filter((item) => item.id !== id);
    const nextEdges = withOptionalUpstreamEdge(edges, upstreamNodeId, id);
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: [...filtered, node],
        ...(nextEdges ? { workbenchEdges: nextEdges } : {}),
      },
      [id],
      resolveAiPhase(rawOp, status === "failed" ? "failed" : "creating"),
    );
  }

  if (opType === "add-storyboard") {
    const id =
      typeof rawOp.id === "string" && rawOp.id
        ? rawOp.id
        : `basic-storyboard-${randomUUID().slice(0, 8)}`;
    const rawPlan = isDynamicRecord(rawOp.plan) ? rawOp.plan : {};
    const rawShots = Array.isArray(rawPlan.shots) ? rawPlan.shots : [];
    const normalizedPlan = normalizeStoryboardPlan(rawPlan, locale, id);
    const assets = Array.isArray(normalizedPlan.assets)
      ? normalizedPlan.assets.filter((item): item is LoomCanvasRecord => isDynamicRecord(item))
      : [];
    const existingGlobalAssets = Array.isArray(state.workbenchStoryboardAssets)
      ? state.workbenchStoryboardAssets.filter((item): item is LoomCanvasRecord =>
          isDynamicRecord(item),
        )
      : [];
    const mergedGlobalAssets = [...existingGlobalAssets];
    for (const asset of assets) {
      if (!mergedGlobalAssets.some((item) => item.id === asset.id)) {
        mergedGlobalAssets.push(asset);
      }
    }
    const status = resolveOpCardStatus(rawOp);
    const statusText = typeof rawOp.statusText === "string" ? rawOp.statusText : undefined;
    const errorText = typeof rawOp.error === "string" ? rawOp.error : undefined;
    const isGeneratingPlaceholder =
      (status === "generating" || status === "failed") && rawShots.length === 0;
    const width = finiteNumber(rawOp.width, isGeneratingPlaceholder ? 480 : 980);
    const height = finiteNumber(rawOp.height, isGeneratingPlaceholder ? 360 : 460);
    const upstreamNodeId = resolveUpstreamNodeId(rawOp);
    const existingSameNode = basicNodes.find((item) => item.id === id);
    const filtered = basicNodes.filter((item) => item.id !== id);
    const fallback = existingSameNode
      ? {
          x: finiteNumber(existingSameNode.x, 0),
          y: finiteNumber(existingSameNode.y, 0),
        }
      : computeNextGridPosition(
          filtered,
          images,
          instances,
          { width, height },
          {
            edges,
            ...groupOpts,
            artifactGroup: "storyboard",
            upstreamNodeId,
            viewport,
          },
        );
    const linkedFile =
      typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    const node: LoomCanvasRecord = {
      id,
      kind: "storyboard",
      chatSyncZone: "creation",
      title:
        typeof rawOp.title === "string" && rawOp.title
          ? rawOp.title
          : pickLoomText(locale, "分镜脚本", "Storyboard"),
      ...(linkedFile ? { projectFilePath: linkedFile, sourceMime: "application/json" } : {}),
      storyboardEntryMode: isGeneratingPlaceholder ? "generate" : "edit",
      ...(!isGeneratingPlaceholder ? { storyboard: normalizedPlan } : {}),
      ...(status === "generating"
        ? { generation: buildGenerationRecord(id, "generating", { statusText }) }
        : status === "failed"
          ? { generation: buildGenerationRecord(id, "failed", { error: errorText }) }
          : {}),
      x: finiteNumber(rawOp.x, fallback.x),
      y: finiteNumber(rawOp.y, fallback.y),
      width,
      height,
    };
    const nextEdges = withOptionalUpstreamEdge(edges, upstreamNodeId, id);
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: [...filtered, node],
        ...(assets.length > 0 ? { workbenchStoryboardAssets: mergedGlobalAssets } : {}),
        ...(nextEdges ? { workbenchEdges: nextEdges } : {}),
      },
      [id],
      resolveAiPhase(rawOp, status === "failed" ? "failed" : "creating"),
    );
  }

  if (opType === "update-storyboard") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    if (!id) return null;
    const action = typeof rawOp.action === "string" ? rawOp.action : "update";
    let changed = false;
    let updatedGlobalAssets = Array.isArray(state.workbenchStoryboardAssets)
      ? state.workbenchStoryboardAssets.filter((item): item is LoomCanvasRecord =>
          isDynamicRecord(item),
        )
      : null;

    const nextNodes = basicNodes.map((node) => {
      if (node.id !== id || node.kind !== "storyboard") return node;
      const existingSb = isDynamicRecord(node.storyboard) ? node.storyboard : {};
      const existingShots = Array.isArray(existingSb.shots)
        ? existingSb.shots.filter((item): item is LoomCanvasRecord => isDynamicRecord(item))
        : [];
      const existingAssets = Array.isArray(existingSb.assets)
        ? existingSb.assets.filter((item): item is LoomCanvasRecord => isDynamicRecord(item))
        : [];
      const nextSb: LoomCanvasRecord = {
        version: 1,
        aspectRatio: typeof existingSb.aspectRatio === "string" ? existingSb.aspectRatio : "16:9",
        visualStyle: typeof existingSb.visualStyle === "string" ? existingSb.visualStyle : "",
        referenceRoles: isDynamicRecord(existingSb.referenceRoles) ? existingSb.referenceRoles : {},
        assets: [...existingAssets],
        shots: [...existingShots],
      };
      const nextNode: LoomCanvasRecord = { ...node, storyboardEntryMode: "edit" };
      if (typeof rawOp.title === "string" && rawOp.title.trim()) {
        nextNode.title = rawOp.title.trim();
        changed = true;
      }
      if (
        typeof rawOp.aspectRatio === "string" &&
        ["16:9", "9:16", "1:1", "4:3", "3:4"].includes(rawOp.aspectRatio)
      ) {
        nextSb.aspectRatio = rawOp.aspectRatio;
        changed = true;
      }
      if (typeof rawOp.visualStyle === "string") {
        nextSb.visualStyle = rawOp.visualStyle;
        changed = true;
      }

      const shotPatch = isDynamicRecord(rawOp.shot) ? rawOp.shot : {};
      const shotIndexRaw = typeof rawOp.shotIndex === "number" ? rawOp.shotIndex : 0;
      const shotIdRaw = typeof rawOp.shotId === "string" ? rawOp.shotId : "";
      const globalAssetsForCard = (updatedGlobalAssets ?? []).filter(
        (a) =>
          a.ownerStoryboardId === id || existingAssets.some((localAsset) => localAsset.id === a.id),
      );
      const mergedAssetsById = new Map<string, LoomCanvasRecord>();
      for (const a of existingAssets) {
        if (typeof a.id === "string" && a.id) mergedAssetsById.set(a.id, a);
      }
      for (const a of globalAssetsForCard) {
        if (typeof a.id === "string" && a.id) mergedAssetsById.set(a.id, a);
      }
      const mergedCardAssets = [...mergedAssetsById.values()];
      const cardAssetLookup = buildStoryboardAssetLookup(mergedCardAssets);

      if (action === "update") {
        const idx = shotIdRaw
          ? existingShots.findIndex((s) => s.id === shotIdRaw)
          : shotIndexRaw >= 1 && shotIndexRaw <= existingShots.length
            ? shotIndexRaw - 1
            : -1;
        if (idx >= 0) {
          const target = existingShots[idx];
          if (target) {
            const normalizedChars = Array.isArray(shotPatch.characters)
              ? normalizeStoryboardShotCharacters(shotPatch.characters, cardAssetLookup)
              : undefined;
            const shouldClearScene = shotPatch.scene === null || shotPatch.scene === "";
            const normalizedScene =
              !shouldClearScene && shotPatch.scene !== undefined
                ? normalizeStoryboardShotAssetRef(shotPatch.scene, "scene", cardAssetLookup)
                : undefined;
            let patched: LoomCanvasRecord = {
              ...target,
              ...(typeof shotPatch.title === "string" ? { title: shotPatch.title } : {}),
              ...(typeof shotPatch.description === "string"
                ? { description: shotPatch.description }
                : {}),
              ...(typeof shotPatch.shotSize === "string"
                ? { shotSize: normalizeStoryboardShotSize(shotPatch.shotSize) }
                : {}),
              ...(typeof shotPatch.cameraMovement === "string"
                ? { cameraMovement: normalizeStoryboardCameraMovement(shotPatch.cameraMovement) }
                : {}),
              ...(typeof shotPatch.durationSec === "number" &&
              Number.isFinite(shotPatch.durationSec) &&
              shotPatch.durationSec > 0
                ? { durationSec: shotPatch.durationSec }
                : {}),
              ...(typeof shotPatch.dialogue === "string" ? { dialogue: shotPatch.dialogue } : {}),
              ...(typeof shotPatch.lighting === "string" ? { lighting: shotPatch.lighting } : {}),
              ...(typeof shotPatch.sound === "string" ? { sound: shotPatch.sound } : {}),
              ...(typeof shotPatch.finalPrompt === "string"
                ? { finalPrompt: shotPatch.finalPrompt }
                : {}),
              ...(normalizedChars !== undefined ? { characters: normalizedChars } : {}),
              ...(normalizedScene ? { scene: normalizedScene } : {}),
              ...(isDynamicRecord(shotPatch.cameraMove)
                ? { cameraMove: toCanvasRecord(shotPatch.cameraMove) }
                : {}),
              ...(isDynamicRecord(shotPatch.tailFrame)
                ? { tailFrame: toCanvasRecord(shotPatch.tailFrame) }
                : {}),
              ...(typeof shotPatch.imageNodeId === "string" && shotPatch.imageNodeId.trim()
                ? { imageNodeId: shotPatch.imageNodeId.trim() }
                : {}),
              ...(Array.isArray(shotPatch.imageNodeHistoryIds)
                ? {
                    imageNodeHistoryIds: shotPatch.imageNodeHistoryIds.filter(
                      (entry): entry is string =>
                        typeof entry === "string" && entry.trim().length > 0,
                    ),
                  }
                : {}),
              ...(typeof shotPatch.selectedImagePath === "string" &&
              shotPatch.selectedImagePath.trim()
                ? { selectedImagePath: shotPatch.selectedImagePath.trim() }
                : {}),
              ...(typeof shotPatch.videoNodeId === "string" && shotPatch.videoNodeId.trim()
                ? { videoNodeId: shotPatch.videoNodeId.trim() }
                : {}),
              ...(typeof shotPatch.imagePath === "string" && shotPatch.imagePath.trim()
                ? { imagePath: shotPatch.imagePath.trim() }
                : {}),
              ...(Array.isArray(shotPatch.images)
                ? {
                    images: shotPatch.images.filter(
                      (img): img is string => typeof img === "string" && img.trim().length > 0,
                    ),
                  }
                : {}),
            };
            if (shouldClearScene) {
              patched = omitRecordKey(patched, "scene");
            }
            const updatedShots = [...existingShots];
            updatedShots[idx] = patched;
            nextSb.shots = updatedShots;
            changed = true;
          }
        }
      } else if (action === "add") {
        const newShot = normalizeStoryboardShotRecord(
          {
            ...shotPatch,
            id:
              typeof shotPatch.id === "string" && shotPatch.id
                ? shotPatch.id
                : `shot-${randomUUID().slice(0, 8)}`,
          },
          cardAssetLookup,
        );
        const updatedShots = [...existingShots];
        if (shotIndexRaw >= 1 && shotIndexRaw <= updatedShots.length) {
          updatedShots.splice(shotIndexRaw - 1, 0, newShot);
        } else {
          updatedShots.push(newShot);
        }
        nextSb.shots = updatedShots;
        changed = true;
      } else if (action === "delete") {
        const idx = shotIdRaw
          ? existingShots.findIndex((s) => s.id === shotIdRaw)
          : shotIndexRaw >= 1 && shotIndexRaw <= existingShots.length
            ? shotIndexRaw - 1
            : -1;
        if (idx >= 0 && existingShots.length > 1) {
          const updatedShots = existingShots.filter((_, i) => i !== idx);
          nextSb.shots = updatedShots;
          changed = true;
        }
      } else if (action === "upsert-asset" && isDynamicRecord(rawOp.asset)) {
        const rawAsset = rawOp.asset;
        const assetName = typeof rawAsset.name === "string" ? rawAsset.name.trim() : "";
        if (assetName) {
          const kind = rawAsset.kind === "scene" ? "scene" : "character";
          const existingHit = mergedCardAssets.find(
            (a) =>
              (typeof rawAsset.id === "string" && a.id === rawAsset.id) ||
              (a.name === assetName && a.kind === kind),
          );
          const resolvedKind =
            rawAsset.kind === "scene"
              ? "scene"
              : rawAsset.kind === "character"
                ? "character"
                : existingHit?.kind === "scene"
                  ? "scene"
                  : "character";
          const originAssetId =
            typeof existingHit?.originAssetId === "string" && existingHit.originAssetId
              ? existingHit.originAssetId
              : storyboardAssetId(resolvedKind, assetName);
          const assetId =
            existingHit && typeof existingHit.id === "string"
              ? existingHit.id
              : typeof rawAsset.id === "string" && rawAsset.id
                ? rawAsset.id
                : `storyboard-asset:${encodeURIComponent(id)}:${encodeURIComponent(originAssetId)}`;
          const rawAppearance =
            typeof rawAsset.appearance === "string" && rawAsset.appearance.trim()
              ? rawAsset.appearance.trim()
              : typeof existingHit?.appearance === "string"
                ? existingHit.appearance
                : "";
          const desc =
            typeof rawAsset.description === "string" && rawAsset.description.trim()
              ? rawAsset.description.trim()
              : rawAppearance ||
                (typeof existingHit?.description === "string" ? existingHit.description : "");
          const rawImagePath =
            typeof rawAsset.referencePath === "string" && rawAsset.referencePath.trim()
              ? rawAsset.referencePath.trim()
              : typeof rawAsset.imagePath === "string" && rawAsset.imagePath.trim()
                ? rawAsset.imagePath.trim()
                : "";
          const prevRev = typeof existingHit?.revision === "number" ? existingHit.revision : 0;
          const existingVariants = Array.isArray(existingHit?.variants)
            ? existingHit.variants.filter((v): v is LoomCanvasRecord => isDynamicRecord(v))
            : [];
          const targetVariantId =
            (typeof existingHit?.activeVariantId === "string" && existingHit.activeVariantId) ||
            (typeof existingVariants[0]?.id === "string" ? existingVariants[0].id : "default");
          const nextVariants: LoomCanvasRecord[] =
            existingVariants.length > 0
              ? existingVariants.map((variant, idx) => {
                  const isTarget =
                    variant.id === targetVariantId ||
                    (idx === 0 && !existingVariants.some((v) => v.id === targetVariantId));
                  if (!isTarget) return variant;
                  const prevHistory = Array.isArray(variant.history)
                    ? variant.history.filter((h): h is LoomCanvasRecord => isDynamicRecord(h))
                    : [];
                  const nextHistory =
                    rawImagePath && !prevHistory.some((h) => h.path === rawImagePath)
                      ? [
                          ...prevHistory,
                          { id: `hist-${randomUUID().slice(0, 6)}`, path: rawImagePath },
                        ]
                      : prevHistory;
                  return {
                    ...variant,
                    ...(desc ? { description: desc } : {}),
                    ...(rawImagePath
                      ? {
                          referencePath: rawImagePath,
                          imagePath: rawImagePath,
                          history: nextHistory,
                        }
                      : {}),
                  };
                })
              : [
                  {
                    id: "default",
                    name: defaultVariantName,
                    description: desc,
                    ...(rawImagePath
                      ? {
                          referencePath: rawImagePath,
                          imagePath: rawImagePath,
                          history: [{ id: `hist-${randomUUID().slice(0, 6)}`, path: rawImagePath }],
                        }
                      : {}),
                  },
                ];
          const nextAsset: LoomCanvasRecord = {
            ...(existingHit ?? {}),
            id: assetId,
            ownerStoryboardId: id,
            originAssetId,
            kind: resolvedKind,
            name: assetName,
            description: desc,
            ...(rawImagePath ? { imagePath: rawImagePath } : {}),
            ...(rawAppearance ? { appearance: rawAppearance } : {}),
            revision: prevRev + 1,
            variants: nextVariants,
          };
          nextSb.assets = existingAssets.some((a) => a.id === assetId)
            ? existingAssets.map((a) => (a.id === assetId ? nextAsset : a))
            : [...existingAssets, nextAsset];
          const globalBase = updatedGlobalAssets ?? [];
          updatedGlobalAssets = globalBase.some((a) => a.id === assetId)
            ? globalBase.map((a) => (a.id === assetId ? nextAsset : a))
            : [...globalBase, nextAsset];
          changed = true;
        }
      }

      nextNode.storyboard = nextSb;
      return nextNode;
    });

    if (!changed) return null;
    const nextWorkbenchImages = isDynamicRecord(rawOp.workbenchImage)
      ? (() => {
          const incoming = toCanvasRecord(rawOp.workbenchImage);
          const incomingId = typeof incoming.id === "string" ? incoming.id : "";
          const filteredImgs = incomingId ? images.filter((img) => img.id !== incomingId) : images;
          return [...filteredImgs, incoming];
        })()
      : null;
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: nextNodes,
        ...(nextWorkbenchImages ? { workbenchImages: nextWorkbenchImages } : {}),
        ...(updatedGlobalAssets ? { workbenchStoryboardAssets: updatedGlobalAssets } : {}),
      },
      [id],
    );
  }

  if (opType === "upsert-video-storyline") {
    const id =
      typeof rawOp.id === "string" && rawOp.id.trim()
        ? rawOp.id.trim()
        : `basic-storyboard-${randomUUID().slice(0, 8)}`;
    const width = finiteNumber(rawOp.width, 480);
    const height = finiteNumber(rawOp.height, 300);
    const upstreamNodeId = resolveUpstreamNodeId(rawOp);
    const fallbackPos = computeNextGridPosition(
      basicNodes,
      images,
      instances,
      { width, height },
      {
        edges,
        ...groupOpts,
        artifactGroup: "storyboard",
        upstreamNodeId,
        viewport,
      },
    );
    const linkedFile =
      typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    const upserted = buildUpsertedVideoStorylineNodes({
      basicNodes,
      rawOp,
      locale,
      id,
      fallbackPos,
      width,
      height,
      linkedFile,
    });
    if (!upserted) return null;
    const nextEdges = withOptionalUpstreamEdge(edges, upstreamNodeId, id);
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: upserted.nextNodes,
        ...(nextEdges ? { workbenchEdges: nextEdges } : {}),
      },
      [id],
    );
  }

  if (opType === "add-image") {
    const status = resolveOpCardStatus(rawOp);
    const file = typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    if (!file && status !== "generating") return null;
    const id =
      typeof rawOp.id === "string" && rawOp.id ? rawOp.id : `image-${randomUUID().slice(0, 8)}`;
    const ratioRaw =
      typeof rawOp.aspectRatio === "string"
        ? rawOp.aspectRatio.trim()
        : typeof rawOp.ratio === "string"
          ? rawOp.ratio.trim()
          : "";
    const ratioSize = ratioRaw ? resolveImageAspectSize(ratioRaw) : undefined;
    const naturalWidth =
      typeof rawOp.naturalWidth === "number" &&
      Number.isFinite(rawOp.naturalWidth) &&
      rawOp.naturalWidth > 0
        ? Math.round(rawOp.naturalWidth)
        : undefined;
    const naturalHeight =
      typeof rawOp.naturalHeight === "number" &&
      Number.isFinite(rawOp.naturalHeight) &&
      rawOp.naturalHeight > 0
        ? Math.round(rawOp.naturalHeight)
        : undefined;
    const canonicalSize = resolveCanonicalImageCardSize({
      naturalWidth,
      naturalHeight,
      aspectRatio: ratioRaw,
    });
    const width = finiteNumber(rawOp.width, canonicalSize?.width ?? 320);
    const height = finiteNumber(rawOp.height, canonicalSize?.height ?? 240);
    const upstreamNodeId = resolveUpstreamNodeId(rawOp);
    const fallback = computeNextGridPosition(
      basicNodes,
      images,
      instances,
      { width, height },
      {
        edges,
        ...groupOpts,
        artifactGroup: "image",
        upstreamNodeId,
        viewport,
      },
    );
    const titleStr = typeof rawOp.title === "string" ? rawOp.title : "";
    const promptStr = typeof rawOp.prompt === "string" ? rawOp.prompt : "";
    const errorText = typeof rawOp.error === "string" ? rawOp.error : undefined;
    const taskId = typeof rawOp.taskId === "string" && rawOp.taskId ? rawOp.taskId : undefined;
    const imageNode: LoomCanvasRecord = {
      id,
      path: file ?? "",
      chatSyncZone: "creation",
      ...(titleStr ? { name: titleStr, title: titleStr } : {}),
      prompt: promptStr,
      ...(ratioSize ? { ratio: ratioRaw } : {}),
      ...(taskId ? { taskId } : {}),
      status: status === "generating" ? "generating" : status === "failed" ? "failed" : "ready",
      ...(status === "generating" ? { generatingStartedAt: Date.now() } : {}),
      ...(status === "failed"
        ? { error: errorText || pickLoomText(locale, "生图失败", "Image generation failed") }
        : {}),
      ...(naturalWidth && naturalHeight ? { naturalWidth, naturalHeight } : {}),
      x: finiteNumber(rawOp.x, fallback.x),
      y: finiteNumber(rawOp.y, fallback.y),
      width,
      height,
    };
    const filtered = images.filter((item) => item.id !== id);
    const nextEdges = withOptionalUpstreamEdge(edges, upstreamNodeId, id);
    return stampAiTouched(
      {
        ...state,
        workbenchImages: [...filtered, imageNode],
        ...(nextEdges ? { workbenchEdges: nextEdges } : {}),
      },
      [id],
      resolveAiPhase(rawOp, status === "failed" ? "failed" : "creating"),
    );
  }

  if (opType === "add-video") {
    const status = resolveOpCardStatus(rawOp);
    const file = typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    if (!file && status !== "generating") return null;
    const id =
      typeof rawOp.id === "string" && rawOp.id
        ? rawOp.id
        : `basic-video-${randomUUID().slice(0, 8)}`;
    const aspectRaw = typeof rawOp.aspectRatio === "string" ? rawOp.aspectRatio.trim() : "";
    const validAspect = VALID_VIDEO_ASPECTS.has(aspectRaw) ? aspectRaw : "16:9";
    const aspectSize = resolveVideoAspectSize(aspectRaw || validAspect);
    const width = finiteNumber(rawOp.width, aspectSize.width);
    const height = finiteNumber(rawOp.height, aspectSize.height);
    const upstreamNodeId = resolveUpstreamNodeId(rawOp);
    const fallback = computeNextGridPosition(
      basicNodes,
      images,
      instances,
      { width, height },
      {
        edges,
        ...groupOpts,
        artifactGroup: "video",
        upstreamNodeId,
        viewport,
      },
    );
    const titleStr =
      typeof rawOp.title === "string" && rawOp.title
        ? rawOp.title
        : pickLoomText(locale, "视频成果", "Video");
    const promptStr = typeof rawOp.prompt === "string" ? rawOp.prompt : titleStr;
    const statusText = typeof rawOp.statusText === "string" ? rawOp.statusText : undefined;
    const errorText = typeof rawOp.error === "string" ? rawOp.error : undefined;
    const taskId = typeof rawOp.taskId === "string" && rawOp.taskId ? rawOp.taskId : `ai-vid-${id}`;
    const node: LoomCanvasRecord = {
      id,
      kind: "video",
      chatSyncZone: "creation",
      title: titleStr,
      projectFilePath: file ?? "",
      ...(file ? { sourceMime: inferMimeType(file) } : {}),
      videoAspect: validAspect,
      ...(promptStr ? { videoPrompt: promptStr } : {}),
      status: status === "generating" ? "generating" : status === "failed" ? "failed" : "done",
      ...(status === "generating"
        ? {
            videoTask: {
              id: taskId,
              status: "running",
              aspect: validAspect,
              createdAt: Date.now(),
              progress: [
                statusText || pickLoomText(locale, "正在生成视频…", "Generating video..."),
              ],
            },
          }
        : status === "failed"
          ? {
              videoTask: {
                id: taskId,
                status: "failed",
                aspect: validAspect,
                error: errorText || pickLoomText(locale, "视频生成失败", "Video generation failed"),
                createdAt: Date.now(),
              },
            }
          : file
            ? {
                videoResults: [
                  {
                    id: `vid-${randomUUID().slice(0, 8)}`,
                    path: file,
                    prompt: promptStr,
                    aspect: validAspect,
                    createdAt: Date.now(),
                  },
                ],
              }
            : {}),
      x: finiteNumber(rawOp.x, fallback.x),
      y: finiteNumber(rawOp.y, fallback.y),
      width,
      height,
    };
    const filtered = basicNodes.filter((item) => item.id !== id);
    const nextEdges = withOptionalUpstreamEdge(edges, upstreamNodeId, id);
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: [...filtered, node],
        ...(nextEdges ? { workbenchEdges: nextEdges } : {}),
      },
      [id],
      resolveAiPhase(rawOp, status === "failed" ? "failed" : "creating"),
    );
  }

  if (opType === "add-sketch") {
    const status = resolveOpCardStatus(rawOp);
    const file = typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    if (!file && status !== "generating") return null;
    const id =
      typeof rawOp.id === "string" && rawOp.id
        ? rawOp.id
        : `basic-sketch-${randomUUID().slice(0, 8)}`;
    const width = finiteNumber(rawOp.width, 520);
    const height = finiteNumber(rawOp.height, 360);
    const upstreamNodeId = resolveUpstreamNodeId(rawOp);
    const fallback = computeNextGridPosition(
      basicNodes,
      images,
      instances,
      { width, height },
      {
        edges,
        ...groupOpts,
        artifactGroup: "sketch",
        upstreamNodeId,
        viewport,
      },
    );
    const statusText = typeof rawOp.statusText === "string" ? rawOp.statusText : undefined;
    const errorText = typeof rawOp.error === "string" ? rawOp.error : undefined;
    const node: LoomCanvasRecord = {
      id,
      kind: "sketch",
      chatSyncZone: "creation",
      title:
        typeof rawOp.title === "string" && rawOp.title
          ? rawOp.title
          : pickLoomText(locale, "思考白板", "Whiteboard"),
      ...(file ? { projectFilePath: file } : {}),
      ...(typeof rawOp.prompt === "string" && rawOp.prompt.trim()
        ? { textInstruction: rawOp.prompt.trim().slice(0, 2000) }
        : {}),
      sourceMime: "application/json",
      updatedAt: new Date().toISOString(),
      ...(status === "generating"
        ? {
            generation: buildGenerationRecord(id, "generating", {
              previewPath: file,
              statusText,
              locale,
            }),
          }
        : status === "failed"
          ? { generation: buildGenerationRecord(id, "failed", { error: errorText, locale }) }
          : {}),
      x: finiteNumber(rawOp.x, fallback.x),
      y: finiteNumber(rawOp.y, fallback.y),
      width,
      height,
    };
    const filtered = basicNodes.filter((item) => item.id !== id);
    const nextEdges = withOptionalUpstreamEdge(edges, upstreamNodeId, id);
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: [...filtered, node],
        ...(nextEdges ? { workbenchEdges: nextEdges } : {}),
      },
      [id],
      resolveAiPhase(rawOp, status === "failed" ? "failed" : "creating"),
    );
  }

  if (opType === "add-table") {
    const status = resolveOpCardStatus(rawOp);
    const file = typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    const parsedTable = isDynamicRecord(rawOp.tableData)
      ? toCanvasRecord(rawOp.tableData)
      : typeof rawOp.text === "string" && rawOp.text.trim()
        ? parseDelimitedTextToTableData(rawOp.text, locale)
        : { columns: [`${colPrefix} 1`, `${colPrefix} 2`], rows: [["", ""]] };
    const colCount = Array.isArray(parsedTable.columns) ? parsedTable.columns.length : 2;
    const id =
      typeof rawOp.id === "string" && rawOp.id
        ? rawOp.id
        : `basic-table-${randomUUID().slice(0, 8)}`;
    const width = finiteNumber(rawOp.width, colCount >= 4 ? 520 : 460);
    const height = finiteNumber(rawOp.height, colCount >= 4 ? 360 : 320);
    const upstreamNodeId = resolveUpstreamNodeId(rawOp);
    const fallback = computeNextGridPosition(
      basicNodes,
      images,
      instances,
      { width, height },
      { edges, ...groupOpts, artifactGroup: "table", upstreamNodeId, viewport },
    );
    const statusText = typeof rawOp.statusText === "string" ? rawOp.statusText : undefined;
    const errorText = typeof rawOp.error === "string" ? rawOp.error : undefined;
    const node: LoomCanvasRecord = {
      id,
      kind: "table",
      chatSyncZone: "creation",
      title:
        typeof rawOp.title === "string" && rawOp.title
          ? rawOp.title
          : pickLoomText(locale, "数据表格", "Table"),
      ...(file
        ? { projectFilePath: file, sourceMime: inferMimeType(file) }
        : { sourceMime: "text/csv" }),
      tableData: parsedTable,
      ...(status === "generating"
        ? {
            generation: buildGenerationRecord(id, "generating", {
              previewPath: file,
              statusText,
              locale,
            }),
          }
        : status === "failed"
          ? { generation: buildGenerationRecord(id, "failed", { error: errorText, locale }) }
          : {}),
      x: finiteNumber(rawOp.x, fallback.x),
      y: finiteNumber(rawOp.y, fallback.y),
      width,
      height,
    };
    const filtered = basicNodes.filter((item) => item.id !== id);
    const nextEdges = withOptionalUpstreamEdge(edges, upstreamNodeId, id);
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: [...filtered, node],
        ...(nextEdges ? { workbenchEdges: nextEdges } : {}),
      },
      [id],
      resolveAiPhase(rawOp, status === "failed" ? "failed" : "creating"),
    );
  }

  if (opType === "add-brief") {
    const status = resolveOpCardStatus(rawOp);
    const file = typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    const title =
      typeof rawOp.title === "string" && rawOp.title.trim()
        ? rawOp.title.trim()
        : pickLoomText(locale, "视觉简报", "Visual Brief");
    const rawText = typeof rawOp.text === "string" ? rawOp.text : undefined;
    const parsedBrief =
      (isDynamicRecord(rawOp.briefData) ? parseVisualBriefData(rawOp.briefData, title) : null) ??
      (rawText?.trim() ? parseVisualBriefData(rawText, title) : null) ??
      buildFallbackVisualBrief(title, rawText);
    const id =
      typeof rawOp.id === "string" && rawOp.id
        ? rawOp.id
        : `basic-brief-${randomUUID().slice(0, 8)}`;
    const width = finiteNumber(rawOp.width, 620);
    const height = finiteNumber(rawOp.height, resolveBriefCardHeight(parsedBrief));
    const upstreamNodeId = resolveUpstreamNodeId(rawOp);
    const fallback = computeNextGridPosition(
      basicNodes,
      images,
      instances,
      { width, height },
      { edges, ...groupOpts, artifactGroup: "text", upstreamNodeId, viewport },
    );
    const statusText = typeof rawOp.statusText === "string" ? rawOp.statusText : undefined;
    const errorText = typeof rawOp.error === "string" ? rawOp.error : undefined;
    const node: LoomCanvasRecord = {
      id,
      kind: "brief",
      chatSyncZone: "creation",
      title,
      ...(file ? { projectFilePath: file } : {}),
      sourceMime: "application/json",
      briefData: toCanvasRecord(parsedBrief),
      text: serializeVisualBriefSummary(parsedBrief, title),
      ...(status === "generating"
        ? {
            generation: buildGenerationRecord(id, "generating", {
              previewPath: file,
              statusText,
              locale,
            }),
          }
        : status === "failed"
          ? { generation: buildGenerationRecord(id, "failed", { error: errorText, locale }) }
          : {}),
      x: finiteNumber(rawOp.x, fallback.x),
      y: finiteNumber(rawOp.y, fallback.y),
      width,
      height,
    };
    const filtered = basicNodes.filter((item) => item.id !== id);
    const nextEdges = withOptionalUpstreamEdge(edges, upstreamNodeId, id);
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: [...filtered, node],
        ...(nextEdges ? { workbenchEdges: nextEdges } : {}),
      },
      [id],
      resolveAiPhase(rawOp, status === "failed" ? "failed" : "creating"),
    );
  }

  if (opType === "add-audio") {
    const status = resolveOpCardStatus(rawOp);
    const file = typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    if (!file && status !== "generating") return null;
    const id =
      typeof rawOp.id === "string" && rawOp.id
        ? rawOp.id
        : `basic-audio-${randomUUID().slice(0, 8)}`;
    const width = finiteNumber(rawOp.width, 340);
    const height = finiteNumber(rawOp.height, 168);
    const upstreamNodeId = resolveUpstreamNodeId(rawOp);
    const fallback = computeNextGridPosition(
      basicNodes,
      images,
      instances,
      { width, height },
      { edges, ...groupOpts, artifactGroup: "audio", upstreamNodeId, viewport },
    );
    const statusText = typeof rawOp.statusText === "string" ? rawOp.statusText : undefined;
    const errorText = typeof rawOp.error === "string" ? rawOp.error : undefined;
    const node: LoomCanvasRecord = {
      id,
      kind: "audio",
      chatSyncZone: "creation",
      title:
        typeof rawOp.title === "string" && rawOp.title
          ? rawOp.title
          : pickLoomText(locale, "音频素材", "Audio"),
      ...(file
        ? { projectFilePath: file, sourceMime: inferMimeType(file) }
        : { sourceMime: "audio/mpeg" }),
      ...(status === "generating"
        ? {
            generation: buildGenerationRecord(id, "generating", {
              previewPath: file,
              statusText,
              locale,
            }),
          }
        : status === "failed"
          ? { generation: buildGenerationRecord(id, "failed", { error: errorText, locale }) }
          : {}),
      x: finiteNumber(rawOp.x, fallback.x),
      y: finiteNumber(rawOp.y, fallback.y),
      width,
      height,
    };
    const filtered = basicNodes.filter((item) => item.id !== id);
    const nextEdges = withOptionalUpstreamEdge(edges, upstreamNodeId, id);
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: [...filtered, node],
        ...(nextEdges ? { workbenchEdges: nextEdges } : {}),
      },
      [id],
      resolveAiPhase(rawOp, status === "failed" ? "failed" : "creating"),
    );
  }

  if (opType === "add-clip") {
    const status = resolveOpCardStatus(rawOp);
    const file = typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    const isTimelineJson = Boolean(file && /\.json$/i.test(file));
    const exportedFile =
      typeof rawOp.exportedFile === "string"
        ? sanitizeWorkspaceRelativePath(rawOp.exportedFile)
        : !isTimelineJson
          ? file
          : null;
    const timelineFile =
      typeof rawOp.timelineFilePath === "string"
        ? sanitizeWorkspaceRelativePath(rawOp.timelineFilePath)
        : isTimelineJson
          ? file
          : null;
    const clipTimeline = isDynamicRecord(rawOp.clipTimeline)
      ? toCanvasRecord(rawOp.clipTimeline)
      : typeof rawOp.text === "string" && rawOp.text.trim()
        ? parseClipTimelineJson(rawOp.text)
        : { version: 1, clips: [] };
    const id =
      typeof rawOp.id === "string" && rawOp.id
        ? rawOp.id
        : `basic-clip-${randomUUID().slice(0, 8)}`;
    const width = finiteNumber(rawOp.width, 760);
    const height = finiteNumber(rawOp.height, 156);
    const upstreamNodeId = resolveUpstreamNodeId(rawOp);
    const fallback = computeNextGridPosition(
      basicNodes,
      images,
      instances,
      { width, height },
      { edges, ...groupOpts, artifactGroup: "video", upstreamNodeId, viewport },
    );
    const statusText = typeof rawOp.statusText === "string" ? rawOp.statusText : undefined;
    const errorText = typeof rawOp.error === "string" ? rawOp.error : undefined;
    const node: LoomCanvasRecord = {
      id,
      kind: "clip",
      chatSyncZone: "creation",
      title:
        typeof rawOp.title === "string" && rawOp.title
          ? rawOp.title
          : pickLoomText(locale, "剪辑工程", "Video Clip"),
      ...(timelineFile ? { timelineFilePath: timelineFile } : {}),
      ...(exportedFile ? { projectFilePath: exportedFile, sourceMime: "video/mp4" } : {}),
      clipTimeline,
      ...(status === "generating"
        ? {
            generation: buildGenerationRecord(id, "generating", {
              previewPath: file,
              statusText,
              locale,
            }),
          }
        : status === "failed"
          ? { generation: buildGenerationRecord(id, "failed", { error: errorText, locale }) }
          : {}),
      x: finiteNumber(rawOp.x, fallback.x),
      y: finiteNumber(rawOp.y, fallback.y),
      width,
      height,
    };
    const filtered = basicNodes.filter((item) => item.id !== id);
    const nextEdges = withOptionalUpstreamEdge(edges, upstreamNodeId, id);
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: [...filtered, node],
        ...(nextEdges ? { workbenchEdges: nextEdges } : {}),
      },
      [id],
      resolveAiPhase(rawOp, status === "failed" ? "failed" : "creating"),
    );
  }

  if (opType === "move") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    if (!id || typeof rawOp.x !== "number" || typeof rawOp.y !== "number") return null;
    const nextX = rawOp.x;
    const nextY = rawOp.y;
    let changed = false;
    const nextNodes = basicNodes.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return { ...item, x: nextX, y: nextY };
    });
    if (changed) return stampAiTouched({ ...state, workbenchBasicNodes: nextNodes }, [id]);
    const nextImages = images.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return { ...item, x: nextX, y: nextY };
    });
    if (changed) return stampAiTouched({ ...state, workbenchImages: nextImages }, [id]);
    const nextInstances = instances.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return { ...item, x: nextX, y: nextY };
    });
    return changed ? stampAiTouched({ ...state, workbenchInstances: nextInstances }, [id]) : null;
  }

  if (opType === "resize") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    const hasW = typeof rawOp.width === "number" && Number.isFinite(rawOp.width) && rawOp.width > 0;
    const hasH =
      typeof rawOp.height === "number" && Number.isFinite(rawOp.height) && rawOp.height > 0;
    if (!id || (!hasW && !hasH)) return null;
    const patchSize = (item: LoomCanvasRecord): LoomCanvasRecord => ({
      ...item,
      ...(hasW ? { width: Math.max(80, Math.round(rawOp.width as number)) } : {}),
      ...(hasH ? { height: Math.max(80, Math.round(rawOp.height as number)) } : {}),
    });
    let changed = false;
    const nextNodes = basicNodes.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return patchSize(item);
    });
    if (changed) return stampAiTouched({ ...state, workbenchBasicNodes: nextNodes }, [id]);
    const nextImages = images.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return patchSize(item);
    });
    if (changed) return stampAiTouched({ ...state, workbenchImages: nextImages }, [id]);
    const nextInstances = instances.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return patchSize(item);
    });
    return changed ? stampAiTouched({ ...state, workbenchInstances: nextInstances }, [id]) : null;
  }

  if (opType === "rename") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    const title = typeof rawOp.title === "string" ? rawOp.title.trim() : "";
    if (!id || !title) return null;
    let changed = false;
    const nextNodes = basicNodes.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return { ...item, title };
    });
    if (changed) return stampAiTouched({ ...state, workbenchBasicNodes: nextNodes }, [id]);
    const nextImages = images.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return { ...item, title };
    });
    if (changed) return stampAiTouched({ ...state, workbenchImages: nextImages }, [id]);
    const nextInstances = instances.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return { ...item, label: title };
    });
    return changed ? stampAiTouched({ ...state, workbenchInstances: nextInstances }, [id]) : null;
  }

  if (opType === "duplicate") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    if (!id) return null;
    const offsetX =
      typeof rawOp.offsetX === "number" && Number.isFinite(rawOp.offsetX) ? rawOp.offsetX : 48;
    const offsetY =
      typeof rawOp.offsetY === "number" && Number.isFinite(rawOp.offsetY) ? rawOp.offsetY : 48;
    const explicitTitle =
      typeof rawOp.title === "string" && rawOp.title.trim() ? rawOp.title.trim() : undefined;
    const explicitNewId =
      typeof rawOp.newId === "string" && rawOp.newId.trim() ? rawOp.newId.trim() : undefined;

    const srcNode = basicNodes.find((item) => item.id === id);
    if (srcNode) {
      const kind = typeof srcNode.kind === "string" ? srcNode.kind : "card";
      const cloneId = explicitNewId ?? `basic-${kind}-${randomUUID().slice(0, 8)}`;
      const baseTitle = typeof srcNode.title === "string" ? srcNode.title : "Card";
      const cloned: LoomCanvasRecord = omitRecordKey(
        {
          ...srcNode,
          id: cloneId,
          title: explicitTitle ?? `${baseTitle} (副本)`,
          x: finiteNumber(srcNode.x, 80) + offsetX,
          y: finiteNumber(srcNode.y, 80) + offsetY,
        },
        "generation",
      );
      return stampAiTouched(
        { ...state, workbenchBasicNodes: [...basicNodes, cloned] },
        [cloneId],
        "creating",
      );
    }

    const srcImg = images.find((item) => item.id === id);
    if (srcImg) {
      const cloneId = explicitNewId ?? `image-${randomUUID().slice(0, 8)}`;
      const baseTitle = typeof srcImg.title === "string" ? srcImg.title : "Image";
      const cloned: LoomCanvasRecord = omitRecordKey(
        {
          ...srcImg,
          id: cloneId,
          title: explicitTitle ?? `${baseTitle} (副本)`,
          x: finiteNumber(srcImg.x, 80) + offsetX,
          y: finiteNumber(srcImg.y, 80) + offsetY,
        },
        "generation",
      );
      return stampAiTouched(
        { ...state, workbenchImages: [...images, cloned] },
        [cloneId],
        "creating",
      );
    }
    return null;
  }

  if (opType === "viewport") {
    const mode = typeof rawOp.mode === "string" ? rawOp.mode : "";
    if (
      mode !== "fit_view" &&
      mode !== "zoom_in" &&
      mode !== "zoom_out" &&
      mode !== "zoom_to" &&
      mode !== "focus"
    ) {
      return null;
    }
    const rawZoom =
      typeof rawOp.zoom === "number" && Number.isFinite(rawOp.zoom)
        ? Math.max(0.1, Math.min(3, rawOp.zoom))
        : undefined;
    const nodeIds = Array.isArray(rawOp.nodeIds)
      ? rawOp.nodeIds.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      : [];
    if (mode === "zoom_to" && rawZoom === undefined) return null;
    if (mode === "focus" && nodeIds.length === 0) return null;
    const select = typeof rawOp.select === "boolean" ? rawOp.select : undefined;
    return enqueueAiCanvasAction(state, {
      type: "viewport",
      mode,
      ...(rawZoom !== undefined ? { zoom: rawZoom } : {}),
      ...(nodeIds.length > 0 ? { nodeIds } : {}),
      ...(select !== undefined ? { select } : {}),
    });
  }

  if (opType === "view-settings") {
    const background =
      rawOp.background === "dots" || rawOp.background === "grid" || rawOp.background === "none"
        ? rawOp.background
        : undefined;
    const tone =
      rawOp.tone === "default" || rawOp.tone === "warm-gray" || rawOp.tone === "cool-gray"
        ? rawOp.tone
        : undefined;
    const connectionsVisible =
      typeof rawOp.connectionsVisible === "boolean" ? rawOp.connectionsVisible : undefined;
    if (background === undefined && tone === undefined && connectionsVisible === undefined) {
      return null;
    }
    return enqueueAiCanvasAction(state, {
      type: "view-settings",
      ...(background !== undefined ? { background } : {}),
      ...(tone !== undefined ? { tone } : {}),
      ...(connectionsVisible !== undefined ? { connectionsVisible } : {}),
    });
  }

  if (opType === "group") {
    const rawRows = Array.isArray(rawOp.rows) ? rawOp.rows : undefined;
    const parsedRows: Array<{ id: string; memberIds: string[] }> | undefined = rawRows
      ? rawRows
          .map((row, idx) => {
            if (Array.isArray(row)) {
              const ids = row.filter(
                (item): item is string => typeof item === "string" && item.length > 0,
              );
              return { id: `row-${idx + 1}`, memberIds: ids };
            }
            if (row && typeof row === "object") {
              const rec = row as Record<string, unknown>;
              const ids = Array.isArray(rec.memberIds)
                ? rec.memberIds.filter(
                    (item): item is string => typeof item === "string" && item.length > 0,
                  )
                : [];
              return {
                id: typeof rec.id === "string" && rec.id ? rec.id : `row-${idx + 1}`,
                memberIds: ids,
              };
            }
            return null;
          })
          .filter((r): r is { id: string; memberIds: string[] } => Boolean(r))
      : undefined;
    const rawMemberIds = Array.isArray(rawOp.memberIds)
      ? rawOp.memberIds.filter(
          (item): item is string => typeof item === "string" && item.length > 0,
        )
      : [];
    const memberIds =
      rawMemberIds.length > 0
        ? rawMemberIds
        : parsedRows
          ? [...new Set(parsedRows.flatMap((r) => r.memberIds))]
          : [];
    if (memberIds.length === 0) return null;
    const id =
      typeof rawOp.id === "string" && rawOp.id ? rawOp.id : `group-${randomUUID().slice(0, 8)}`;
    const name =
      typeof rawOp.name === "string" && rawOp.name
        ? rawOp.name
        : pickLoomText(locale, "新建分组", "New Group");
    const layoutMode =
      rawOp.layoutMode === "table" || (parsedRows && parsedRows.length > 0) ? "table" : "free";
    const memberCoords = [...basicNodes, ...images, ...instances].filter(
      (item) => typeof item.id === "string" && memberIds.includes(item.id),
    );
    if (memberCoords.length === 0) return null;

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const m of memberCoords) {
      const mx = finiteNumber(m.x, 120);
      const my = finiteNumber(m.y, 120);
      const mw = finiteNumber(m.width, 360);
      const mh = finiteNumber(m.height, 260);
      minX = Math.min(minX, mx);
      minY = Math.min(minY, my);
      maxX = Math.max(maxX, mx + mw);
      maxY = Math.max(maxY, my + mh);
    }

    if (layoutMode === "table") {
      const existingGroup = groups.find((g) => g.id === id);
      const originX = Math.round(finiteNumber(existingGroup?.x, minX));
      const originY = Math.round(finiteNumber(existingGroup?.y, minY));
      const railW = 56;
      const padTop = 46;
      const padBottom = 24;
      const padRight = 24;
      const gapX = 24;
      const emptyRowH = 96;
      const footerH = 40;
      const minW = 380;
      const rowsToLayout =
        parsedRows && parsedRows.length > 0
          ? parsedRows
          : memberIds.map((mid, idx) => ({ id: `row-${idx + 1}`, memberIds: [mid] }));
      const coordById = new Map(memberCoords.map((m) => [String(m.id), m]));
      const nextPositions = new Map<string, { x: number; y: number }>();
      let cursorY = 0;
      let maxRight = minW;
      for (const row of rowsToLayout) {
        const items = row.memberIds.map((mid) => {
          const rec = coordById.get(mid);
          const isPage = rec?.kind === "page";
          return {
            id: mid,
            width: finiteNumber(rec?.width, isPage ? 534 : 340),
            height: finiteNumber(rec?.height, isPage ? 334 : 200),
          };
        });
        const contentH = items.length > 0 ? Math.max(...items.map((i) => i.height)) : 0;
        const rowH = items.length > 0 ? Math.round(contentH + padTop + padBottom) : emptyRowH;
        let cursorX = railW;
        for (const item of items) {
          nextPositions.set(item.id, {
            x: Math.round(originX + cursorX),
            y: Math.round(originY + cursorY + padTop),
          });
          cursorX += item.width + gapX;
        }
        if (items.length > 0) {
          maxRight = Math.max(maxRight, cursorX - gapX + padRight);
        }
        cursorY += rowH;
      }
      const reposition = (list: LoomCanvasRecord[]) =>
        list.map((item) => {
          const pos = typeof item.id === "string" ? nextPositions.get(item.id) : undefined;
          return pos ? { ...item, x: pos.x, y: pos.y } : item;
        });
      const groupNode: LoomCanvasRecord = {
        id,
        name,
        memberIds: [...new Set(rowsToLayout.flatMap((r) => r.memberIds))],
        layoutMode: "table",
        rows: rowsToLayout,
        x: originX,
        y: originY,
        width: Math.max(minW, Math.round(maxRight)),
        height: Math.max(120, Math.round(cursorY + footerH)),
      };
      const filtered = groups.filter((g) => g.id !== id);
      return stampAiTouched(
        {
          ...state,
          workbenchBasicNodes: reposition(basicNodes),
          workbenchImages: reposition(images),
          workbenchOrganizationGroups: [...filtered, groupNode],
        },
        memberIds,
      );
    }

    const groupNode: LoomCanvasRecord = {
      id,
      name,
      memberIds,
      x: Math.round(minX - 28),
      y: Math.round(minY - 52),
      width: Math.max(240, Math.round(maxX - minX + 56)),
      height: Math.max(180, Math.round(maxY - minY + 80)),
    };
    const filtered = groups.filter((g) => g.id !== id);
    return stampAiTouched(
      { ...state, workbenchOrganizationGroups: [...filtered, groupNode] },
      memberIds,
    );
  }

  if (opType === "connect") {
    const source = typeof rawOp.from === "string" ? rawOp.from : "";
    const target = typeof rawOp.to === "string" ? rawOp.to : "";
    if (!source || !target || source === target) return null;
    if (edges.some((edge) => edge.source === source && edge.target === target)) return null;
    const id =
      typeof rawOp.id === "string" && rawOp.id ? rawOp.id : `edge-${randomUUID().slice(0, 8)}`;
    return stampAiTouched(
      {
        ...state,
        workbenchEdges: [...edges, { id, source, target }],
      },
      [source, target],
    );
  }

  if (opType === "disconnect") {
    const source = typeof rawOp.from === "string" ? rawOp.from : "";
    const target = typeof rawOp.to === "string" ? rawOp.to : "";
    if (!source || !target) return null;
    const nextEdges = edges.filter((edge) => !(edge.source === source && edge.target === target));
    if (nextEdges.length === edges.length) return null;
    return {
      ...state,
      workbenchEdges: nextEdges,
    };
  }

  if (opType === "pause-edge" || opType === "resume-edge") {
    const edgeId = typeof rawOp.id === "string" ? rawOp.id : "";
    const source = typeof rawOp.from === "string" ? rawOp.from : "";
    const target = typeof rawOp.to === "string" ? rawOp.to : "";
    if (!edgeId && (!source || !target)) return null;
    const nextPaused = opType === "pause-edge";
    let changed = false;
    const touchedIds: string[] = [];
    const nextEdges = edges.map((edge) => {
      const matched =
        (edgeId && edge.id === edgeId) ||
        (source && target && edge.source === source && edge.target === target);
      if (!matched) return edge;
      changed = true;
      if (typeof edge.source === "string") touchedIds.push(edge.source);
      if (typeof edge.target === "string") touchedIds.push(edge.target);
      const existingData = isDynamicRecord(edge.data) ? toCanvasRecord(edge.data) : {};
      return {
        ...edge,
        data: {
          ...existingData,
          paused: nextPaused,
        },
      };
    });
    return changed ? stampAiTouched({ ...state, workbenchEdges: nextEdges }, touchedIds) : null;
  }

  if (opType === "update-visual") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    if (!id) return null;
    const existingInst = instances.find((item) => item.id === id);
    if (!existingInst) return null;
    let changed = false;
    const nextInstances = instances.map((item) => {
      if (item.id !== id) return item;
      if (typeof rawOp.title === "string") {
        changed = true;
        return { ...item, label: rawOp.title };
      }
      return item;
    });
    const existingDrafts = isDynamicRecord(state.workbenchTaskDrafts)
      ? toCanvasRecord(state.workbenchTaskDrafts)
      : {};
    const prevDraft = isDynamicRecord(existingDrafts[id])
      ? toCanvasRecord(existingDrafts[id])
      : { text: "", attachments: [] };
    const nextDraft: LoomCanvasRecord = { ...prevDraft };
    if (typeof rawOp.prompt === "string") {
      nextDraft.text = rawOp.prompt;
      changed = true;
    }
    if (typeof rawOp.negativePrompt === "string") {
      nextDraft.negativePrompt = rawOp.negativePrompt;
      changed = true;
    }
    if (Array.isArray(rawOp.models)) {
      const models = rawOp.models.filter(
        (m): m is string => typeof m === "string" && m.trim().length > 0,
      );
      if (models.length > 0) {
        nextDraft.models = models;
        changed = true;
      }
    }
    if (
      typeof rawOp.ratio === "string" &&
      ["1:1", "3:4", "4:3", "9:16", "16:9"].includes(rawOp.ratio)
    ) {
      nextDraft.imageRatio = rawOp.ratio;
      nextDraft.imageRatios = [rawOp.ratio];
      changed = true;
    }
    if (rawOp.resolution === "2K" || rawOp.resolution === "4K") {
      nextDraft.imageResolution = rawOp.resolution;
      changed = true;
    }
    if (typeof rawOp.imageCount === "number" && Number.isFinite(rawOp.imageCount)) {
      nextDraft.imageCount = Math.max(1, Math.min(4, Math.round(rawOp.imageCount)));
      changed = true;
    }
    const shouldRun = rawOp.run === true;
    if (!changed && !shouldRun) return null;
    let nextState: LoomCanvasRecord = stampAiTouched(
      {
        ...state,
        workbenchInstances: nextInstances,
        workbenchTaskDrafts: {
          ...existingDrafts,
          [id]: nextDraft,
        },
      },
      [id],
    );
    if (shouldRun) {
      nextState = enqueueAiCanvasAction(nextState, { type: "run-node", nodeId: id });
    }
    return nextState;
  }

  if (opType === "refresh-downstream") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    if (!id) return null;
    const onlyStale = rawOp.onlyStale !== false;
    const stamped = stampAiTouched({ ...state }, [id]);
    return enqueueAiCanvasAction(stamped, { type: "refresh-downstream", nodeId: id, onlyStale });
  }

  if (opType === "align") {
    const rawIds = Array.isArray(rawOp.ids)
      ? rawOp.ids.filter((item): item is string => typeof item === "string" && item.length > 0)
      : [];
    const mode = typeof rawOp.mode === "string" ? rawOp.mode : "";
    const validModes = new Set([
      "left",
      "center-x",
      "right",
      "top",
      "center-y",
      "bottom",
      "distribute-x",
      "distribute-y",
    ]);
    if (rawIds.length < 2 || !validModes.has(mode)) return null;
    const targetSet = new Set(rawIds);
    interface Box {
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
    }
    const boxes: Box[] = [];
    for (const node of basicNodes) {
      const id = typeof node.id === "string" ? node.id : "";
      if (!targetSet.has(id)) continue;
      boxes.push({
        id,
        x: finiteNumber(node.x, 0),
        y: finiteNumber(node.y, 0),
        width: finiteNumber(node.width, 400),
        height: finiteNumber(node.height, 280),
      });
    }
    for (const img of images) {
      const id = typeof img.id === "string" ? img.id : "";
      if (!targetSet.has(id)) continue;
      boxes.push({
        id,
        x: finiteNumber(img.x, 0),
        y: finiteNumber(img.y, 0),
        width: finiteNumber(img.width, 320),
        height: finiteNumber(img.height, 260),
      });
    }
    for (const inst of instances) {
      const id = typeof inst.id === "string" ? inst.id : "";
      if (!targetSet.has(id)) continue;
      boxes.push({
        id,
        x: finiteNumber(inst.x, 0),
        y: finiteNumber(inst.y, 0),
        width: finiteNumber(inst.width, 360),
        height: finiteNumber(inst.height, 340),
      });
    }
    if (boxes.length < 2) return null;
    const positions = new Map<string, { x: number; y: number }>();
    if (mode === "left") {
      const minX = Math.min(...boxes.map((b) => b.x));
      for (const b of boxes) positions.set(b.id, { x: Math.round(minX), y: Math.round(b.y) });
    } else if (mode === "right") {
      const maxRight = Math.max(...boxes.map((b) => b.x + b.width));
      for (const b of boxes)
        positions.set(b.id, { x: Math.round(maxRight - b.width), y: Math.round(b.y) });
    } else if (mode === "center-x") {
      const minX = Math.min(...boxes.map((b) => b.x));
      const maxRight = Math.max(...boxes.map((b) => b.x + b.width));
      const midX = (minX + maxRight) / 2;
      for (const b of boxes)
        positions.set(b.id, { x: Math.round(midX - b.width / 2), y: Math.round(b.y) });
    } else if (mode === "top") {
      const minY = Math.min(...boxes.map((b) => b.y));
      for (const b of boxes) positions.set(b.id, { x: Math.round(b.x), y: Math.round(minY) });
    } else if (mode === "bottom") {
      const maxBottom = Math.max(...boxes.map((b) => b.y + b.height));
      for (const b of boxes)
        positions.set(b.id, { x: Math.round(b.x), y: Math.round(maxBottom - b.height) });
    } else if (mode === "center-y") {
      const minY = Math.min(...boxes.map((b) => b.y));
      const maxBottom = Math.max(...boxes.map((b) => b.y + b.height));
      const midY = (minY + maxBottom) / 2;
      for (const b of boxes)
        positions.set(b.id, { x: Math.round(b.x), y: Math.round(midY - b.height / 2) });
    } else if (mode === "distribute-x") {
      if (boxes.length < 3) return null;
      const sorted = [...boxes].sort((a, b) => a.x - b.x);
      const first = sorted[0]!;
      const last = sorted[sorted.length - 1]!;
      const totalSpan = last.x + last.width - first.x;
      const totalWidths = sorted.reduce((acc, b) => acc + b.width, 0);
      const gap = (totalSpan - totalWidths) / (sorted.length - 1);
      let cursor = first.x;
      for (const b of sorted) {
        positions.set(b.id, { x: Math.round(cursor), y: Math.round(b.y) });
        cursor += b.width + gap;
      }
    } else if (mode === "distribute-y") {
      if (boxes.length < 3) return null;
      const sorted = [...boxes].sort((a, b) => a.y - b.y);
      const first = sorted[0]!;
      const last = sorted[sorted.length - 1]!;
      const totalSpan = last.y + last.height - first.y;
      const totalHeights = sorted.reduce((acc, b) => acc + b.height, 0);
      const gap = (totalSpan - totalHeights) / (sorted.length - 1);
      let cursor = first.y;
      for (const b of sorted) {
        positions.set(b.id, { x: Math.round(b.x), y: Math.round(cursor) });
        cursor += b.height + gap;
      }
    }
    const nextNodes = basicNodes.map((item) => {
      const pos = typeof item.id === "string" ? positions.get(item.id) : undefined;
      return pos ? { ...item, x: pos.x, y: pos.y } : item;
    });
    const nextImages = images.map((item) => {
      const pos = typeof item.id === "string" ? positions.get(item.id) : undefined;
      return pos ? { ...item, x: pos.x, y: pos.y } : item;
    });
    const nextInstances = instances.map((item) => {
      const pos = typeof item.id === "string" ? positions.get(item.id) : undefined;
      return pos ? { ...item, x: pos.x, y: pos.y } : item;
    });
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: nextNodes,
        workbenchImages: nextImages,
        workbenchInstances: nextInstances,
      },
      [...positions.keys()],
    );
  }

  if (opType === "delete") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    if (!id) return null;
    const nextDrafts = isDynamicRecord(state.workbenchTaskDrafts)
      ? toCanvasRecord(state.workbenchTaskDrafts)
      : null;
    if (nextDrafts && Object.hasOwn(nextDrafts, id)) {
      delete nextDrafts[id];
    }
    const emptiedGroupIds = new Set<string>();
    const nextGroups = groups
      .filter((item) => item.id !== id)
      .map(
        (item): LoomCanvasRecord => ({
          ...item,
          ...(Array.isArray(item.memberIds)
            ? { memberIds: item.memberIds.filter((member) => member !== id) }
            : {}),
        }),
      )
      .filter((item) => {
        if (Array.isArray(item.memberIds) && item.memberIds.length === 0) {
          if (typeof item.id === "string" && item.id) emptiedGroupIds.add(item.id);
          return false;
        }
        return true;
      });
    const nextImageGroups = imageGroups
      .filter((item) => item.id !== id)
      .map(
        (item): LoomCanvasRecord => ({
          ...item,
          ...(Array.isArray(item.memberIds)
            ? { memberIds: item.memberIds.filter((member) => member !== id) }
            : {}),
        }),
      )
      .filter((item) => {
        if (Array.isArray(item.memberIds) && item.memberIds.length === 0) {
          if (typeof item.id === "string" && item.id) emptiedGroupIds.add(item.id);
          return false;
        }
        return true;
      });
    return {
      ...state,
      workbenchBasicNodes: basicNodes.filter((item) => item.id !== id),
      workbenchInstances: instances.filter((item) => item.id !== id),
      ...(nextDrafts ? { workbenchTaskDrafts: nextDrafts } : {}),
      workbenchImages: images.filter(
        (item) =>
          item.id !== id && !(item.sourceInstanceId === id && item.embeddedInSource === true),
      ),
      workbenchOrganizationGroups: nextGroups,
      workbenchImageGroups: nextImageGroups,
      workbenchEdges: edges.filter(
        (edge) =>
          edge.source !== id &&
          edge.target !== id &&
          !emptiedGroupIds.has(String(edge.source ?? "")) &&
          !emptiedGroupIds.has(String(edge.target ?? "")),
      ),
    };
  }

  if (opType === "touch-card") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    if (!id) return null;
    const nextNodes = basicNodes.map((item) =>
      item.id === id ? { ...item, updatedAt: new Date().toISOString() } : item,
    );
    return stampAiTouched({ ...state, workbenchBasicNodes: nextNodes }, [id]);
  }

  if (opType === "ungroup") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    if (!id) return null;
    const target = groups.find((item) => item.id === id);
    if (!target) return null;
    const memberIds = Array.isArray(target.memberIds)
      ? target.memberIds.filter(
          (item): item is string => typeof item === "string" && item.length > 0,
        )
      : [];
    return stampAiTouched(
      {
        ...state,
        workbenchOrganizationGroups: groups.filter((item) => item.id !== id),
      },
      memberIds,
    );
  }

  if (opType === "rename-group") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    const name = typeof rawOp.name === "string" ? rawOp.name.trim() : "";
    if (!id || !name) return null;
    let changed = false;
    const nextGroups = groups.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return { ...item, name };
    });
    return changed
      ? stampAiTouched({ ...state, workbenchOrganizationGroups: nextGroups }, [id])
      : null;
  }

  if (opType === "add-design-system") {
    const designSystemId =
      typeof rawOp.designSystemId === "string" ? rawOp.designSystemId.trim() : "";
    if (!designSystemId) return null;
    const snap = isDynamicRecord(rawOp.designSystemSnapshot)
      ? toCanvasRecord(rawOp.designSystemSnapshot)
      : {
          id: designSystemId,
          name: typeof rawOp.title === "string" ? rawOp.title : designSystemId,
        };
    const title =
      typeof rawOp.title === "string" && rawOp.title.trim()
        ? rawOp.title.trim()
        : typeof snap.name === "string" && snap.name.trim()
          ? snap.name.trim()
          : pickLoomText(locale, "设计规范", "Design System");
    const requestedId =
      typeof rawOp.id === "string" && rawOp.id.trim() ? rawOp.id.trim() : undefined;
    // Reuse an existing Design System card with the same designSystemId (even if placed manually with
    // a custom node ID) so we never duplicate the same Design System on one canvas.
    const existingNode =
      basicNodes.find(
        (item) =>
          item.kind === "design-system" &&
          typeof item.designSystemId === "string" &&
          item.designSystemId.trim() === designSystemId,
      ) ??
      (requestedId ? basicNodes.find((item) => item.id === requestedId) : undefined) ??
      basicNodes.find(
        (item) => item.id === `ds-${designSystemId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 24)}`,
      );
    const id =
      (typeof existingNode?.id === "string" && existingNode.id.trim()) ||
      requestedId ||
      `ds-${designSystemId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 24)}`;
    const width = finiteNumber(rawOp.width, finiteNumber(existingNode?.width, 860));
    const height = finiteNumber(rawOp.height, finiteNumber(existingNode?.height, 980));
    const targetCardIds = Array.isArray(rawOp.targetCardIds)
      ? rawOp.targetCardIds.filter(
          (tid): tid is string => typeof tid === "string" && tid.trim().length > 0,
        )
      : [];
    // Place new Design System cards on the dedicated Top Design System Shelf directly above their
    // linked target card(s), never colliding with tall webpages in the creation row.
    const shelfPos =
      !existingNode && typeof rawOp.x !== "number" && typeof rawOp.y !== "number"
        ? computeDesignSystemShelfPlacement(
            {
              basicNodes,
              images,
              instances,
              edges,
              ...groupOpts,
            },
            { width, height },
            { targetNodeIds: targetCardIds },
          )
        : null;
    const node: LoomCanvasRecord = {
      ...(existingNode ?? {}),
      id,
      kind: "design-system",
      chatSyncZone: "creation",
      title,
      designSystemId,
      designSystemSnapshot: snap,
      ...(typeof rawOp.text === "string" ? { text: rawOp.text } : {}),
      x: finiteNumber(rawOp.x, finiteNumber(existingNode?.x, shelfPos?.x ?? 80)),
      y: finiteNumber(rawOp.y, finiteNumber(existingNode?.y, shelfPos?.y ?? -1040)),
      width,
      height,
    };
    const filtered = basicNodes.filter((item) => item.id !== id);
    const replaceDesignSystemEdges = rawOp.replaceDesignSystemEdges === true;
    const designSystemNodeIds = new Set<string>(
      basicNodes
        .filter((item) => item.kind === "design-system" && typeof item.id === "string")
        .map((item) => item.id as string),
    );
    designSystemNodeIds.add(id);
    const targetIdSet = new Set(targetCardIds);
    const nextEdges = replaceDesignSystemEdges
      ? edges.filter((edge) => {
          const src = typeof edge.source === "string" ? edge.source : "";
          const tgt = typeof edge.target === "string" ? edge.target : "";
          // When re-binding a card to a different Design System, cleanly disconnect stale DS edges.
          if (targetIdSet.has(tgt) && designSystemNodeIds.has(src) && src !== id) {
            return false;
          }
          return true;
        })
      : [...edges];
    let edgesChanged = nextEdges.length !== edges.length;
    for (const targetId of targetCardIds) {
      if (targetId === id) continue;
      if (!nextEdges.some((edge) => edge.source === id && edge.target === targetId)) {
        nextEdges.push({ id: `edge-${randomUUID().slice(0, 8)}`, source: id, target: targetId });
        edgesChanged = true;
      }
    }
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: [...filtered, node],
        ...(edgesChanged ? { workbenchEdges: nextEdges } : {}),
      },
      [id],
      resolveAiPhase(rawOp, existingNode ? "updated" : "creating"),
    );
  }

  if (opType === "update-clip") {
    const id = typeof rawOp.id === "string" ? rawOp.id : "";
    if (!id) return null;
    const file = typeof rawOp.file === "string" ? sanitizeWorkspaceRelativePath(rawOp.file) : null;
    const isTimelineJson = Boolean(file && /\.json$/i.test(file));
    const exportedFile =
      typeof rawOp.exportedFile === "string"
        ? sanitizeWorkspaceRelativePath(rawOp.exportedFile)
        : !isTimelineJson
          ? file
          : null;
    const timelineFile =
      typeof rawOp.timelineFilePath === "string"
        ? sanitizeWorkspaceRelativePath(rawOp.timelineFilePath)
        : isTimelineJson
          ? file
          : null;
    const parsedClip = isDynamicRecord(rawOp.clipTimeline)
      ? toCanvasRecord(rawOp.clipTimeline)
      : typeof rawOp.text === "string" && rawOp.text.trim()
        ? parseClipTimelineJson(rawOp.text)
        : null;
    let changed = false;
    const nextNodes = basicNodes.map((node) => {
      if (node.id !== id || node.kind !== "clip") return node;
      changed = true;
      let nextNode: LoomCanvasRecord = {
        ...node,
        ...(typeof rawOp.title === "string" && rawOp.title.trim()
          ? { title: rawOp.title.trim() }
          : {}),
        ...(parsedClip ? { clipTimeline: parsedClip } : {}),
        ...(timelineFile ? { timelineFilePath: timelineFile } : {}),
        ...(exportedFile
          ? {
              projectFilePath: exportedFile,
              sourceMime: inferMimeType(exportedFile),
              ...(typeof rawOp.clipExportKey === "string" && rawOp.clipExportKey
                ? { clipExportKey: rawOp.clipExportKey }
                : {}),
            }
          : {}),
        status: "done",
      };
      if (parsedClip && !exportedFile) {
        nextNode = omitRecordKey(nextNode, "projectFilePath");
        nextNode = omitRecordKey(nextNode, "clipExportKey");
      }
      nextNode = omitRecordKey(nextNode, "generation");
      return nextNode;
    });
    return changed ? stampAiTouched({ ...state, workbenchBasicNodes: nextNodes }, [id]) : null;
  }

  if (opType === "set-primary-version") {
    const cardId = typeof rawOp.id === "string" ? rawOp.id : "";
    const versionId = typeof rawOp.versionId === "string" ? rawOp.versionId.trim() : "";
    const file =
      typeof rawOp.filePath === "string" ? sanitizeWorkspaceRelativePath(rawOp.filePath) : null;
    if (!cardId) return null;

    // Installing a newly edited file and selecting an existing sibling are distinct operations.
    const owner = images.find((img) => img.id === cardId);
    const selected = images.find((img) =>
      versionId ? img.id === versionId : Boolean(file && img.path === file),
    );
    const targetImage = rawOp.installEdit ? owner : (selected ?? owner);
    if (targetImage) {
      const siblingGroupKey =
        typeof targetImage.sourceInstanceId === "string" && targetImage.sourceInstanceId
          ? ("sourceInstanceId" as const)
          : typeof targetImage.parentGroupId === "string" && targetImage.parentGroupId
            ? ("parentGroupId" as const)
            : null;
      const siblingGroupVal = siblingGroupKey ? targetImage[siblingGroupKey] : null;

      if (siblingGroupKey && siblingGroupVal && !rawOp.installEdit && (selected || !file)) {
        const nextImages = images.map((img) => {
          if (img[siblingGroupKey] !== siblingGroupVal) return img;
          const isSelected = img.id === targetImage.id;
          return {
            ...img,
            embeddedInSource: isSelected,
            isPrimary: isSelected,
          };
        });
        return stampAiTouched({ ...state, workbenchImages: nextImages }, [String(targetImage.id)]);
      }

      const nextPath = file || (typeof targetImage.path === "string" ? targetImage.path : "");
      if (nextPath) {
        const nextImages = images.map((img) => {
          if (img.id !== targetImage.id) return img;
          const prevHistory = Array.isArray(img.resultHistory)
            ? img.resultHistory.filter((h): h is LoomCanvasRecord => isDynamicRecord(h))
            : [];
          const prevPath = typeof img.path === "string" ? img.path : "";
          const appendedHistory =
            prevPath && prevPath !== nextPath && !prevHistory.some((h) => h.path === prevPath)
              ? [
                  { id: `ver-${randomUUID().slice(0, 6)}`, path: prevPath, createdAt: Date.now() },
                  ...prevHistory,
                ]
              : prevHistory;
          return {
            ...img,
            path: nextPath,
            ...(siblingGroupKey ? {} : { isPrimary: true }),
            ...(rawOp.installEdit
              ? { status: "ready", error: "", ...(rawOp.taskId ? { taskId: rawOp.taskId } : {}) }
              : {}),
            ...(appendedHistory.length > 0 ? { resultHistory: appendedHistory } : {}),
          };
        });
        return stampAiTouched({ ...state, workbenchImages: nextImages }, [String(targetImage.id)]);
      }
    }

    let changed = false;
    const nextNodes = basicNodes.map((node) => {
      if (node.id !== cardId) return node;
      const prevResults = Array.isArray(node.videoResults)
        ? node.videoResults.filter((r): r is LoomCanvasRecord => isDynamicRecord(r))
        : [];
      const prevHistory = Array.isArray(node.resultHistory)
        ? node.resultHistory.filter((r): r is LoomCanvasRecord => isDynamicRecord(r))
        : [];
      const combined = [...prevResults, ...prevHistory];
      const matched = combined.find(
        (entry) => (versionId && entry.id === versionId) || (file && entry.path === file),
      );
      const nextFile = (matched && typeof matched.path === "string" ? matched.path : null) ?? file;
      if (!nextFile) return node;
      changed = true;
      const oldPath = typeof node.projectFilePath === "string" ? node.projectFilePath : "";
      const preservedHistory =
        oldPath && oldPath !== nextFile && !combined.some((h) => h.path === oldPath)
          ? [
              { id: `ver-${randomUUID().slice(0, 6)}`, path: oldPath, createdAt: Date.now() },
              ...prevHistory,
            ]
          : prevHistory;
      return {
        ...node,
        projectFilePath: nextFile,
        sourceMime: inferMimeType(nextFile),
        ...(versionId ? { primaryVersionId: versionId } : {}),
        ...(preservedHistory.length > 0 ? { resultHistory: preservedHistory } : {}),
      };
    });
    if (changed) {
      return stampAiTouched({ ...state, workbenchBasicNodes: nextNodes }, [cardId]);
    }
    return null;
  }

  if (opType === "auto-layout") {
    const groupedIds = new Set<string>();
    for (const group of [...groups, ...imageGroups]) {
      if (Array.isArray(group.memberIds)) {
        for (const member of group.memberIds) {
          if (typeof member === "string") groupedIds.add(member);
        }
      }
    }

    const layoutMode: "flow" | "type" = rawOp.mode === "type" ? "type" : "flow";
    const layoutNodes: FlowBandLayoutNode[] = [];
    const resolveZone = (rec: LoomCanvasRecord): "creation" | "moodboard" | undefined =>
      rec.chatSyncZone === "moodboard"
        ? "moodboard"
        : rec.chatSyncZone === "creation"
          ? "creation"
          : undefined;

    for (const node of basicNodes) {
      const id = typeof node.id === "string" ? node.id : "";
      if (!id || groupedIds.has(id)) continue;
      const defaultSize = resolveCanvasCardDefaultSize(node.kind);
      layoutNodes.push({
        id,
        x: finiteNumber(node.x, 0),
        y: finiteNumber(node.y, 0),
        width: Math.max(120, finiteNumber(node.width, defaultSize.width)),
        height: Math.max(80, finiteNumber(node.height, defaultSize.height)),
        nodeKind: typeof node.kind === "string" ? node.kind : undefined,
        artifactGroup: inferArtifactGroupFromNodeKind(node.kind, node.artifactFormat),
        chatSyncZone: resolveZone(node),
        ...(typeof node.processRole === "string" && node.processRole.trim()
          ? { processRole: node.processRole.trim() }
          : {}),
        ...(typeof node.processForCardId === "string" && node.processForCardId.trim()
          ? { processForCardId: node.processForCardId.trim() }
          : {}),
      });
    }
    for (const inst of instances) {
      const id = typeof inst.id === "string" ? inst.id : "";
      if (!id || groupedIds.has(id)) continue;
      layoutNodes.push({
        id,
        x: finiteNumber(inst.x, 0),
        y: finiteNumber(inst.y, 0),
        width: Math.max(120, finiteNumber(inst.width, 360)),
        height: Math.max(80, finiteNumber(inst.height, 340)),
        artifactGroup: inst.kind === "video" ? "video" : "image",
        chatSyncZone: resolveZone(inst),
      });
    }
    for (const img of images) {
      const id = typeof img.id === "string" ? img.id : "";
      if (!id || groupedIds.has(id) || img.embeddedInSource === true) continue;
      const naturalW =
        typeof img.naturalWidth === "number" && img.naturalWidth > 0 ? img.naturalWidth : undefined;
      const naturalH =
        typeof img.naturalHeight === "number" && img.naturalHeight > 0
          ? img.naturalHeight
          : undefined;
      const estimated = estimateCanvasImageDisplaySize(naturalW, naturalH);
      layoutNodes.push({
        id,
        x: finiteNumber(img.x, 0),
        y: finiteNumber(img.y, 0),
        width: Math.max(
          80,
          naturalW && naturalH ? estimated.width : finiteNumber(img.width, estimated.width),
        ),
        height: Math.max(
          60,
          naturalW && naturalH ? estimated.height : finiteNumber(img.height, estimated.height),
        ),
        artifactGroup: "image",
        chatSyncZone: resolveZone(img),
      });
    }

    const planned = computeFlowBandMatrixLayout(layoutNodes, edges, { mode: layoutMode });
    if (planned.length === 0) return null;
    const positions = new Map(planned.map((entry) => [entry.id, entry]));

    const nextNodes = basicNodes.map((node) => {
      const id = typeof node.id === "string" ? node.id : "";
      const pos = positions.get(id);
      return pos ? { ...node, x: pos.x, y: pos.y } : node;
    });
    const nextImages = images.map((img) => {
      const id = typeof img.id === "string" ? img.id : "";
      const pos = positions.get(id);
      return pos ? { ...img, x: pos.x, y: pos.y } : img;
    });
    const nextInstances = instances.map((inst) => {
      const id = typeof inst.id === "string" ? inst.id : "";
      const pos = positions.get(id);
      return pos ? { ...inst, x: pos.x, y: pos.y } : inst;
    });
    return stampAiTouched(
      {
        ...state,
        workbenchBasicNodes: nextNodes,
        workbenchImages: nextImages,
        workbenchInstances: nextInstances,
      },
      [...positions.keys()],
    );
  }

  return null;
}

export class CanvasImageConflict extends Error {
  constructor() {
    super("The image was deleted or changed before delivery.");
  }
}

export interface CanvasImagePrecondition {
  readonly id: string;
  readonly taskIds?: readonly string[] | undefined;
  readonly path?: string | undefined;
  readonly version?: string | undefined;
}

function checkImageOwnership(state: LoomCanvasRecord, guard: CanvasImagePrecondition): void {
  const card = asNodeList(state.workbenchImages).find((item) => item.id === guard.id);
  if (
    !card ||
    (guard.taskIds && !guard.taskIds.includes(String(card.taskId ?? ""))) ||
    (guard.path !== undefined && guard.path !== (card.path ?? "")) ||
    (guard.version !== undefined && guard.version !== (card.replacementRequestId ?? ""))
  ) {
    throw new CanvasImageConflict();
  }
}

export class LoomCanvasStore {
  private readonly queues = new Map<string, Promise<void>>();
  private readonly revisionCache = new Map<
    string,
    { revision: number; mtimeMs: number; size: number }
  >();
  private readonly changeListeners = new Set<
    (event: {
      agentId: string;
      projectId?: string;
      revision?: number;
      sourceClientId?: string;
    }) => void
  >();
  private readonly fileWrittenListeners = new Set<
    (event: {
      agentId: string;
      path: string;
      mtimeMs: number;
      size: number;
      skipThumbnailPrewarm?: boolean;
    }) => void
  >();
  private readonly activeAiGenerations = new Map<string, number>();

  constructor(private readonly resolveWorkspacePath: (agentId: string) => string | null) {}

  trackActiveAiGeneration(agentId: string, projectId: string, cardId: string): () => void {
    const cleanCardId = cardId.trim();
    if (!cleanCardId) return () => undefined;
    let scopeKey = agentId;
    try {
      scopeKey = this.workspaceRoot(agentId);
    } catch {
      scopeKey = agentId;
    }
    const targetProjectId = sanitizeProjectId(projectId) ?? DEFAULT_PROJECT_ID;
    const entryKey = `${scopeKey}::${targetProjectId}::${cleanCardId}`;
    this.activeAiGenerations.set(entryKey, (this.activeAiGenerations.get(entryKey) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = (this.activeAiGenerations.get(entryKey) ?? 1) - 1;
      if (next <= 0) {
        this.activeAiGenerations.delete(entryKey);
      } else {
        this.activeAiGenerations.set(entryKey, next);
      }
    };
  }

  async touchAiGenerationHeartbeat(
    agentId: string,
    projectId: string | undefined,
    cardId: string,
  ): Promise<void> {
    const cleanCardId = cardId.trim();
    if (!cleanCardId) return;
    await this.withLock(agentId, async () => {
      const root = this.workspaceRoot(agentId);
      const { projectId: targetProjectId } = await this.resolveTargetProjectLocked(root, projectId);
      const release = this.trackActiveAiGeneration(agentId, targetProjectId, cleanCardId);
      let current: PersistedCanvasFile;
      try {
        current = await this.readAndDrainLocked(root, targetProjectId);
      } finally {
        release();
      }
      const basicNodes = Array.isArray(current.state.workbenchBasicNodes)
        ? (current.state.workbenchBasicNodes as LoomCanvasRecord[])
        : null;
      if (!basicNodes || basicNodes.length === 0) return;

      const nowMs = Date.now();
      let updated = false;
      const nextNodes = basicNodes.map((node) => {
        if (!isDynamicRecord(node) || node.id !== cleanCardId) return node;
        const gen = isDynamicRecord(node.generation) ? node.generation : null;
        if (gen?.status !== "running") return node;
        updated = true;
        return {
          ...node,
          generation: {
            ...gen,
            heartbeatAt: nowMs,
          },
        };
      });
      if (!updated) return;

      await this.writeCanvasFileLocked(root, targetProjectId, {
        version: 1,
        projectId: targetProjectId,
        updatedAt: new Date(nowMs).toISOString(),
        revision: current.revision,
        state: {
          ...current.state,
          workbenchBasicNodes: nextNodes,
        },
      });
    });
  }

  onFileWritten(
    listener: (event: {
      agentId: string;
      path: string;
      mtimeMs: number;
      size: number;
      skipThumbnailPrewarm?: boolean;
    }) => void,
  ): () => void {
    this.fileWrittenListeners.add(listener);
    return () => {
      this.fileWrittenListeners.delete(listener);
    };
  }

  onChanged(
    listener: (event: {
      agentId: string;
      projectId?: string;
      revision?: number;
      sourceClientId?: string;
    }) => void,
  ): () => void {
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  }

  notifyChanged(
    agentId: string,
    projectId?: string,
    meta?: { revision?: number; sourceClientId?: string },
  ): void {
    const event = {
      agentId,
      ...(projectId ? { projectId } : {}),
      ...(typeof meta?.revision === "number" ? { revision: meta.revision } : {}),
      ...(meta?.sourceClientId ? { sourceClientId: meta.sourceClientId } : {}),
    };
    for (const listener of this.changeListeners) {
      try {
        listener(event);
      } catch {
        // Listener errors must never break canvas persistence.
      }
    }
  }

  private withLock<T>(agentId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(agentId) ?? Promise.resolve();
    const run = previous.then(async () => {
      let lockPath: string | null = null;
      try {
        lockPath = join(this.workspaceRoot(agentId), DESIGNPOD_DIR, ".canvas.lock");
      } catch {
        lockPath = null;
      }
      if (!lockPath) return task();
      return withAdvisoryFileLock(lockPath, task);
    });
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(agentId, settled);
    void settled.finally(() => {
      if (this.queues.get(agentId) === settled) {
        this.queues.delete(agentId);
      }
    });
    return run;
  }

  private workspaceRoot(agentId: string, locale?: string | null): string {
    const raw = this.resolveWorkspacePath(agentId);
    if (!raw?.trim()) {
      throw new Error(
        pickLoomText(
          locale,
          `找不到助手 ${agentId} 对应的工作区目录`,
          `Workspace directory not found for assistant ${agentId}`,
        ),
      );
    }
    return resolve(raw);
  }

  async ensureAgentTools(workspacePaths: readonly string[]): Promise<void> {
    await Promise.all(
      workspacePaths.map(async (workspacePath) => {
        if (!workspacePath.trim()) return;
        const loomDir = join(resolve(workspacePath), DESIGNPOD_DIR);
        const toolPath = join(loomDir, CANVAS_TOOL_FILE);
        await mkdir(loomDir, { recursive: true });
        let current = "";
        try {
          current = await readFile(toolPath, "utf8");
        } catch {
          current = "";
        }
        if (current !== CANVAS_TOOL_SCRIPT) {
          const tmp = join(loomDir, `.${CANVAS_TOOL_FILE}.${randomUUID().slice(0, 8)}.tmp`);
          await writeFile(tmp, CANVAS_TOOL_SCRIPT, { encoding: "utf8", mode: 0o700 });
          await rename(tmp, toolPath);
          await chmod(toolPath, 0o700);
        }
      }),
    );
  }

  async getCanvasState(
    agentId: string,
    projectId?: string,
    locale?: string | null,
  ): Promise<LoomCanvasStateResult> {
    return this.withLock(agentId, async () => {
      const root = this.workspaceRoot(agentId, locale);
      const { projectId: targetProjectId } = await this.resolveTargetProjectLocked(
        root,
        projectId,
        locale,
      );
      const doc = await this.readAndDrainLocked(root, targetProjectId, locale);
      return { state: doc.state, revision: doc.revision };
    });
  }

  async getCanvasRevision(
    agentId: string,
    projectId?: string,
    locale?: string | null,
  ): Promise<number> {
    return this.withLock(agentId, async () => {
      const root = this.workspaceRoot(agentId, locale);
      const { projectId: targetProjectId } = await this.resolveTargetProjectLocked(
        root,
        projectId,
        locale,
      );
      const cacheKey = `${root}::${targetProjectId}`;
      const cached = this.revisionCache.get(cacheKey);
      if (cached) {
        const { stateFile, opsDir } = this.projectDirPaths(root, targetProjectId);
        let hasPendingOps = false;
        try {
          const names = await readdir(opsDir);
          hasPendingOps = names.some((name) => name.endsWith(".json"));
        } catch {
          hasPendingOps = false;
        }
        if (!hasPendingOps) {
          const info = await stat(stateFile).catch(() => null);
          if (info && info.mtimeMs === cached.mtimeMs && info.size === cached.size) {
            return cached.revision;
          }
          if (!info && cached.mtimeMs === 0 && cached.size === 0) {
            return cached.revision;
          }
        }
      }
      const doc = await this.readAndDrainLocked(root, targetProjectId, locale);
      return doc.revision;
    });
  }

  async patchCanvasState(input: {
    imagePreconditions?: readonly CanvasImagePrecondition[] | undefined;
    agentId: string;
    projectId?: string | undefined;
    changes: LoomCanvasRecord;
    base: LoomCanvasRecord;
    expectedRevision: number;
    locale?: string | null | undefined;
    sourceClientId?: string | undefined;
  }): Promise<LoomCanvasStateResult> {
    return this.withLock(input.agentId, async () => {
      const root = this.workspaceRoot(input.agentId, input.locale);
      const { index, projectId: targetProjectId } = await this.resolveTargetProjectLocked(
        root,
        input.projectId,
        input.locale,
      );
      const current = await this.readAndDrainLocked(root, targetProjectId, input.locale);
      for (const guard of input.imagePreconditions ?? []) checkImageOwnership(current.state, guard);
      const nextState: LoomCanvasRecord = { ...current.state };
      for (const [key, localValue] of Object.entries(input.changes)) {
        const baseValue = input.base[key];
        const remoteValue = current.state[key];
        if (Object.hasOwn(input.base, key)) {
          nextState[key] = mergeJsonValues(baseValue, localValue, remoteValue);
        } else {
          nextState[key] = localValue;
        }
      }
      const nextRevision = Math.max(current.revision + 1, input.expectedRevision + 1);
      const now = new Date().toISOString();
      await this.writeCanvasFileLocked(root, targetProjectId, {
        version: 1,
        projectId: targetProjectId,
        updatedAt: now,
        revision: nextRevision,
        state: nextState,
      });
      const updatedProjects = index.projects.map((item) =>
        item.id === targetProjectId ? { ...item, updatedAt: now } : item,
      );
      await this.writeProjectsIndexLocked(root, { ...index, projects: updatedProjects });
      this.notifyChanged(input.agentId, targetProjectId, {
        revision: nextRevision,
        ...(input.sourceClientId ? { sourceClientId: input.sourceClientId } : {}),
      });
      return { state: nextState, revision: nextRevision };
    });
  }

  async listProjects(agentId: string, locale?: string | null): Promise<LoomProjectListResult> {
    return this.withLock(agentId, async () => {
      const root = this.workspaceRoot(agentId, locale);
      return this.listProjectsLocked(root, locale);
    });
  }

  async createProject(
    agentId: string,
    rawTitle?: string,
    locale?: string | null,
  ): Promise<LoomProjectSummary> {
    return this.withLock(agentId, async () => {
      const root = this.workspaceRoot(agentId, locale);
      const index = await this.ensureProjectsIndexLocked(root);
      const trimmed = rawTitle?.trim() ?? "";
      let title = trimmed;
      if (!title) {
        const existingTitles = new Set(index.projects.map((item) => item.title));
        const untitledPrefix = pickLoomText(locale, "未命名项目", "Untitled Project");
        let counter = 1;
        while (existingTitles.has(`${untitledPrefix} ${counter}`)) {
          counter += 1;
        }
        title = `${untitledPrefix} ${counter}`;
      }
      const id = `proj-${randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      await this.writeCanvasFileLocked(root, id, {
        version: 1,
        projectId: id,
        updatedAt: now,
        revision: 0,
        state: {},
      });
      const initialMeta = { ...createDefaultProjectMeta(id, 0), updatedAt: now };
      await writeProjectMetaFile(root, id, initialMeta);
      const record: PersistedProjectRecord = {
        id,
        title,
        createdAt: now,
        updatedAt: now,
        isDefault: false,
      };
      await this.writeProjectsIndexLocked(root, {
        version: 1,
        activeProjectId: id,
        projects: [record, ...index.projects],
      });
      this.notifyChanged(agentId, id);
      return {
        ...record,
        cardCount: 0,
        ...summarizeProjectMeta(initialMeta),
      };
    });
  }

  async renameProject(
    agentId: string,
    projectId: string,
    rawTitle: string,
    locale?: string | null,
  ): Promise<LoomProjectSummary> {
    return this.withLock(agentId, async () => {
      const cleanId = sanitizeProjectId(projectId);
      if (!cleanId) {
        throw new Error(pickLoomText(locale, "无效的项目编号", "Invalid project ID"));
      }
      const title = rawTitle.trim();
      if (!title) {
        throw new Error(pickLoomText(locale, "项目名称不能为空", "Project title cannot be empty"));
      }
      const root = this.workspaceRoot(agentId, locale);
      const index = await this.ensureProjectsIndexLocked(root);
      const target = index.projects.find((item) => item.id === cleanId);
      if (!target) {
        throw new Error(
          pickLoomText(locale, `找不到项目 ${projectId}`, `Project not found: ${projectId}`),
        );
      }
      const doc = await this.readAndDrainLocked(root, cleanId, locale);
      const cardCount = countCanvasCards(doc.state);
      const meta = await readProjectMetaFile(root, cleanId, cardCount);
      const now = new Date().toISOString();
      const updatedRecord: PersistedProjectRecord = {
        ...target,
        title,
        updatedAt: now,
      };
      await this.writeProjectsIndexLocked(root, {
        ...index,
        projects: index.projects.map((item) => (item.id === cleanId ? updatedRecord : item)),
      });
      this.notifyChanged(agentId, cleanId);
      return {
        ...updatedRecord,
        cardCount,
        ...summarizeProjectMeta(meta, doc.state),
      };
    });
  }

  async deleteProject(
    agentId: string,
    projectId: string,
    locale?: string | null,
  ): Promise<LoomProjectListResult> {
    return this.withLock(agentId, async () => {
      const cleanId = sanitizeProjectId(projectId);
      if (!cleanId) {
        throw new Error(pickLoomText(locale, "无效的项目编号", "Invalid project ID"));
      }
      const root = this.workspaceRoot(agentId, locale);
      const index = await this.ensureProjectsIndexLocked(root);
      if (index.projects.length <= 1) {
        throw new Error(
          pickLoomText(locale, "至少需要保留一个项目", "At least one project must be kept"),
        );
      }
      if (!index.projects.some((item) => item.id === cleanId)) {
        throw new Error(
          pickLoomText(locale, `找不到项目 ${projectId}`, `Project not found: ${projectId}`),
        );
      }
      const nextProjects = index.projects.filter((item) => item.id !== cleanId);
      const nextActive =
        index.activeProjectId === cleanId
          ? (nextProjects[0]?.id ?? DEFAULT_PROJECT_ID)
          : index.activeProjectId;
      await this.writeProjectsIndexLocked(root, {
        version: 1,
        activeProjectId: nextActive,
        projects: nextProjects,
      });
      if (cleanId === DEFAULT_PROJECT_ID) {
        await rm(join(root, DESIGNPOD_DIR, CANVAS_STATE_FILE), { force: true }).catch(
          () => undefined,
        );
        await rm(join(root, DESIGNPOD_DIR, PROJECT_META_FILE), { force: true }).catch(
          () => undefined,
        );
        await rm(join(root, DESIGNPOD_DIR, CANVAS_OPS_DIR), { recursive: true, force: true }).catch(
          () => undefined,
        );
      } else {
        await rm(join(root, DESIGNPOD_DIR, PROJECTS_DIR, cleanId), {
          recursive: true,
          force: true,
        }).catch(() => undefined);
      }
      const listed = await this.listProjectsLocked(root, locale);
      this.notifyChanged(agentId);
      return listed;
    });
  }

  async selectProject(
    agentId: string,
    projectId: string,
    locale?: string | null,
  ): Promise<LoomProjectListResult> {
    return this.withLock(agentId, async () => {
      const cleanId = sanitizeProjectId(projectId);
      if (!cleanId) {
        throw new Error(pickLoomText(locale, "无效的项目编号", "Invalid project ID"));
      }
      const root = this.workspaceRoot(agentId, locale);
      const index = await this.ensureProjectsIndexLocked(root);
      if (!index.projects.some((item) => item.id === cleanId)) {
        throw new Error(
          pickLoomText(locale, `找不到项目 ${projectId}`, `Project not found: ${projectId}`),
        );
      }
      if (index.activeProjectId !== cleanId) {
        await this.writeProjectsIndexLocked(root, {
          ...index,
          activeProjectId: cleanId,
        });
      }
      const listed = await this.listProjectsLocked(root, locale);
      this.notifyChanged(agentId, cleanId);
      return listed;
    });
  }

  async getProjectMeta(
    agentId: string,
    projectId?: string,
    locale?: string | null,
  ): Promise<LoomProjectMeta> {
    return this.withLock(agentId, async () => {
      const root = this.workspaceRoot(agentId, locale);
      const { projectId: targetProjectId } = await this.resolveTargetProjectLocked(
        root,
        projectId,
        locale,
      );
      const doc = await this.readAndDrainLocked(root, targetProjectId, locale);
      return readProjectMetaFile(root, targetProjectId, countCanvasCards(doc.state));
    });
  }

  async updateProjectMeta(
    agentId: string,
    projectId: string | undefined,
    patch: Omit<LoomProjectMetaPatchInput, "serverId" | "agentId" | "projectId">,
    locale?: string | null,
  ): Promise<LoomProjectMeta> {
    return this.withLock(agentId, async () => {
      const root = this.workspaceRoot(agentId, locale);
      const { index, projectId: targetProjectId } = await this.resolveTargetProjectLocked(
        root,
        projectId,
        locale,
      );
      const doc = await this.readAndDrainLocked(root, targetProjectId, locale);
      const current = await readProjectMetaFile(root, targetProjectId, countCanvasCards(doc.state));

      let normalizedPatch = patch;
      if (patch.upsertDeliverable) {
        const resolved = resolveCardInfoForDeliverable(doc.state, patch.upsertDeliverable.cardId);
        if (resolved) {
          normalizedPatch = {
            ...patch,
            upsertDeliverable: {
              ...patch.upsertDeliverable,
              title: patch.upsertDeliverable.title?.trim() || resolved.title,
              kind:
                patch.upsertDeliverable.kind && patch.upsertDeliverable.kind !== "other"
                  ? patch.upsertDeliverable.kind
                  : resolved.kind,
              ...(patch.upsertDeliverable.filePath
                ? { filePath: patch.upsertDeliverable.filePath }
                : resolved.filePath
                  ? { filePath: resolved.filePath }
                  : {}),
            },
          };
        }
      }

      const nextMeta = applyProjectMetaPatch(current, normalizedPatch);
      await writeProjectMetaFile(root, targetProjectId, nextMeta);

      const updatedProjects = index.projects.map((item) =>
        item.id === targetProjectId ? { ...item, updatedAt: nextMeta.updatedAt } : item,
      );
      await this.writeProjectsIndexLocked(root, { ...index, projects: updatedProjects });
      this.notifyChanged(agentId, targetProjectId);
      return nextMeta;
    });
  }

  getAgentWorkspaceRoot(agentId: string): string {
    return this.workspaceRoot(agentId);
  }

  async resolveSafeFilePath(
    agentId: string,
    rawPath: string,
    locale?: string | null,
  ): Promise<string> {
    const cleanRel = sanitizeWorkspaceRelativePath(rawPath);
    if (!cleanRel) throw new LoomPathForbiddenError(undefined, locale);
    const root = this.workspaceRoot(agentId, locale);
    const realRoot = await realpath(root).catch(() => root);
    const target = resolve(realRoot, cleanRel);
    if (!isPathInside(realRoot, target)) {
      throw new LoomPathForbiddenError(undefined, locale);
    }
    try {
      const realTarget = await realpath(target);
      if (!isPathInside(realRoot, realTarget)) {
        throw new LoomPathForbiddenError(undefined, locale);
      }
      return realTarget;
    } catch (error) {
      if (isMissingFileError(error)) {
        return target;
      }
      throw error;
    }
  }

  async resolveSafeSharedPath(
    sharedRoot: string,
    rawPath: string,
    locale?: string | null,
  ): Promise<string> {
    const cleanRel = sanitizeWorkspaceRelativePath(rawPath);
    if (!cleanRel) throw new LoomPathForbiddenError(undefined, locale);
    const root = resolve(sharedRoot);
    const realRoot = await realpath(root).catch(() => root);
    const target = resolve(realRoot, cleanRel);
    if (!isPathInside(realRoot, target)) {
      throw new LoomPathForbiddenError(undefined, locale);
    }
    try {
      const realTarget = await realpath(target);
      if (!isPathInside(realRoot, realTarget)) {
        throw new LoomPathForbiddenError(undefined, locale);
      }
      return realTarget;
    } catch (error) {
      if (isMissingFileError(error)) {
        return target;
      }
      throw error;
    }
  }

  async listFiles(agentId: string): Promise<LoomCanvasFileEntry[]> {
    const root = this.workspaceRoot(agentId);
    const realRoot = await realpath(root).catch(() => root);
    const results: LoomCanvasFileEntry[] = [];

    const walk = async (dir: string) => {
      if (results.length >= MAX_LISTED_FILES) return;
      let entries: import("node:fs").Dirent[];
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      const fileEntries: import("node:fs").Dirent[] = [];
      const subDirs: string[] = [];
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        if (SKIP_SCAN_DIRS.has(entry.name)) continue;
        if (entry.isDirectory()) {
          subDirs.push(join(dir, entry.name));
        } else if (entry.isFile()) {
          fileEntries.push(entry);
        }
      }
      const remaining = MAX_LISTED_FILES - results.length;
      if (remaining > 0 && fileEntries.length > 0) {
        const sliced = fileEntries.slice(0, remaining);
        const batch = await Promise.all(
          sliced.map(async (entry): Promise<LoomCanvasFileEntry | null> => {
            const full = join(dir, entry.name);
            try {
              const info = await stat(full);
              const rel = relative(realRoot, full).replaceAll("\\", "/");
              if (!rel || isAbsolute(rel)) return null;
              return {
                path: rel,
                size: info.size,
                mtimeMs: info.mtimeMs,
                mimeType: inferMimeType(rel),
              };
            } catch {
              // Ignore disappeared files while scanning.
              return null;
            }
          }),
        );
        for (const item of batch) {
          if (item && results.length < MAX_LISTED_FILES) {
            results.push(item);
          }
        }
      }
      for (const subDir of subDirs) {
        if (results.length >= MAX_LISTED_FILES) break;
        await walk(subDir);
      }
    };

    await walk(realRoot);
    return enrichWorkspaceFiles(realRoot, results);
  }

  getThumbnailFileName(relPath: string, mtimeMs: number, variant?: string): string {
    const clean = sanitizeWorkspaceRelativePath(relPath) ?? relPath.replaceAll("\\", "/");
    const trimmedVariant = variant?.trim() ?? "";
    const cleanVariant = trimmedVariant ? `::${trimmedVariant}` : "";
    const cacheVersion = trimmedVariant === "presentation" ? "v4" : "v3";
    const hash = createHash("sha1")
      .update(`${cacheVersion}::${clean}${cleanVariant}`)
      .digest("hex")
      .slice(0, 16);
    const stamp = Math.max(0, Math.floor(Number.isFinite(mtimeMs) ? mtimeMs : 0));
    return `${hash}-${stamp}.jpg`;
  }

  async listThumbnailFileNames(agentId: string): Promise<Set<string>> {
    const root = this.workspaceRoot(agentId);
    const realRoot = await realpath(root).catch(() => root);
    const thumbsDir = join(realRoot, DESIGNPOD_DIR, "thumbs");
    try {
      const names = await readdir(thumbsDir);
      return new Set(names.filter((name) => /^[a-f0-9]{16}-\d+\.jpg$/.test(name)));
    } catch {
      return new Set();
    }
  }

  async writeThumbnail(
    agentId: string,
    relPath: string,
    mtimeMs: number,
    jpegBytes: Buffer,
    variant?: string,
  ): Promise<string> {
    const cleanRel = sanitizeWorkspaceRelativePath(relPath);
    if (!cleanRel) throw new LoomPathForbiddenError();
    const root = this.workspaceRoot(agentId);
    const realRoot = await realpath(root).catch(() => root);
    const thumbsDir = join(realRoot, DESIGNPOD_DIR, "thumbs");
    await mkdir(thumbsDir, { recursive: true });
    const fileName = this.getThumbnailFileName(cleanRel, mtimeMs, variant);
    const hashPrefix = `${fileName.slice(0, 16)}-`;
    const target = join(thumbsDir, fileName);
    const tmp = join(thumbsDir, `.${fileName}.${randomUUID().slice(0, 8)}.tmp`);
    await writeFile(tmp, jpegBytes);
    await rename(tmp, target);
    // Prune older cached versions for the same file path.
    try {
      const existing = await readdir(thumbsDir);
      for (const other of existing) {
        if (other !== fileName && other.startsWith(hashPrefix) && other.endsWith(".jpg")) {
          await unlink(join(thumbsDir, other)).catch(() => undefined);
        }
      }
    } catch {
      // Ignore cleanup errors.
    }
    return fileName;
  }

  async readThumbnail(agentId: string, filename: string): Promise<Buffer | null> {
    if (!/^[a-f0-9]{16}-\d+\.jpg$/.test(filename)) return null;
    const root = this.workspaceRoot(agentId);
    const realRoot = await realpath(root).catch(() => root);
    const target = join(realRoot, DESIGNPOD_DIR, "thumbs", filename);
    if (!isPathInside(realRoot, target)) return null;
    try {
      return await readFile(target);
    } catch (error) {
      if (isMissingFileError(error)) return null;
      throw error;
    }
  }

  async statFile(agentId: string, rawPath: string): Promise<LoomCanvasFileStatResult> {
    const resolved = await this.resolveSafeFilePath(agentId, rawPath);
    try {
      const info = await stat(resolved);
      if (!info.isFile()) return { exists: false, size: 0, mtimeMs: 0 };
      return { exists: true, size: info.size, mtimeMs: info.mtimeMs };
    } catch (error) {
      if (isMissingFileError(error)) return { exists: false, size: 0, mtimeMs: 0 };
      throw error;
    }
  }

  async readTextFile(
    agentId: string,
    rawPath: string,
    locale?: string | null,
  ): Promise<LoomCanvasReadTextResult> {
    const resolved = await this.resolveSafeFilePath(agentId, rawPath, locale);
    const info = await stat(resolved);
    if (!info.isFile()) {
      throw new Error(
        pickLoomText(locale, "目标不是可读取的文件", "Target is not a readable file"),
      );
    }
    const content = await readFile(resolved, "utf8");
    return { content, size: info.size };
  }

  async writeFile(input: {
    agentId: string;
    path: string;
    base64?: string | undefined;
    text?: string | undefined;
    skipThumbnailPrewarm?: boolean | undefined;
  }): Promise<LoomCanvasFileEntry> {
    const cleanRel = sanitizeWorkspaceRelativePath(input.path);
    if (!cleanRel) throw new LoomPathForbiddenError();
    const root = this.workspaceRoot(input.agentId);
    const realRoot = await realpath(root).catch(() => root);
    const target = resolve(realRoot, cleanRel);
    if (!isPathInside(realRoot, target)) {
      throw new LoomPathForbiddenError();
    }
    await mkdir(dirname(target), { recursive: true });
    const realParent = await realpath(dirname(target));
    if (!isPathInside(realRoot, realParent)) {
      throw new LoomPathForbiddenError();
    }
    const tmp = join(realParent, `.loom-write-${randomUUID().slice(0, 8)}.tmp`);
    if (typeof input.base64 === "string") {
      await writeFile(tmp, Buffer.from(input.base64, "base64"));
    } else {
      await writeFile(tmp, input.text ?? "", "utf8");
    }
    await rename(tmp, target);
    const info = await stat(target);
    this.notifyChanged(input.agentId);
    if (this.fileWrittenListeners.size > 0) {
      const event = {
        agentId: input.agentId,
        path: cleanRel,
        mtimeMs: info.mtimeMs,
        size: info.size,
        ...(input.skipThumbnailPrewarm ? { skipThumbnailPrewarm: true } : {}),
      };
      for (const listener of this.fileWrittenListeners) {
        try {
          listener(event);
        } catch {
          // Listener errors must never break file persistence.
        }
      }
    }
    return {
      path: cleanRel,
      size: info.size,
      mtimeMs: info.mtimeMs,
      mimeType: inferMimeType(cleanRel),
    };
  }

  async deleteFile(agentId: string, rawPath: string): Promise<void> {
    const resolved = await this.resolveSafeFilePath(agentId, rawPath);
    try {
      await unlink(resolved);
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
    }
    this.notifyChanged(agentId);
  }

  private projectDirPaths(
    root: string,
    projectId: string,
  ): { dir: string; stateFile: string; opsDir: string } {
    const dir =
      projectId === DEFAULT_PROJECT_ID
        ? join(root, DESIGNPOD_DIR)
        : join(root, DESIGNPOD_DIR, PROJECTS_DIR, projectId);
    return {
      dir,
      stateFile: join(dir, CANVAS_STATE_FILE),
      opsDir: join(dir, CANVAS_OPS_DIR),
    };
  }

  private async ensureProjectsIndexLocked(root: string): Promise<PersistedProjectsIndex> {
    const indexPath = join(root, DESIGNPOD_DIR, PROJECTS_INDEX_FILE);
    try {
      const raw = await readFile(indexPath, "utf8");
      const parsed = JSON.parse(raw);
      if (isDynamicRecord(parsed) && Array.isArray(parsed.projects)) {
        const seen = new Set<string>();
        const normalized: PersistedProjectRecord[] = [];
        const fallbackNow = new Date().toISOString();
        for (const item of parsed.projects) {
          if (!isDynamicRecord(item)) continue;
          const cleanId = typeof item.id === "string" ? sanitizeProjectId(item.id) : null;
          if (!cleanId || seen.has(cleanId)) continue;
          seen.add(cleanId);
          const rawTitle = typeof item.title === "string" ? item.title.trim() : "";
          const createdAt = validTimestamp(item.createdAt, fallbackNow);
          const updatedAt = validTimestamp(item.updatedAt, createdAt);
          normalized.push({
            id: cleanId,
            title:
              !rawTitle || (cleanId === DEFAULT_PROJECT_ID && rawTitle === "当前主画布")
                ? DEFAULT_PROJECT_TITLE
                : rawTitle,
            createdAt,
            updatedAt,
            isDefault: Boolean(item.isDefault) || cleanId === DEFAULT_PROJECT_ID,
          });
        }
        if (normalized.length > 0) {
          const requestedActive =
            typeof parsed.activeProjectId === "string"
              ? sanitizeProjectId(parsed.activeProjectId)
              : null;
          const activeProjectId =
            requestedActive && normalized.some((item) => item.id === requestedActive)
              ? requestedActive
              : (normalized[0]?.id ?? DEFAULT_PROJECT_ID);
          return { version: 1, activeProjectId, projects: normalized };
        }
      }
    } catch (error) {
      if (!isMissingFileError(error) && !(error instanceof SyntaxError)) {
        throw error;
      }
    }

    let fallbackTime = new Date().toISOString();
    const legacyStatePath = join(root, DESIGNPOD_DIR, CANVAS_STATE_FILE);
    try {
      const rawLegacy = await readFile(legacyStatePath, "utf8");
      const parsedLegacy = JSON.parse(rawLegacy);
      if (isDynamicRecord(parsedLegacy) && typeof parsedLegacy.updatedAt === "string") {
        fallbackTime = validTimestamp(parsedLegacy.updatedAt, fallbackTime);
      } else {
        const info = await stat(legacyStatePath).catch(() => null);
        if (info && Number.isFinite(info.mtimeMs) && info.mtimeMs > 0) {
          fallbackTime = new Date(info.mtimeMs).toISOString();
        }
      }
    } catch {
      const info = await stat(legacyStatePath).catch(() => null);
      if (info && Number.isFinite(info.mtimeMs) && info.mtimeMs > 0) {
        fallbackTime = new Date(info.mtimeMs).toISOString();
      }
    }

    const initial: PersistedProjectsIndex = {
      version: 1,
      activeProjectId: DEFAULT_PROJECT_ID,
      projects: [
        {
          id: DEFAULT_PROJECT_ID,
          title: DEFAULT_PROJECT_TITLE,
          createdAt: fallbackTime,
          updatedAt: fallbackTime,
          isDefault: true,
        },
      ],
    };
    await this.writeProjectsIndexLocked(root, initial);
    return initial;
  }

  private async writeProjectsIndexLocked(
    root: string,
    index: PersistedProjectsIndex,
  ): Promise<void> {
    const dir = join(root, DESIGNPOD_DIR);
    await mkdir(dir, { recursive: true });
    const file = join(dir, PROJECTS_INDEX_FILE);
    const tmp = join(dir, `.${PROJECTS_INDEX_FILE}.${randomUUID().slice(0, 8)}.tmp`);
    await writeFile(tmp, `${JSON.stringify(index, null, 2)}\n`, "utf8");
    await rename(tmp, file);
  }

  private async resolveTargetProjectLocked(
    root: string,
    requestedProjectId?: string,
    locale?: string | null,
  ): Promise<{ index: PersistedProjectsIndex; projectId: string }> {
    const index = await this.ensureProjectsIndexLocked(root);
    if (requestedProjectId !== undefined) {
      const cleanId = sanitizeProjectId(requestedProjectId);
      if (!cleanId || !index.projects.some((item) => item.id === cleanId)) {
        throw new Error(
          pickLoomText(
            locale,
            `找不到项目 ${requestedProjectId}`,
            `Project not found: ${requestedProjectId}`,
          ),
        );
      }
      return { index, projectId: cleanId };
    }
    return { index, projectId: index.activeProjectId };
  }

  private async listProjectsLocked(
    root: string,
    locale?: string | null,
  ): Promise<LoomProjectListResult> {
    const index = await this.ensureProjectsIndexLocked(root);
    const nextRecords: PersistedProjectRecord[] = [];
    const summaries: LoomProjectSummary[] = [];
    let dirty = false;

    for (const record of index.projects) {
      const doc = await this.readAndDrainLocked(root, record.id, locale);
      const cardCount = countCanvasCards(doc.state);
      const meta = await readProjectMetaFile(root, record.id, cardCount);
      const docTime = doc.revision > 0 ? Date.parse(doc.updatedAt) : Number.NaN;
      const metaTime = Date.parse(meta.updatedAt);
      const recTime = Date.parse(record.updatedAt);
      let bestTime = Number.isFinite(recTime) && recTime > 0 ? recTime : 0;
      if (Number.isFinite(docTime) && docTime > bestTime) bestTime = docTime;
      if (Number.isFinite(metaTime) && metaTime > bestTime) bestTime = metaTime;
      const updatedAt = bestTime > 0 ? new Date(bestTime).toISOString() : record.updatedAt;
      if (updatedAt !== record.updatedAt) dirty = true;
      const nextRecord = updatedAt === record.updatedAt ? record : { ...record, updatedAt };
      nextRecords.push(nextRecord);
      summaries.push({
        ...nextRecord,
        title: localizeProjectTitle(nextRecord.title, nextRecord.isDefault, locale),
        cardCount,
        ...summarizeProjectMeta(meta, doc.state),
      });
    }

    if (dirty) {
      await this.writeProjectsIndexLocked(root, { ...index, projects: nextRecords });
    }

    summaries.sort((a, b) => {
      const diff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      if (Number.isFinite(diff) && diff !== 0) return diff;
      if (a.id === index.activeProjectId) return -1;
      if (b.id === index.activeProjectId) return 1;
      return a.isDefault === b.isDefault ? 0 : a.isDefault ? -1 : 1;
    });

    return {
      projects: summaries,
      activeProjectId: index.activeProjectId,
    };
  }

  private async readAndDrainLocked(
    root: string,
    projectId: string,
    locale?: string | null,
  ): Promise<PersistedCanvasFile> {
    const { stateFile, opsDir } = this.projectDirPaths(root, projectId);
    let doc: PersistedCanvasFile = {
      version: 1,
      projectId,
      updatedAt: new Date(0).toISOString(),
      revision: 0,
      state: {},
    };
    try {
      const raw = await readFile(stateFile, "utf8");
      const parsed = JSON.parse(raw);
      if (isDynamicRecord(parsed)) {
        const rev =
          typeof parsed.revision === "number" && Number.isFinite(parsed.revision)
            ? parsed.revision
            : 1;
        doc = {
          version: 1,
          projectId,
          updatedAt:
            typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
          revision: rev,
          state: toCanvasRecord(parsed.state),
        };
      }
    } catch (error) {
      if (!isMissingFileError(error)) {
        throw error;
      }
    }

    let opFiles: string[] = [];
    try {
      opFiles = (await readdir(opsDir)).filter((name) => name.endsWith(".json")).sort();
    } catch {
      opFiles = [];
    }

    if (opFiles.length === 0) {
      const expired = expireStaleAiGeneratingCards(
        doc.state,
        Date.now(),
        locale,
        (cardId) => (this.activeAiGenerations.get(`${root}::${projectId}::${cardId}`) ?? 0) > 0,
      );
      const healed = pruneEmptyGhostGroups(expired ?? doc.state) ?? expired;
      if (healed) {
        doc = {
          version: 1,
          projectId,
          updatedAt: new Date().toISOString(),
          revision: doc.revision + 1,
          state: healed,
        };
        await this.writeCanvasFileLocked(root, projectId, doc);
        return doc;
      }
      const info = await stat(stateFile).catch(() => null);
      this.revisionCache.set(`${root}::${projectId}`, {
        revision: doc.revision,
        mtimeMs: info?.mtimeMs ?? 0,
        size: info?.size ?? 0,
      });
      return doc;
    }

    let nextState = { ...doc.state };
    let mutated = false;
    for (const opFile of opFiles) {
      const fullOp = join(opsDir, opFile);
      try {
        const rawOpText = await readFile(fullOp, "utf8");
        const parsedOp = JSON.parse(rawOpText);
        if (isDynamicRecord(parsedOp)) {
          const applied = applyQueuedOp(nextState, toCanvasRecord(parsedOp), locale);
          if (applied) {
            nextState = applied;
            mutated = true;
          }
        }
        await unlink(fullOp).catch(() => undefined);
      } catch {
        await unlink(fullOp).catch(() => undefined);
      }
    }

    const prunedAfterOps = pruneEmptyGhostGroups(nextState);
    if (prunedAfterOps) {
      nextState = prunedAfterOps;
      mutated = true;
    }

    if (mutated) {
      doc = {
        version: 1,
        projectId,
        updatedAt: new Date().toISOString(),
        revision: doc.revision + 1,
        state: nextState,
      };
      await this.writeCanvasFileLocked(root, projectId, doc);
    }

    return doc;
  }

  private async writeCanvasFileLocked(
    root: string,
    projectId: string,
    doc: PersistedCanvasFile,
  ): Promise<void> {
    const { dir, stateFile } = this.projectDirPaths(root, projectId);
    await mkdir(dir, { recursive: true });
    const tmp = join(dir, `.canvas-state.${randomUUID().slice(0, 8)}.tmp`);
    await writeFile(tmp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    await rename(tmp, stateFile);
    const info = await stat(stateFile).catch(() => null);
    if (info) {
      this.revisionCache.set(`${root}::${projectId}`, {
        revision: doc.revision,
        mtimeMs: info.mtimeMs,
        size: info.size,
      });
    } else {
      this.revisionCache.delete(`${root}::${projectId}`);
    }
  }
}
