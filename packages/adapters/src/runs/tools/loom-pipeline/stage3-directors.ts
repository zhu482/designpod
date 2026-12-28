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
import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { bestEffort, getLogger } from "@designpod/logging";
import type { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import type {
  LoomImageSafeZone,
  LoomImageShotRole,
  LoomImageTreatment,
  LoomMediaCapabilities,
  LoomMediaCapabilityTier,
} from "@designpod/studio-engine/web-design";
import {
  buildArtDirectedImagePrompt,
  isLoomImageShotRole,
  isLoomImageTreatment,
} from "@designpod/studio-engine/web-design";
import type { ArtifactImageSpec } from "../loom-design/artifact-generation-engine.js";
import {
  encodeWorkspaceFileUrl,
  injectResolvedImageSlotsIntoHtml,
} from "../loom-design/artifact-generation-engine.js";
import { evaluateStandaloneSvgQuality } from "../loom-design/deck-svg-precision.js";
import type { AutoMotionCastService } from "../loom-design/motion-library-ops.js";
import type { PersonalVisualAssetCandidate } from "../loom-design/streaming-image-slots.js";
import {
  finalizeDeclaredImageSlotsInHtml,
  matchPersonalAssetForImageSlot,
  normalizeImageAspectRatio,
} from "../loom-design/streaming-image-slots.js";
import type {
  DeclaredWebpageSvgSlot,
  EmbeddedHtmlDesignSpec,
  EnrichedImageSlotContext,
  SignatureMotionSectionSlice,
} from "./html-design-spec.js";
import {
  extractDeclaredSvgSlotsFromHtml,
  extractEnrichedImageSlotsFromHtml,
  extractRootCssTokensBlock,
  injectResolvedSvgSlotsIntoHtml,
  parseEmbeddedHtmlDesignSpec,
  replaceMotionSectionSafely,
  resolveStage3MotionTargets,
} from "./html-design-spec.js";

const VISUAL_DIRECTOR_TIMEOUT_MS = 40_000;
const MOTION_DIRECTOR_TIMEOUT_MS = 65_000;
const SVG_DIRECTOR_TIMEOUT_MS = 90_000;
const HERO_ANCHOR_WAIT_CAP_MS = 18_000;
const IMAGE_SLOT_WAIT_CAP_MS = 45_000;
const MAX_WEBPAGE_SVG_SLOTS = 2;
const MAX_SIGNATURE_MOTION_SECTIONS = 2;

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
  readonly styleAnchor?: string | undefined;
  readonly effectiveMediaImageRefs?: readonly string[] | undefined;
  readonly personalVisualAssets?: readonly PersonalVisualAssetCandidate[] | undefined;
  readonly resolvedImages: Map<string, string>;
  readonly launchedImageTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }>;
  readonly mediaCapabilities?: LoomMediaCapabilities | undefined;
  readonly effectiveMediaTier?: LoomMediaCapabilityTier | undefined;
  readonly mediaHost?: Stage3MediaHost | undefined;
  readonly inspirationService?: AutoMotionCastService | undefined;
  readonly onActivity?: (() => void) | undefined;
  readonly onStreamPreview?:
    | ((payload: { readonly html: string; readonly statusText: string }) => Promise<void> | void)
    | undefined;
  readonly onImageSlotReady?:
    | ((payload: { readonly slot: string; readonly url: string }) => Promise<void> | void)
    | undefined;
  /** Allows deterministic unit tests to run Stage 3 directors with mock runtimes. */
  readonly enableInTests?: boolean | undefined;
}

