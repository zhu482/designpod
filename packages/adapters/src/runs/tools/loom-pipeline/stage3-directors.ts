/**
 * Stage 3 Parallel Specialist Directors (Visual / Motion / Precision SVG) operating directly
 * on the real streamed webpage HTML skeleton.
 *
 * Single-File Truth & Zero-Collision Merge:
 * - Reads `<!-- DP_DESIGN_PLAN -->`, real `:root` tokens, and declared slots straight from
 *   the streamed HTML (`html-design-spec.ts`).
 * - Runs eligible specialist directors in parallel (`Promise.allSettled`) with strict per-director
 *   timeouts and graceful fallback so a single timeout never stalls or degrades the page.
 * - Merges deterministically: Motion single-section upgrades (verified to keep every image/SVG
 *   slot marker intact) -> Precision SVG slot replacement -> Visual Director image hydration.
 */

import { randomUUID } from "node:crypto";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { bestEffort, getLogger } from "@designpod/logging";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import type { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import type {
  LoomImageSafeZone,
  LoomImageShotRole,
  LoomImageTreatment,
  LoomMediaCapabilities,
  LoomMediaCapabilityTier,
  MotionDirectorRefId,
} from "@designpod/studio-engine/web-design";
import {
  buildArtDirectedImagePrompt,
  isLoomImageShotRole,
  isLoomImageTreatment,
  loadMotionDirectorDirective,
  loadSvgCraftDirective,
  loadVisualDirectorDirective,
} from "@designpod/studio-engine/web-design";
import { normalizeReferenceImageForModel } from "../../../media/tool-result-image.js";
import type { ArtifactImageSpec } from "../loom-design/artifact-generation-engine.js";
import {
  encodeWorkspaceFileUrl,
  injectResolvedImageSlotsIntoHtml,
} from "../loom-design/artifact-generation-engine.js";
import {
  evaluateStandaloneSvgQuality,
  extractDesignTokensForSvg,
} from "../loom-design/deck-svg-precision.js";
import type { AutoMotionCastService } from "../loom-design/motion-library-ops.js";
import type { PersonalVisualAssetCandidate } from "../loom-design/streaming-image-slots.js";
import {
  finalizeDeclaredImageSlotsInHtml,
  matchPersonalAssetForImageSlot,
  normalizeImageAspectRatio,
} from "../loom-design/streaming-image-slots.js";
import { loadInspirationItemImageBytes } from "../loom-design/visual-tool-results.js";
import type {
  AuthoredSvgMotionManifest,
  DeclaredWebpageSvgSlot,
  EmbeddedHtmlDesignSpec,
  EnrichedImageSlotContext,
  PageSectionOverview,
  SignatureMotionSectionSlice,
} from "./html-design-spec.js";
import {
  extractAuthoredSvgMotionManifest,
  extractDeclaredSvgSlotsFromHtml,
  extractEnrichedImageSlotsFromHtml,
  extractFullPageSectionMap,
  extractMotionSectionSliceById,
  extractRootCssTokensBlock,
  formatFullPageSectionMap,
  injectPageMediaMotionLayerSafely,
  injectResolvedSvgSlotsIntoHtml,
  parseEmbeddedHtmlDesignSpec,
  replaceMotionSectionSafely,
  resolveStage3MotionTargets,
} from "./html-design-spec.js";

/**
 * Loads the complete, zero-truncation external Stage 3 director SKILL via
 * `@designpod/studio-engine/web-design` (`craft-directives.ts`, `mtimeMs`-cached hot reload).
 */
export function loadExternalDirectorSkillGuidance(
  skillName: "dp-visual-director" | "dp-motion-director" | "dp-svg-craft",
  options?: {
    readonly motionWebRefs?: readonly MotionDirectorRefId[] | undefined;
  },
): string {
  const raw =
    skillName === "dp-visual-director"
      ? loadVisualDirectorDirective("web")
      : skillName === "dp-motion-director"
        ? loadMotionDirectorDirective("web", undefined, { webRefs: options?.motionWebRefs })
        : loadSvgCraftDirective("web");
  return raw ? raw.trim() : "";
}

const VALID_SAFE_ZONES = new Set<LoomImageSafeZone>([
  "left-50",
  "right-50",
  "center-clear",
  "top-40",
  "bottom-40",
  "edge-frame",
  "full-bleed-clean",
  "atmosphere-backdrop",
]);

export interface Stage3MediaHost {
  readonly mediaService: Pick<LoomMediaService, "generate" | "waitForTask">;
  readonly mediaReady?: Promise<unknown> | undefined;
  readonly scopedKey: string;
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly resolveSafeFilePath?: ((relPath: string) => Promise<string> | string) | undefined;
}

export type Stage3InspirationService = AutoMotionCastService &
  Partial<
    Pick<
      LoomInspirationService,
      "searchDatavizInspiration" | "searchDatavizInspirationAsync" | "getDatavizInspirationImage"
    >
  >;

export interface RunStage3WebpageDirectorsInput {
  readonly html: string;
  readonly title: string;
  readonly prompt: string;
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly isAppUi?: boolean | undefined;
  readonly isRouteAFull?: boolean | undefined;
  readonly designSystemMarkdown?: string | undefined;
  readonly referenceImages?: readonly AgentInputImage[] | undefined;
  readonly styleAnchor?: string | undefined;
  readonly effectiveMediaImageRefs?: readonly string[] | undefined;
  readonly personalVisualAssets?: readonly PersonalVisualAssetCandidate[] | undefined;
  readonly resolvedImages: Map<string, string>;
  readonly launchedImageTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }>;
  readonly mediaCapabilities?: LoomMediaCapabilities | undefined;
  readonly effectiveMediaTier?: LoomMediaCapabilityTier | undefined;
  readonly mediaHost?: Stage3MediaHost | undefined;
  readonly inspirationService?: Stage3InspirationService | undefined;
  readonly onActivity?: (() => void) | undefined;
  readonly onStreamPreview?:
    | ((payload: { readonly html: string; readonly statusText: string }) => Promise<void> | void)
    | undefined;
  readonly onImageSlotReady?:
    | ((payload: { readonly slot: string; readonly url: string }) => Promise<void> | void)
    | undefined;
  /** Opt-in flag for heavy Stage 3 per-section Motion Director rewrites (default OFF). */
  readonly enableMotionDirector?: boolean | undefined;
  /** Allows deterministic unit tests to run Stage 3 directors with mock runtimes. */
  readonly enableInTests?: boolean | undefined;
}

export interface MediaDirectorVideoUpgrade {
  readonly slot: string;
  readonly role: "ambient-loop" | "scroll-scrub";
  readonly prompt: string;
  readonly aspectRatio: string;
  readonly duration?: number | undefined;
  readonly keyframeRelPath: string;
  readonly keyframeUrl?: string | undefined;
  readonly endframeSlot?: string | undefined;
  readonly endframeRelPath?: string | undefined;
}

export interface Stage3DirectorTimings {
  readonly totalMs: number;
  readonly visual?:
    | {
        readonly totalMs: number;
        readonly planMs: number;
        readonly imagesWallMs: number;
        readonly slots: readonly {
          readonly slot: string;
          readonly ms: number;
          readonly ok: boolean;
          readonly hasRef: boolean;
        }[];
      }
    | undefined;
  readonly motion?:
    | {
        readonly totalMs: number;
        readonly plannerMs: number;
        readonly blocksWallMs: number;
        readonly blocks: readonly {
          readonly sectionId: string;
          readonly awaitedSvgMs: number;
          readonly turnMs: number;
          readonly totalMs: number;
          readonly ok: boolean;
          readonly blockId?: string | undefined;
        }[];
      }
    | undefined;
  readonly svg?:
    | {
        readonly totalMs: number;
        readonly slots: readonly {
          readonly slot: string;
          readonly datavizLookupMs: number;
          readonly attempt1Ms: number;
          readonly retryMs: number;
          readonly totalMs: number;
          readonly ok: boolean;
          readonly retried: boolean;
          readonly partCount: number;
          readonly datavizRefTitle?: string | undefined;
        }[];
      }
    | undefined;
}

export interface Stage3WebpageDirectorsResult {
  readonly html: string;
  readonly parsedSpec?: EmbeddedHtmlDesignSpec | undefined;
  readonly visualDirectorUsed: boolean;
  readonly visualRefinedSlotCount: number;
  readonly resolvedImageFilePaths?: ReadonlyMap<string, string> | undefined;
  readonly plannedVideoUpgrades?: readonly MediaDirectorVideoUpgrade[] | undefined;
  readonly pageMediaMotionApplied?: boolean | undefined;
  readonly motionUpgradedSections: readonly string[];
  readonly motionBlockIds: readonly string[];
  readonly svgHydratedSlots: readonly string[];
  readonly timings?: Stage3DirectorTimings | undefined;
}

