import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import type { LoomLocale } from "@loom/engine";
import { pickLoomText, resolveRequestLocale } from "@loom/engine";
import { readConfirmedLoomBotHabitsPrompt } from "@loom/engine/bot-habits";
import { LoomCanvasStore } from "@loom/engine/canvas-store";
import { LoomDesignSystemStore } from "@loom/engine/design-system";
import type {
  HydratedInspirationReference,
  LoomMediaCapabilities,
  WebDesignReferenceResolution,
} from "@loom/engine/web-design";
import {
  auditAiSlopSignals,
  formatHydratedReferencePromptBlock,
  hydrateInspirationReferences,
  loadHtmlCraftCoreDirective,
  loadOptionalWebCraftAddons,
  postProcessGeneratedWebpageHtml,
  resolveMotionRecipe,
  retrieveWebDesignReference,
} from "@loom/engine/web-design";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@opendesignbot/adapter-kit";
import {
  auditAndPolishRenderedArtifact,
  formatProjectConstitutionPromptBlock,
  loadProjectConstitution,
  persistProjectDesignSystemIfUnset,
} from "@opendesignbot/adapters/loom-design-loop";
import type { Actor } from "@opendesignbot/contracts";
import type { Hono } from "hono";

const RESTART_ERROR_ZH = "后台服务已重启，请点击重新生成";
const RESTART_ERROR_EN = "Background service restarted; please click to regenerate";

export type LoomCanvasArtifactFormat = "html" | "presentation";
export type LoomCanvasArtifactJobStatus = "running" | "succeeded" | "failed";
export type LoomCanvasArtifactJobPhase = "planning" | "generating" | "saving" | "done" | "failed";

export interface LoomCanvasArtifactJobRecord {
  readonly id: string;
  readonly ownerKey: string;
  readonly agentId: string;
  readonly format: LoomCanvasArtifactFormat;
  readonly outputPath: string;
  readonly status: LoomCanvasArtifactJobStatus;
  readonly phase: LoomCanvasArtifactJobPhase;
  readonly locale?: LoomLocale;
  readonly detail?: string;
  readonly error?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LoomCanvasArtifactJobPublic {
  readonly id: string;
  readonly agentId: string;
  readonly format: LoomCanvasArtifactFormat;
  readonly outputPath: string;
  readonly status: LoomCanvasArtifactJobStatus;
  readonly phase: LoomCanvasArtifactJobPhase;
  readonly locale?: LoomLocale;
  readonly detail?: string;
  readonly error?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface MountLoomCanvasArtifactJobRoutesDeps {
  readonly dataDir: string;
  readonly sessionActor: (request: Request, spaceId?: string | null) => Promise<Actor | null>;
  readonly runPersonalAssetPrompt?: (
    scope: { userId: string; spaceId: string },
    prompt: string,
    imagePaths?: readonly string[],
    options?: {
      model?: string | undefined;
      agentId?: string | undefined;
      executionMode?: "model" | "agent" | undefined;
      reasoning?: "low" | "medium" | "high" | undefined;
      maxTokens?: number | undefined;
      timeoutMs?: number | undefined;
    },
  ) => Promise<string>;
  readonly runtime?: AgentRuntime;
  readonly resolveModel?: (scope: {
    userId: string;
    spaceId: string;
    botId?: string;
  }) => Promise<AgentRunModel>;
}

const MAX_STORED_JOBS = 120;
const JOB_TTL_MS = 24 * 60 * 60 * 1000;
const EXISTING_HTML_MAX_CHARS = 60_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sanitizeSegment(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") return null;
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(trimmed)) return null;
  return trimmed;
}

export function normalizeHtmlOutputPath(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!normalized || normalized.startsWith("/") || /[\0\r\n]/.test(normalized)) {
    return null;
  }
  const segments = normalized.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
    return null;
  }
  if (!/\.html?$/i.test(normalized)) {
    return null;
  }
  return normalized;
}

function wrapHtmlFragment(fragment: string): string {
  const trimmed = fragment.trim();
  if (/^<body[\s>]/i.test(trimmed)) {
    return [
      "<!DOCTYPE html>",
      '<html lang="zh-CN">',
      "<head>",
      '  <meta charset="utf-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
      "</head>",
      trimmed,
      "</html>",
    ].join("\n");
  }
  return [
    "<!DOCTYPE html>",
    '<html lang="zh-CN">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
    "</head>",
    "<body>",
    trimmed,
    "</body>",
    "</html>",
  ].join("\n");
}