export interface Stage3WebpageDirectorsResult {
  readonly html: string;
  readonly parsedSpec?: EmbeddedHtmlDesignSpec | undefined;
  readonly visualDirectorUsed: boolean;
  readonly visualRefinedSlotCount: number;
  readonly motionUpgradedSections: readonly string[];
  readonly motionBlockIds: readonly string[];
  readonly svgHydratedSlots: readonly string[];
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

async function runBoundedDirectorTurn(input: {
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
  readonly timeoutMs: number;
}): Promise<string | null> {
  if (input.signal?.aborted) return null;
  const runId = `loom-stage3-${input.roleTag}-${randomUUID()}`;
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  input.signal?.addEventListener("abort", onParentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);

  const effectiveModel: AgentRunModel =
    input.runModel.thinkingLevel &&
    input.runModel.thinkingLevel !== "off" &&
    input.runModel.thinkingLevel !== "minimal" &&
    input.runModel.thinkingLevel !== "low"
      ? { ...input.runModel, thinkingLevel: "low" }
      : input.runModel;

  try {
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
  } catch (error) {
    getLogger().warn("loom_stage3.director_turn_failed", {
      roleTag: input.roleTag,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onParentAbort);
  }
}

// ---------------------------------------------------------------------------
// Director 1: Visual & Media Director (Cohesive Shoot Planning + Concurrent Hydration)
// ---------------------------------------------------------------------------

interface VisualDirectorShotOverride {
  readonly slot: string;
  readonly shotRole?: LoomImageShotRole | undefined;
  readonly aspectRatio?: string | undefined;
  readonly treatment?: LoomImageTreatment | undefined;
  readonly cutout?: boolean | undefined;
  readonly safeZone?: LoomImageSafeZone | undefined;
  readonly prompt: string;
}

const VISUAL_DIRECTOR_INSTRUCTIONS = [
  "You are a Commercial Photography & Visual Art Director reviewing ALL image slots of a real HTML webpage.",
  "Your job is to orchestrate the entire set of slots into ONE cohesive, editorial-grade photo shoot that integrates seamlessly with the page layout, typography safe-zones, and surface colors — NEVER generic stock or disconnected e-commerce shots.",
  "Output ONLY one valid JSON object (no markdown commentary):",
  '{"lightingAnchor":string,"shots":[{"slot":string,"shotRole":"establishing"|"macro"|"scene"|"angle"|"scale"|"atmosphere","aspectRatio":string,"treatment":"seamless-bleed"|"layered-depth"|"cutout"|"framed","cutout":boolean,"safeZone":"left-50"|"right-50"|"center-clear"|"top-40"|"bottom-40"|"edge-frame"|"full-bleed-clean"|"atmosphere-backdrop","prompt":string}]}',
  "Strict craft rules:",
  "1. Unify ONE lighting direction, color temperature, and tactile medium across ALL shots (`lightingAnchor`).",
  "2. Stagger `shotRole` across shots so NO two slots share the same camera angle or framing distance (e.g. establishing hero -> tactile macro -> real-world scene -> detail angle).",
  "3. Respect each slot's layout placement, fusion mode (`transparent-cutout` / `seamless-bleed` / `framed`), page background hex, and typography safe-zone so headlines never collide with busy highlights.",
  "4. Write every `prompt` in crisp, concrete English photography/material terms: subject form & micro-texture, contrasting real-world physical material/prop, lens focal length & depth of field, directional lighting & rim highlight, negative space for text. Strictly NO text, letters, numbers, watermarks, fake UI, or neon purple CGI.",
].join("\n");

async function runVisualDirectorPass(input: {
  readonly base: RunStage3WebpageDirectorsInput;
  readonly spec?: EmbeddedHtmlDesignSpec | undefined;
  readonly rootCss?: string | undefined;
  readonly unresolvedSlots: readonly EnrichedImageSlotContext[];
}): Promise<{
  readonly usedDirector: boolean;
  readonly refinedCount: number;
  readonly newlyResolved: Map<string, string>;
  readonly newTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }>;
}> {
  const { base, spec, rootCss, unresolvedSlots } = input;
  const newlyResolved = new Map<string, string>();
  const newTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }> = [];
  if (unresolvedSlots.length === 0 || !base.mediaHost) {
    return { usedDirector: false, refinedCount: 0, newlyResolved, newTasks };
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
    return { usedDirector: false, refinedCount: 0, newlyResolved, newTasks };
  }

