import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { readConfirmedLoomBotHabitsPrompt } from "@loom/engine/bot-habits";
import { LoomCanvasStore } from "@loom/engine/canvas-store";
import { LoomDesignSystemStore } from "@loom/engine/design-system";
import {
  postProcessGeneratedWebpageHtml,
  resolveMotionRecipe,
  type LoomMediaCapabilities,
} from "@loom/engine/web-design";
import type { Actor } from "@opendesignbot/contracts";
import type { Hono } from "hono";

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
  existingHtml?: string;
  designSystem?: { readonly name: string; readonly markdown: string; readonly tokensCss?: string };
  habitsPrompt?: string;
  mediaCapabilities?: Partial<LoomMediaCapabilities>;
}): string {
  const formatGuidance =
    input.format === "presentation"
      ? [
          "输出形态：16:9 交互式 HTML 演示文稿（使用 <section class=\"slide\"> 组织每一页幻灯片，内置上一页/下一页控制并支持 ArrowLeft / ArrowRight 键盘翻页，排版克制、信息层级清晰）。",
        ]
      : [
          "输出形态：灵动、有呼吸感、具 Z 轴空间深度与真实微交互的高级响应式单页 HTML 网页（绝不输出死板工程师排版或 AI 模板页）。",
          [
            "v4 灵动呼吸感与反 AI 味精工铁律：",
            "1. **三层空间叠层与真实产品舞台**：弃用死板矩形细线牢笼，优先构建「底层呼吸感氛围光影场 + 中层超大品牌字标/雕塑标题 + 前景透光毛玻璃或深空顶光活产品交互舞台（真能点击切标签/打字过滤/拖拽）」，用柔和有机弧线或径向暗角过渡；严禁套用「顶部带点小胶囊 + 双按钮 + 3 个 KPI 数字条 + 右侧方卡片」的 AI 僵尸首屏；严禁标题半截染色或每个按钮加 `→`。",
            "2. **中文轻盈纯色排版与反 AI 味硬地板**：中文主标严禁使用 700/800 粗黑体，也**严禁渐变文字**，统一采用 `400/500` 纯色主文字（短标题/按钮不加句号）；严禁紫蓝/粉紫跨色相渐变、彩色发光光晕、发光雷达图、全大写科幻眉标、中间点假遥测串、装饰脉冲圆点、Emoji 图标及虚构 `99.9% / 10,000+` 指标。若附带 DESIGN.md，严格锁死其色盘与克制度，严禁抄袭原站品牌名或文案。",
            "3. **双模式图文联动（氛围底图 + 留白主图）**：氛围光影背景请写 `<img data-loom-image-prompt=\"具体光学光斑或体积光束描述\" data-loom-aspect=\"16:9\" data-loom-image-role=\"atmosphere\" />`；实景/产品主图请写 `<img data-loom-image-prompt=\"具体画面描述\" data-loom-aspect=\"16:9\" data-loom-safe-zone=\"left-50\" />`（自动按底色与留白区并行出真图）；精密控制台、拓扑与图标使用精准 SVG。",
            "4. **字体、单家族图标与真物理动效**：字体使用 `var(--loom-font-display)` / `var(--loom-font-body)` / `var(--loom-font-mono)`；图标锁定 1 套开源家族写 `<i data-loom-icon=\"lucide:cpu\" data-size=\"18\" data-stroke=\"1.5\"></i>`（支持 lucide/phosphor/tabler/remix/heroicons/solar）。可轻量接入 `Lenis` 平滑滚动 + `GSAP 3 / ScrollTrigger` 连续跟手视差（带离线与 `prefers-reduced-motion` 无损降级），面板配 `inset 0 1px 0` 顶边高光与 60fps 鼠标追踪微光描边；首屏元素严禁永久 `opacity: 0` 白坑（延迟 < 0.15s）。",
          ].join("\n"),
        ];

  const routedMotion = resolveMotionRecipe({
    format: input.format === "presentation" ? "presentation" : "webpage",
    prompt: input.prompt,
    designSystemText: input.designSystem?.markdown,
    capabilities: input.mediaCapabilities ?? { hasImage: false, hasVideo: false },
  });

  const sections = [
    "[后台静默产物生成指令]",
    `目标产物路径（仅作画布上下文参考）：${input.outputPath}`,
    "执行规范：你正在画布后台直接生成最终页面产物。严禁调用任何工具（例如 loom_write_file）、严禁向用户反问、严禁输出思考过程或解释性文字。",
    "输出格式要求：只返回一份完整、可独立运行的 HTML5 文档（以 <!DOCTYPE html> 开头、以 </html> 结尾），将全部 CSS 写入内联 <style>、全部交互脚本写入内联 <script>，不要输出额外说明。",
    ...formatGuidance,
    routedMotion.promptBlock,
    `用户创作与修改需求：\n${input.prompt.trim()}`,
  ];

  if (input.designSystem?.markdown?.trim()) {
    const trimmedMd = input.designSystem.markdown.trim().slice(0, 24_000);
    sections.push(
      `[必须严格遵循的设计规范：${input.designSystem.name}]\n请严格使用以下 DESIGN.md 中的主色、背景色、表面色、文字色、字体层级、圆角、阴影、材质工艺和组件纪律，不要自行替换成其他配色或风格：\n\`\`\`markdown\n${trimmedMd}\n\`\`\``,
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

function toPublicJob(record: LoomCanvasArtifactJobRecord): LoomCanvasArtifactJobPublic {
  return {
    id: record.id,
    agentId: record.agentId,
    format: record.format,
    outputPath: record.outputPath,
    status: record.status,
    phase: record.phase,
    ...(record.detail !== undefined ? { detail: record.detail } : {}),
    ...(record.error !== undefined ? { error: record.error } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function persistJobsToDisk(
  filePath: string,
  jobs: Map<string, LoomCanvasArtifactJobRecord>,
): void {
  const now = Date.now();
  const kept = [...jobs.values()]
    .filter((job) => {
      const createdMs = Date.parse(job.createdAt);
      return !Number.isFinite(createdMs) || now - createdMs <= JOB_TTL_MS;
    })
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_STORED_JOBS);

  if (kept.length !== jobs.size) {
    jobs.clear();
    for (const item of kept) {
      jobs.set(item.id, item);
    }
  }

  try {
    const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(kept, null, 2), "utf8");
    renameSync(tmpPath, filePath);
  } catch {
    // Best-effort persistence; in-memory job state remains authoritative for active requests.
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
          ? { error: "后台服务已重启，请点击重新生成" }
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
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    const cleanSpace = sanitizeSegment(actor.spaceId);
    if (!cleanAgent || !cleanSpace) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    if (!deps.runPersonalAssetPrompt) {
      return c.json({ error: "AI 后台生成能力暂不可用" }, 503);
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
    const designSystemId =
      typeof body.designSystemId === "string" && body.designSystemId.trim()
        ? body.designSystemId.trim()
        : undefined;
    const rawImages = Array.isArray(body.images) ? body.images.slice(0, 6) : [];
    const isBotAgent = cleanAgent !== "default" && !cleanAgent.startsWith("group-");
    const compositeKey = `${cleanSpace}::${cleanAgent}`;

    const jobId = randomUUID();
    const nowIso = new Date().toISOString();
    const ownerKey = ownerKeyFor(actor, cleanAgent);
    const planningDetail =
      format === "presentation"
        ? "正在规划演示结构与大纲…"
        : "正在构思页面结构与视觉样式…";
    const initial: LoomCanvasArtifactJobRecord = {
      id: jobId,
      ownerKey,
      agentId: cleanAgent,
      format,
      outputPath,
      status: "running",
      phase: "planning",
      detail: planningDetail,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    jobs.set(jobId, initial);
    persistJobsToDisk(storePath, jobs);

    let tmpDir: string | null = null;
    const imagePaths: string[] = [];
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
          mime.includes("jpeg") || mime.includes("jpg") || nameExt === ".jpg" || nameExt === ".jpeg"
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
            ? "正在编写幻灯片页面与排版…"
            : "正在编写网页布局与交互代码…",
        );
      }, 4_000);
      const timer2 = setTimeout(() => {
        updateProgress(
          "generating",
          format === "presentation"
            ? "正在打磨演示视觉与翻页细节…"
            : "正在完善页面细节与样式…",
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

        let designSystem:
          | { readonly name: string; readonly markdown: string; readonly tokensCss?: string; readonly hasCoverReference?: boolean }
          | undefined;
        if (designSystemId) {
          try {
            const dsStore = new LoomDesignSystemStore(
              join(engineDataRoot, "design-systems", cleanSpace),
            );
            const asset = await dsStore.getWithMirror(designSystemId);
            if (asset?.markdown?.trim()) {
              const coverFile = dsStore.resolveLocalMediaPath(asset.coverImageUrl);
              if (coverFile && !imagePaths.includes(coverFile)) {
                imagePaths.push(coverFile);
              }
              designSystem = {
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

        const wrappedPrompt = buildBackgroundArtifactPrompt({
          prompt,
          format,
          outputPath,
          existingHtml,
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
            timeoutMs: format === "presentation" ? 240_000 : 180_000,
          },
        );

        const rawHtml = extractGeneratedHtml(rawOutput);
        if (!rawHtml) {
          throw new Error("AI 未返回有效的 HTML 页面内容，请重试");
        }

        const html =
          format === "html"
            ? (
                await postProcessGeneratedWebpageHtml(rawHtml, {
                  designSystemText: designSystem?.markdown,
                })
              ).html
            : rawHtml;

        updateProgress("saving", "正在保存页面并刷新画布预览…");
        await canvasStore.writeFile({
          agentId: compositeKey,
          path: outputPath,
          text: html,
        });

        const current = jobs.get(jobId);
        if (current) {
          jobs.set(jobId, {
            ...current,
            status: "succeeded",
            phase: "done",
            detail: "已生成并写入画布",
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
            error: error instanceof Error ? error.message : "后台生成失败，请重试",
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

    return c.json({ job: toPublicJob(initial) }, 202);
  });

  app.get("/api/loom/agents/:agentId/canvas/generate-artifact/jobs/:jobId", async (c) => {
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const jobId = c.req.param("jobId");
    const record = jobs.get(jobId);
    if (!record || record.ownerKey !== ownerKeyFor(actor, cleanAgent)) {
      return c.json({ error: "任务不存在" }, 404);
    }
    return c.json({ job: toPublicJob(record) });
  });
}