function extractJsonObjectFromText(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*\r?\n/i, "")
    .replace(/\r?\n```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function runDirectorTurn(input: {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly roleTag: string;
  readonly instructions: string;
  readonly prompt: string;
  readonly currentTurnImages?: readonly AgentInputImage[] | undefined;
}): Promise<string | null> {
  if (input.signal?.aborted) return null;
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  input.signal?.addEventListener("abort", onParentAbort, { once: true });

  const effectiveModel: AgentRunModel =
    input.runModel.thinkingLevel &&
    input.runModel.thinkingLevel !== "off" &&
    input.runModel.thinkingLevel !== "minimal" &&
    input.runModel.thinkingLevel !== "low"
      ? { ...input.runModel, thinkingLevel: "low" }
      : input.runModel;

  const execute = async (useImages: boolean, suffix: string): Promise<string | null> => {
    const runId = `loom-stage3-${input.roleTag}${suffix}-${randomUUID()}`;
    const chunks: string[] = [];
    let doneText: string | undefined;
    for await (const event of input.runtime.run(
      {
        botId: input.botId,
        threadId: runId,
        runId,
        model: effectiveModel,
        instructions: input.instructions,
        prompt: input.prompt,
        ...(useImages && input.currentTurnImages && input.currentTurnImages.length > 0
          ? { currentTurnImages: [...input.currentTurnImages] }
          : {}),
        history: [],
        tools: [],
        allowSilentEmpty: false,
        usageOperationKind: "answer",
      },
      {
        operationId: runId,
        traceId: input.traceId ?? runId,
        spaceId: input.spaceId,
        userId: input.userId,
        botId: input.botId,
        runId,
        signal: controller.signal,
      },
    )) {
      if (event.type === "text" && event.text) {
        chunks.push(event.text);
      } else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        doneText = event.text;
      }
    }
    const text = (doneText ?? chunks.join("")).trim();
    return text || null;
  };

  try {
    const hasImages = Boolean(input.currentTurnImages && input.currentTurnImages.length > 0);
    try {
      return await execute(hasImages, "");
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (hasImages && !controller.signal.aborted && /cannot read images|image/i.test(msg)) {
        return await execute(false, "-text");
      }
      throw error;
    }
  } catch (error) {
    getLogger().warn("loom_stage3.director_turn_failed", {
      roleTag: input.roleTag,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  } finally {
    input.signal?.removeEventListener("abort", onParentAbort);
  }
}

// ---------------------------------------------------------------------------
// Director 1: Visual & Media Director (Cohesive Shoot Planning + Concurrent Hydration)
// ---------------------------------------------------------------------------

interface VisualDirectorVideoPlan {
  readonly role: "ambient-loop" | "scroll-scrub";
  readonly prompt: string;
  readonly duration?: number | undefined;
  readonly endframeSlot?: string | undefined;
}

interface VisualDirectorShotOverride {
  readonly slot: string;
  readonly shotRole?: LoomImageShotRole | undefined;
  readonly aspectRatio?: string | undefined;
  readonly treatment?: LoomImageTreatment | undefined;
  readonly cutout?: boolean | undefined;
  readonly safeZone?: LoomImageSafeZone | undefined;
  readonly refSlot?: string | undefined;
  readonly videoUpgrade?: VisualDirectorVideoPlan | undefined;
  readonly prompt: string;
}

function extractDesignSystemVisualBrief(markdown: string | undefined): string {
  if (!markdown?.trim()) return "";
  const summaryMatch =
    /aesthetic_summary_zh:\s*>?\s*\n?([\s\S]+?)(?:\n[a-z_]+:|---|$)/i.exec(markdown) ??
    /aesthetic_summary:\s*>?\s*\n?([\s\S]+?)(?:\n[a-z_]+:|---|$)/i.exec(markdown);
  const summary = summaryMatch?.[1]
    ? summaryMatch[1].replace(/\s+/g, " ").trim()
    : markdown
        .replace(/^---[\s\S]*?---\s*/m, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 600);

  // Also surface concrete V7.7 media/video/multiplane contract directives so Visual Director
  // honors every declared hero_medium, video slot, scroll-scrub stage, and layered-25d cutout.
  const extras: string[] = [];
  for (const key of ["hero_medium", "has_video", "surface_craft", "tone", "surface_polarity"]) {
    const m = new RegExp(`^${key}:\\s*(.+)$`, "im").exec(markdown);
    if (m?.[1]) extras.push(`${key}=${m[1].trim()}`);
  }
  const mediaLines = markdown
    .split("\n")
    .filter((line) =>
      /^\s*-\s*\*\*Media\s*&\s*SVG\*\*:|data-loom-video-slot|data-loom-media-stage|layered-25d|scroll-scrub/i.test(
        line,
      ),
    )
    .slice(0, 12);
  return [
    summary,
    extras.length > 0 ? `V7.7 介质契约：${extras.join(" | ")}` : "",
    mediaLines.length > 0 ? `分幕媒体/视频/多层契约：\n${mediaLines.join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function extractDesignSystemMotionBrief(markdown: string | undefined): {
  readonly motionFeel?: string | undefined;
  readonly motionTier?: string | undefined;
  readonly motionPrimitives?: string | undefined;
  readonly interactionPatterns?: string | undefined;
  readonly motionKernelExcerpt?: string | undefined;
  readonly preferredFeel?: "crisp" | "heavy" | "smooth" | "fluid" | "light" | undefined;
} {
  if (!markdown?.trim()) return {};
  const feelMatch = /^motion_feel:\s*(.+)$/im.exec(markdown);
  const tierMatch = /^motion_tier:\s*(.+)$/im.exec(markdown);
  const primsMatch = /^motion_primitives:\s*(.+)$/im.exec(markdown);
  const interMatch = /^interaction_patterns:\s*(.+)$/im.exec(markdown);
  const motionFeel = feelMatch?.[1]?.trim();
  const motionTier = tierMatch?.[1]?.trim();
  const motionPrimitives = primsMatch?.[1]?.trim();
  const interactionPatterns = interMatch?.[1]?.trim();
  const coreMotionSection = /###\s*1\.4[^\n]*\n([\s\S]*?)(?=\n###\s*1\.5|\n##\s*2\.|$)/i.exec(
    markdown,
  )?.[1];
  const motionKernelExcerpt = coreMotionSection
    ? coreMotionSection.trim().slice(0, 2600)
    : undefined;
  const combined = `${motionFeel ?? ""} ${motionTier ?? ""}`.toLowerCase();
  let preferredFeel: "crisp" | "heavy" | "smooth" | "fluid" | "light" | undefined;
  if (/(?:heavy|monolith|stone|weight|museum|velvet|architectural|luxury)/.test(combined)) {
    preferredFeel = "heavy";
  } else if (/(?:crisp|snap|staccato|instrument|precision|sharp|editorial)/.test(combined)) {
    preferredFeel = "crisp";
  } else if (/(?:fluid|liquid|organic|silk|wave|elastic)/.test(combined)) {
    preferredFeel = "fluid";
  } else if (/(?:light|airy|minimal|whisper|gentle)/.test(combined)) {
    preferredFeel = "light";
  } else if (/(?:smooth|expo|glide|cinematic)/.test(combined)) {
    preferredFeel = "smooth";
  }
  return {
    motionFeel,
    motionTier,
    motionPrimitives,
    interactionPatterns,
    motionKernelExcerpt,
    preferredFeel,
  };
}

function describeActiveMediaModelProfile(caps: LoomMediaCapabilities | undefined): string {
  if (!caps) return "当前生图模型能力未知：默认按普通不透明摄影大片与同底融边处理。";
  const imgModel = caps.activeImageModelLabel || caps.activeImageModelId || "默认生图模型";
  const transparentNote = caps.hasNativeTransparent
    ? "原生支持透明底（仅在 layered-25d / cutout 前景槽位可设 cutout=true，四周留 ≥15% 净空）"
    : "普通不透明出图（严禁强设 cutout=true 伪造棋盘格，前景悬浮位一律改走 seamless-bleed 同底融边或常规摄影）";
  const refNote = caps.supportsReferenceImages
    ? "支持参考图图生图（paired-state 双态或同源套图可用 refSlot 锁死同一机位与材质一致性）"
    : "不支持参考图编辑（通过严格文字光影锚点统一全组，不设 refSlot）";
  const videoNote = caps.hasVideo
    ? `视频模型 ${caps.activeVideoModelLabel || caps.activeVideoModelId || "已就绪"}（${
        caps.supportsFirstLastFrameVideo
          ? "支持首尾帧图生视频"
          : caps.supportsImageToVideo
            ? "支持首帧图生视频"
            : "文生视频"
      }）`
    : "未启用视频模型";
  return `当前激活生图模型：${imgModel}｜${transparentNote}｜${refNote}｜${videoNote}`;
}

const VISUAL_DIRECTOR_INSTRUCTIONS = [
  "You are a Commercial Photography & Full-Media Art Director reviewing the ENTIRE webpage structure and ALL its media slots.",
  "Your job is ONLY visual & media capture craft (full-page visual breakdown, modality selection between still photography / transparent foreground / angle-locked paired state / keyframe-driven video, and unified art direction) — NEVER write CSS or JS animation code.",
  "Output ONLY one valid JSON object (no markdown commentary):",
  '{"analysis":{"visualArc":string,"lightingAnchor":string,"videoDecision":string},"lightingAnchor":string,"shots":[{"slot":string,"shotRole":"establishing"|"macro"|"scene"|"angle"|"scale"|"atmosphere","aspectRatio":string,"treatment":"seamless-bleed"|"layered-depth"|"cutout"|"framed","cutout":boolean,"safeZone":"left-50"|"right-50"|"center-clear"|"top-40"|"bottom-40"|"edge-frame"|"full-bleed-clean"|"atmosphere-backdrop","refSlot"?:string,"videoUpgrade"?:{"role":"ambient-loop"|"scroll-scrub","prompt":string,"duration"?:number,"endframeSlot"?:string},"prompt":string}]}',
  "Mandatory director workflow:",
  "1. FULL-PAGE MEDIA BREAKDOWN FIRST (`analysis`): Read the complete page section map from opening hero to closing footer. Plan the dramatic visual arc (`visualArc`), lock ONE cohesive light direction/temperature/tactile medium (`lightingAnchor`) aligned with the active DESIGN.md, and explicitly evaluate whether any slot genuinely benefits from upgrading into a keyframe-driven video (`videoDecision`).",
  "2. VIDEO UPGRADE AUTHORITY (ON-DEMAND, NO ARTIFICIAL CAP): Whenever the active capabilities report an available video model (`hasVideo=true` and tier is `full-media`), you HAVE full authority to attach `videoUpgrade` to every visual slot that genuinely demands real motion per the page's visual arc and `DESIGN.md` (e.g. a continuous `scroll-scrub` Hero studio orbit/reveal + an inline `ambient-loop` action/material card + a mini showreel preview — never cap to 1 when the design calls for multiple video stages!). We will first generate each slot's high-craft keyframe photo as an instant zero-black-frame poster, then drive image-to-video (`i2v`/`firstlast`) directly from that exact photo so subject appearance stays 100% consistent. When no video model is enabled or the page is purely editorial/minimal, omit `videoUpgrade` cleanly.",
  "3. STAGGER SHOT ROLES: Across independent shots, stagger `shotRole` so NO two adjacent slots share the same camera angle or framing distance (e.g. establishing hero -> tactile macro -> real-world scene -> detail angle).",
  "4. RESPECT ACTIVE MODEL CAPABILITIES: Only set `cutout: true` when the active image model natively supports transparent foregrounds AND the slot is a `layered-25d` / `cutout` foreground; otherwise use `seamless-bleed` (matching `bgHex`) or `framed`.",
  "5. HONOR STAGES & PAIRED CONSISTENCY: For `paired-state` (e.g. dual finishes, shell vs internal cavity, day vs night), set `refSlot` on state-b pointing to state-a so image-to-image locks the exact camera angle and transforms ONLY the physical state; for `aperture-expand` / `louver-curtain` leave generous edge bleed; for `text-portal` shoot high-contrast tactile texture.",
  "6. CRISP PHOTOGRAPHY PROMPTS: Write every `prompt` in concrete English photography/material terms: subject form & micro-texture, 1 contrasting real-world physical material/prop, lens focal length & depth of field, directional lighting & rim highlight, negative space for text. Strictly NO text, letters, numbers, watermarks, fake UI, or neon purple CGI.",
].join("\n");

async function runVisualDirectorPass(input: {
  readonly base: RunStage3WebpageDirectorsInput;
  readonly spec?: EmbeddedHtmlDesignSpec | undefined;
  readonly rootCss?: string | undefined;
  readonly fullPageMapText?: string | undefined;
  readonly unresolvedSlots: readonly EnrichedImageSlotContext[];
}): Promise<{
  readonly usedDirector: boolean;
  readonly refinedCount: number;
  readonly newlyResolved: Map<string, string>;
  readonly resolvedFilePaths: Map<string, string>;
  readonly plannedVideoUpgrades: readonly MediaDirectorVideoUpgrade[];
  readonly newTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }>;
  readonly timings: NonNullable<Stage3DirectorTimings["visual"]>;
}> {
  const visualStartAt = Date.now();
  const { base, spec, rootCss, fullPageMapText, unresolvedSlots } = input;
  const newlyResolved = new Map<string, string>();
  const resolvedFilePaths = new Map<string, string>();
  const newTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }> = [];
  if (unresolvedSlots.length === 0 || !base.mediaHost) {
    return {
      usedDirector: false,
      refinedCount: 0,
      newlyResolved,
      resolvedFilePaths,
      plannedVideoUpgrades: [],
      newTasks,
      timings: { totalMs: 0, planMs: 0, imagesWallMs: 0, slots: [] },
    };
  }

  // First honor any remaining Tier-1 personal library real assets in 0ms.
  const usedPersonalUrls = new Set<string>(base.resolvedImages.values());
  const personalAssets = base.personalVisualAssets ?? [];
  const toGenerate: EnrichedImageSlotContext[] = [];
  for (const entry of unresolvedSlots) {
    const matched =
      personalAssets.length > 0
        ? matchPersonalAssetForImageSlot(entry.slotSpec, personalAssets, usedPersonalUrls)
        : undefined;
    if (matched) {
      usedPersonalUrls.add(matched.url);
      newlyResolved.set(entry.slotSpec.slot, matched.url);
      base.resolvedImages.set(entry.slotSpec.slot, matched.url);
      await base.onImageSlotReady?.({ slot: entry.slotSpec.slot, url: matched.url });
    } else {
      toGenerate.push(entry);
    }
  }
  if (toGenerate.length === 0) {
    return {
      usedDirector: false,
      refinedCount: 0,
      newlyResolved,
      resolvedFilePaths,
      plannedVideoUpgrades: [],
      newTasks,
      timings: { totalMs: Date.now() - visualStartAt, planMs: 0, imagesWallMs: 0, slots: [] },
    };
  }

  const canUpgradeToVideo =
    Boolean(base.mediaCapabilities?.hasVideo) && base.effectiveMediaTier === "full-media";
  const shouldRunArtDirectorLlm = toGenerate.length >= 1 && spec?.directors.visual !== false;

  let lightingAnchor = base.styleAnchor ?? "";
  let planMs = 0;
  const overridesBySlot = new Map<string, VisualDirectorShotOverride>();

  if (shouldRunArtDirectorLlm) {
    const planStartAt = Date.now();
    const slotManifest = toGenerate.map((item, idx) => ({
      index: idx + 1,
      slot: item.slotSpec.slot,
      aspectRatio: item.slotSpec.aspectRatio,
      bgHex: item.slotSpec.bgHex,
      safeZone: item.slotSpec.safeZone,
      treatment: item.slotSpec.treatment,
      cutout: item.slotSpec.cutout,
      mediaStage: item.mediaStage,
      layerRole: item.layerRole,
      refSlot: item.refSlot,
      placement: item.placement,
      fusion: item.fusion,
      intent: item.intent,
      sectionHeading: item.sectionHeading,
      draftPrompt: item.slotSpec.prompt,
    }));
    const personalNotes = personalAssets
      .filter((a) => !a.styleReferenceOnly)
      .map((a) => `${a.name} (${a.role ?? "asset"})`)
      .join(", ");
    const dsVisualBrief = extractDesignSystemVisualBrief(base.designSystemMarkdown);
    const directorRefImages = (base.referenceImages ?? []).slice(0, 6);

    const directorPrompt = [
      `页面标题：${base.title}`,
      `用户需求：${base.prompt}`,
      describeActiveMediaModelProfile(base.mediaCapabilities),
      canUpgradeToVideo
        ? "视频升级权限：已开启（请按整页叙事与 DESIGN.md 的真实需要，自主决定将哪些关键画面升级为首帧/首尾帧驱动的活图视频 ambient-loop 或滚控搓帧 scroll-scrub——不限 1 处，凡原设计有首屏搓帧、内嵌视频卡、氛围循环屏的均可一并升级；若整页更适合纯摄影则不升级）。"
        : "视频升级权限：当前关闭（请专注静图大片、透明前景与同机位双态统筹，勿输出 videoUpgrade）。",
      dsVisualBrief ? `匹配到的 DESIGN.md 美学基调与介质契约：\n${dsVisualBrief}` : "",
      directorRefImages.length > 0
        ? `已附带 ${directorRefImages.length} 张参考视觉关键帧：请严格对标其布光方向、色温、景深、底色融边质感与画幅留白呼吸（100% 替换为本次用户品牌的原创主体与场景，绝不照搬参考图里的原品牌物件或文字）。`
        : "",
      spec?.tone ? `总调性：${spec.tone}` : "",
      spec?.antiGoals ? `绝对忌讳：${spec.antiGoals}` : "",
      rootCss ? `页面真实 :root 配色：\n${rootCss}` : "",
      fullPageMapText
        ? `整页完整分幕结构地图（请先通盘分析整页节奏再排布每一处画面）：\n${fullPageMapText}`
        : "",
      personalNotes ? `已锁定个人真图（新拍配图光影须与之统一）：${personalNotes}` : "",
      `待统筹图片槽位（共 ${slotManifest.length} 个）：\n${JSON.stringify(slotManifest, null, 2)}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const externalVisualSkill = loadExternalDirectorSkillGuidance("dp-visual-director");
    const visualInstructions = externalVisualSkill
      ? `${VISUAL_DIRECTOR_INSTRUCTIONS}\n\n[External SKILL Authority: dp-visual-director]\n${externalVisualSkill}`
      : VISUAL_DIRECTOR_INSTRUCTIONS;

    const raw = await runDirectorTurn({
      runtime: base.runtime,
      runModel: base.runModel,
      botId: base.botId,
      spaceId: base.spaceId,
      userId: base.userId,
      traceId: base.traceId,
      signal: base.signal,
      roleTag: "visual",
      instructions: visualInstructions,
      prompt: directorPrompt,
      ...(directorRefImages.length > 0 ? { currentTurnImages: directorRefImages } : {}),
    });
    planMs = Date.now() - planStartAt;

    const parsed = raw ? extractJsonObjectFromText(raw) : null;
    if (parsed) {
      const analysisObj =
        parsed.analysis && typeof parsed.analysis === "object"
          ? (parsed.analysis as Record<string, unknown>)
          : undefined;
      if (typeof parsed.lightingAnchor === "string" && parsed.lightingAnchor.trim()) {
        lightingAnchor = parsed.lightingAnchor.trim();
      } else if (
        typeof analysisObj?.lightingAnchor === "string" &&
        analysisObj.lightingAnchor.trim()
      ) {
        lightingAnchor = analysisObj.lightingAnchor.trim();
      }
      const shots = Array.isArray(parsed.shots) ? parsed.shots : [];
      for (const item of shots) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const slot = typeof rec.slot === "string" ? rec.slot.trim() : "";
        const prompt = typeof rec.prompt === "string" ? rec.prompt.trim() : "";
        if (!slot || !prompt) continue;
        const shotRole =
          typeof rec.shotRole === "string" && isLoomImageShotRole(rec.shotRole)
            ? rec.shotRole
            : undefined;
        const treatment =
          typeof rec.treatment === "string" && isLoomImageTreatment(rec.treatment)
            ? rec.treatment
            : undefined;
        const safeZone =
          typeof rec.safeZone === "string" &&
          VALID_SAFE_ZONES.has(rec.safeZone as LoomImageSafeZone)
            ? (rec.safeZone as LoomImageSafeZone)
            : undefined;
        const refSlot =
          typeof rec.refSlot === "string" && rec.refSlot.trim() && rec.refSlot.trim() !== slot
            ? rec.refSlot.trim()
            : undefined;
        let videoUpgrade: VisualDirectorVideoPlan | undefined;
        if (canUpgradeToVideo && rec.videoUpgrade && typeof rec.videoUpgrade === "object") {
          const vu = rec.videoUpgrade as Record<string, unknown>;
          const vPrompt = typeof vu.prompt === "string" ? vu.prompt.trim() : "";
          if (vPrompt) {
            const vRole = vu.role === "scroll-scrub" ? "scroll-scrub" : "ambient-loop";
            const rawDur = typeof vu.duration === "number" ? Math.round(vu.duration) : undefined;
            const duration = rawDur && rawDur >= 3 && rawDur <= 12 ? rawDur : undefined;
            const endframeSlot =
              typeof vu.endframeSlot === "string" && vu.endframeSlot.trim()
                ? vu.endframeSlot.trim()
                : undefined;
            videoUpgrade = {
              role: vRole,
              prompt: vPrompt,
              ...(duration ? { duration } : {}),
              ...(endframeSlot ? { endframeSlot } : {}),
            };
          }
        }
        overridesBySlot.set(slot, {
          slot,
          shotRole,
          aspectRatio:
            typeof rec.aspectRatio === "string"
              ? normalizeImageAspectRatio(rec.aspectRatio)
              : undefined,
          treatment,
          cutout: typeof rec.cutout === "boolean" ? rec.cutout : undefined,
          safeZone,
          refSlot,
          ...(videoUpgrade ? { videoUpgrade } : {}),
          prompt,
        });
      }
    }
  }

  // Launch concurrent image generation with per-slot refSlot dependency chain + Hero lighting anchor.
  if (base.signal?.aborted) {
    return {
      usedDirector: shouldRunArtDirectorLlm && overridesBySlot.size > 0,
      refinedCount: overridesBySlot.size,
      newlyResolved,
      resolvedFilePaths,
      plannedVideoUpgrades: [],
      newTasks,
      timings: { totalMs: Date.now() - visualStartAt, planMs, imagesWallMs: 0, slots: [] },
    };
  }
  const imagesStartAt = Date.now();
  const imageSlotTimings: Array<{
    readonly slot: string;
    readonly ms: number;
    readonly ok: boolean;
    readonly hasRef: boolean;
  }> = [];
  const host = base.mediaHost;
  const baseRefs = [...(base.effectiveMediaImageRefs ?? [])];
  const hasExternalRef = baseRefs.length > 0;
  const supportsRefImages = base.mediaCapabilities?.supportsReferenceImages !== false;
  const slotIndexById = new Map<string, number>(
    toGenerate.map((entry, idx) => [entry.slotSpec.slot, idx]),
  );

  // Per-slot deferred file-path promises so any later slot (e.g. paired-state state-b referencing
  // state-a, or siblings anchoring on Hero) waits cleanly until the anchor settles with zero
  // artificial timeout and zero deadlock (acyclic refSlotIdx < idx + guaranteed finally settle).
  const slotAnchorPromises = new Map<string, Promise<string | null>>();
  const slotAnchorSettlers = new Map<string, (pathOrNull: string | null) => void>();
  for (const entry of toGenerate) {
    const slotId = entry.slotSpec.slot;
    let settled = false;
    let resolveFn: ((pathOrNull: string | null) => void) | undefined;
    const finish = (pathOrNull: string | null) => {
      if (settled) return;
      settled = true;
      resolveFn?.(pathOrNull);
    };
    const promise = new Promise<string | null>((resolve) => {
      resolveFn = resolve;
    });
    slotAnchorPromises.set(slotId, promise);
    slotAnchorSettlers.set(slotId, finish);
  }
  const heroSlotId = toGenerate[0]?.slotSpec.slot;

  const promises = toGenerate.map(async (entry, idx) => {
    const slotStartAt = Date.now();
    const slotSpec = entry.slotSpec;
    const settleSelf = (pathOrNull: string | null) =>
      slotAnchorSettlers.get(slotSpec.slot)?.(pathOrNull);
    if (base.signal?.aborted) {
      settleSelf(null);
      return;
    }
    const override = overridesBySlot.get(slotSpec.slot);
    const effectivePrompt = override?.prompt ?? slotSpec.prompt;
    const effectiveAspect = override?.aspectRatio ?? slotSpec.aspectRatio;
    const effectiveShotRole = override?.shotRole ?? slotSpec.shotRole;
    const rawTreatment = override?.treatment ?? slotSpec.treatment;
    const rawCutout = override?.cutout ?? slotSpec.cutout;
    const nativeTransparent = Boolean(base.mediaCapabilities?.hasNativeTransparent);
    // Respect real model capability: if current model cannot output native transparency, degrade
    // cutout/layered-depth requests cleanly to seamless-bleed rather than risking fake checkerboards.
    const effectiveCutout = nativeTransparent ? Boolean(rawCutout) : false;
    const effectiveTreatment: LoomImageTreatment | undefined =
      !nativeTransparent && (rawTreatment === "cutout" || rawTreatment === "layered-depth")
        ? "seamless-bleed"
        : rawTreatment;
    const effectiveSafeZone = override?.safeZone ?? slotSpec.safeZone;

    // Only allow acyclic backward refSlot dependencies (target index < current index).
    const requestedRefSlot = override?.refSlot ?? entry.refSlot;
    const refSlotIdx = requestedRefSlot ? slotIndexById.get(requestedRefSlot) : undefined;
    const validRefSlot =
      supportsRefImages && requestedRefSlot && refSlotIdx !== undefined && refSlotIdx < idx
        ? requestedRefSlot
        : undefined;

    try {
      await host.mediaReady;
      if (base.signal?.aborted) {
        settleSelf(null);
        return;
      }
      const refs = [...baseRefs];
      if (validRefSlot) {
        const refPath = await slotAnchorPromises.get(validRefSlot);
        if (base.signal?.aborted) {
          settleSelf(null);
          return;
        }
        if (refPath) {
          // Angle-locked paired-state / dependent layer prioritizes the exact sibling image first.
          refs.unshift(refPath);
        }
      } else if (idx > 0 && !hasExternalRef && supportsRefImages && heroSlotId) {
        const anchored = await slotAnchorPromises.get(heroSlotId);
        if (base.signal?.aborted) {
          settleSelf(null);
          return;
        }
        if (anchored) refs.push(anchored);
      }

      const task = await host.mediaService.generate({
        agentId: host.scopedKey,
        surface: "image",
        prompt: buildArtDirectedImagePrompt({
          rawPrompt: effectivePrompt,
          safeZone: effectiveSafeZone,
          role: slotSpec.role,
          ...(effectiveShotRole ? { shotRole: effectiveShotRole } : {}),
          treatment: effectiveTreatment,
          cutout: effectiveCutout,
          nativeTransparent,
          bgHex: slotSpec.bgHex,
          designSystemText: base.designSystemMarkdown,
          styleAnchor: lightingAnchor || base.styleAnchor,
          hasStyleReference: refs.length > 0,
        }),
        aspect: effectiveAspect,
        ...(refs.length > 0 ? { images: refs } : {}),
        ...(host.projectId ? { projectId: host.projectId } : {}),
      });

      const specObj: ArtifactImageSpec = {
        slot: slotSpec.slot,
        prompt: effectivePrompt,
        aspectRatio: effectiveAspect,
        role: slotSpec.role,
        ...(effectiveShotRole ? { shotRole: effectiveShotRole } : {}),
        ...(effectiveTreatment ? { treatment: effectiveTreatment } : {}),
        ...(effectiveCutout ? { cutout: true } : {}),
        ...(slotSpec.bgHex ? { bgHex: slotSpec.bgHex } : {}),
      };
      newTasks.push({ spec: specObj, taskId: task.taskId });
      base.launchedImageTasks.push({ spec: specObj, taskId: task.taskId });

      const done = await host.mediaService.waitForTask(task.taskId, 0);
      base.onActivity?.();
      if (done.status === "done" && done.file?.name) {
        const url = encodeWorkspaceFileUrl(host.agentId, done.file.name);
        newlyResolved.set(slotSpec.slot, url);
        base.resolvedImages.set(slotSpec.slot, url);
        // `mediaService.generate({ images })` resolves workspace-relative paths via
        // `sanitizeWorkspaceRelativePath` -> `canvas.resolveSafeFilePath`; passing an OS
        // absolute path would strip its leading `/` and fail lookup.
        const workspaceRelPath = done.file.name.replace(/^\/+/, "");
        if (workspaceRelPath) {
          resolvedFilePaths.set(slotSpec.slot, workspaceRelPath);
        }
        imageSlotTimings.push({
          slot: slotSpec.slot,
          ms: Date.now() - slotStartAt,
          ok: true,
          hasRef: refs.length > 0,
        });
        settleSelf(workspaceRelPath || null);
        await base.onImageSlotReady?.({ slot: slotSpec.slot, url });
      } else {
        imageSlotTimings.push({
          slot: slotSpec.slot,
          ms: Date.now() - slotStartAt,
          ok: false,
          hasRef: refs.length > 0,
        });
        settleSelf(null);
      }
    } catch {
      imageSlotTimings.push({
        slot: slotSpec.slot,
        ms: Date.now() - slotStartAt,
        ok: false,
        hasRef: false,
      });
      settleSelf(null);
    } finally {
      settleSelf(null);
    }
  });

  await Promise.allSettled(promises);
  const imagesWallMs = Date.now() - imagesStartAt;
  for (const finish of slotAnchorSettlers.values()) {
    finish(null);
  }

  // Collect Media Director's approved keyframe-driven video upgrades whose keyframe photo succeeded.
  const plannedVideoUpgrades: MediaDirectorVideoUpgrade[] = [];
  if (canUpgradeToVideo) {
    for (const entry of toGenerate) {
      const slotId = entry.slotSpec.slot;
      const override = overridesBySlot.get(slotId);
      const vu = override?.videoUpgrade;
      const keyframeRelPath = resolvedFilePaths.get(slotId);
      if (!vu || !keyframeRelPath) continue;
      const endframeRelPath = vu.endframeSlot ? resolvedFilePaths.get(vu.endframeSlot) : undefined;
      plannedVideoUpgrades.push({
        slot: slotId,
        role: vu.role,
        prompt: vu.prompt,
        aspectRatio: override?.aspectRatio ?? entry.slotSpec.aspectRatio,
        ...(vu.duration ? { duration: vu.duration } : {}),
        keyframeRelPath,
        ...(newlyResolved.get(slotId) ? { keyframeUrl: newlyResolved.get(slotId) } : {}),
        ...(vu.endframeSlot ? { endframeSlot: vu.endframeSlot } : {}),
        ...(endframeRelPath ? { endframeRelPath } : {}),
      });
    }
  }

  return {
    usedDirector: shouldRunArtDirectorLlm && overridesBySlot.size > 0,
    refinedCount: overridesBySlot.size,
    newlyResolved,
    resolvedFilePaths,
    plannedVideoUpgrades,
    newTasks,
    timings: {
      totalMs: Date.now() - visualStartAt,
      planMs,
      imagesWallMs,
      slots: imageSlotTimings,
    },
  };
}

// ---------------------------------------------------------------------------
// Director 2: Motion Director (177-Block Library Precision Casting + Full 01-04 Handbooks)
// ---------------------------------------------------------------------------

interface MotionSectionUpgrade {
  readonly sectionId: string;
  readonly html: string;
  readonly css?: string | undefined;
  readonly js?: string | undefined;
}

/**
 * Direct precision mapping from modern webpage media-stage signals (`data-loom-media-stage`)
 * to verified flagship blocks in the 177-block Motion Library.
 */
const MEDIA_STAGE_KING_BLOCKS: Readonly<Record<string, readonly string[]>> = {
  "paired-state": ["mb-spring-before-after-compare", "mb-dual-liquid-xray"],
  "aperture-expand": [
    "mb-portal-clip-expand-scroll",
    "mb-media-between-text-scroll",
    "mb-fullscreen-clip-transition",
  ],
  "layered-25d": [
    "mb-multiplane-parallax-glide",
    "mb-layered-depth-wipe",
    "mb-sticky-depth-sections",
  ],
  "louver-curtain": ["mb-blinds-slice-wipe", "mb-seam-panel-transition"],
  "velocity-gallery": [
    "mb-velocity-horizontal-reel",
    "mb-elastic-grid-scroll",
    "mb-pinned-parallax-horizontal-rail",
  ],
  "text-portal": ["mb-text-mask-zoom-portal", "mb-text-clip-scroll-reveal"],
};

const SCROLL_SCRUB_VIDEO_KERNEL_GUIDE = [
  "### 内置标准核：苹果级滚轮双向视频搓帧（scroll-scrub Canvas Kernel）",
  "- 优先读取 `#loom-video-manifest`（或 `<video data-loom-video-frames>`）中的 WebP 帧序列，在 `<canvas>` 上按滚轮进度 `t ∈ [0, 1]` 双向精确绘制；仅常驻当前索引前后 `±4` 帧 `ImageBitmap`（滑出窗口调用 `.close()` 控内存），并保留原 `<video>` 与首帧 `poster` 秒开兜底。",
  "- 若帧序列尚未就绪但 `<video>` 已加载，则用帧率无关指数阻尼（`1 - Math.exp(-k * dt)`）平滑驱动 `video.currentTime`；移动端或 `prefers-reduced-motion: reduce` 自动降级为静态首帧 + 克制缩放推进，绝不黑屏或卡死滚动。",
].join("\n");

function inferAvailableAssetsForSlice(slice: SignatureMotionSectionSlice): string[] {
  const assets: string[] = [];
  if (slice.hasPairedRefSlot || slice.mediaStage === "paired-state") {
    assets.push("dual-aligned-image", "multi-image", "single-image");
  } else if (slice.imageSlotCount >= 2) {
    assets.push("multi-image", "single-image");
  } else if (slice.imageSlotCount === 1) {
    assets.push("single-image");
  }
  return assets;
}

function inferContentShapeForSlice(slice: SignatureMotionSectionSlice): string | undefined {
  if (slice.mediaStage === "paired-state" || slice.hasPairedRefSlot) return "before-after-pair";
  if (slice.mediaStage === "velocity-gallery") return "logo-or-gallery-strip";
  if (
    slice.mediaStage === "aperture-expand" ||
    slice.mediaStage === "text-portal" ||
    slice.mediaStage === "scroll-scrub"
  ) {
    return "single-hero-media";
  }
  if (slice.imageSlotCount >= 3) return "multi-item-cards";
  if (slice.imageSlotCount === 1) return "single-hero-media";
  return undefined;
}

function selectStage3MotionWebRefs(input: {
  readonly slices: readonly SignatureMotionSectionSlice[];
  readonly selectedTemplatesText: string;
  readonly promptAndTone: string;
}): MotionDirectorRefId[] {
  const refs: MotionDirectorRefId[] = ["01"];
  const hasScrollOrLayerStage = input.slices.some(
    (s) =>
      Boolean(s.mediaStage) ||
      s.imageSlotCount > 0 ||
      s.hasVideoSlot ||
      s.hasCutoutLayer ||
      s.hasPairedRefSlot ||
      s.svgSlotCount > 0,
  );
  if (
    hasScrollOrLayerStage ||
    /scroll|parallax|clip-path|sticky|layer|scrub/i.test(input.selectedTemplatesText)
  ) {
    refs.push("02");
  }
  const opticsSignal = `${input.promptAndTone}\n${input.selectedTemplatesText}`;
  if (
    input.slices.some((s) => s.hasCutoutLayer || s.mediaStage === "paired-state") ||
    /(?:xray|liquid|refract|glass|flashlight|shader|webgl|three\.js|3d|optic|重打光|折射|液态|透视|光学)/i.test(
      opticsSignal,
    )
  ) {
    refs.push("03");
  }
  if (
    input.slices.some((s) => s.hasVideoSlot || s.mediaStage === "scroll-scrub") ||
    /(?:canvas|gsap|lenis|three|webgl|requestanimationframe|imagebitmap)/i.test(
      input.selectedTemplatesText,
    )
  ) {
    refs.push("04");
  }
  return refs;
}

interface PageMediaMotionLayer {
  readonly css?: string | undefined;
  readonly js?: string | undefined;
}

interface PlannedMotionSectionDirective {
  readonly sectionId: string;
  readonly role: "hero-depth" | "media-kinetic" | "signature" | "keep-static";
  readonly brief: string;
  readonly stageHint?: string | undefined;
}

const MOTION_PLANNER_INSTRUCTIONS = [
  "You are the Head Motion Director performing STEP 1 (Full-Page Per-Block Motion Breakdown & Page-Wide Media Kinetics).",
  "Read the COMPLETE full-page section map, `:root` CSS tokens, and `DESIGN.md` `motion_feel`. Analyze EVERY single section from opening hero to closing footer.",
  "Output ONLY one valid JSON object (no markdown commentary):",
  '{"motionVerb":string,"sectionPlan":[{"sectionId":string,"role":"hero-depth"|"media-kinetic"|"signature"|"keep-static","stageHint"?:string,"brief":string}],"pageMediaMotion":{"css":string,"js":string}}',
  "Strict planning & Track-1 rules:",
  "1. UNIFIED PHYSICAL SOUL (`motionVerb`): Define ONE brand-aligned physical verb and damping feel anchored in `DESIGN.md` `motion_feel` + `01-physics-and-rhythm.md` so all parallel block workers feel born from the exact same studio.",
  "2. PER-BLOCK ANALYSIS (`sectionPlan`): Decide the exact role of EVERY section so the page has unmistakable kinetic life AND calm breathing contrast:",
  "   - `hero-depth`: hero section gets subtle continuous scroll depth separation between media and headline.",
  "   - `media-kinetic`: photography/visual plate sections get living window parallax + editorial reveal via `pageMediaMotion` (NEVER leave all photos as dead static JPEGs!).",
  "   - `signature`: high-value visual, interactive, paired-state, aperture, louver, gallery, or engineering-cutaway sections that deserve dedicated parallel per-block craftsmanship from the 177-block Motion Library (write a crisp, specific `brief` and optional `stageHint` for each `signature` block — no arbitrary count cap, judge purely by page rhythm).",
  "   - `keep-static`: pure-text manifestos, dense spec tables, and index footers stay calm and readable.",
  "3. TRACK 1 (`pageMediaMotion`): Write ONE lightweight, single-`rAF`, frame-rate-independent (`1 - Math.exp(-k * dt)`) CSS + JS layer for all `hero-depth` and `media-kinetic` sections (`overflow: hidden` window parallax `scale(1.16–1.22)` gliding `-8% -> +8%` across full viewport transit + crisp entry reveal). NEVER alter alignment axes, NEVER inject HUD readouts (`44%`, `01/03`), pause off-screen via `IntersectionObserver` + `visibilitychange`, include `prefers-reduced-motion: reduce`, zero syntax errors.",
].join("\n");

const MOTION_BLOCK_WORKER_INSTRUCTIONS = [
  "You are a Principal Motion Engineer executing STEP 2: crafting ONE dedicated signature `<section>` upgrade with 100% undivided focus.",
  "You receive THIS section's COMPLETE HTML, the page's unified `motionVerb` & per-block creative `brief` from the Head Motion Director, the COMPLETE `:root` tokens, the precision-matched COMPLETE source from the 177-block Motion Library, and the FULL on-demand `dp-motion-director` handbooks (`SKILL.md` + `01`..`04`).",
  "Output ONLY one valid JSON object (no markdown commentary):",
  '{"sectionId":string,"html":"<section ...>...</section>","css":string,"js":string}',
  "Unbreakable engineering & craft rules:",
  "1. DE-SHELL & TUNE TO BRAND PHYSICS: Extract the proven physics engine from the 177-block template, strip all preview card boxes/demo eyebrows/hardcoded colors, inherit the page's `:root` tokens & real copy, and retune damping/easing to the unified `motionVerb` + `01-physics-and-rhythm.md` frame-rate-independent smoothing (`1 - Math.exp(-k * dt)`).",
  "2. FULL-VIEWPORT PERCEIVED DEPTH: NEVER settle for tiny `18px` nudges or animations that finish at 20% scroll. Make scroll/pointer choreography unmistakably felt across the full viewport transit (pinned `sticky` expansion, spring-damped dual-image wipe, louver curtain, 2.5D layered depth, or interactive SVG part highlight).",
  "3. PRESERVE ORIGINAL COMPOSITION AXIS & ZERO ENGINEER HUD POLLUTION: NEVER alter the section's original alignment axis (centered stays centered; split stays split). NEVER inject unsolicited engineer HUD chrome or percentage readouts (`44%`, `01 / 03`, `SECTION / ...`, `SCROLL PROGRESS`, `FPS`).",
  "4. SLOT INTEGRITY: NEVER drop or rename ANY existing `data-loom-img-slot`, `data-loom-image-slot`, `data-loom-slot`, `data-loom-image-prompt`, `data-loom-video-slot`, `data-loom-video-prompt`, or `<div|figure|section|aside data-loom-svg-slot>` container.",
  "5. Scope all CSS under `#<sectionId>`. NEVER add neon purple glow borders, cheesy floating particle dots, or cheap inline decorative SVGs. NEVER animate from `scale(0)`; keep interactions `<300ms`, interruptible, GPU-only (`transform`/`opacity`/`clip-path`), with `@media (prefers-reduced-motion: reduce)` and off-screen pause via `IntersectionObserver` + `visibilitychange`.",
  "6. Self-contained vanilla JS with zero external imports and zero syntax errors.",
].join("\n");

function match177LibraryTemplateForBlock(input: {
  readonly base: RunStage3WebpageDirectorsInput;
  readonly spec?: EmbeddedHtmlDesignSpec | undefined;
  readonly dsPreferredFeel?: "crisp" | "heavy" | "smooth" | "fluid" | "light" | undefined;
  readonly slice: SignatureMotionSectionSlice;
  readonly stageHint?: string | undefined;
  readonly brief?: string | undefined;
  readonly usedBlockIds: Set<string>;
}): { readonly blockId?: string | undefined; readonly templateBlock?: string | undefined } {
  const { base, spec, dsPreferredFeel, slice, stageHint, brief, usedBlockIds } = input;
  if (!base.inspirationService) return {};

  const stageKey = (slice.mediaStage || stageHint || "").trim().toLowerCase();
  if (stageKey === "scroll-scrub" || (slice.hasVideoSlot && /scroll-scrub/i.test(slice.html))) {
    return {
      templateBlock: `### 目标区块 #${slice.sectionId} 舞台匹配：scroll-scrub\n${SCROLL_SCRUB_VIDEO_KERNEL_GUIDE}`,
    };
  }

  const candidateIds = stageKey ? MEDIA_STAGE_KING_BLOCKS[stageKey] : undefined;
  if (candidateIds && candidateIds.length > 0) {
    for (const blockId of candidateIds) {
      if (usedBlockIds.has(blockId)) continue;
      const detail = base.inspirationService.getMotionItem(blockId, { target: "html" });
      if (!detail) continue;
      usedBlockIds.add(detail.meta.id);
      return {
        blockId: detail.meta.id,
        templateBlock: [
          `### 177 动效库精准命中（对应 #${slice.sectionId} · 舞台 ${stageKey}）：${detail.meta.name} (${detail.meta.id})`,
          `驱动：${detail.meta.drivers.join("/")} | 手感：${detail.meta.feel} | 引擎：${detail.meta.runtime?.engine ?? "vanilla-js"}`,
          `摘要：${detail.meta.summary}`,
          "完整模板参考源码（仅提取物理核并按全站统一手感统调，必须剥壳换上本页真实配色与文案）：",
          detail.templateHtml,
        ].join("\n"),
      };
    }
  }

  const availableAssets = inferAvailableAssetsForSlice(slice);
  const contentShape = inferContentShapeForSlice(slice);
  const cast = base.inspirationService.planMotionCast({
    sections: [
      {
        name: slice.sectionLabel || slice.heading,
        q: `${base.title} ${slice.heading} ${stageKey} ${brief ?? ""} ${spec?.tone ?? ""}`.trim(),
        preferredEnergy: "signature",
        availableAssets,
        ...(contentShape ? { contentShape } : {}),
      },
    ],
    ...(dsPreferredFeel ? { preferredFeel: dsPreferredFeel } : {}),
    maxSignatures: 1,
    maxChoreographed: 0,
    maxMicro: 0,
    diversify: true,
  });

  for (const assignment of cast.assignments) {
    if (assignment.decision !== "assigned" || !assignment.block?.id) continue;
    const detail = base.inspirationService.getMotionItem(assignment.block.id, { target: "html" });
    if (!detail) continue;
    usedBlockIds.add(detail.meta.id);
    return {
      blockId: detail.meta.id,
      templateBlock: [
        `### 177 动效库匹配模板：${detail.meta.name} (${detail.meta.id})`,
        `驱动：${detail.meta.drivers.join("/")} | 手感：${detail.meta.feel} | 引擎：${detail.meta.runtime?.engine ?? "vanilla-js"}`,
        `摘要：${detail.meta.summary}`,
        "完整模板参考源码（仅提取物理核并按全站统一手感统调，必须剥壳换上本页真实配色与文案）：",
        detail.templateHtml,
      ].join("\n"),
    };
  }
  return {};
}

async function runMotionDirectorPass(input: {
  readonly base: RunStage3WebpageDirectorsInput;
  readonly workingHtml: string;
  readonly spec?: EmbeddedHtmlDesignSpec | undefined;
  readonly rootCss?: string | undefined;
  readonly fullPageSections: readonly PageSectionOverview[];
  readonly fullPageMapText?: string | undefined;
  readonly slices: readonly SignatureMotionSectionSlice[];
  readonly svgResultPromise?: Promise<WebpageSvgDirectorPassResult> | undefined;
}): Promise<{
  readonly pageMediaMotion?: PageMediaMotionLayer | undefined;
  readonly upgrades: readonly MotionSectionUpgrade[];
  readonly selectedBlockIds: readonly string[];
  readonly timings: NonNullable<Stage3DirectorTimings["motion"]>;
}> {
  const motionStartAt = Date.now();
  const {
    base,
    workingHtml,
    spec,
    rootCss,
    fullPageSections,
    fullPageMapText,
    slices,
    svgResultPromise,
  } = input;
  const hasAnyMediaSections = fullPageSections.some(
    (s) => s.imageSlotIds.length > 0 || s.videoSlotIds.length > 0 || s.svgSlotIds.length > 0,
  );
  if ((slices.length === 0 && !hasAnyMediaSections) || !base.inspirationService) {
    return {
      upgrades: [],
      selectedBlockIds: [],
      timings: { totalMs: 0, plannerMs: 0, blocksWallMs: 0, blocks: [] },
    };
  }

  const dsMotion = extractDesignSystemMotionBrief(base.designSystemMarkdown);
  const motionRefImages = (base.referenceImages ?? []).slice(0, 4);
  const routeAMotionGuardrail = base.isRouteAFull
    ? "【路线 A 完整设计系统（V7.7）原生保真护栏】本页已内置完整 DESIGN.md 的 `:root` 色阶、字体、GSAP/Lenis/scroll-scrub/layered-25d 原生结构与动效脚本。严禁全局覆盖 `:root` 变量、篡改明暗极性或覆盖已有 GSAP/ScrollTrigger/视频搓帧内核；你的任务是在保留原生骨架与参数的前提下精雕细化动效质感、平滑阻尼与图片窗内视差。"
    : "";

  // STEP 1: Head Motion Director performs full-page per-block breakdown + Track-1 pageMediaMotion.
  const plannerStartAt = Date.now();
  const plannerSkill = loadExternalDirectorSkillGuidance("dp-motion-director", {
    motionWebRefs: ["01", "02"],
  });
  const plannerInstructions = plannerSkill
    ? `${MOTION_PLANNER_INSTRUCTIONS}\n\n[External SKILL Authority: dp-motion-director (SKILL.md + refs 01, 02)]\n${plannerSkill}`
    : MOTION_PLANNER_INSTRUCTIONS;
  const plannerPrompt = [
    `页面标题：${base.title}`,
    `用户需求：${base.prompt}`,
    routeAMotionGuardrail,
    dsMotion.motionFeel || dsMotion.motionTier || dsMotion.motionPrimitives
      ? `匹配到的 DESIGN.md 原生动效基因：feel=${dsMotion.motionFeel ?? "default"} | tier=${dsMotion.motionTier ?? "default"}${dsMotion.motionPrimitives ? ` | primitives=${dsMotion.motionPrimitives}` : ""}${dsMotion.interactionPatterns ? ` | patterns=${dsMotion.interactionPatterns}` : ""}`
      : "",
    dsMotion.motionKernelExcerpt
      ? `DESIGN.md 原生核心动效曲线与光学遮罩参数（严格继承）：\n${dsMotion.motionKernelExcerpt}`
      : "",
    motionRefImages.length > 0
      ? `已附带 ${motionRefImages.length} 张参考视觉关键帧：请对照原站的版面留白密度、图层层次与视觉节奏来规划每幕动效克制度，绝不画蛇添足破坏原生静谧感。`
      : "",
    spec?.tone ? `总调性：${spec.tone}` : "",
    spec?.antiGoals ? `绝对忌讳：${spec.antiGoals}` : "",
    rootCss ? `页面完整 :root 配色与字体：\n${rootCss}` : "",
    fullPageMapText
      ? `整页完整分幕结构地图（请逐块分析每一幕最合适的动效角色，并用 pageMediaMotion 给所有 hero-depth 与 media-kinetic 摄影图框赋予窗内视差与显影）：\n${fullPageMapText}`
      : "",
    slices.length > 0
      ? `页面已标记高潮/媒体舞台的重点区块参考：${slices.map((s) => `#${s.sectionId}(${s.heading}${s.mediaStage ? `, stage=${s.mediaStage}` : ""})`).join("、")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const plannerRaw = await runDirectorTurn({
    runtime: base.runtime,
    runModel: base.runModel,
    botId: base.botId,
    spaceId: base.spaceId,
    userId: base.userId,
    traceId: base.traceId,
    signal: base.signal,
    roleTag: "motion-planner",
    instructions: plannerInstructions,
    prompt: plannerPrompt,
    ...(motionRefImages.length > 0 ? { currentTurnImages: motionRefImages } : {}),
  });
  const plannerMs = Date.now() - plannerStartAt;

  const plannerParsed = plannerRaw ? extractJsonObjectFromText(plannerRaw) : null;
  let pageMediaMotion: PageMediaMotionLayer | undefined;
  if (plannerParsed?.pageMediaMotion && typeof plannerParsed.pageMediaMotion === "object") {
    const pm = plannerParsed.pageMediaMotion as Record<string, unknown>;
    const css = typeof pm.css === "string" ? pm.css.trim() : undefined;
    const js = typeof pm.js === "string" ? pm.js.trim() : undefined;
    if (css || js) {
      pageMediaMotion = { css, js };
    }
  }

  const unifiedMotionVerb =
    (typeof plannerParsed?.motionVerb === "string" && plannerParsed.motionVerb.trim()) ||
    dsMotion.motionFeel ||
    "克制精密阻尼落锁";

  // Build the final list of signature blocks for parallel Step-2 per-block workers.
  const plannedDirectivesById = new Map<string, PlannedMotionSectionDirective>();
  const pageAnalysisObj =
    plannerParsed?.pageAnalysis && typeof plannerParsed.pageAnalysis === "object"
      ? (plannerParsed.pageAnalysis as Record<string, unknown>)
      : undefined;
  const rawPlan = Array.isArray(plannerParsed?.sectionPlan)
    ? plannerParsed.sectionPlan
    : Array.isArray(pageAnalysisObj?.sectionRoles)
      ? pageAnalysisObj.sectionRoles
      : [];
  for (const item of rawPlan) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const sectionId = typeof rec.sectionId === "string" ? rec.sectionId.trim() : "";
    const roleRaw = typeof rec.role === "string" ? rec.role.trim() : "";
    if (!sectionId) continue;
    const role: PlannedMotionSectionDirective["role"] =
      roleRaw === "hero-depth" ||
      roleRaw === "media-kinetic" ||
      roleRaw === "signature" ||
      roleRaw === "keep-static"
        ? roleRaw
        : "keep-static";
    const brief =
      (typeof rec.brief === "string" && rec.brief.trim()) ||
      (typeof rec.reason === "string" && rec.reason.trim()) ||
      "";
    const stageHint =
      typeof rec.stageHint === "string" && rec.stageHint.trim() ? rec.stageHint.trim() : undefined;
    plannedDirectivesById.set(sectionId, {
      sectionId,
      role,
      brief,
      ...(stageHint ? { stageHint } : {}),
    });
  }

  const workerTargets: Array<{
    readonly slice: SignatureMotionSectionSlice;
    readonly directive?: PlannedMotionSectionDirective | undefined;
  }> = [];
  const addedTargetIds = new Set<string>();

  // 1) All sections promoted to `signature` by Step 1's per-block planner.
  for (const directive of plannedDirectivesById.values()) {
    if (directive.role !== "signature") continue;
    if (addedTargetIds.has(directive.sectionId)) continue;
    const slice =
      slices.find((s) => s.sectionId === directive.sectionId) ??
      extractMotionSectionSliceById(workingHtml, directive.sectionId);
    if (!slice) continue;
    addedTargetIds.add(slice.sectionId);
    workerTargets.push({ slice, directive });
  }

  // 2) Any explicit HTML `signature` / `data-loom-media-stage` slices not explicitly downgraded.
  for (const slice of slices) {
    if (addedTargetIds.has(slice.sectionId)) continue;
    const directive = plannedDirectivesById.get(slice.sectionId);
    if (directive && (directive.role === "keep-static" || directive.role === "media-kinetic")) {
      continue;
    }
    addedTargetIds.add(slice.sectionId);
    workerTargets.push({ slice, directive });
  }

  const selectedBlockIds: string[] = [];
  const usedBlockIds = new Set<string>();

  // Pre-cast each block's 177-library template deterministically before launching parallel workers
  // so sibling blocks diversify cleanly and never collide on the same block ID.
  const preparedWorkers = workerTargets.map((target) => {
    const matched = match177LibraryTemplateForBlock({
      base,
      spec,
      dsPreferredFeel: dsMotion.preferredFeel,
      slice: target.slice,
      stageHint: target.directive?.stageHint,
      brief: target.directive?.brief,
      usedBlockIds,
    });
    if (matched.blockId) {
      selectedBlockIds.push(matched.blockId);
    }
    return {
      ...target,
      matchedBlockId: matched.blockId,
      templateBlock: matched.templateBlock,
    };
  });

  // STEP 2: Launch ALL per-block Motion Workers in parallel — each focuses 100% on its 1 block!
  // Blocks that do NOT contain an SVG slot run immediately; ONLY a block containing declared
  // `data-loom-svg-slot` awaits the Precision SVG Director so it binds to REAL `#part-...` IDs.
  const blocksStartAt = Date.now();
  const blockTimings: Array<{
    readonly sectionId: string;
    readonly awaitedSvgMs: number;
    readonly turnMs: number;
    readonly totalMs: number;
    readonly ok: boolean;
    readonly blockId?: string | undefined;
  }> = [];
  const workerSettled = await Promise.allSettled(
    preparedWorkers.map(async (job) => {
      const blockStartAt = Date.now();
      const { slice, directive, templateBlock, matchedBlockId } = job;
      let svgHandoffBlock = "";
      let awaitedSvgMs = 0;
      if (slice.requiredSvgSlotIds.length > 0 && svgResultPromise) {
        const svgWaitStart = Date.now();
        const svgResult = await bestEffort("loom_stage3.motion_await_svg", svgResultPromise);
        awaitedSvgMs = Date.now() - svgWaitStart;
        if (svgResult && svgResult.manifests.size > 0) {
          const matchedManifests = slice.requiredSvgSlotIds
            .map((slotId) => svgResult.manifests.get(slotId))
            .filter((m): m is AuthoredSvgMotionManifest => Boolean(m));
          if (matchedManifests.length > 0) {
            svgHandoffBlock = [
              "<authored-svg-parts-handoff>",
              "精密矢量导演已经为本区块画好了出版级 4 层 `<svg>`，交付合并时会自动无损注入对应 `[data-loom-svg-slot]` 容器内。",
              '请保持你输出的 `html` 中的 `<div|figure|section|aside data-loom-svg-slot="..."></div>` 外壳完整不动（不要在 `html` 中重写或手画 SVG），并在你的 `css` 与 `js` 中直接绑定以下**真实存在的 SVG 零件选择器**（例如滚动 `stroke-dashoffset` 描边画出、零件微呼吸、点击/悬停热区联动高亮）：',
              ...matchedManifests.map((m) => {
                const partsText =
                  m.partIds.length > 0
                    ? m.partIds.map((id) => `#${id}`).join(", ")
                    : "（未声明独立 part ID，请按图层 [data-layer] 与 path 驱动）";
                const layersText =
                  m.layerNames.length > 0
                    ? m.layerNames.map((l) => `[data-layer="${l}"]`).join(", ")
                    : '[data-layer="grid"], [data-layer="geometry"], [data-layer="accents"], [data-layer="annotations"]';
                return `- 槽位 [data-loom-svg-slot="${m.slot}"]${m.viewBox ? ` (viewBox="${m.viewBox}")` : ""}：真实零件=${partsText} | 图层=${layersText} | 描边路径 [data-draw-path="1"] 共 ${m.drawPathCount} 条`;
              }),
              "</authored-svg-parts-handoff>",
            ].join("\n");
          }
        }
      }

      const webRefs = selectStage3MotionWebRefs({
        slices: [slice],
        selectedTemplatesText: templateBlock ?? "",
        promptAndTone: `${base.title} ${base.prompt} ${directive?.brief ?? ""} ${spec?.tone ?? ""} ${dsMotion.motionFeel ?? ""}`,
      });
      const workerSkill = loadExternalDirectorSkillGuidance("dp-motion-director", {
        motionWebRefs: webRefs,
      });
      const workerInstructions = workerSkill
        ? `${MOTION_BLOCK_WORKER_INSTRUCTIONS}\n\n[External SKILL Authority: dp-motion-director (SKILL.md + refs ${webRefs.join(", ")})]\n${workerSkill}`
        : MOTION_BLOCK_WORKER_INSTRUCTIONS;

      const workerPrompt = [
        `页面标题：${base.title}`,
        `全站统一物理动词与阻尼基调：${unifiedMotionVerb}`,
        routeAMotionGuardrail,
        dsMotion.motionFeel || dsMotion.motionTier
          ? `DESIGN.md 原生动效基因：feel=${dsMotion.motionFeel ?? "default"} | tier=${dsMotion.motionTier ?? "default"}`
          : "",
        dsMotion.motionKernelExcerpt
          ? `DESIGN.md 原生核心动效曲线与光学遮罩（严格继承，严禁改写 :root）：\n${dsMotion.motionKernelExcerpt}`
          : "",
        directive?.brief ? `总导演下达的本块专属动效意图：${directive.brief}` : "",
        spec?.tone ? `总调性：${spec.tone}` : "",
        spec?.antiGoals ? `绝对忌讳：${spec.antiGoals}` : "",
        rootCss ? `页面完整 :root 配色与字体：\n${rootCss}` : "",
        [
          `### 你唯一负责的精装区块 id="${slice.sectionId}" (${slice.heading})`,
          `区块真实解剖：图片槽 ${slice.imageSlotCount} 个 | SVG 槽 ${slice.svgSlotCount} 个 | 视频槽 ${slice.requiredVideoSlotIds.length} 个${
            slice.mediaStage ? ` | 媒体舞台暗号：${slice.mediaStage}` : ""
          }${slice.hasPairedRefSlot ? " | 含同机位双态参考图" : ""}${slice.hasCutoutLayer ? " | 含透明前景层" : ""}`,
          slice.requiredImageSlotIds.length > 0
            ? `⚠️ 必须原样保留的图片槽 ID：${slice.requiredImageSlotIds.join(", ")}`
            : "",
          slice.requiredVideoSlotIds.length > 0
            ? `⚠️ 必须原样保留的视频槽 ID：${slice.requiredVideoSlotIds.join(", ")}`
            : "",
          slice.requiredSvgSlotIds.length > 0
            ? `⚠️ 必须原样保留的矢量槽 ID：${slice.requiredSvgSlotIds.join(", ")}`
            : "",
          slice.html,
        ]
          .filter(Boolean)
          .join("\n"),
        svgHandoffBlock,
        templateBlock
          ? `从 177 动效模板库为本块精准匹配的完整物理核（已完整挂载手册 ${webRefs.join(" + ")}）：\n${templateBlock}`
          : `（未命中特定模板，请结合已完整挂载的手册 ${webRefs.join(" + ")} 与全站物理动词为本块编写高辨识度物理互动核）`,
      ]
        .filter(Boolean)
        .join("\n\n");

      const turnStartAt = Date.now();
      const raw = await runDirectorTurn({
        runtime: base.runtime,
        runModel: base.runModel,
        botId: base.botId,
        spaceId: base.spaceId,
        userId: base.userId,
        traceId: base.traceId,
        signal: base.signal,
        roleTag: `motion-block-${slice.sectionId}`,
        instructions: workerInstructions,
        prompt: workerPrompt,
      });
      const turnMs = Date.now() - turnStartAt;

      const parsed = raw ? extractJsonObjectFromText(raw) : null;
      if (!parsed) {
        blockTimings.push({
          sectionId: slice.sectionId,
          awaitedSvgMs,
          turnMs,
          totalMs: Date.now() - blockStartAt,
          ok: false,
          ...(matchedBlockId ? { blockId: matchedBlockId } : {}),
        });
        return null;
      }
      const single =
        Array.isArray(parsed.upgrades) &&
        parsed.upgrades[0] &&
        typeof parsed.upgrades[0] === "object"
          ? (parsed.upgrades[0] as Record<string, unknown>)
          : parsed;
      const sectionId =
        typeof single.sectionId === "string" && single.sectionId.trim()
          ? single.sectionId.trim()
          : slice.sectionId;
      const html = typeof single.html === "string" ? single.html.trim() : "";
      if (!html) {
        blockTimings.push({
          sectionId,
          awaitedSvgMs,
          turnMs,
          totalMs: Date.now() - blockStartAt,
          ok: false,
          ...(matchedBlockId ? { blockId: matchedBlockId } : {}),
        });
        return null;
      }
      blockTimings.push({
        sectionId,
        awaitedSvgMs,
        turnMs,
        totalMs: Date.now() - blockStartAt,
        ok: true,
        ...(matchedBlockId ? { blockId: matchedBlockId } : {}),
      });
      return {
        sectionId,
        html,
        css: typeof single.css === "string" ? single.css.trim() : undefined,
        js: typeof single.js === "string" ? single.js.trim() : undefined,
      } satisfies MotionSectionUpgrade;
    }),
  );
  const blocksWallMs = Date.now() - blocksStartAt;

  const upgrades: MotionSectionUpgrade[] = [];
  for (const res of workerSettled) {
    if (res.status === "fulfilled" && res.value) {
      upgrades.push(res.value);
    }
  }

  return {
    ...(pageMediaMotion ? { pageMediaMotion } : {}),
    upgrades,
    selectedBlockIds,
    timings: {
      totalMs: Date.now() - motionStartAt,
      plannerMs,
      blocksWallMs,
      blocks: blockTimings,
    },
  };
}