  const shouldRunArtDirectorLlm = toGenerate.length >= 2 && spec?.directors.visual !== false;

  let lightingAnchor = base.styleAnchor ?? "";
  const overridesBySlot = new Map<string, VisualDirectorShotOverride>();

  if (shouldRunArtDirectorLlm) {
    const slotManifest = toGenerate.map((item, idx) => ({
      index: idx + 1,
      slot: item.slotSpec.slot,
      aspectRatio: item.slotSpec.aspectRatio,
      bgHex: item.slotSpec.bgHex,
      safeZone: item.slotSpec.safeZone,
      treatment: item.slotSpec.treatment,
      cutout: item.slotSpec.cutout,
      placement: item.placement,
      fusion: item.fusion,
      intent: item.intent,
      sectionHeading: item.sectionHeading,
      draftPrompt: item.slotSpec.prompt,
    }));
    const personalNotes = personalAssets
      .filter((a) => !a.styleReferenceOnly)
      .slice(0, 4)
      .map((a) => `${a.name} (${a.role ?? "asset"})`)
      .join(", ");

    const directorPrompt = [
      `页面标题：${base.title}`,
      `用户需求：${base.prompt.slice(0, 400)}`,
      spec?.tone ? `总调性：${spec.tone}` : "",
      spec?.antiGoals ? `绝对忌讳：${spec.antiGoals}` : "",
      rootCss ? `页面真实 :root 配色：\n${rootCss.slice(0, 700)}` : "",
      personalNotes ? `已锁定个人真图（新拍配图光影须与之统一）：${personalNotes}` : "",
      `待统筹图片槽位（共 ${slotManifest.length} 个）：\n${JSON.stringify(slotManifest, null, 2)}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const raw = await runBoundedDirectorTurn({
      runtime: base.runtime,
      runModel: base.runModel,
      botId: base.botId,
      spaceId: base.spaceId,
      userId: base.userId,
      traceId: base.traceId,
      signal: base.signal,
      roleTag: "visual",
      instructions: VISUAL_DIRECTOR_INSTRUCTIONS,
      prompt: directorPrompt,
      timeoutMs: VISUAL_DIRECTOR_TIMEOUT_MS,
    });

    const parsed = raw ? extractJsonObjectFromText(raw) : null;
    if (parsed) {
      if (typeof parsed.lightingAnchor === "string" && parsed.lightingAnchor.trim()) {
        lightingAnchor = parsed.lightingAnchor.trim();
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
          prompt,
        });
      }
    }
  }

  // Launch concurrent image generation with Hero-first lighting anchor when no external style ref exists.
  if (base.signal?.aborted) {
    return {
      usedDirector: shouldRunArtDirectorLlm && overridesBySlot.size > 0,
      refinedCount: overridesBySlot.size,
      newlyResolved,
      newTasks,
    };
  }
  const host = base.mediaHost;
  const baseRefs = [...(base.effectiveMediaImageRefs ?? [])];
  const hasExternalRef = baseRefs.length > 0;
  let resolveHeroAnchor: ((pathOrNull: string | null) => void) | undefined;
  let heroAnchorTimer: ReturnType<typeof setTimeout> | undefined;
  const finishHeroAnchor = (pathOrNull: string | null) => {
    if (heroAnchorTimer !== undefined) {
      clearTimeout(heroAnchorTimer);
      heroAnchorTimer = undefined;
    }
    resolveHeroAnchor?.(pathOrNull);
    resolveHeroAnchor = undefined;
  };
  const heroAnchorPromise: Promise<string | null> | null =
    !hasExternalRef && toGenerate.length >= 2
      ? new Promise<string | null>((resolve) => {
          resolveHeroAnchor = resolve;
          heroAnchorTimer = setTimeout(() => finishHeroAnchor(null), HERO_ANCHOR_WAIT_CAP_MS);
        })
      : null;

  const promises = toGenerate.map(async (entry, idx) => {
    if (base.signal?.aborted) {
      if (idx === 0) finishHeroAnchor(null);
      return;
    }
    const slotSpec = entry.slotSpec;
    const override = overridesBySlot.get(slotSpec.slot);
    const effectivePrompt = override?.prompt ?? slotSpec.prompt;
    const effectiveAspect = override?.aspectRatio ?? slotSpec.aspectRatio;
    const effectiveShotRole = override?.shotRole ?? slotSpec.shotRole;
    const effectiveTreatment = override?.treatment ?? slotSpec.treatment;
    const effectiveCutout = override?.cutout ?? slotSpec.cutout;
    const effectiveSafeZone = override?.safeZone ?? slotSpec.safeZone;

    try {
      await host.mediaReady;
      if (base.signal?.aborted) {
        if (idx === 0) finishHeroAnchor(null);
        return;
      }
      const refs = [...baseRefs];
      if (idx > 0 && heroAnchorPromise) {
        const anchored = await heroAnchorPromise;
        if (base.signal?.aborted) return;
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
          nativeTransparent: Boolean(base.mediaCapabilities?.hasNativeTransparent),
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

      const done = await host.mediaService.waitForTask(task.taskId, IMAGE_SLOT_WAIT_CAP_MS);
      base.onActivity?.();
      if (done.status === "done" && done.file?.name) {
        const url = encodeWorkspaceFileUrl(host.agentId, done.file.name);
        newlyResolved.set(slotSpec.slot, url);
        base.resolvedImages.set(slotSpec.slot, url);
        if (idx === 0) {
          const safePath = host.resolveSafeFilePath
            ? ((await bestEffort(
                "loom-stage3-resolve-hero-ref",
                Promise.resolve(host.resolveSafeFilePath(done.file.name)),
              )) ?? null)
            : null;
          finishHeroAnchor(safePath);
        }
        await base.onImageSlotReady?.({ slot: slotSpec.slot, url });
      } else if (idx === 0) {
        finishHeroAnchor(null);
      }
    } catch {
      if (idx === 0) finishHeroAnchor(null);
    }
  });

  await Promise.allSettled(promises);
  finishHeroAnchor(null);

  return {
    usedDirector: shouldRunArtDirectorLlm && overridesBySlot.size > 0,
    refinedCount: overridesBySlot.size,
    newlyResolved,
    newTasks,
  };
}

// ---------------------------------------------------------------------------
// Director 2: Motion Director (169-Block Library Casting + Single-Section Upgrade)
// ---------------------------------------------------------------------------

interface MotionSectionUpgrade {
  readonly sectionId: string;
  readonly html: string;
  readonly css?: string | undefined;
  readonly js?: string | undefined;
}

const MOTION_DIRECTOR_INSTRUCTIONS = [
  "You are a Principal Design & Motion Engineer upgrading ONLY the designated signature <section> block(s) of a real HTML webpage.",
  "You receive the real section HTML, the page's `:root` CSS tokens, and matched verified templates from the 169-block Motion Library.",
  "Output ONLY one valid JSON object (no markdown commentary):",
  '{"upgrades":[{"sectionId":string,"html":"<section ...>...</section>","css":string,"js":string}]}',
  "Unbreakable engineering & craft rules:",
  "1. DE-SHELL every Motion Library template: keep ONLY its physics, scroll/pointer/click state machine, and tactile choreography — strip its preview card box, demo eyebrows, demo text, and hardcoded colors; inherit the page's real `:root` tokens and real copy.",
  "2. NEVER drop or rename ANY existing `data-loom-img-slot`, `data-loom-image-slot`, `data-loom-slot`, `data-loom-image-prompt`, or `<div|figure|section|aside data-loom-svg-slot>` placeholder container inside the section — preserve every single slot tag and attribute verbatim.",
  "3. Scope all new CSS selectors under `#<sectionId>` so untouched sections are 100% unaffected.",
  "4. Emil Kowalski tactile discipline: NEVER animate from `scale(0)` (start from `0.95` or origin); keep micro-interactions `<300ms`, interruptible, GPU-only (`transform`/`opacity`/`clip-path`), hero/above-the-fold immediately visible, and include `@media (prefers-reduced-motion: reduce)` fallback.",
  "5. Keep JS self-contained vanilla JS (zero external imports), defensive against null nodes, and automatically paused when off-screen.",
].join("\n");

async function runMotionDirectorPass(input: {
  readonly base: RunStage3WebpageDirectorsInput;
  readonly spec?: EmbeddedHtmlDesignSpec | undefined;
  readonly rootCss?: string | undefined;
  readonly slices: readonly SignatureMotionSectionSlice[];
}): Promise<{
  readonly upgrades: readonly MotionSectionUpgrade[];
  readonly selectedBlockIds: readonly string[];
}> {
  const { base, spec, rootCss, slices } = input;
  if (slices.length === 0 || !base.inspirationService) {
    return { upgrades: [], selectedBlockIds: [] };
  }

  // Match real 169-block Motion Library templates against the ACTUAL rendered sections & headings.
  const cast = base.inspirationService.planMotionCast({
    sections: slices.map((s) => ({
      name: s.sectionLabel || s.heading,
      q: `${base.title} ${s.heading} ${spec?.tone ?? ""}`.trim(),
      preferredEnergy: "signature",
    })),
    maxSignatures: slices.length,
    maxChoreographed: 0,
    maxMicro: 0,
    diversify: true,
  });

  const selectedBlockIds: string[] = [];
  const templateBlocks: string[] = [];
  for (const assignment of cast.assignments) {
    if (assignment.decision !== "assigned" || !assignment.block?.id) continue;
    const detail = base.inspirationService.getMotionItem(assignment.block.id, { target: "html" });
    if (!detail) continue;
    selectedBlockIds.push(detail.meta.id);
    templateBlocks.push(
      [
        `### 动效库模板：${detail.meta.name} (${detail.meta.id})`,
        `驱动：${detail.meta.drivers.join("/")} | 手感：${detail.meta.feel}`,
        `摘要：${detail.meta.summary}`,
        "模板参考源码（仅提取物理核，必须剥壳换上本页真实配色与文案）：",
        detail.templateHtml.slice(0, 3200),
      ].join("\n"),
    );
  }

  const sectionInputs = slices.map((s) =>
    [
      `### 目标区块 id="${s.sectionId}" (${s.heading})`,
      s.requiredImageSlotIds.length > 0
        ? `⚠️ 必须原样保留的图片槽 ID：${s.requiredImageSlotIds.join(", ")}`
        : "",
      s.requiredSvgSlotIds.length > 0
        ? `⚠️ 必须原样保留的矢量槽 ID：${s.requiredSvgSlotIds.join(", ")}`
        : "",
      s.html.slice(0, 4200),
    ]
      .filter(Boolean)
      .join("\n"),
  );

  const motionPrompt = [
    `页面标题：${base.title}`,
    spec?.tone ? `总调性：${spec.tone}` : "",
    spec?.antiGoals ? `绝对忌讳：${spec.antiGoals}` : "",
    rootCss ? `页面真实 :root 配色与字体：\n${rootCss}` : "",
    "待单块升级的高潮区块：",
    sectionInputs.join("\n\n"),
    templateBlocks.length > 0
      ? `从 169 动效模板库匹配到的候选核：\n${templateBlocks.join("\n\n")}`
      : "（未命中特定模板，请基于页面格调设计克制、高辨识度的原生滚控/点击物理互动核）",
  ]
    .filter(Boolean)
    .join("\n\n");

  const raw = await runBoundedDirectorTurn({
    runtime: base.runtime,
    runModel: base.runModel,
    botId: base.botId,
    spaceId: base.spaceId,
    userId: base.userId,
    traceId: base.traceId,
    signal: base.signal,
    roleTag: "motion",
    instructions: MOTION_DIRECTOR_INSTRUCTIONS,
    prompt: motionPrompt,
    timeoutMs: MOTION_DIRECTOR_TIMEOUT_MS,
  });

  const parsed = raw ? extractJsonObjectFromText(raw) : null;
  const rawUpgrades = Array.isArray(parsed?.upgrades) ? parsed.upgrades : [];
  const upgrades: MotionSectionUpgrade[] = [];
  for (const entry of rawUpgrades) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const sectionId = typeof rec.sectionId === "string" ? rec.sectionId.trim() : "";
    const html = typeof rec.html === "string" ? rec.html.trim() : "";
    if (!sectionId || !html) continue;
    upgrades.push({
      sectionId,
      html,
      css: typeof rec.css === "string" ? rec.css.trim() : undefined,
      js: typeof rec.js === "string" ? rec.js.trim() : undefined,
    });
  }

  return { upgrades, selectedBlockIds };
}

// ---------------------------------------------------------------------------
// Director 3: Precision SVG Director (4-Layer Authoring + 0ms Static Quality Gate)
// ---------------------------------------------------------------------------

const SVG_DIRECTOR_INSTRUCTIONS = [
  "You are a Technical & Editorial Precision Vector Director authoring ONE standalone, publication-grade inline `<svg>` for a specific webpage slot.",
  'Output ONLY the raw `<svg viewBox="...">...</svg>` markup (no markdown fences, no commentary).',
  "Craft rules:",
  "1. Use an explicit numeric `viewBox` matching the requested aspect ratio (e.g. `0 0 960 540` for 16:9, `0 0 800 600` for 4:3, `0 0 720 720` for 1:1).",
  '2. Structure cleanly into 4 semantic layers (`<g id="layer-grid">`, `<g id="layer-geometry">`, `<g id="layer-accents">`, `<g id="layer-annotations">`) plus meaningful `<g id="part-...">` sub-groups so CSS/JS motion can animate individual parts.',
  "3. Include `<defs>` with subtle linear gradients, arrow markers, or hairline patterns; use >= 16 crisp geometric primitives; NEVER draw an outer full-canvas border `<rect>` (transparent background blends directly into the page).",
  "4. Strictly inherit the page's `:root` CSS variables (with clean hex fallbacks) and match the user's language for crisp, non-overlapping callout labels (`>= 12px`). Never imitate photorealistic photography.",
].join("\n");

async function runWebpageSvgDirectorPass(input: {
  readonly base: RunStage3WebpageDirectorsInput;
  readonly spec?: EmbeddedHtmlDesignSpec | undefined;
  readonly rootCss?: string | undefined;
  readonly slots: readonly DeclaredWebpageSvgSlot[];
}): Promise<Map<string, string>> {
  const { base, spec, rootCss, slots } = input;
  const resolved = new Map<string, string>();
  if (slots.length === 0) return resolved;

  await Promise.allSettled(
    slots.map(async (slot, idx) => {
      const prompt = [
        `页面标题：${base.title}`,
        spec?.tone ? `整页格调：${spec.tone}` : "",
        slot.sectionHeading ? `所属章节：${slot.sectionHeading}` : "",
        `槽位编号：${slot.slot} | 严格画幅比例：${slot.aspectRatio}`,
        `图示需求：${slot.brief}`,
        rootCss ? `页面真实 :root 色板与字体（必须严格继承）：\n${rootCss}` : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      const raw = await runBoundedDirectorTurn({
        runtime: base.runtime,
        runModel: base.runModel,
        botId: base.botId,
        spaceId: base.spaceId,
        userId: base.userId,
        traceId: base.traceId,
        signal: base.signal,
        roleTag: `svg-${idx + 1}`,
        instructions: SVG_DIRECTOR_INSTRUCTIONS,
        prompt,
        timeoutMs: SVG_DIRECTOR_TIMEOUT_MS,
      });

      if (!raw) return;
      const report = evaluateStandaloneSvgQuality(raw, idx + 1, slot.sectionHeading);
      if (report.svg && (report.ok || report.primitiveCount >= 10)) {
        resolved.set(slot.slot, report.svg);
      } else {
        getLogger().warn("loom_stage3.svg_static_gate_rejected", {
          slot: slot.slot,
          issues: report.issues,
        });
      }
    }),
  );

  return resolved;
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

  // Discover real pending work from the single HTML file.
  const canGenerateImages =
    Boolean(input.mediaHost) &&
    Boolean(input.mediaCapabilities?.hasImage) &&
    input.effectiveMediaTier !== "code-only";
  const allImageSlots = extractEnrichedImageSlotsFromHtml(input.html, 6);
  const unresolvedImageSlots = canGenerateImages
    ? allImageSlots.filter((entry) => !input.resolvedImages.has(entry.slotSpec.slot))
    : [];

  const motionTargetResolution = resolveStage3MotionTargets(input.html, spec, {
    maxSections: MAX_SIGNATURE_MOTION_SECTIONS,
    isRouteAFull: input.isRouteAFull,
  });
  const workingHtml = motionTargetResolution.html;
  const signatureMotionSlices = motionTargetResolution.slices;

  const declaredSvgSlots =
    spec?.directors.svg === false
      ? []
      : extractDeclaredSvgSlotsFromHtml(workingHtml, MAX_WEBPAGE_SVG_SLOTS);

  const needsVisual = unresolvedImageSlots.length > 0;
  const needsMotion = signatureMotionSlices.length > 0 && Boolean(input.inspirationService);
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
  if (needsVisual) activeLabels.push("视觉大片");
  if (needsMotion) activeLabels.push("高潮动效");
  if (needsSvg) activeLabels.push("精密矢量");
  await input.onStreamPreview?.({
    html: workingHtml,
    statusText: `正在并发精装（${activeLabels.join(" · ")}）…`,
  });

  // Launch all eligible directors simultaneously — total wall-clock wait is bounded by the slowest one.
  const [visualSettled, motionSettled, svgSettled] = await Promise.allSettled([
    needsVisual
      ? runVisualDirectorPass({
          base: input,
          spec,
          rootCss,
          unresolvedSlots: unresolvedImageSlots,
        })
      : Promise.resolve({
          usedDirector: false,
          refinedCount: 0,
          newlyResolved: new Map<string, string>(),
          newTasks: [],
        }),
    needsMotion
      ? runMotionDirectorPass({
          base: input,
          spec,
          rootCss,
          slices: signatureMotionSlices,
        })
      : Promise.resolve({
          upgrades: [] as readonly MotionSectionUpgrade[],
          selectedBlockIds: [] as readonly string[],
        }),
    needsSvg
      ? runWebpageSvgDirectorPass({
          base: input,
          spec,
          rootCss,
          slots: declaredSvgSlots,
        })
      : Promise.resolve(new Map<string, string>()),
  ]);

  let mergedHtml = workingHtml;
  const motionUpgradedSections: string[] = [];
  let motionBlockIds: readonly string[] = [];

  // Merge step 1: Motion single-section upgrades (verified to preserve every image & SVG slot!).
  if (motionSettled.status === "fulfilled") {
    motionBlockIds = motionSettled.value.selectedBlockIds;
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
  if (svgSettled.status === "fulfilled" && svgSettled.value.size > 0) {
    mergedHtml = injectResolvedSvgSlotsIntoHtml(mergedHtml, svgSettled.value);
    svgHydratedSlots.push(...svgSettled.value.keys());
  }

  // Merge step 3: Visual Director resolved image URLs (plus any already-resolved personal assets).
  let visualDirectorUsed = false;
  let visualRefinedSlotCount = 0;
  if (visualSettled.status === "fulfilled") {
    visualDirectorUsed = visualSettled.value.usedDirector;
    visualRefinedSlotCount = visualSettled.value.refinedCount;
  }

  if (input.resolvedImages.size > 0) {
    mergedHtml = finalizeDeclaredImageSlotsInHtml(mergedHtml, input.resolvedImages, 6);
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

  return {
    html: mergedHtml,
    parsedSpec: spec,
    visualDirectorUsed,
    visualRefinedSlotCount,
    motionUpgradedSections,
    motionBlockIds,
    svgHydratedSlots,
  };
}