function sliceFullDocument(text: string): string | null {
  const startMatch = /<!doctype\s+html\b|<html(?:\s[^>]*)?>/i.exec(text);
  if (!startMatch) return null;
  const startIdx = startMatch.index;
  const closeMatch = /<\/html>/i.exec(text.slice(startIdx));
  if (closeMatch) {
    return text.slice(startIdx, startIdx + closeMatch.index + closeMatch[0].length).trim();
  }
  const tail = text.slice(startIdx).trim();
  // Accept truncated-end HTML only when a body/container element actually started.
  if (/<(body|head|div|section|main|style)[\s>]/i.test(tail)) {
    return tail;
  }
  return null;
}

/**
 * Extracts a standalone HTML5 document from raw model output (raw HTML, markdown fenced blocks,
 * prose-wrapped HTML, or body-level markup fragments). Returns null when no HTML is present.
 */
export function extractGeneratedHtml(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const fencedBlocks: string[] = [];
  const fenceRegex = /```(?:[a-z0-9_-]+)?[ \t]*\r?\n([\s\S]*?)```/gi;
  for (const match of trimmed.matchAll(fenceRegex)) {
    const inner = match[1]?.trim();
    if (inner) fencedBlocks.push(inner);
  }

  for (const block of fencedBlocks) {
    const doc = sliceFullDocument(block);
    if (doc) return doc;
  }
  for (const block of fencedBlocks) {
    if (/<(body|div|section|main|header|article|style)[\s>]/i.test(block)) {
      return wrapHtmlFragment(block);
    }
  }

  const rawDoc = sliceFullDocument(trimmed);
  if (rawDoc) return rawDoc;

  const hasFragmentStart = /<(body|div|section|main|header|article)[\s>]/i.test(trimmed);
  const hasFragmentEnd = /<\/(body|div|section|main|header|article)>/i.test(trimmed);
  if (hasFragmentStart && hasFragmentEnd) {
    return wrapHtmlFragment(trimmed);
  }

  return null;
}