// ---------------------------------------------------------------------------
// Director 3: Precision SVG Director (Dataviz Ref Transfer + Polarity-Aware
// 4-Layer Authoring + 0ms Static Quality Gate + Targeted Retry + Motion Handoff)
// ---------------------------------------------------------------------------

interface WebpageSvgDirectorPassResult {
  readonly svgs: Map<string, string>;
  readonly manifests: Map<string, AuthoredSvgMotionManifest>;
  readonly timings: NonNullable<Stage3DirectorTimings["svg"]>;
}

const SVG_DIRECTOR_INSTRUCTIONS = [
  "You are a Technical & Editorial Precision Vector Director authoring ONE standalone, publication-grade inline `<svg>` for a specific webpage slot.",
  'Output ONLY the raw `<svg viewBox="...">...</svg>` markup (no markdown fences, no commentary).',
  "Craft & Handoff rules:",
  "1. Use an explicit numeric `viewBox` matching the requested aspect ratio (e.g. `0 0 960 540` for 16:9, `0 0 800 600` for 4:3, `0 0 720 720` for 1:1) with generous breathing margins.",
  '2. Structure cleanly into 4 semantic layers using exact `data-layer` attributes: `<g data-layer="grid">`, `<g data-layer="geometry">`, `<g data-layer="accents">`, `<g data-layer="annotations">`.',
  '3. MOTION HANDOFF CONTRACT: wrap every meaningful animatable component or subsystem in `<g id="part-..." data-part="...">` (e.g. `id="part-chassis"`, `id="part-duct"`, `id="part-curve"`), and mark primary contour/curve/connector `<path>` or `<line>` elements meant for scroll-draw animation with `data-draw-path="1"`.',
  "4. Include `<defs>` with uniquely prefixed IDs (`svgN-...` for gradients, arrow markers, or hairline patterns); author >= 16 crisp geometric primitives; NEVER draw an outer full-canvas border `<rect>` (transparent background blends directly into its container).",
  "5. Strictly respect the container's LOCAL surface polarity (e.g. dark ink on a light blueprint card even inside a dark page) and inherit the page's `:root` / DESIGN.md tokens with clean hex fallbacks. No AI-slop colored accent bars on box edges, no dirty translucent frosted boxes, no neon glow strokes, and solid backdrop plates behind any text crossing a line.",
].join("\n");

