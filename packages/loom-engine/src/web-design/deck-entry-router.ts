/**
 * L1 Unified Presentation (PPT) Entry & Intent Router (Single Source of Truth).
 *
 * Mirrors `l1-entry-router.ts` for fixed 1280×720 slide decks so Chat (`run-tools-loom-artifact.ts`)
 * and Canvas Jobs (`loom-canvas-artifact-jobs.ts`) share identical routing, tone inference,
 * semantic anchor-search query shaping, and process-milestone gating.
 */

import type { ReferenceStrategy } from "../reference-hub.js";
import type { DeckReadingMode } from "./deck-spec.js";
import { inferDeckReadingMode } from "./deck-spec.js";

export type L1PresentationInputCase =
  | "edit-existing"
  | "explicit-spec"
  | "user-reference-image"
  | "open-text";

export interface L1PresentationRouteInput {
  readonly title: string;
  readonly prompt: string;
  readonly designBrief?: string | undefined;
  readonly slides?: number | undefined;
  readonly hasExistingHtml?: boolean | undefined;
  readonly editMode?: string | undefined;
  readonly hasExplicitDesignSystem?: boolean | undefined;
  readonly hasUserLockedUpstreamDesignSpec?: boolean | undefined;
  readonly hasUserReferenceImages?: boolean | undefined;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
  /** Process milestone whitelist inputs */
  readonly requirePlanForPause?: boolean | undefined;
  readonly hasUserModifiedUpstreamProcess?: boolean | undefined;
  readonly hasActiveUpstreamProcessNodes?: boolean | undefined;
  readonly forceFullPipeline?: boolean | undefined;
}

export interface L1PresentationRouteDecision {
  readonly inputCase: L1PresentationInputCase;
  readonly deckMode: DeckReadingMode;
  /** Locked polarity shared by Track A (Outline) and Track B (Anchor Search + Deck DESIGN.md) so parallel tracks never conflict. */
  readonly tone: "light" | "dark";
  readonly toneExplicit: boolean;
  /** Clean semantic query passed to the 1,079-item slides inspiration library (preserves real topic & mood words). */
  readonly visualSearchQuery: string;
  /** Whether Track B should synthesize a bespoke Deck DESIGN.md from real anchor/reference images. */
  readonly shouldSynthesizeDeckDesign: boolean;
  /** Whether Track B should search the public slides inspiration catalog for 2-3 theme-matched style anchors. */
  readonly shouldSearchPublicAnchors: boolean;
  /** Whether upstream canvas process cards (insight / moodboard / design-spec / blueprint) should be emitted. */
  readonly shouldEmitProcessMilestones: boolean;
  readonly processMilestoneReason: string;
  readonly reasons: readonly string[];
}

const DARK_TONE_RE =
  /(?:深色|暗黑|黑底|暗底|夜景|曜石|发布会|路演|keynote|pitch|dark\s*(?:mode|theme)?|obsidian|noir|cyber|芯片|算力|infra|底层架构|系统架构|工程蓝图)/i;

const LIGHT_TONE_RE =
  /(?:浅色|亮色|白底|纸白|暖白|画册|社论|杂志|博物馆|艺术史|设计史|年报|白皮书|咨询|复盘|汇报|述职|课件|培训|咖啡|茶|酒店|建筑|美学|editorial|light\s*(?:mode|theme)?|gallery|report|luxury|minimal)/i;

const EXPLICIT_PROCESS_CARDS_RE =
  /(?:先出(?:方案|大纲|蓝图|情绪板|规范卡|洞察卡)|先铺(?:过程卡|大纲|蓝图|情绪板)|先看(?:大纲|参考图|蓝图)|分步(?:规划|确认)|暂停确认|process\s*cards?|blueprint\s*first|outline\s*first|plan\s*first)/i;

const QUERY_NOISE_RE =
  /(?:请帮我|帮我|做一个|做一份|生成一份|生成一个|制作一份|制作一个|一套|一份|一个|PPT|ppt|幻灯片|演示文稿|slide\s*deck|presentation|slides|直接出示范稿|直接做|高级感|好看一点|帮我整理)/gi;