export function buildBackgroundArtifactPrompt(input: {
  prompt: string;
  format: LoomCanvasArtifactFormat;
  outputPath: string;
  dataDir?: string;
  existingHtml?: string;
  designSystem?: {
    readonly name: string;
    readonly markdown: string;
    readonly tokensCss?: string;
    readonly hasCoverReference?: boolean;
  };
  preResolvedRef?: WebDesignReferenceResolution;
  hydratedRefs?: readonly HydratedInspirationReference[];
  projectConstitutionBlock?: string;
  habitsPrompt?: string;
  mediaCapabilities?: Partial<LoomMediaCapabilities>;
}): string {
  const refResolution =
    input.format === "html"
      ? (input.preResolvedRef ??
        retrieveWebDesignReference({
          prompt: input.prompt,
          dataDir: input.dataDir,
          explicitDesignSystem: input.designSystem,
        }))
      : undefined;
  const effectiveDesignSystem =
    input.designSystem ??
    (refResolution?.presetMarkdown && refResolution.presetName
      ? { name: refResolution.presetName, markdown: refResolution.presetMarkdown }
      : undefined);
  const hasExplicitL0DesignSystem = Boolean(input.designSystem?.markdown?.trim());
  const isL1VisualRef = refResolution?.level === "L1-inspiration";

  const formatGuidance =
    input.format === "presentation"
      ? [
          '输出形态：16:9 交互式 HTML 演示文稿（使用 <section class="slide"> 组织每一页幻灯片，内置上一页/下一页控制并支持 ArrowLeft / ArrowRight 键盘翻页，排版克制、信息层级清晰）。',
        ]
      : refResolution && refResolution.track !== "c-side-showcase"
        ? [
            "输出形态：高可读、零冗余装饰的企业级 B 端后台 / 数据观测单页 HTML 应用（严禁套用 C 端营销海报或 WebGL 背景着色器）。",
            "核心工艺底线：导航清晰、筛选明确、顶部主操作按钮唯一、详情走右侧非阻断抽屉、数值右对齐等宽（tabular-nums）；全页无衬线 + 等宽字体；状态标签用 10% 微底 + 高对比深字；390px 移动端表格独立横滚且外层零溢出。",
          ]
        : [
            "输出形态：具备真实审美判断、清晰版式节奏与克制交互的响应式单页 HTML5 网页。",
            loadHtmlCraftCoreDirective() ??
              [
                "核心工艺底线：",
                "1. 去 AI 模板化：严禁满屏雷同的 `rounded-2xl border` 圆角小卡片墙与僵尸首屏；善用非对称栅格、留白与 `3.5×–5×` 标题正文反差，首屏只留 1 个主行动按钮。",
                "2. 克制视觉纪律：中文主标题用 `400/500` 纯色主文字（禁渐变文字、蓝紫渐变、霓虹阴影、科幻眉标、脉冲圆点、Emoji 及虚构 99.9%/10,000+）；严禁 >120px 或 ≥8 图元的手绘大尺寸 SVG。",
                '3. 字体与图标：使用 `var(--loom-font-display)` / `var(--loom-font-body)` / `var(--loom-font-mono)` 与 `<i data-loom-icon="lucide:arrow-up-right" data-size="18" data-stroke="1.5"></i>`；390px 移动端真重排、0px 横向溢出。',
              ].join("\n"),
          ];

  const refBlock = refResolution
    ? isL1VisualRef && input.hydratedRefs && input.hydratedRefs.length > 0
      ? [
          formatHydratedReferencePromptBlock(input.hydratedRefs),
          ...(refResolution.compactTokensBlock ? [refResolution.compactTokensBlock] : []),
        ].join("\n\n")
      : refResolution.promptBlock
    : undefined;

  const shouldInjectMotionRecipe =
    input.format === "presentation" || (input.format === "html" && !isL1VisualRef);
  const routedMotion = shouldInjectMotionRecipe
    ? resolveMotionRecipe({
        format: input.format === "presentation" ? "presentation" : "webpage",
        prompt: input.prompt,
        designSystemText: effectiveDesignSystem?.markdown,
        capabilities: input.mediaCapabilities ?? { hasImage: false, hasVideo: false },
      })
    : undefined;

  const optionalCraftAddons =
    input.format === "html" ? loadOptionalWebCraftAddons(input.prompt) : undefined;

  const sections = [
    "[后台静默产物生成指令]",
    `目标产物路径（仅作画布上下文参考）：${input.outputPath}`,
    "执行规范：你正在画布后台直接生成最终页面产物。严禁调用任何工具（例如 loom_write_file）、严禁向用户反问、严禁输出思考过程或解释性文字。",
    "输出格式要求：只返回一份完整、可独立运行的 HTML5 文档（以 <!DOCTYPE html> 开头、以 </html> 结尾），将全部 CSS 写入内联 <style>、全部交互脚本写入内联 <script>，不要输出额外说明。",
    ...formatGuidance,
    ...(input.projectConstitutionBlock ? [input.projectConstitutionBlock] : []),
    `用户创作与修改需求：\n${input.prompt.trim()}`,
    ...(refBlock ? [refBlock] : []),
    ...(routedMotion ? [routedMotion.promptBlock] : []),
    ...(optionalCraftAddons ? [optionalCraftAddons] : []),
  ];

  if (hasExplicitL0DesignSystem && input.designSystem?.markdown?.trim()) {
    const trimmedMd = input.designSystem.markdown.trim().slice(0, 14_000);
    const coverInstruction = input.designSystem.hasCoverReference
      ? "\n注意：本次已同步附上该设计系统的真实视觉封面参考图——请直接看图吸收其首屏版式比例、留白节奏、表面明暗层次与材质质感（仅替换品牌文案与业务数据，绝不照抄原图文字）。"
      : "";
    sections.push(
      `[必须严格遵循的设计规范：${input.designSystem.name}]${coverInstruction}\n请严格使用以下 DESIGN.md 中的主色、背景色、表面色、文字色、字体层级、圆角、阴影、材质工艺和组件纪律：\n\`\`\`markdown\n${trimmedMd}\n\`\`\``,
    );
  }

  if (input.habitsPrompt?.trim()) {
    sections.push(input.habitsPrompt.trim());
  }

  const existing = input.existingHtml?.trim();
  if (existing) {
    const clipped =
      existing.length > EXISTING_HTML_MAX_CHARS
        ? `${existing.slice(0, EXISTING_HTML_MAX_CHARS)}\n<!-- truncated -->`
        : existing;
    sections.push(
      `[当前已有 HTML 内容，请在此基础上按用户要求修改并输出更新后的完整 HTML]\n\`\`\`html\n${clipped}\n\`\`\``,
    );
  }

  return sections.join("\n\n");
}

function toPublicJob(
  record: LoomCanvasArtifactJobRecord,
  requestLocale?: LoomLocale,
): LoomCanvasArtifactJobPublic {
  const effectiveLocale = requestLocale ?? record.locale;
  const error =
    record.error === RESTART_ERROR_ZH || record.error === RESTART_ERROR_EN
      ? pickLoomText(effectiveLocale, RESTART_ERROR_ZH, RESTART_ERROR_EN)
      : record.error;
  return {
    id: record.id,
    agentId: record.agentId,
    format: record.format,
    outputPath: record.outputPath,
    status: record.status,
    phase: record.phase,
    ...(record.detail !== undefined ? { detail: record.detail } : {}),
    ...(error !== undefined ? { error } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function persistJobsToDisk(filePath: string, jobs: Map<string, LoomCanvasArtifactJobRecord>): void {
  const now = Date.now();
  const activeRunning = [...jobs.values()].filter((job) => job.status === "running");
  const inactiveKept = [...jobs.values()]
    .filter((job) => {
      if (job.status === "running") return false;
      const createdMs = Date.parse(job.createdAt);
      return !Number.isFinite(createdMs) || now - createdMs <= JOB_TTL_MS;
    })
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, Math.max(0, MAX_STORED_JOBS - activeRunning.length));
  const kept = [...activeRunning, ...inactiveKept].sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );

  if (kept.length !== jobs.size) {
    jobs.clear();
    for (const item of kept) {
      jobs.set(item.id, item);
    }
  }

  const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    writeFileSync(tmpPath, JSON.stringify(kept, null, 2), "utf8");
    renameSync(tmpPath, filePath);
  } catch {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      /* ignore */
    }
  }
}