function buildWebpageSvgDatavizQuery(slot: DeclaredWebpageSvgSlot): string {
  const raw = `${slot.sectionHeading ?? ""} ${slot.brief}`.trim();
  const cues: string[] = [];
  if (/频响|声学|波形|折线|趋势|曲线|面积|response|curve|trend|line|area/i.test(raw)) {
    cues.push("折线趋势", "频响曲线");
  } else if (
    /剖面|蓝图|解剖|结构|硬件|声腔|迷宫|cutaway|blueprint|cross-section|hardware/i.test(raw)
  ) {
    cues.push("结构剖面", "硬件蓝图");
  } else if (/等距|三层|分层|架构|系统|栈|isometric|architecture|stack|layered/i.test(raw)) {
    cues.push("分层架构", "系统拓扑");
  } else if (/流程|链路|拓扑|泳道|闭环|飞轮|workflow|topology|pipeline|flywheel/i.test(raw)) {
    cues.push("流程拓扑", "架构图");
  } else if (/时间轴|路线图|演进|里程碑|timeline|roadmap/i.test(raw)) {
    cues.push("时间轴", "路线图");
  } else if (/矩阵|象限|对比|柱状|瀑布|分布|matrix|compare|bar|benchmark/i.test(raw)) {
    cues.push("对比矩阵", "数据图表");
  }
  const cleanBrief = raw
    .replace(/[《》「」【】（）()：:；;，,。！？!?/\\|<>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [...new Set([...cues, cleanBrief].filter(Boolean))].join(" ").trim();
}

async function resolveDatavizReferenceForWebSvgSlot(input: {
  readonly inspirationService?: Stage3InspirationService | undefined;
  readonly slot: DeclaredWebpageSvgSlot;
}): Promise<{
  readonly title: string;
  readonly category?: string | undefined;
  readonly description?: string | undefined;
  readonly image?: AgentInputImage | undefined;
} | null> {
  const svc = input.inspirationService;
  if (!svc) return null;
  const query = buildWebpageSvgDatavizQuery(input.slot);
  if (!query) return null;

  try {
    const toneFilter =
      input.slot.surfacePolarity === "light" || input.slot.surfacePolarity === "dark"
        ? input.slot.surfacePolarity
        : undefined;
    const response =
      typeof svc.searchDatavizInspirationAsync === "function"
        ? await svc.searchDatavizInspirationAsync({
            q: query,
            ...(toneFilter ? { tone: toneFilter } : {}),
            limit: 6,
          })
        : typeof svc.searchDatavizInspiration === "function"
          ? svc.searchDatavizInspiration({
              q: query,
              ...(toneFilter ? { tone: toneFilter } : {}),
              limit: 6,
            })
          : null;

    const top = response?.items?.[0];
    if (!top) return null;

    let image: AgentInputImage | undefined;
    if (typeof svc.getDatavizInspirationImage === "function") {
      const bytes = await bestEffort(
        "loom_stage3.svg_dataviz_ref_bytes",
        loadInspirationItemImageBytes(svc as LoomInspirationService, {
          id: top.id,
          imagePath: top.imagePath,
          thumbnailUrl: top.thumbnailUrl,
          kind: "dataviz",
        }),
      );
      if (bytes && bytes.byteLength > 0) {
        const normalized = await bestEffort(
          "loom_stage3.svg_dataviz_ref_normalize",
          normalizeReferenceImageForModel(bytes, "image/png", 1024),
        );
        if (normalized) {
          const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
          image = {
            name: `dataviz-ref-${input.slot.slot}.${ext}`,
            mimeType: normalized.mimeType,
            data: normalized.data,
          };
        }
      }
    }

    const descEn = (top as { readonly descriptionEn?: string }).descriptionEn;
    return {
      title: top.title,
      ...(top.category ? { category: top.category } : {}),
      ...(descEn || top.description ? { description: descEn ?? top.description } : {}),
      ...(image ? { image } : {}),
    };
  } catch {
    return null;
  }
}

async function runWebpageSvgDirectorPass(input: {
  readonly base: RunStage3WebpageDirectorsInput;
  readonly spec?: EmbeddedHtmlDesignSpec | undefined;
  readonly rootCss?: string | undefined;
  readonly fullPageMapText?: string | undefined;
  readonly slots: readonly DeclaredWebpageSvgSlot[];
}): Promise<WebpageSvgDirectorPassResult> {
  const svgStartAt = Date.now();
  const { base, spec, rootCss, fullPageMapText, slots } = input;
  const svgs = new Map<string, string>();
  const manifests = new Map<string, AuthoredSvgMotionManifest>();
  const slotTimings: Array<{
    readonly slot: string;
    readonly datavizLookupMs: number;
    readonly attempt1Ms: number;
    readonly retryMs: number;
    readonly totalMs: number;
    readonly ok: boolean;
    readonly retried: boolean;
    readonly partCount: number;
    readonly datavizRefTitle?: string | undefined;
  }> = [];
  if (slots.length === 0) return { svgs, manifests, timings: { totalMs: 0, slots: [] } };

  const externalSvgSkill = loadExternalDirectorSkillGuidance("dp-svg-craft");
  const svgInstructions = externalSvgSkill
    ? `${SVG_DIRECTOR_INSTRUCTIONS}\n\n[External SKILL Authority: dp-svg-craft]\n${externalSvgSkill}`
    : SVG_DIRECTOR_INSTRUCTIONS;
  const fullDesignTokens = extractDesignTokensForSvg(base.designSystemMarkdown, rootCss);

  await Promise.allSettled(
    slots.map(async (slot, idx) => {
      const slotStartAt = Date.now();
      const slotIndex = idx + 1;
      const lookupStartAt = Date.now();
      const ref = await resolveDatavizReferenceForWebSvgSlot({
        inspirationService: base.inspirationService,
        slot,
      });
      const datavizLookupMs = Date.now() - lookupStartAt;

      const polarityBlock =
        slot.surfacePolarity === "light"
          ? `【局部浅色底面硬约束（${slot.surfaceColorHint ?? "浅色卡片"}）】本图直接落在浅色/白底容器上！严禁使用白色或极浅灰线条/文字，必须使用高对比深墨线与标注，线上文字垫浅色实底防穿线。`
          : slot.surfacePolarity === "dark"
            ? `【局部暗色底面硬约束（${slot.surfaceColorHint ?? "暗色底面"}）】本图直接落在暗黑底面上！使用实色哑光石墨面与清晰亮灰/主色线条，严禁暗底画暗灰字、严禁脏磨砂框与霓虹紫蓝发光。`
            : "";

      const refBlock = ref
        ? [
            "<dataviz-reference-craft-transfer>",
            `匹配到的图表/图解工艺参考：「${ref.title}」（${ref.category ?? "专业信息图"}）`,
            ref.description ? `参考工艺特征：${ref.description}` : "",
            ref.image
              ? "已附高清参考图：忠实保留参考图的视觉语法（原图若是裸文字/细锚点/无框剖面，绝不强行全包进圆角矩形方框海）、留白比例与线宽层次；100% 切换为下方本页 DESIGN.md 配色与字体，绝不残留参考图原色。"
              : "借鉴其信息层次与构图密度，100% 使用本页 DESIGN.md 配色与字体。",
            "</dataviz-reference-craft-transfer>",
          ]
            .filter(Boolean)
            .join("\n")
        : "";

      const buildPrompt = (retryIssues?: readonly string[]): string =>
        [
          `页面标题：${base.title}`,
          `用户原始需求：${base.prompt}`,
          spec?.tone ? `整页格调：${spec.tone}` : "",
          spec?.antiGoals ? `整页绝对忌讳：${spec.antiGoals}` : "",
          fullPageMapText
            ? `整页分幕节奏参考（先理解本图在整页叙事中的定位）：\n${fullPageMapText}`
            : "",
          slot.sectionHeading
            ? `所属章节：${slot.sectionHeading}${slot.sectionId ? ` (#${slot.sectionId})` : ""}`
            : "",
          `槽位编号：${slot.slot} | 严格画幅比例：${slot.aspectRatio} | <defs> ID 前缀：svg${slotIndex}-`,
          `图示需求：${slot.brief}`,
          polarityBlock,
          slot.sectionHtml
            ? `所在分幕真实 HTML 上下文（据此精准对齐容器比例、四周文案、明暗极性与视觉节奏）：\n${slot.sectionHtml}`
            : "",
          fullDesignTokens
            ? `<design-tokens>\n${fullDesignTokens}\n</design-tokens>`
            : rootCss
              ? `页面真实 :root 色板与字体（必须严格继承）：\n${rootCss}`
              : "",
          refBlock,
          retryIssues && retryIssues.length > 0
            ? [
                "<precision-gate-retry>",
                "上一版未通过精细度静态门禁，请本次一次性补足以下问题并输出完整 `<svg>...</svg>`：",
                ...retryIssues.map((msg, i) => `${i + 1}. ${msg}`),
                "</precision-gate-retry>",
              ].join("\n")
            : "",
        ]
          .filter(Boolean)
          .join("\n\n");

      const attempt1StartAt = Date.now();
      const firstRaw = await runDirectorTurn({
        runtime: base.runtime,
        runModel: base.runModel,
        botId: base.botId,
        spaceId: base.spaceId,
        userId: base.userId,
        traceId: base.traceId,
        signal: base.signal,
        roleTag: `svg-${slotIndex}`,
        instructions: svgInstructions,
        prompt: buildPrompt(),
        ...(ref?.image ? { currentTurnImages: [ref.image] } : {}),
      });
      const attempt1Ms = Date.now() - attempt1StartAt;

      if (!firstRaw) {
        slotTimings.push({
          slot: slot.slot,
          datavizLookupMs,
          attempt1Ms,
          retryMs: 0,
          totalMs: Date.now() - slotStartAt,
          ok: false,
          retried: false,
          partCount: 0,
          ...(ref?.title ? { datavizRefTitle: ref.title } : {}),
        });
        return;
      }
      const firstGate = evaluateStandaloneSvgQuality(firstRaw, slotIndex, slot.sectionHeading, {
        mode: "web",
        minPrimitives: 12,
      });

      let acceptedSvg: string | undefined;
      let retryMs = 0;
      let retried = false;
      if (firstGate.ok && firstGate.svg) {
        acceptedSvg = firstGate.svg;
      } else if (!base.signal?.aborted) {
        // Targeted 1-pass retry feeding exact static gate issues back to the SVG Director
        // so webpage slots never degrade to empty placeholders on a bare/framed first draft.
        retried = true;
        const retryStartAt = Date.now();
        const retryRaw = await runDirectorTurn({
          runtime: base.runtime,
          runModel: base.runModel,
          botId: base.botId,
          spaceId: base.spaceId,
          userId: base.userId,
          traceId: base.traceId,
          signal: base.signal,
          roleTag: `svg-${slotIndex}-retry`,
          instructions: svgInstructions,
          prompt: buildPrompt(firstGate.issues),
          ...(ref?.image ? { currentTurnImages: [ref.image] } : {}),
        });
        retryMs = Date.now() - retryStartAt;
        if (retryRaw) {
          const retryGate = evaluateStandaloneSvgQuality(retryRaw, slotIndex, slot.sectionHeading, {
            mode: "web",
            minPrimitives: 12,
          });
          if (retryGate.ok && retryGate.svg) {
            acceptedSvg = retryGate.svg;
          } else if (retryGate.svg && retryGate.primitiveCount >= 8) {
            acceptedSvg = retryGate.svg;
          }
        }
        if (!acceptedSvg) {
          const relaxedFirst = evaluateStandaloneSvgQuality(
            firstRaw,
            slotIndex,
            slot.sectionHeading,
            { mode: "web", minPrimitives: 6 },
          );
          if (relaxedFirst.ok && relaxedFirst.svg) {
            acceptedSvg = relaxedFirst.svg;
          }
        }
      }

      if (acceptedSvg) {
        svgs.set(slot.slot, acceptedSvg);
        const manifest = extractAuthoredSvgMotionManifest(slot.slot, acceptedSvg);
        manifests.set(slot.slot, manifest);
        slotTimings.push({
          slot: slot.slot,
          datavizLookupMs,
          attempt1Ms,
          retryMs,
          totalMs: Date.now() - slotStartAt,
          ok: true,
          retried,
          partCount: manifest.partIds.length,
          ...(ref?.title ? { datavizRefTitle: ref.title } : {}),
        });
      } else {
        slotTimings.push({
          slot: slot.slot,
          datavizLookupMs,
          attempt1Ms,
          retryMs,
          totalMs: Date.now() - slotStartAt,
          ok: false,
          retried,
          partCount: 0,
          ...(ref?.title ? { datavizRefTitle: ref.title } : {}),
        });
        getLogger().warn("loom_stage3.svg_static_gate_rejected", {
          slot: slot.slot,
          issues: firstGate.issues,
        });
      }
    }),
  );

  return { svgs, manifests, timings: { totalMs: Date.now() - svgStartAt, slots: slotTimings } };
}

// ---------------------------------------------------------------------------
// Unified Parallel Orchestrator + Deterministic Zero-Collision Merge
// ---------------------------------------------------------------------------

/**
 * Runs all eligible Stage 3 specialist directors (Visual, Motion, Precision SVG) in parallel
 * against the real streamed webpage HTML, then merges their outputs deterministically without
 * dropping slots or breaking untouched sections.
 */
export async function runStage3WebpageDirectors(
  input: RunStage3WebpageDirectorsInput,
): Promise<Stage3WebpageDirectorsResult> {
  if (input.signal?.aborted || input.isAppUi || (!input.enableInTests && process.env.VITEST)) {
    return {
      html: input.html,
      visualDirectorUsed: false,
      visualRefinedSlotCount: 0,
      motionUpgradedSections: [],
      motionBlockIds: [],
      svgHydratedSlots: [],
    };
  }

  const spec = parseEmbeddedHtmlDesignSpec(input.html);
  const rootCss = extractRootCssTokensBlock(input.html);

  // Discover ALL real pending work from the single HTML file with ZERO arbitrary count caps.
  const canGenerateImages =
    Boolean(input.mediaHost) &&
    Boolean(input.mediaCapabilities?.hasImage) &&
    input.effectiveMediaTier !== "code-only";
  const allImageSlots = extractEnrichedImageSlotsFromHtml(input.html, Number.POSITIVE_INFINITY);
  const unresolvedImageSlots = canGenerateImages
    ? allImageSlots.filter((entry) => !input.resolvedImages.has(entry.slotSpec.slot))
    : [];

  const motionDirectorAllowed = input.enableMotionDirector === true;
  const motionTargetResolution = motionDirectorAllowed
    ? resolveStage3MotionTargets(input.html, spec, {
        isRouteAFull: input.isRouteAFull,
      })
    : { html: input.html, slices: [] as readonly SignatureMotionSectionSlice[] };
  const workingHtml = motionTargetResolution.html;
  const signatureMotionSlices = motionTargetResolution.slices;
  const fullPageSections = extractFullPageSectionMap(workingHtml);
  const fullPageMapText = formatFullPageSectionMap(fullPageSections);

  const declaredSvgSlots =
    spec?.directors.svg === false ? [] : extractDeclaredSvgSlotsFromHtml(workingHtml);

  const hasAnyMediaForMotion = fullPageSections.some(
    (s) => s.imageSlotIds.length > 0 || s.videoSlotIds.length > 0 || s.svgSlotIds.length > 0,
  );
  const needsVisual = unresolvedImageSlots.length > 0;
  const needsMotion =
    motionDirectorAllowed &&
    spec?.directors.motion !== false &&
    Boolean(input.inspirationService) &&
    (signatureMotionSlices.length > 0 || hasAnyMediaForMotion);
  const needsSvg = declaredSvgSlots.length > 0;

  if (!needsVisual && !needsMotion && !needsSvg) {
    return {
      html: input.html,
      parsedSpec: spec,
      visualDirectorUsed: false,
      visualRefinedSlotCount: 0,
      motionUpgradedSections: [],
      motionBlockIds: [],
      svgHydratedSlots: [],
    };
  }

  const activeLabels: string[] = [];
  if (needsVisual) activeLabels.push("全页媒体导演");
  if (needsMotion) activeLabels.push("全页动效导演");
  if (needsSvg) activeLabels.push("精密矢量导演");
  await input.onStreamPreview?.({
    html: workingHtml,
    statusText: `正在并发精装（${activeLabels.join(" · ")}）…`,
  });

  // Launch all eligible directors simultaneously with full-page context and zero hard timeouts.
  // Motion blocks WITHOUT an SVG slot start immediately in parallel; ONLY a Motion block that
  // owns a declared `data-loom-svg-slot` awaits `svgPromise` so it binds to REAL `#part-...` IDs.
  const stage3StartAt = Date.now();
  const svgPromise: Promise<WebpageSvgDirectorPassResult> = needsSvg
    ? runWebpageSvgDirectorPass({
        base: input,
        spec,
        rootCss,
        fullPageMapText,
        slots: declaredSvgSlots,
      })
    : Promise.resolve({
        svgs: new Map<string, string>(),
        manifests: new Map<string, AuthoredSvgMotionManifest>(),
        timings: { totalMs: 0, slots: [] },
      });

  const [visualSettled, motionSettled, svgSettled] = await Promise.allSettled([
    needsVisual
      ? runVisualDirectorPass({
          base: input,
          spec,
          rootCss,
          fullPageMapText,
          unresolvedSlots: unresolvedImageSlots,
        })
      : Promise.resolve({
          usedDirector: false,
          refinedCount: 0,
          newlyResolved: new Map<string, string>(),
          resolvedFilePaths: new Map<string, string>(),
          plannedVideoUpgrades: [] as readonly MediaDirectorVideoUpgrade[],
          newTasks: [],
          timings: { totalMs: 0, planMs: 0, imagesWallMs: 0, slots: [] },
        }),
    needsMotion
      ? runMotionDirectorPass({
          base: input,
          workingHtml,
          spec,
          rootCss,
          fullPageSections,
          fullPageMapText,
          slices: signatureMotionSlices,
          svgResultPromise: needsSvg ? svgPromise : undefined,
        })
      : Promise.resolve({
          pageMediaMotion: undefined as PageMediaMotionLayer | undefined,
          upgrades: [] as readonly MotionSectionUpgrade[],
          selectedBlockIds: [] as readonly string[],
          timings: { totalMs: 0, plannerMs: 0, blocksWallMs: 0, blocks: [] },
        }),
    svgPromise,
  ]);

  let mergedHtml = workingHtml;
  const motionUpgradedSections: string[] = [];
  let motionBlockIds: readonly string[] = [];
  let pageMediaMotionApplied = false;

  // Merge step 1: Motion Director Track 1 (unified page-wide media kinetics) + Track 2 (climax upgrades).
  if (motionSettled.status === "fulfilled") {
    motionBlockIds = motionSettled.value.selectedBlockIds;
    if (motionSettled.value.pageMediaMotion) {
      const pmResult = injectPageMediaMotionLayerSafely({
        html: mergedHtml,
        css: motionSettled.value.pageMediaMotion.css,
        js: motionSettled.value.pageMediaMotion.js,
      });
      if (pmResult.applied) {
        mergedHtml = pmResult.html;
        pageMediaMotionApplied = true;
      } else {
        getLogger().warn("loom_stage3.page_media_motion_rejected", {
          reason: pmResult.reason,
        });
      }
    }
    for (const upgrade of motionSettled.value.upgrades) {
      const applied = replaceMotionSectionSafely({
        html: mergedHtml,
        sectionId: upgrade.sectionId,
        upgradedSectionHtml: upgrade.html,
        css: upgrade.css,
        js: upgrade.js,
      });
      if (applied.applied) {
        mergedHtml = applied.html;
        motionUpgradedSections.push(upgrade.sectionId);
      } else {
        getLogger().warn("loom_stage3.motion_upgrade_rejected", {
          sectionId: upgrade.sectionId,
          reason: applied.reason,
        });
      }
    }
  }

  // Merge step 2: Precision SVG slot replacements.
  const svgHydratedSlots: string[] = [];
  if (svgSettled.status === "fulfilled" && svgSettled.value.svgs.size > 0) {
    mergedHtml = injectResolvedSvgSlotsIntoHtml(mergedHtml, svgSettled.value.svgs);
    svgHydratedSlots.push(...svgSettled.value.svgs.keys());
  }

  // Merge step 3: Visual Director resolved image URLs + approved keyframe video upgrade intents.
  let visualDirectorUsed = false;
  let visualRefinedSlotCount = 0;
  let resolvedImageFilePaths: ReadonlyMap<string, string> | undefined;
  let plannedVideoUpgrades: readonly MediaDirectorVideoUpgrade[] | undefined;
  if (visualSettled.status === "fulfilled") {
    visualDirectorUsed = visualSettled.value.usedDirector;
    visualRefinedSlotCount = visualSettled.value.refinedCount;
    if (visualSettled.value.resolvedFilePaths.size > 0) {
      resolvedImageFilePaths = visualSettled.value.resolvedFilePaths;
    }
    if (visualSettled.value.plannedVideoUpgrades.length > 0) {
      plannedVideoUpgrades = visualSettled.value.plannedVideoUpgrades;
    }
  }

  if (input.resolvedImages.size > 0) {
    mergedHtml = finalizeDeclaredImageSlotsInHtml(
      mergedHtml,
      input.resolvedImages,
      Number.POSITIVE_INFINITY,
    );
    mergedHtml = injectResolvedImageSlotsIntoHtml(
      mergedHtml,
      input.resolvedImages,
      input.launchedImageTasks.map((t) => t.spec),
    );
  }

  input.onActivity?.();
  if (mergedHtml !== input.html) {
    await input.onStreamPreview?.({
      html: mergedHtml,
      statusText: "精装完成，正在准备交付…",
    });
  }

  const timings: Stage3DirectorTimings = {
    totalMs: Date.now() - stage3StartAt,
    ...(needsVisual && visualSettled.status === "fulfilled"
      ? { visual: visualSettled.value.timings }
      : {}),
    ...(needsMotion && motionSettled.status === "fulfilled"
      ? { motion: motionSettled.value.timings }
      : {}),
    ...(needsSvg && svgSettled.status === "fulfilled" ? { svg: svgSettled.value.timings } : {}),
  };

  return {
    html: mergedHtml,
    parsedSpec: spec,
    visualDirectorUsed,
    visualRefinedSlotCount,
    ...(resolvedImageFilePaths ? { resolvedImageFilePaths } : {}),
    ...(plannedVideoUpgrades ? { plannedVideoUpgrades } : {}),
    ...(pageMediaMotionApplied ? { pageMediaMotionApplied } : {}),
    motionUpgradedSections,
    motionBlockIds,
    svgHydratedSlots,
    timings,
  };
}