/** Builds a clean semantic search query from title + prompt + brief without generic "make a PPT" filler. */
export function buildPresentationVisualSearchQuery(input: {
  readonly title: string;
  readonly prompt: string;
  readonly designBrief?: string | undefined;
}): string {
  const raw = `${input.title} ${input.prompt} ${input.designBrief ?? ""}`
    .replace(QUERY_NOISE_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
  return raw.slice(0, 180) || input.title.trim().slice(0, 80);
}

/** Deterministic polarity inference shared by parallel Track A (Outline) and Track B (Anchor Search + Synthesis). */
export function inferPresentationTone(input: {
  readonly title: string;
  readonly prompt: string;
  readonly designBrief?: string | undefined;
}): { readonly tone: "light" | "dark"; readonly explicit: boolean } {
  const combined = `${input.title}\n${input.prompt}\n${input.designBrief ?? ""}`;
  const explicitDark = /(?:深色|暗黑|黑底|暗底|曜石|\bdark\b|\bobsidian\b)/i.test(combined);
  const explicitLight = /(?:浅色|亮色|白底|纸白|暖白|\blight\b)/i.test(combined);
  if (explicitDark && !explicitLight) return { tone: "dark", explicit: true };
  if (explicitLight && !explicitDark) return { tone: "light", explicit: true };

  const wantsDark = DARK_TONE_RE.test(combined);
  const wantsLight = LIGHT_TONE_RE.test(combined);
  const strongDarkTech = /(?:芯片|算力|底层架构|系统架构|工程蓝图|发布会|keynote|infra)/i.test(
    combined,
  );
  if (wantsDark && (!wantsLight || strongDarkTech)) return { tone: "dark", explicit: false };
  return { tone: "light", explicit: false };
}

/**
 * Pure, sub-millisecond L1 router for PPT generation across Chat & Canvas.
 */
export function routeL1PresentationEntry(
  input: L1PresentationRouteInput,
): L1PresentationRouteDecision {
  const reasons: string[] = [];
  const combined = `${input.title}\n${input.prompt}\n${input.designBrief ?? ""}`;
  const deckMode = inferDeckReadingMode(combined);
  const { tone, explicit: toneExplicit } = inferPresentationTone(input);
  const visualSearchQuery = buildPresentationVisualSearchQuery(input);

  const isRevisionOnly = Boolean(
    input.hasExistingHtml &&
      input.editMode !== "rewrite" &&
      !input.forceFullPipeline &&
      !input.hasUserModifiedUpstreamProcess,
  );

  let inputCase: L1PresentationInputCase;
  if (isRevisionOnly) {
    inputCase = "edit-existing";
    reasons.push("existing-deck-revision");
  } else if (input.hasExplicitDesignSystem || input.hasUserLockedUpstreamDesignSpec) {
    inputCase = "explicit-spec";
    reasons.push("explicit-or-locked-design-system");
  } else if (input.hasUserReferenceImages) {
    inputCase = "user-reference-image";
    reasons.push("user-reference-images-locked");
  } else {
    inputCase = "open-text";
    reasons.push("open-text-semantic-anchor-synthesis");
  }

  const shouldSynthesizeDeckDesign =
    inputCase === "open-text" || inputCase === "user-reference-image";
  const shouldSearchPublicAnchors =
    inputCase === "open-text" &&
    input.referenceStrategy !== "library_only" &&
    input.referenceStrategy !== "off";

  let shouldEmitProcessMilestones = false;
  let processMilestoneReason = "skipped-routine-direct-build";
  if (input.requirePlanForPause) {
    shouldEmitProcessMilestones = true;
    processMilestoneReason = "pause-after-plan-enabled";
  } else if (input.hasUserModifiedUpstreamProcess) {
    shouldEmitProcessMilestones = true;
    processMilestoneReason = "user-modified-upstream-cards";
  } else if (input.hasActiveUpstreamProcessNodes) {
    shouldEmitProcessMilestones = true;
    processMilestoneReason = "existing-upstream-process-nodes";
  } else if (EXPLICIT_PROCESS_CARDS_RE.test(input.prompt)) {
    shouldEmitProcessMilestones = true;
    processMilestoneReason = "user-requested-process-cards";
  }

  return {
    inputCase,
    deckMode,
    tone,
    toneExplicit,
    visualSearchQuery,
    shouldSynthesizeDeckDesign,
    shouldSearchPublicAnchors,
    shouldEmitProcessMilestones,
    processMilestoneReason,
    reasons,
  };
}