function loadJobsFromDisk(filePath: string): Map<string, LoomCanvasArtifactJobRecord> {
  const jobs = new Map<string, LoomCanvasArtifactJobRecord>();
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return jobs;
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    let recoveredAny = false;
    for (const entry of parsed) {
      if (
        !isPlainObject(entry) ||
        typeof entry.id !== "string" ||
        typeof entry.ownerKey !== "string" ||
        typeof entry.outputPath !== "string"
      ) {
        continue;
      }
      const createdMs = Date.parse(String(entry.createdAt ?? ""));
      if (Number.isFinite(createdMs) && now - createdMs > JOB_TTL_MS) continue;
      const status =
        entry.status === "succeeded" || entry.status === "failed" || entry.status === "running"
          ? entry.status
          : "failed";
      const normalizedStatus: LoomCanvasArtifactJobStatus =
        status === "running" ? "failed" : status;
      if (status === "running") recoveredAny = true;
      const format: LoomCanvasArtifactFormat =
        entry.format === "presentation" ? "presentation" : "html";
      const phase: LoomCanvasArtifactJobPhase =
        normalizedStatus === "succeeded" ? "done" : "failed";
      jobs.set(entry.id, {
        id: entry.id,
        ownerKey: entry.ownerKey,
        agentId: typeof entry.agentId === "string" ? entry.agentId : "default",
        format,
        outputPath: entry.outputPath,
        status: normalizedStatus,
        phase,
        ...(typeof entry.detail === "string" ? { detail: entry.detail } : {}),
        ...(status === "running"
          ? { error: RESTART_ERROR_ZH }
          : typeof entry.error === "string"
            ? { error: entry.error }
            : {}),
        createdAt: typeof entry.createdAt === "string" ? entry.createdAt : nowIso,
        updatedAt:
          status === "running"
            ? nowIso
            : typeof entry.updatedAt === "string"
              ? entry.updatedAt
              : nowIso,
      });
    }
    if (recoveredAny) {
      persistJobsToDisk(filePath, jobs);
    }
  } catch {
    // Missing or unreadable store starts empty.
  }
  return jobs;
}

export function mountLoomCanvasArtifactJobRoutes(
  app: Hono,
  deps: MountLoomCanvasArtifactJobRoutesDeps,
): void {
  const workspacesRoot = resolve(deps.dataDir, "loom-workspaces");
  const engineDataRoot = resolve(deps.dataDir, "loom-engine");
  mkdirSync(workspacesRoot, { recursive: true });
  mkdirSync(engineDataRoot, { recursive: true });

  const canvasStore = new LoomCanvasStore((compositeKey: string): string | null => {
    const sep = compositeKey.indexOf("::");
    if (sep <= 0) return null;
    const spaceKey = sanitizeSegment(compositeKey.slice(0, sep));
    const agentKey = sanitizeSegment(compositeKey.slice(sep + 2));
    if (!spaceKey || !agentKey) return null;
    const dir = join(workspacesRoot, spaceKey, agentKey);
    mkdirSync(dir, { recursive: true });
    return dir;
  });

  const storePath = join(engineDataRoot, "loom-canvas-artifact-jobs.json");
  const jobs = loadJobsFromDisk(storePath);

  const ownerKeyFor = (actor: Actor, cleanAgent: string): string =>
    `${actor.spaceId}::${actor.userId}::${cleanAgent}`;

  app.post("/api/loom/agents/:agentId/canvas/generate-artifact/jobs", async (c) => {
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    const cleanSpace = sanitizeSegment(actor.spaceId);
    if (!cleanAgent || !cleanSpace) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    if (!deps.runPersonalAssetPrompt) {
      return c.json(
        {
          error: pickLoomText(
            locale,
            "AI 后台生成能力暂不可用",
            "Background AI generation is unavailable",
          ),
        },
        503,
      );
    }

    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body) || typeof body.prompt !== "string" || !body.prompt.trim()) {
      return c.json({ error: "prompt is required" }, 400);
    }
    const outputPath =
      typeof body.outputPath === "string" ? normalizeHtmlOutputPath(body.outputPath) : null;
    if (!outputPath) {
      return c.json({ error: "Invalid outputPath" }, 400);
    }
    let sourcePath: string | undefined;
    if (body.sourcePath !== undefined) {
      const normalizedSource =
        typeof body.sourcePath === "string" ? normalizeHtmlOutputPath(body.sourcePath) : null;
      if (!normalizedSource) {
        return c.json({ error: "Invalid sourcePath" }, 400);
      }
      sourcePath = normalizedSource;
    }

    const format: LoomCanvasArtifactFormat =
      body.format === "presentation" ? "presentation" : "html";
    const prompt = body.prompt.trim();
    const explicitDesignSystemId =
      typeof body.designSystemId === "string" && body.designSystemId.trim()
        ? body.designSystemId.trim()
        : undefined;
    const requestedProjectId =
      typeof body.projectId === "string" && body.projectId.trim()
        ? (sanitizeSegment(body.projectId) ?? undefined)
        : undefined;
    const requestedCardId =
      typeof body.cardId === "string" && body.cardId.trim() ? body.cardId.trim() : undefined;
    const requestedTitle =
      typeof body.title === "string" && body.title.trim() ? body.title.trim() : undefined;
    const rawImages = Array.isArray(body.images) ? body.images.slice(0, 6) : [];
    const isBotAgent = cleanAgent !== "default" && !cleanAgent.startsWith("group-");
    const compositeKey = `${cleanSpace}::${cleanAgent}`;
    const workspacePath = join(deps.dataDir, "loom-workspaces", cleanSpace, cleanAgent);

    const jobId = randomUUID();
    const nowIso = new Date().toISOString();
    const ownerKey = ownerKeyFor(actor, cleanAgent);
    const planningDetail =
      format === "presentation"
        ? pickLoomText(
            locale,
            "正在规划演示结构与大纲…",
            "Planning presentation structure & outline…",
          )
        : pickLoomText(
            locale,
            "正在构思页面结构与视觉样式…",
            "Planning page structure & visual style…",
          );
    let tmpDir: string | null = null;
    const imagePaths: string[] = [];
    try {
      if (rawImages.length > 0) {
        tmpDir = join(engineDataRoot, "tmp-canvas-artifact-gen", jobId);
        mkdirSync(tmpDir, { recursive: true });
        for (let idx = 0; idx < rawImages.length; idx += 1) {
          const entry = rawImages[idx];
          if (!isPlainObject(entry) || typeof entry.base64 !== "string" || !entry.base64.trim()) {
            continue;
          }
          const rawB64 = entry.base64.includes(",")
            ? (entry.base64.split(",").at(-1) ?? "")
            : entry.base64;
          const bytes = Buffer.from(rawB64, "base64");
          if (bytes.length === 0 || bytes.length > 6 * 1024 * 1024) continue;
          const mime = typeof entry.mimeType === "string" ? entry.mimeType.toLowerCase() : "";
          const nameExt = typeof entry.name === "string" ? extname(entry.name).toLowerCase() : "";
          const ext =
            mime.includes("jpeg") ||
            mime.includes("jpg") ||
            nameExt === ".jpg" ||
            nameExt === ".jpeg"
              ? ".jpg"
              : mime.includes("webp") || nameExt === ".webp"
                ? ".webp"
                : mime.includes("gif") || nameExt === ".gif"
                  ? ".gif"
                  : ".png";
          const imgPath = join(tmpDir, `img-${idx}${ext}`);
          writeFileSync(imgPath, bytes);
          imagePaths.push(imgPath);
        }
      }
    } catch (error) {
      if (tmpDir) {
        try {
          rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
      return c.json(
        {
          ok: false,
          error:
            error instanceof Error
              ? error.message
              : pickLoomText(locale, "参考图片预处理失败", "Failed to preprocess reference images"),
        },
        500,
      );
    }

    const initial: LoomCanvasArtifactJobRecord = {
      id: jobId,
      ownerKey,
      agentId: cleanAgent,
      format,
      outputPath,
      status: "running",
      phase: "planning",
      locale,
      detail: planningDetail,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    jobs.set(jobId, initial);
    persistJobsToDisk(storePath, jobs);

    const runner = deps.runPersonalAssetPrompt;
    const updateProgress = (phase: LoomCanvasArtifactJobPhase, detail: string) => {
      const current = jobs.get(jobId);
      if (!current || current.status !== "running") return;
      jobs.set(jobId, {
        ...current,
        phase,
        detail,
        updatedAt: new Date().toISOString(),
      });
    };

    void (async () => {
      const timer1 = setTimeout(() => {
        updateProgress(
          "generating",
          format === "presentation"
            ? pickLoomText(locale, "正在编写幻灯片页面与排版…", "Authoring slide pages & layout…")
            : pickLoomText(
                locale,
                "正在编写网页布局与交互代码…",
                "Authoring webpage layout & interactions…",
              ),
        );
      }, 4_000);
      const timer2 = setTimeout(() => {
        updateProgress(
          "generating",
          format === "presentation"
            ? pickLoomText(
                locale,
                "正在打磨演示视觉与翻页细节…",
                "Refining presentation visuals & transitions…",
              )
            : pickLoomText(locale, "正在完善页面细节与样式…", "Refining page details & styles…"),
        );
      }, 18_000);
      timer1.unref?.();
      timer2.unref?.();

      try {
        let existingHtml: string | undefined;
        try {
          const existing = await canvasStore.readTextFile(compositeKey, sourcePath ?? outputPath);
          if (existing.content.trim()) {
            existingHtml = existing.content;
          }
        } catch {
          // Source or output file does not exist yet on first generation.
        }

        let resolvedProjectId = requestedProjectId;
        if (!resolvedProjectId) {
          try {
            const listed = await canvasStore.listProjects(compositeKey);
            resolvedProjectId = listed.activeProjectId || "default";
          } catch {
            resolvedProjectId = "default";
          }
        }
        const effectiveCardId = requestedCardId || outputPath;
        const effectiveTitle =
          requestedTitle ||
          (format === "presentation"
            ? pickLoomText(locale, "演示文稿", "Presentation")
            : pickLoomText(locale, "网页", "Webpage"));

        // Stitch-Loop IN: load shared Project Constitution (bound DESIGN.md, brief, decisions, anchor screenshot)
        const projectConstitution = loadProjectConstitution(workspacePath, resolvedProjectId);
        const projectConstitutionBlock = formatProjectConstitutionPromptBlock(projectConstitution);
        const designSystemId = explicitDesignSystemId ?? projectConstitution?.designSystemId;
        if (
          projectConstitution?.anchorPreview &&
          projectConstitution.anchorPreview.cardId !== effectiveCardId &&
          existsSync(projectConstitution.anchorPreview.previewPath) &&
          imagePaths.length < 6 &&
          !imagePaths.includes(projectConstitution.anchorPreview.previewPath)
        ) {
          imagePaths.push(projectConstitution.anchorPreview.previewPath);
        }

        let designSystem:
          | {
              readonly id?: string;
              readonly name: string;
              readonly markdown: string;
              readonly tokensCss?: string;
              readonly hasCoverReference?: boolean;
            }
          | undefined;
        const dsStore = new LoomDesignSystemStore(
          join(engineDataRoot, "design-systems", cleanSpace),
        );
        const resolveDesignSystemCover = async (
          coverImageUrl: string | undefined,
        ): Promise<string | undefined> => {
          if (!coverImageUrl) return undefined;
          try {
            const coverFile = process.env.VITEST
              ? dsStore.resolveLocalMediaPath(coverImageUrl)
              : await dsStore.resolveOrFetchLocalMediaPath(coverImageUrl);
            if (coverFile && !imagePaths.includes(coverFile)) {
              imagePaths.push(coverFile);
            }
            return coverFile ?? undefined;
          } catch {
            return undefined;
          }
        };

        if (designSystemId) {
          try {
            const asset = await dsStore.getWithMirror(designSystemId);
            if (asset?.markdown?.trim()) {
              const coverFile = await resolveDesignSystemCover(asset.coverImageUrl);
              designSystem = {
                id: asset.id,
                name: asset.name,
                markdown: asset.markdown,
                tokensCss: asset.tokensCss,
                hasCoverReference: Boolean(coverFile),
              };
            }
          } catch {
            // Non-fatal: proceed without bound design system if store read fails.
          }
        }

        const habitsPrompt = isBotAgent
          ? readConfirmedLoomBotHabitsPrompt(deps.dataDir, cleanSpace, cleanAgent, {
              types: format === "presentation" ? ["slides"] : ["webpage", "image"],
              includeVisualBoards: format === "html",
              includeToolbox: false,
            })
          : "";

        // Auto-match DESIGN.md for BOTH webpage AND presentation when neither card nor project has locked one
        const preResolvedRef = retrieveWebDesignReference({
          prompt,
          dataDir: deps.dataDir,
          explicitDesignSystem: designSystem,
        });
        if (!designSystem && preResolvedRef?.matchedDesignSystem?.id) {
          try {
            const autoAsset = await dsStore.getWithMirror(preResolvedRef.matchedDesignSystem.id);
            if (autoAsset?.markdown?.trim()) {
              const coverFile = await resolveDesignSystemCover(autoAsset.coverImageUrl);
              designSystem = {
                id: autoAsset.id,
                name: autoAsset.name,
                markdown: autoAsset.markdown,
                tokensCss: autoAsset.tokensCss,
                hasCoverReference: Boolean(coverFile),
              };
            }
          } catch {
            // Non-fatal: proceed cleanly with preset tokens + L1 refs
          }
        }
        if (designSystem?.id) {
          persistProjectDesignSystemIfUnset(workspacePath, resolvedProjectId, {
            id: designSystem.id,
            name: designSystem.name,
          });
        }
        const hydratedRefs =
          format === "html" &&
          preResolvedRef &&
          preResolvedRef.inspirationRefs.length > 0 &&
          !process.env.VITEST
            ? await hydrateInspirationReferences(preResolvedRef.inspirationRefs, {
                dataDir: deps.dataDir,
                maxRefs: 1,
                fetchLiveUrl: true,
              }).catch(() => [])
            : [];
        for (const item of hydratedRefs) {
          if (
            item.screenshotPath &&
            imagePaths.length < 6 &&
            !imagePaths.includes(item.screenshotPath)
          ) {
            imagePaths.push(item.screenshotPath);
          }
        }

        const wrappedPrompt = buildBackgroundArtifactPrompt({
          prompt,
          format,
          outputPath,
          dataDir: deps.dataDir,
          existingHtml,
          ...(format === "html" ? { preResolvedRef, hydratedRefs } : {}),
          ...(projectConstitutionBlock ? { projectConstitutionBlock } : {}),
          ...(designSystem ? { designSystem } : {}),
          ...(habitsPrompt ? { habitsPrompt } : {}),
        });

        const rawOutput = await runner(
          { userId: actor.userId, spaceId: actor.spaceId },
          wrappedPrompt,
          imagePaths.length > 0 ? imagePaths : undefined,
          {
            agentId: isBotAgent ? cleanAgent : undefined,
            executionMode: isBotAgent ? "agent" : "model",
            maxTokens: format === "presentation" ? 16_000 : 12_000,
          },
        );

        const rawHtml = extractGeneratedHtml(rawOutput);
        if (!rawHtml) {
          throw new Error(
            pickLoomText(
              locale,
              "AI 未返回有效的 HTML 页面内容，请重试",
              "AI did not return valid HTML content; please retry",
            ),
          );
        }

        const htmlTrack = format === "html" ? preResolvedRef?.track : undefined;
        let html =
          format === "html"
            ? (
                await postProcessGeneratedWebpageHtml(rawHtml, {
                  designSystemText: designSystem?.markdown,
                  track: htmlTrack,
                })
              ).html
            : rawHtml;

        updateProgress(
          "saving",
          pickLoomText(
            locale,
            "正在保存页面并刷新画布预览…",
            "Saving page and refreshing canvas preview…",
          ),
        );
        await canvasStore.writeFile({
          agentId: compositeKey,
          path: outputPath,
          text: html,
        });

        // Shared Visual QA + Surgical Polish + Stitch-Loop Anchor Writeback (non-blocking)
        let visualPolishSummary = "";
        if (deps.runtime && deps.resolveModel) {
          try {
            const runModel = await deps.resolveModel({
              userId: actor.userId,
              spaceId: actor.spaceId,
              ...(isBotAgent ? { botId: cleanAgent } : {}),
            });
            const referenceImages: AgentInputImage[] = [];
            for (const refPath of imagePaths.slice(0, 2)) {
              if (!existsSync(refPath)) continue;
              try {
                const bytes = readFileSync(refPath);
                if (bytes.length > 0 && bytes.length <= 8 * 1024 * 1024) {
                  const lower = refPath.toLowerCase();
                  const mimeType: AgentInputImage["mimeType"] =
                    lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                      ? "image/jpeg"
                      : lower.endsWith(".webp")
                        ? "image/webp"
                        : lower.endsWith(".gif")
                          ? "image/gif"
                          : "image/png";
                  referenceImages.push({
                    name: refPath.split("/").at(-1) || "ref.png",
                    mimeType,
                    data: new Uint8Array(bytes),
                  });
                }
              } catch {
                // Skip unreadable ref file
              }
            }
            const loopResult = await auditAndPolishRenderedArtifact({
              runtime: deps.runtime,
              runModel,
              botId: isBotAgent ? cleanAgent : "canvas-card",
              spaceId: actor.spaceId,
              userId: actor.userId,
              format: format === "presentation" ? "presentation" : "webpage",
              html,
              title: effectiveTitle,
              userPrompt: prompt,
              cardId: effectiveCardId,
              projectId: resolvedProjectId,
              workspacePath,
              designSystemName: designSystem?.name,
              designSystemMarkdown: designSystem?.markdown,
              webpageTrack: htmlTrack,
              ...(referenceImages.length > 0 ? { referenceImages } : {}),
              onPhase: (phase) => {
                updateProgress(
                  "generating",
                  phase === "polishing"
                    ? pickLoomText(locale, "正在自动精修细节…", "Polishing visual details…")
                    : pickLoomText(locale, "正在视觉自检…", "Running visual quality check…"),
                );
              },
            });
            if (loopResult.repaired && loopResult.html !== html) {
              html = loopResult.html;
              await canvasStore.writeFile({
                agentId: compositeKey,
                path: outputPath,
                text: html,
              });
              const fixCount = Math.max(1, loopResult.defectCount);
              visualPolishSummary = pickLoomText(
                locale,
                `（已自动精修 ${fixCount} 处视觉细节）`,
                ` (auto-polished ${fixCount} visual detail(s))`,
              );
            }
          } catch {
            // Non-blocking: keep the initial delivered HTML if headless Chromium or review fails.
          }
        }

        const slopWarnings = format === "html" ? auditAiSlopSignals(html) : [];

        // Best-effort sync of matching generating cards in canvas-state.json so closing/refreshing
        // the browser tab while generation is in flight never leaves the card stuck in "generating".
        try {
          const targetProjectId = resolvedProjectId || "default";
          const snap = await canvasStore.getCanvasState(compositeKey, targetProjectId);
          const state = snap.state ?? {};
          const basicNodes = Array.isArray(state.workbenchBasicNodes)
            ? state.workbenchBasicNodes
            : [];
          let mutated = false;
          const nextBasicNodes = basicNodes.map((node) => {
            if (!isPlainObject(node)) return node;
            const nodePath =
              typeof node.projectFilePath === "string" ? node.projectFilePath.trim() : "";
            const gen = isPlainObject(node.generation) ? node.generation : null;
            if (
              nodePath === outputPath &&
              (gen?.status === "generating" || gen?.status === "running")
            ) {
              mutated = true;
              return {
                ...node,
                generation: {
                  ...gen,
                  status: "ready",
                  updatedAt: Date.now(),
                },
              };
            }
            return node;
          });
          if (mutated) {
            await canvasStore.patchCanvasState({
              agentId: compositeKey,
              projectId: targetProjectId,
              changes: { workbenchBasicNodes: nextBasicNodes },
              base: state,
              expectedRevision: snap.revision,
            });
          }
        } catch {
          // Non-fatal: frontend polling also reconciles on next load.
        }

        const current = jobs.get(jobId);
        if (current) {
          const auditDetail =
            slopWarnings.length > 0
              ? pickLoomText(
                  locale,
                  `（视觉质检提示 ${slopWarnings.length} 项：${slopWarnings
                    .slice(0, 3)
                    .map((w) => w.code)
                    .join("、")}）`,
                  ` (${slopWarnings.length} visual QA note(s): ${slopWarnings
                    .slice(0, 3)
                    .map((w) => w.code)
                    .join(", ")})`,
                )
              : "";
          jobs.set(jobId, {
            ...current,
            status: "succeeded",
            phase: "done",
            detail: `${pickLoomText(locale, "已生成并写入画布", "Generated and written to canvas")}${visualPolishSummary}${auditDetail}`,
            updatedAt: new Date().toISOString(),
          });
          persistJobsToDisk(storePath, jobs);
        }
      } catch (error) {
        const current = jobs.get(jobId);
        if (current) {
          jobs.set(jobId, {
            ...current,
            status: "failed",
            phase: "failed",
            error:
              error instanceof Error
                ? error.message
                : pickLoomText(
                    locale,
                    "后台生成失败，请重试",
                    "Background generation failed; please retry",
                  ),
            updatedAt: new Date().toISOString(),
          });
          persistJobsToDisk(storePath, jobs);
        }
      } finally {
        clearTimeout(timer1);
        clearTimeout(timer2);
        if (tmpDir) {
          try {
            rmSync(tmpDir, { recursive: true, force: true });
          } catch {
            // Ignore temp file cleanup failure.
          }
        }
      }
    })();

    return c.json({ job: toPublicJob(initial, locale) }, 202);
  });

  app.get("/api/loom/agents/:agentId/canvas/generate-artifact/jobs/:jobId", async (c) => {
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const jobId = c.req.param("jobId");
    const record = jobs.get(jobId);
    if (!record || record.ownerKey !== ownerKeyFor(actor, cleanAgent)) {
      return c.json({ error: pickLoomText(locale, "任务不存在", "Job not found") }, 404);
    }
    return c.json({ job: toPublicJob(record, locale) });
  });
}
