import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import { getLogger } from "@designpod/logging";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { ReferenceOrigin, ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import {
  parseReferenceStrategy,
  planLayeredReferenceCounts,
  recallPersonalStyleReferences,
} from "@designpod/studio-engine/reference-hub";
import type {
  LoomMediaCapabilities,
  LoomMediaTierPreference,
} from "@designpod/studio-engine/web-design";
import {
  buildArtDirectedImagePrompt,
  inferDeckReadingMode,
} from "@designpod/studio-engine/web-design";
import { detectImageMimeType } from "../../../media/image-mime-type.js";
import { normalizeReferenceImageForModel } from "../../../media/tool-result-image.js";
import type {
  ArtifactImageSpec,
  StreamingHtmlArtifactMediaHost,
} from "./artifact-generation-engine.js";
import { encodeWorkspaceFileUrl } from "./artifact-generation-engine.js";
import { extractDesignSystemMediaDna } from "./brand-media-director.js";
import type {
  ProcessArtifactRole,
  ProcessMilestonePayload,
  TargetUpstreamProcessState,
} from "./canvas-process-artifacts.js";
import type { GeneratedImageSurfaceReport } from "./image-surface-probe.js";
import { extractVerifiedCutoutPng, inspectGeneratedImageSurface } from "./image-surface-probe.js";
import type { CanonicalDeckAesthetic, SlideOutline, SlideOutlineSlide } from "./slide-outline.js";
import {
  formatDeckBlueprintMarkdown,
  formatSlideOutlineBlock,
  parseDeckBlueprintMarkdown,
  planSlideOutline,
} from "./slide-outline.js";
import { loadInspirationItemImageBytes } from "./visual-tool-results.js";

const DECK_DESIGN_TIMEOUT_MS = 45_000;
const STRUCTURE_BLUEPRINT_TIMEOUT_MS = 45_000;
const MAX_STYLE_ANCHOR_IMAGES = 3;
const MAX_STRUCTURE_REF_IMAGES = 10;
const MAX_EARLY_DECK_IMAGES = 5;

interface AestheticPreset {
  readonly aesthetic: CanonicalDeckAesthetic;
  readonly defaultTone: "light" | "dark";
  readonly lightBg: string;
  readonly darkBg: string;
  readonly surface: string;
  readonly surface2: string;
  readonly darkSurface: string;
  readonly darkSurface2: string;
  readonly ink: string;
  readonly ink2: string;
  readonly line: string;
  readonly outlineLight: string;
  readonly outlineDark: string;
  readonly accent: string;
  readonly onAccent: string;
  readonly displayFont: string;
  readonly bodyFont: string;
  readonly monoFont: string;
  readonly archetype: string;
  readonly radiusCard: string;
  readonly artDirection: string;
  readonly surfaceCraft: string;
}

const AESTHETIC_PRESETS: Readonly<Record<CanonicalDeckAesthetic, AestheticPreset>> = {
  国际瑞士网格: {
    aesthetic: "国际瑞士网格",
    defaultTone: "light",
    lightBg: "#F7F8FA",
    darkBg: "#0D1117",
    surface: "#FFFFFF",
    surface2: "#EEF1F5",
    darkSurface: "#141A24",
    darkSurface2: "#1D2636",
    ink: "#111318",
    ink2: "#525866",
    line: "rgba(17,19,24,0.12)",
    outlineLight: "#D8DDE6",
    outlineDark: "#2A3447",
    accent: "#2563EB",
    onAccent: "#FFFFFF",
    displayFont: "Space Grotesk",
    bodyFont: "Inter",
    monoFont: "JetBrains Mono",
    archetype: "swiss-grid-editorial",
    radiusCard: "4px",
    artDirection:
      "clean architectural studio photography, crisp daylight, neutral light stone backdrop, razor-sharp geometry, zero text or watermarks",
    surfaceCraft: "12 栏精密网格、1px 极细发丝分割线、无冗余装饰框、强字阶反差与克制呼吸留白。",
  },
  当代编辑社论: {
    aesthetic: "当代编辑社论",
    defaultTone: "light",
    lightBg: "#FAF8F4",
    darkBg: "#121110",
    surface: "#FFFFFF",
    surface2: "#F2EFE9",
    darkSurface: "#1B1917",
    darkSurface2: "#262320",
    ink: "#171614",
    ink2: "#635E57",
    line: "rgba(23,22,20,0.13)",
    outlineLight: "#E2DDD4",
    outlineDark: "#332F2B",
    accent: "#C83E2B",
    onAccent: "#FAF8F4",
    displayFont: "Playfair Display",
    bodyFont: "Inter",
    monoFont: "JetBrains Mono",
    archetype: "editorial-magazine",
    radiusCard: "0px",
    artDirection:
      "museum exhibition catalog still-life photography, soft north window daylight, warm limestone plinth, matte editorial texture, zero text or watermarks",
    surfaceCraft:
      "无边框编辑画册语言（严禁圆角白卡片墙）：暖纸白底配深墨黑极强字号对比、大面积 ≥40% 呼吸留白、1px 发丝线分栏与实拍静物图版。",
  },
  科技发布会: {
    aesthetic: "科技发布会",
    defaultTone: "dark",
    lightBg: "#F7F6F2",
    darkBg: "#0A0A0B",
    surface: "#FFFFFF",
    surface2: "#EFECE6",
    darkSurface: "#141416",
    darkSurface2: "#1C1C1F",
    ink: "#141413",
    ink2: "#5C5C60",
    line: "rgba(255,255,255,0.10)",
    outlineLight: "#E2DFD9",
    outlineDark: "#242428",
    accent: "#D4845A",
    onAccent: "#0A0A0B",
    displayFont: "Space Grotesk",
    bodyFont: "Inter",
    monoFont: "JetBrains Mono",
    archetype: "obsidian-keynote",
    radiusCard: "4px",
    artDirection:
      "Apple and Polestar flagship keynote studio photography, pure pitch-black obsidian void, sculpted soft titanium rim lighting, precision matte anodized metal and glass, generous negative space, zero text or watermarks",
    surfaceCraft:
      "大厂旗舰影院级纯黑深空（#0A0A0B 无色偏纯黑，严禁发蓝深底与科技网格底纹），靠 ≥50% 纯净留白、120–180px 巨型字阶反差、大片感主体摄影与暖钛铜克制单点聚焦营造高级感，绝不画卡片彩条或堆叠圆角微仪表盘。",
  },
  先锋品牌视觉: {
    aesthetic: "先锋品牌视觉",
    defaultTone: "light",
    lightBg: "#FAFAF7",
    darkBg: "#101014",
    surface: "#FFFFFF",
    surface2: "#F2F1EC",
    darkSurface: "#18181F",
    darkSurface2: "#24242E",
    ink: "#101014",
    ink2: "#575761",
    line: "rgba(16,16,20,0.14)",
    outlineLight: "#DFDDD6",
    outlineDark: "#2E2E3A",
    accent: "#FF4D2E",
    onAccent: "#FFFFFF",
    displayFont: "Syne",
    bodyFont: "Inter",
    monoFont: "JetBrains Mono",
    archetype: "avant-garde-brand",
    radiusCard: "4px",
    artDirection:
      "bold contemporary brand campaign photography, directional studio light, sculpted geometric props, rich tactile contrast, zero text or watermarks",
    surfaceCraft: "破版展示大字配高张力品牌色锚点与非对称跨栏构图，拒绝平庸 B2B 卡片网格。",
  },
  静奢画册: {
    aesthetic: "静奢画册",
    defaultTone: "light",
    lightBg: "#F7F4EE",
    darkBg: "#161412",
    surface: "#FCFBF8",
    surface2: "#EFEAE0",
    darkSurface: "#1F1C19",
    darkSurface2: "#2B2723",
    ink: "#1E1B18",
    ink2: "#6F675E",
    line: "rgba(30,27,24,0.12)",
    outlineLight: "#E2DBD0",
    outlineDark: "#38322C",
    accent: "#8C6A4A",
    onAccent: "#FCFBF8",
    displayFont: "Cormorant Garamond",
    bodyFont: "Inter",
    monoFont: "JetBrains Mono",
    archetype: "quiet-luxury-gallery",
    radiusCard: "2px",
    artDirection:
      "quiet luxury editorial photography, warm diffused natural light, travertine stone, brushed bronze and linen textures, refined negative space, zero text or watermarks",
    surfaceCraft:
      "无边框暖砂石与象牙白层次叠色，大面积精致留白（≥45%）与极细香槟古铜分割线，严禁厚边框与圆角卡片墙。",
  },
  工程蓝图: {
    aesthetic: "工程蓝图",
    defaultTone: "dark",
    lightBg: "#F6F7F8",
    darkBg: "#0D0F12",
    surface: "#FFFFFF",
    surface2: "#ECEFF2",
    darkSurface: "#15181D",
    darkSurface2: "#1E2229",
    ink: "#121417",
    ink2: "#5A606A",
    line: "rgba(255,255,255,0.12)",
    outlineLight: "#D8DCE2",
    outlineDark: "#282D36",
    accent: "#6B92B9",
    onAccent: "#0D0F12",
    displayFont: "IBM Plex Sans",
    bodyFont: "Inter",
    monoFont: "JetBrains Mono",
    archetype: "dark-technical-blueprint",
    radiusCard: "2px",
    artDirection:
      "precision industrial technical photography, cool studio rim light, matte slate aluminum hardware, schematic clarity, zero text or watermarks",
    surfaceCraft:
      "克制建筑石墨灰阶配低饱和岩灰蓝单点聚焦，大留白与精确对齐建构工程秩序，零荧光霓虹色、零卡片彩条、零背景格子网。",
  },
};

export interface ComplexSlideStructureRef {
  readonly slideNumber: number;
  readonly role: SlideOutlineSlide["role"];
  readonly title: string;
  readonly sourceKind: "dataviz" | "slides";
  readonly item: WebInspirationItem;
}

export interface PresentationPipelineResult {
  readonly deckMode: ReturnType<typeof inferDeckReadingMode>;
  readonly deckAesthetic: CanonicalDeckAesthetic;
  readonly deckTone: "light" | "dark";
  readonly slideOutline?: SlideOutline | undefined;
  readonly slideOutlineBlock?: string | undefined;
  readonly deckDesignSystem?:
    | {
        readonly name: string;
        readonly markdown: string;
        readonly persistedPath?: string | undefined;
      }
    | undefined;
  readonly styleAnchorImages: readonly AgentInputImage[];
  readonly structureRefImages: readonly AgentInputImage[];
  readonly structureBlueprints?: ReadonlyMap<number, string> | undefined;
  readonly structureRefImageBySlide?: ReadonlyMap<number, AgentInputImage> | undefined;
  readonly structureRefMetaBySlide?: ReadonlyMap<number, ComplexSlideStructureRef> | undefined;
  readonly imageSlotBySlide?: ReadonlyMap<number, string> | undefined;
  readonly resolvedImageVisualsBySlide?: ReadonlyMap<number, AgentInputImage> | undefined;
  readonly resolvedImageInspectionsBySlide?:
    | ReadonlyMap<number, GeneratedImageSurfaceReport>
    | undefined;
  readonly referenceTurnImages: readonly AgentInputImage[];
  readonly promptContextBlock?: string | undefined;
  readonly earlyImageSpecs: readonly ArtifactImageSpec[];
  readonly earlyImagePromise: Promise<void>;
  readonly earlyLaunchedTasks: ReadonlyArray<{
    readonly spec: ArtifactImageSpec;
    readonly taskId: string;
  }>;
  readonly styleAnchorCount: number;
  readonly styleAnchorOrigins?: readonly ReferenceOrigin[] | undefined;
  readonly structureRefCount: number;
}

export interface PreparePresentationDeckInput {
  readonly runtime?: AgentRuntime | undefined;
  readonly runModel?: AgentRunModel | undefined;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly title: string;
  readonly prompt: string;
  readonly slides?: number | undefined;
  readonly existingContent?: string | undefined;
  readonly designBrief?: string | undefined;
  readonly explicitDesignSystem?: { readonly name: string; readonly markdown: string } | undefined;
  readonly explicitReferenceImages?: readonly AgentInputImage[] | undefined;
  readonly allowVisionInput?: boolean | undefined;
  readonly inspirationService?: LoomInspirationService | undefined;
  readonly personalAssetStore?: LoomPersonalAssetStore | undefined;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
  readonly workspacePath?: string | undefined;
  readonly outputPath?: string | undefined;
  readonly mediaHost?: StreamingHtmlArtifactMediaHost | undefined;
  readonly mediaCapabilities?: Partial<LoomMediaCapabilities> | undefined;
  readonly effectiveMediaTier?: LoomMediaTierPreference | undefined;
  readonly resolvedImages?: Map<string, string> | undefined;
  readonly onImageSlotReady?: (slot: {
    readonly slot: string;
    readonly url: string;
  }) => void | Promise<void>;
  readonly onProgress?: (statusText: string) => void | Promise<void>;
  /** Live upstream process-artifact inspection result (user edits / locked inputs). */
  readonly upstreamProcessState?: TargetUpstreamProcessState | undefined;
  /** Emits incremental process milestones (insight, moodboard, design-spec, blueprint) onto canvas. */
  readonly onProcessMilestone?:
    | ((milestone: ProcessMilestonePayload) => Promise<{ readonly nodeId?: string } | undefined>)
    | undefined;
  /** When true, skips the existingContent fast-return so upstream user modifications drive full replan/regeneration. */
  readonly forceFullPipeline?: boolean | undefined;
  /** When true, preserves unchanged sibling upstream cards cleanly during causal partial regeneration or checkpoint resume. */
  readonly preserveUnchangedUpstream?: boolean | undefined;
  /** When true, skips launching Stage 3B early image generation (used for plan-only checkpoint stops). */
  readonly skipEarlyImages?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
  /** Keep unit tests fast unless explicitly enabled. */
  readonly enableOutlineInTests?: boolean | undefined;
  /** Enable Stage 2/3A LLM synthesis calls under Vitest when testing the full pipeline. */
  readonly enablePipelineLlmInTests?: boolean | undefined;
}

/** Deterministic topic matcher onto our 6 canonical PPT aesthetics + polarity. */
export function inferDeckAestheticAndTone(input: {
  readonly title: string;
  readonly prompt: string;
  readonly designBrief?: string | undefined;
  readonly outline?: SlideOutline | undefined;
}): { readonly aesthetic: CanonicalDeckAesthetic; readonly tone: "light" | "dark" } {
  const fromOutline = input.outline?.visualDirection;
  const combined = `${input.title}\n${input.prompt}\n${input.designBrief ?? ""}`;

  let aesthetic: CanonicalDeckAesthetic | undefined = fromOutline?.deckAesthetic;
  if (!aesthetic) {
    if (
      /设计史|艺术|博物馆|画册|展览|建筑|文化|历史|社论|杂志|美学|策展|editorial|museum/i.test(
        combined,
      )
    ) {
      aesthetic = "当代编辑社论";
    } else if (/发布会|keynote|新品发布|年度发布|暗黑|曜石|apple|linear/i.test(combined)) {
      aesthetic = "科技发布会";
    } else if (/奢华|高定|珠宝|香氛|酒店|生活方式|美学空间|luxury|boutique/i.test(combined)) {
      aesthetic = "静奢画册";
    } else if (
      /架构|系统设计|技术方案|工程|协议|芯片|基础设施|蓝图|devops|blueprint|architecture/i.test(
        combined,
      )
    ) {
      aesthetic = "工程蓝图";
    } else if (/品牌|营销|campaign|潮牌|创意提案|品牌升级|视觉焕新/i.test(combined)) {
      aesthetic = "先锋品牌视觉";
    } else {
      aesthetic = "国际瑞士网格";
    }
  }

  let tone: "light" | "dark" | undefined = fromOutline?.tone;
  if (!tone) {
    if (/深色|暗黑|黑底|暗底|夜景|曜石|发布会|keynote|\bdark\b|\bobsidian\b/i.test(combined)) {
      tone = "dark";
    } else if (/浅色|白底|纸白|暖白|画册|编辑|明快|\blight\b/i.test(combined)) {
      tone = "light";
    } else {
      tone = AESTHETIC_PRESETS[aesthetic].defaultTone;
    }
  }

  return { aesthetic, tone };
}

/** Classifies whether a slide needs a dedicated structure/chart reference from our libraries. */
export function classifyComplexStructureSlide(slide: SlideOutlineSlide): {
  readonly sourceKind: "dataviz" | "slides";
  readonly category?: string;
  readonly query: string;
} | null {
  if (
    slide.role === "cover" ||
    slide.role === "section" ||
    slide.role === "statement" ||
    slide.role === "closing" ||
    slide.role === "agenda"
  ) {
    return null;
  }
  if (slide.image?.trim() && slide.role !== "metrics" && slide.role !== "trend") {
    return null;
  }
  const hint = `${slide.title} ${slide.coreMessage} ${slide.visualAnchor ?? ""}`;
  if (
    slide.role === "trend" ||
    slide.role === "metrics" ||
    slide.archetype === "chart-focus" ||
    /趋势|增长|折线|柱状|分布|占比|图表|周期|指标|kpi|chart|data/i.test(hint)
  ) {
    return {
      sourceKind: "dataviz",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  // Check timeline/roadmap BEFORE generic process so timeline slides never fall into IT architecture!
  if (
    slide.archetype === "timeline-rail" ||
    /时间轴|路线图|演进|里程碑|阶段|十年|灭六国|统一进程|timeline|roadmap/i.test(hint)
  ) {
    return {
      sourceKind: "slides",
      category: "路线图 / 时间轴",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.role === "process" ||
    slide.archetype === "layered-stack" ||
    slide.archetype === "hub-spoke" ||
    /架构|流程|层级|治理|郡县|系统|链路|工作流|architecture|flow/i.test(hint)
  ) {
    return {
      sourceKind: "slides",
      category: "架构 / 流程拆解",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.role === "comparison" ||
    slide.archetype === "compare-columns" ||
    slide.archetype === "matrix-2x2" ||
    /对比|矩阵|对照|vs|比较|matrix|compare/i.test(hint)
  ) {
    return {
      sourceKind: "slides",
      category: "对比 / 矩阵",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (slide.role === "breakdown" && slide.items.length >= 3) {
    return {
      sourceKind: "slides",
      category: "要点 / Bento 卡片",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  return null;
}

export function classifyDatavizCategory(slide: SlideOutlineSlide): string {
  const hint = `${slide.title} ${slide.coreMessage} ${slide.visualAnchor ?? ""} ${slide.items.map((i) => `${i.label} ${i.detail}`).join(" ")}`;
  if (/桑基|漏斗|转化|流失|sankey|funnel/i.test(hint)) return "桑基 / 漏斗图";
  if (/雷达|极坐标|多维能力|radar|polar/i.test(hint)) return "雷达 / 极坐标";
  if (/环形|饼图|预算结构|营收结构|占比|份额|分配|donut|pie|share/i.test(hint)) {
    return "环形 / 饼图";
  }
  if (/仪表盘|复购|达成|进度|里程碑进度|gauge|progress|roi/i.test(hint)) {
    return "进度条 / 仪表盘";
  }
  if (
    slide.archetype === "matrix-2x2" ||
    /象限|二维坐标|风味坐标|定位矩阵|散点|气泡|scatter|quadrant|positioning/i.test(hint)
  ) {
    return "散点 / 气泡图";
  }
  if (/热力|矩阵对照|风险矩阵|heatmap|matrix/i.test(hint)) return "热力 / 矩阵图";
  if (
    slide.archetype === "layered-stack" ||
    slide.archetype === "hub-spoke" ||
    /架构|拓扑|零拷贝|内存池|分层|系统链路|泳道|流程图|工作流|architecture|topology|flow/i.test(
      hint,
    )
  ) {
    return "架构与流程图";
  }
  if (
    slide.role === "trend" ||
    /折线|趋势|曲线|面积|增长轨迹|七季度|季度变化|line|area|trend/i.test(hint)
  ) {
    return "折线 / 面积图";
  }
  if (
    /哑铃|延迟|吞吐|降本|实测对比|柱状|条形|对比图|benchmark|latency|throughput|bar|dumbbell|vs/i.test(
      hint,
    )
  ) {
    return "柱状 / 条形图";
  }
  if (slide.role === "metrics" || slide.archetype === "kpi-band") {
    return "柱状 / 条形图";
  }
  return "柱状 / 条形图";
}

/**
 * Maps EVERY slide in a deck (including cover, statement, case, breakdown, timeline, architecture,
 * metrics, comparison, and closing) onto the exact matching category of our 1,079-item slides
 * inspiration library or 966-item dataviz library so ZERO slides fall back to generic templates!
 */
export function classifySlideLayoutReference(slide: SlideOutlineSlide): {
  readonly sourceKind: "dataviz" | "slides";
  readonly category?: string;
  readonly query: string;
} {
  const hint = `${slide.title} ${slide.coreMessage} ${slide.visualAnchor ?? ""}`;
  if (slide.role === "cover" || slide.role === "section") {
    return {
      sourceKind: "slides",
      category: "封面 / 章节过渡",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.archetype === "timeline-rail" ||
    /时间轴|路线图|演进|里程碑|阶段推进|十年|灭六国|统一进程|覆亡|崩塌|崩解|前\d{3}|timeline|roadmap/i.test(
      hint,
    )
  ) {
    return {
      sourceKind: "slides",
      category: "路线图 / 时间轴",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.role === "trend" ||
    slide.archetype === "chart-focus" ||
    /折线|柱状|面积|桑基|漏斗|瀑布|雷达|分布|占比|预算结构|营收结构|图表|实测|延迟|吞吐|降本|哑铃|chart|data|benchmark/i.test(
      hint,
    )
  ) {
    return {
      sourceKind: "dataviz",
      category: classifyDatavizCategory(slide),
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    (slide.archetype === "matrix-2x2" || /象限|风味坐标|二维坐标|定位矩阵/i.test(hint)) &&
    !slide.image?.trim()
  ) {
    return {
      sourceKind: "dataviz",
      category: "散点 / 气泡图",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.archetype === "layered-stack" ||
    slide.archetype === "hub-spoke" ||
    (slide.role === "process" && !slide.image?.trim()) ||
    /架构|拓扑|零拷贝|层级|治理|郡县|系统|链路|architecture|topology/i.test(hint)
  ) {
    return {
      sourceKind: "dataviz",
      category: "架构与流程图",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.role === "metrics" ||
    slide.archetype === "kpi-band" ||
    slide.archetype === "big-number"
  ) {
    // Breathing single-number hero pages borrow editorial poster scale from slides;
    // dense/multi-metric KPI & benchmark pages borrow rich chart cards from our 966-item dataviz library!
    if (slide.rhythm === "breathing" || slide.archetype === "big-number") {
      return {
        sourceKind: "slides",
        category: "核心指标 / KPI",
        query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
      };
    }
    return {
      sourceKind: "dataviz",
      category: classifyDatavizCategory(slide),
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.role === "comparison" ||
    slide.archetype === "compare-columns" ||
    slide.archetype === "matrix-2x2" ||
    /对比|对照|矩阵|边界|vs|比较|matrix|compare/i.test(hint)
  ) {
    return {
      sourceKind: "slides",
      category: "对比 / 矩阵",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.role === "closing" ||
    slide.role === "statement" ||
    slide.archetype === "closing-action"
  ) {
    return {
      sourceKind: "slides",
      category: "观点宣言 / 结尾",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.role === "case" ||
    slide.archetype === "quote-case" ||
    slide.archetype === "gallery" ||
    slide.archetype === "poster-bleed" ||
    slide.image?.trim()
  ) {
    return {
      sourceKind: "slides",
      category: "产品 / 案例展示",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  return {
    sourceKind: "slides",
    category: "要点 / Bento 卡片",
    query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
  };
}

function slugifyDeckSpecKey(outputPath: string | undefined, title: string): string {
  const base = outputPath ? path.basename(outputPath, path.extname(outputPath)) : title;
  const clean = base
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return clean || "deck";
}

function deckSpecPathFor(
  workspacePath: string | undefined,
  outputPath: string | undefined,
  title: string,
): string | undefined {
  if (!workspacePath) return undefined;
  return path.join(
    workspacePath,
    ".loom",
    "deck-specs",
    `${slugifyDeckSpecKey(outputPath, title)}.design.md`,
  );
}

function tryReadPersistedDeckDesign(specPath: string | undefined): string | undefined {
  if (!specPath || !existsSync(specPath)) return undefined;
  try {
    const content = readFileSync(specPath, "utf8").trim();
    return content.length >= 80 ? content : undefined;
  } catch {
    return undefined;
  }
}

function tryPersistDeckDesign(specPath: string | undefined, markdown: string): string | undefined {
  if (!specPath || !markdown.trim()) return undefined;
  try {
    mkdirSync(path.dirname(specPath), { recursive: true });
    writeFileSync(specPath, `${markdown.trim()}\n`, "utf8");
    return specPath;
  } catch {
    return undefined;
  }
}

const BANNED_CHEAP_AI_ACCENTS = new Set([
  "#3B82F6",
  "#2563EB",
  "#0EA5E9",
  "#38BDF8",
  "#00D4FF",
  "#06B6D4",
  "#F43F5E",
  "#FF2E63",
  "#6366F1",
  "#8B5CF6",
  "#A855F7",
]);

function sanitizeHexColor(
  raw: string | undefined,
  fallback: string,
  rejectCheapAiAccent = false,
): string {
  const clean = (raw ?? "").trim().toUpperCase();
  if (!/^#[0-9A-F]{6}$/.test(clean)) return fallback.toUpperCase();
  if (rejectCheapAiAccent && BANNED_CHEAP_AI_ACCENTS.has(clean)) {
    return fallback.toUpperCase();
  }
  return clean;
}

/** Deterministic ODB-standard Deck DESIGN.md fallback (100% compatible with parseDesignSystemMarkdown). */
export function buildFallbackDeckDesignMarkdown(input: {
  readonly title: string;
  readonly aesthetic: CanonicalDeckAesthetic;
  readonly tone: "light" | "dark";
  readonly outline?: SlideOutline | undefined;
  readonly anchorItems: readonly WebInspirationItem[];
}): string {
  const preset = AESTHETIC_PRESETS[input.aesthetic];
  const dir = input.outline?.visualDirection;
  const lightBg = sanitizeHexColor(dir?.lightBg, preset.lightBg);
  const darkBg = sanitizeHexColor(dir?.darkBg, preset.darkBg);
  const accent = sanitizeHexColor(dir?.accent, preset.accent, true);
  const isDark = input.tone === "dark";
  const bg = isDark ? darkBg : lightBg;
  const surface = isDark ? preset.darkSurface : preset.surface;
  const surface2 = isDark ? preset.darkSurface2 : preset.surface2;
  const ink = isDark ? "#F5F7FA" : preset.ink;
  const ink2 = isDark ? "#98A2B3" : preset.ink2;
  const line = isDark ? "rgba(255,255,255,0.14)" : preset.line;
  const iconFamily = dir?.iconFamily ?? "lucide";
  const anchorLines = input.anchorItems
    .slice(0, 3)
    .map(
      (it, idx) =>
        `- 锚点 ${idx + 1}（${it.category}）：${it.title}${it.description ? ` — ${it.description.slice(0, 120)}` : ""}`,
    );

  return [
    "---",
    `name: ${JSON.stringify(`${input.aesthetic} · ${input.title}`)}`,
    `description: ${JSON.stringify(`为「${input.title}」锁定的 16:9 演示视觉规范（${input.aesthetic} · ${isDark ? "深色" : "浅色"}基调）`)}`,
    'source: "loom-deck-synthesis"',
    'modality: "presentation"',
    'captureMode: "curated-anchors"',
    'density: "comfortable"',
    `polarity: ${JSON.stringify(input.tone)}`,
    "confidence: 0.92",
    "---",
    "",
    `# Deck DESIGN.md · ${input.title}`,
    "",
    "## Overview",
    "",
    `整套演示锁定单一视觉流派 **${input.aesthetic}**（主基调：${isDark ? "深色" : "浅色"}，封面与呼吸页可做深浅极性翻转），以 1280×720 固定舞台呈现出版级版式节奏与高对比信息层级。${preset.surfaceCraft}`,
    "",
    "## Colors",
    "",
    `主底色占比 60–75%、主墨字色占 20–30%、单一强调色 \`${accent}\` 严格控制在 5–10% 用于核心数字与视觉焦点。`,
    "",
    "```yaml",
    "colors:",
    `  accent: "${accent}"`,
    "  light:",
    `    primary: "${accent}"`,
    `    on-primary: "${preset.onAccent}"`,
    `    secondary: "${preset.ink2}"`,
    `    on-secondary: "#FFFFFF"`,
    `    background: "${lightBg}"`,
    `    on-background: "${preset.ink}"`,
    `    surface: "${preset.surface}"`,
    `    surface-container: "${preset.surface2}"`,
    `    on-surface: "${preset.ink}"`,
    `    on-surface-variant: "${preset.ink2}"`,
    `    outline-variant: "${preset.outlineLight}"`,
    "  dark:",
    `    primary: "${accent}"`,
    `    on-primary: "${preset.onAccent}"`,
    `    secondary: "#98A2B3"`,
    `    on-secondary: "#0B0D12"`,
    `    background: "${darkBg}"`,
    `    on-background: "#F5F7FA"`,
    `    surface: "${preset.darkSurface}"`,
    `    surface-container: "${preset.darkSurface2}"`,
    `    on-surface: "#F5F7FA"`,
    `    on-surface-variant: "#98A2B3"`,
    `    outline-variant: "${preset.outlineDark}"`,
    "```",
    "",
    "```css",
    ":root {",
    `  --bg: ${bg};`,
    `  --bg-flip: ${isDark ? lightBg : darkBg};`,
    `  --surface: ${surface};`,
    `  --surface-2: ${surface2};`,
    `  --ink: ${ink};`,
    `  --ink-2: ${ink2};`,
    `  --line: ${line};`,
    `  --accent: ${accent};`,
    `  --on-accent: ${preset.onAccent};`,
    "}",
    "```",
    "",
    "## Typography",
    "",
    `全套仅锁死 2 组字体（展示标题 \`${preset.displayFont}\` + 正文 \`${preset.bodyFont}\`）与 1 组等宽数字字体（\`${preset.monoFont}\`），并在 1280×720 舞台上严格收口为 5 档字号。`,
    "",
    "```yaml",
    "typography:",
    "  display-xl:",
    `    fontFamily: "${preset.displayFont}"`,
    `    substitute: "${preset.displayFont}"`,
    '    fallback: "PingFang SC, Microsoft YaHei, sans-serif"',
    "    fontSize: 68px",
    "    fontWeight: 500",
    "    lineHeight: 78px",
    "    letterSpacing: -0.025em",
    "  headline-lg:",
    `    fontFamily: "${preset.displayFont}"`,
    `    substitute: "${preset.displayFont}"`,
    '    fallback: "PingFang SC, Microsoft YaHei, sans-serif"',
    "    fontSize: 44px",
    "    fontWeight: 500",
    "    lineHeight: 54px",
    "    letterSpacing: -0.02em",
    "  title-md:",
    `    fontFamily: "${preset.bodyFont}"`,
    `    substitute: "${preset.bodyFont}"`,
    '    fallback: "PingFang SC, Microsoft YaHei, sans-serif"',
    "    fontSize: 22px",
    "    fontWeight: 600",
    "    lineHeight: 30px",
    "    letterSpacing: -0.01em",
    "  body-md:",
    `    fontFamily: "${preset.bodyFont}"`,
    `    substitute: "${preset.bodyFont}"`,
    '    fallback: "PingFang SC, Microsoft YaHei, sans-serif"',
    "    fontSize: 18px",
    "    fontWeight: 400",
    "    lineHeight: 28px",
    "    letterSpacing: 0px",
    "  mono-sm:",
    `    fontFamily: "${preset.monoFont}"`,
    `    substitute: "${preset.monoFont}"`,
    '    fallback: "ui-monospace, SFMono-Regular, Menlo, monospace"',
    "    fontSize: 14px",
    "    fontWeight: 500",
    "    lineHeight: 20px",
    "    letterSpacing: 0.04em",
    "```",
    "",
    "## Layout & Spacing",
    "",
    "- 舞台固定 **1280×720（16:9）**，12 栏网格，左右安全边距 `64px`、上下安全边距 `56px`，底栏页脚统一 `28px` 高。",
    "- 每页保持 ≥40% 呼吸留白，相邻页变化标题位置与构图骨架（左锚定、非对称分栏、底锚定、呼吸大字），严禁每页千篇一律居中或同质卡片墙。",
    "",
    "```yaml",
    "spacing:",
    "  stage-margin-x: 64px",
    "  stage-margin-y: 56px",
    "  grid-gutter: 24px",
    "  block-gap: 32px",
    "  footer-height: 28px",
    "```",
    "",
    "## Materials & Surface Craft",
    "",
    preset.surfaceCraft,
    "",
    "```yaml",
    "materials:",
    `  archetype: "${preset.archetype}"`,
    `  ground-texture: "${isDark ? "matte-obsidian-fine-grain" : "matte-paper-surface"}"`,
    `  edge-specular: "1px hairline rule (${line})"`,
    '  shadow-craft: "flat-tonal-planes-no-drop-shadow-clutter"',
    `  asset-icon-finish: "${iconFamily} 1.75px monochrome stroke icons"`,
    "```",
    "",
    "## Shapes",
    "",
    "克制几何轮廓，优先用留白与 1px 发丝分割线建构层级，而非大面积圆角白卡片。",
    "",
    "```yaml",
    "rounded:",
    `  sm: "${preset.radiusCard}"`,
    `  md: "${preset.radiusCard}"`,
    '  lg: "8px"',
    '  full: "9999px"',
    "```",
    "",
    "## Imagery & Iconography",
    "",
    `- **配图统一美术指导（Art Direction）**：全部 AI 配图严格共用同一套视觉世界观——${preset.artDirection}。`,
    "- 所有配图画内零文字、零水印、零 UI 截图边框，与页面背景色自然衔接。",
    `- **图标规范**：整套统一使用 \`${iconFamily}\` 线框图标（\`<i data-loom-icon="${iconFamily}:..." data-size="20" data-stroke="1.75"></i>\`），严禁 Emoji。`,
    "- **跨库图表收色硬规则**：外部图表/结构参考仅借几何骨架与标注布局，颜色 100% 收回本规范 `:root` 色板。",
    "",
    "## Do's & Don'ts",
    "",
    "### Do",
    "- 严格使用本规范锁定的色板、5 档字阶与 1280×720 边距，用大留白和字号反差建立阅读顺序。",
    "- 数据页、流程页、对比页使用按比例绘制的内联 `<svg>` 图表/架构图，并 100% 收色到 `:root`。",
    "- 封面与 2–3 个关键叙事页配同世界观的高质感实拍/静物图版，杜绝干瘪纯文字稿。",
    "",
    "### Don't",
    "- 严禁堆叠同质圆角白卡片墙、严禁在页面中硬编未提供的外链占位图（如 unsplash / placehold）。",
    "- 严禁缩小正文到 16px 以下，也严禁留出空列或未替换的 `〔占位符〕` 空壳。",
    ...(anchorLines.length > 0 ? ["", "## 同流派参考锚点", ...anchorLines] : []),
  ].join("\n");
}

const DECK_DESIGN_SYNTHESIS_INSTRUCTIONS = [
  "You are a Principal Presentation Art Director from Pentagram / Apple Keynote. You have NO tools.",
  "Inspect the provided 2-3 same-aesthetic presentation style anchor slides (and metadata) to synthesize ONE complete, ODB-standard `DESIGN.md` specification in Chinese that captures the anchors' REAL visual soul — NEVER dilute bold editorial/keynote anchors into generic corporate card templates!",
  "Output ONLY clean Markdown starting with YAML frontmatter `---` (no preamble, no outer markdown code fence wrapping the whole response).",
  "REQUIRED ODB DESIGN.md STRUCTURE (keep prose sharp and token blocks 100% valid YAML + CSS):",
  '0. YAML Frontmatter (`--- ... ---`): `name`, `description`, `source: "loom-deck-synthesis"`, `modality: "presentation"`, `density: "comfortable"`, `polarity: "light"|"dark"`, `confidence: 0.92`.',
  "1. `# Deck DESIGN.md · <Title>` + `## Overview` — state the single locked aesthetic, base polarity, polarity flip pages (explicitly assign 1-2 dark/inverted hero slides AND 1-2 full-height accent/secondary color-block split slides across the deck!), signature bold editorial motifs extracted directly from the anchors (e.g. 45%-65% full-height accent/dark color-block splits, 120-200px oversized serif/tabular numerals or years, vertical chapter index sidebars, asymmetric bleeding typography, >=40% negative space), and explicit anti-template redlines (e.g. '严禁画圆角白卡片墙', '严禁连续多页重复暖白底+左上标题+细灰线模板'). NEVER write timid rules forbidding full-panel color blocks or dramatic scale contrast when the anchors use them! ANTI-HOLLOW-SHELL RULE: never force empty multi-column specimen grids when a slide lacks that many real objects.",
  "2. `## Colors` — FLAGSHIP LUXURY PALETTE DISCIPLINE (90% pure neutral + 10% ONE low-glare mineral/industrial accent): for dark decks use pure pitch-charcoal/obsidian (`#0A0A0B` / `#111113` / `#141416`, NEVER bluish navy `#090D16`); for light decks use warm alabaster/gallery white (`#F7F6F2` / `#FFFFFF`). NEVER output cheap AI cyber-neon accents (`#00D4FF`, `#38BDF8`, `#0EA5E9`, `#3B82F6`, `#F43F5E`, `#FF2E63`)! Prefer refined low-glare accents (warm titanium copper `#C97A4B`, muted glacier slate `#6B8CAE`, architectural vermilion `#C83E2B`, forest pine `#2A5C45`, or monochrome ivory/silver). Include BOTH:",
  "   (a) a ```yaml block with `colors:` containing `accent` (6-digit hex) plus `light:` and `dark:` maps each defining exact 6-digit hex tokens (`primary`, `on-primary`, `secondary`, `on-secondary`, `background`, `on-background`, `surface`, `surface-container`, `on-surface`, `on-surface-variant`, `outline-variant`) with WCAG >=4.5:1 contrast; AND",
  "   (b) a ```css `:root` block defining `--bg`, `--bg-flip`, `--surface`, `--surface-2`, `--ink`, `--ink-2`, `--line`, `--accent`, `--on-accent` matching the active polarity.",
  "3. `## Typography` — a ```yaml `typography:` block locking 2 concrete font families + 1 mono family across 5 fixed stops anchored strictly to **1280×720** (NEVER 1920×1080!): `display-xl` (60–78px, fontWeight 400–500 — NEVER heavy 700 CJK PPT-bold!), `headline-lg` (38–50px, fontWeight 400–500), `title-md` (20–24px, fontWeight 500), `body-md` (17–19px, fontWeight 400, lineHeight 1.65), `mono-sm` (13–14px, fontWeight 400), each with `fontFamily`, `substitute`, `fallback`, `fontSize`, `fontWeight`, `lineHeight`, `letterSpacing`. Hero/KPI focal numerals may reach 120–180px at refined `300–500` weight with `tabular-nums`.",
  "4. `## Layout & Spacing` — 12-column 1280×720 grid (`64px` X / `56px` Y margins, `28px` footer), strict **8px spacing proximity scale** (`8/16/24/32/48/64/96px`, tight 8–16px within groups, 2x–3x 32–48px between groups), single primary alignment axis, >=45%–55% breathing whitespace, explicit slide-by-slide compositional variety breaking the repetitive left-text/right-cards habit, plus a ```yaml `spacing:` block (`stage-margin-x`, `stage-margin-y`, `grid-gutter`, `block-gap`, `footer-height`).",
  "5. `## Materials & Surface Craft` — STRICTLY SOLID-MATTE OR BORDERLESS ARCHITECTURAL MATERIALITY (NEVER cheap frosted glass `backdrop-filter: blur`, NEVER translucent grey-blue `rgba(255,255,255,0.04)` rounded boxes, NEVER blurry blue/pink glow halos behind cards!): prefer 0-border pure typography + 1px hairline structural rules, or 100% opaque solid matte architectural planes with crisp `0–2px` corners. Include a ```yaml `materials:` block (`archetype`, `ground-texture`, `edge-specular`, `shadow-craft`, `asset-icon-finish`) and `## Shapes` with a ```yaml `rounded:` block (`sm`, `md`, `lg`, `full`).",
  "6. `## Imagery & Iconography` — unified Art Direction (one photography/illustration medium, lighting, backdrop tone, zero text/watermarks inside images), 1 icon family (20–24px stroke icons), and the strict cross-library chart recoloring rule (borrow ONLY geometry & labels, recolor 100% into `:root`).",
  "7. `## Do's & Don'ts` — crisp `### Do` and `### Don't` bullet lists (3 bullets each). MUST explicitly include in `### Don't`: ① 绝对禁用卡片或 SVG 节点左侧彩色竖条（`border-left` / 窄彩条）与顶部彩色短横条（`border-top`），一律清零；② 绝对禁用廉价赛博电光青/霓虹红配色、发蓝深底、满屏科技网格底纹与框套框微仪表盘；③ 严禁为了凑排版堆砌文字或编造无意义装饰小字（绝不把英文参考图里的 `02 / PROBLEM`、`MODEL // 01`、`SYSTEM AUDIT` 照抄进中文页），保证 ≥45%–55% 纯净留白与大厂大片感。",
].join("\n");

function ensureStandardDeckDesignMarkdown(rawMd: string, fallbackMd: string): string {
  const trimmed = rawMd.trim();
  const hasYamlColors =
    /```yaml[\s\S]*?\bcolors\s*:[\s\S]*?(?:\blight\s*:|\bdark\s*:)[\s\S]*?```/i.test(trimmed);
  const hasRootCss = /:root\s*\{[\s\S]*?--bg\s*:[\s\S]*?--accent\s*:[\s\S]*?\}/i.test(trimmed);
  const hasTypographyYaml =
    /```yaml[\s\S]*?\btypography\s*:[\s\S]*?fontFamily\s*:[\s\S]*?```/i.test(trimmed);
  if (hasYamlColors && hasRootCss && hasTypographyYaml) {
    return trimmed;
  }
  // If the LLM dropped structured YAML/CSS token blocks, fall back to the full ODB-standard template
  // while preserving any rich Art Director prose as an addendum so the visual Design System card
  // always renders real swatches, typography specimens, and CSS variables cleanly.
  if (trimmed.length >= 160 && hasRootCss) {
    const fallbackColorsMatch = /## Colors[\s\S]*?(?=\n## |$)/i.exec(fallbackMd);
    const fallbackTypoMatch = /## Typography[\s\S]*?(?=\n## |$)/i.exec(fallbackMd);
    const fallbackMaterialsMatch = /## Materials & Surface Craft[\s\S]*?(?=\n## |$)/i.exec(
      fallbackMd,
    );
    const fallbackShapesMatch = /## Shapes[\s\S]*?(?=\n## |$)/i.exec(fallbackMd);
    const supplements: string[] = [];
    if (!hasYamlColors && fallbackColorsMatch) supplements.push(fallbackColorsMatch[0].trim());
    if (!hasTypographyYaml && fallbackTypoMatch) supplements.push(fallbackTypoMatch[0].trim());
    if (!/```yaml[\s\S]*?\bmaterials\s*:/i.test(trimmed) && fallbackMaterialsMatch) {
      supplements.push(fallbackMaterialsMatch[0].trim());
    }
    if (!/```yaml[\s\S]*?\brounded\s*:/i.test(trimmed) && fallbackShapesMatch) {
      supplements.push(fallbackShapesMatch[0].trim());
    }
    return supplements.length > 0 ? `${trimmed}\n\n${supplements.join("\n\n")}` : trimmed;
  }
  return fallbackMd;
}

async function synthesizeDeckDesignMarkdown(input: {
  readonly runtime?: AgentRuntime | undefined;
  readonly runModel?: AgentRunModel | undefined;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly title: string;
  readonly prompt: string;
  readonly aesthetic: CanonicalDeckAesthetic;
  readonly tone: "light" | "dark";
  readonly outline?: SlideOutline | undefined;
  readonly anchorItems: readonly WebInspirationItem[];
  readonly anchorImages: readonly AgentInputImage[];
  readonly allowVisionInput: boolean;
  readonly signal?: AbortSignal | undefined;
  readonly enableInTests?: boolean | undefined;
}): Promise<string> {
  const fallback = buildFallbackDeckDesignMarkdown({
    title: input.title,
    aesthetic: input.aesthetic,
    tone: input.tone,
    outline: input.outline,
    anchorItems: input.anchorItems,
  });
  if (
    !input.runtime ||
    !input.runModel ||
    (process.env.VITEST && !input.enableInTests) ||
    input.signal?.aborted
  ) {
    return fallback;
  }

  const runId = `loom-deck-design-${randomUUID()}`;
  const controller = new AbortController();
  const onParentAbort = (): void => controller.abort();
  input.signal?.addEventListener("abort", onParentAbort, { once: true });
  const timeout = setTimeout(() => controller.abort(), DECK_DESIGN_TIMEOUT_MS);

  const anchorMeta = input.anchorItems
    .slice(0, MAX_STYLE_ANCHOR_IMAGES)
    .map(
      (it, i) =>
        `- 风格锚点 ${i + 1}（${it.category}）：${it.title}${it.description ? ` — ${it.description}` : ""}`,
    )
    .join("\n");
  const promptText = [
    `演示标题：${input.title}`,
    `目标流派：${input.aesthetic}（主基调：${input.tone === "dark" ? "暗色" : "浅色"}）`,
    `用户需求：${input.prompt.trim().slice(0, 900)}`,
    input.outline?.storyline ? `故事线：${input.outline.storyline}` : "",
    anchorMeta ? `选定的同流派风格锚点：\n${anchorMeta}` : "",
    input.anchorImages.length > 0 && input.allowVisionInput
      ? "请直接观察附带的风格锚点参考图，提炼出整套 100% 统一、具有高定策展/发布会质感的 Deck DESIGN.md。"
      : "请结合流派定位与锚点摘要，输出整套 100% 统一、具有高定策展/发布会质感的 Deck DESIGN.md。",
  ]
    .filter(Boolean)
    .join("\n\n");

  const effectiveModel: AgentRunModel =
    input.runModel.provider === "grok-cli" && !input.runModel.thinkingLevel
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
        instructions: DECK_DESIGN_SYNTHESIS_INSTRUCTIONS,
        prompt: promptText,
        ...(input.allowVisionInput && input.anchorImages.length > 0
          ? { currentTurnImages: [...input.anchorImages.slice(0, MAX_STYLE_ANCHOR_IMAGES)] }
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
      if (event.type === "text" && event.text) chunks.push(event.text);
      else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        doneText = event.text;
      }
    }
    const raw = (chunks.join("").trim() || doneText || "").trim();
    const cleaned = raw
      .replace(/^```(?:markdown|md)?\s*\r?\n/i, "")
      .replace(/\r?\n```$/i, "")
      .trim();
    if (cleaned.length >= 120 && /--bg\s*:|#\s*Deck|##\s*Colors/i.test(cleaned)) {
      return ensureStandardDeckDesignMarkdown(cleaned, fallback);
    }
    return fallback;
  } catch (err) {
    getLogger().warn("loom_presentation.deck_design_synthesis_fallback", {
      aesthetic: input.aesthetic,
      error: err instanceof Error ? err.message : String(err),
    });
    return fallback;
  } finally {
    clearTimeout(timeout);
    input.signal?.removeEventListener("abort", onParentAbort);
  }
}

function buildFallbackStructureBlueprints(
  outline: SlideOutline,
  structureRefs: readonly ComplexSlideStructureRef[],
): Map<number, string> {
  const bySlide = new Map<number, ComplexSlideStructureRef>();
  for (const ref of structureRefs) {
    bySlide.set(ref.slideNumber, ref);
  }
  const map = new Map<number, string>();
  outline.slides.forEach((slide, idx) => {
    const num = idx + 1;
    const ref = bySlide.get(num);
    if (ref) {
      const refHint = ref.item.description?.trim() || ref.item.title;
      map.set(
        num,
        `借鉴「${ref.item.title}」的${ref.sourceKind === "dataviz" ? "图表几何与标注结构" : "版式分区骨架"}（${refHint.slice(0, 80)}）；严格剥离参考原色，全部元素按 Deck DESIGN.md 重上色。`,
      );
    } else if (slide.visualAnchor) {
      map.set(num, `按 ${slide.archetype} 原型落地：${slide.visualAnchor}。`);
    }
  });
  return map;
}

const STRUCTURE_BLUEPRINT_INSTRUCTIONS = [
  "You are a Presentation Layout Architect. You have NO tools.",
  "Given a frozen slide outline, a locked Deck DESIGN.md, and structure-only references for complex slides, write a concrete, unambiguous layout blueprint for EVERY slide.",
  "CRITICAL RULE: Strip ALL colors from external structure/chart references! Output ONLY layout zones, proportions (e.g. '左 42% 标题+要点 / 右 54% 4:3 图版'), exact high-craft SVG chart/diagram geometry (viewBox aspect, hairline axis/ticks, gradient peak band, 30° isometric stack, staggered timeline callouts, cross-section hatching, node count 4-8 — NEVER bare 3-dot lines or 3 empty boxes!), grid columns, and lucide icon placements. ANTI-HOLLOW-SHELL: never propose empty multi-column specimen grids when the slide has no real images/SVG specimens to fill each column.",
  'Reply with ONE valid JSON object only (no markdown fences): {"blueprints":[{"slide":1,"structure":"..."}]}',
  "Keep each slide's `structure` crisp (30-85 Chinese characters), specific, and directly executable by an HTML/CSS/SVG coder.",
].join("\n");

function parseStructureBlueprintsJson(raw: string): Map<number, string> {
  const result = new Map<number, string>();
  const trimmed = raw.trim();
  if (!trimmed) return result;
  const fence = /```(?:json)?\s*\r?\n([\s\S]*?)```/i.exec(trimmed);
  const candidate = (fence?.[1] ?? trimmed).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return result;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as {
      blueprints?: Array<{ slide?: unknown; structure?: unknown }>;
    };
    if (!Array.isArray(parsed.blueprints)) return result;
    for (const entry of parsed.blueprints) {
      const slideNum = typeof entry?.slide === "number" ? Math.round(entry.slide) : 0;
      const structure =
        typeof entry?.structure === "string"
          ? entry.structure.replace(/\s+/g, " ").trim().slice(0, 180)
          : "";
      if (slideNum >= 1 && structure) {
        result.set(slideNum, structure);
      }
    }
  } catch {
    return result;
  }
  return result;
}

async function planSlideStructureBlueprints(input: {
  readonly runtime?: AgentRuntime | undefined;
  readonly runModel?: AgentRunModel | undefined;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly outline: SlideOutline;
  readonly deckDesignMarkdown: string;
  readonly structureRefs: readonly ComplexSlideStructureRef[];
  readonly structureRefImages: readonly AgentInputImage[];
  readonly allowVisionInput: boolean;
  readonly signal?: AbortSignal | undefined;
  readonly enableInTests?: boolean | undefined;
}): Promise<Map<number, string>> {
  const fallback = buildFallbackStructureBlueprints(input.outline, input.structureRefs);
  if (
    !input.runtime ||
    !input.runModel ||
    (process.env.VITEST && !input.enableInTests) ||
    input.signal?.aborted
  ) {
    return fallback;
  }

  const runId = `loom-slide-structure-${randomUUID()}`;
  const controller = new AbortController();
  const onParentAbort = (): void => controller.abort();
  input.signal?.addEventListener("abort", onParentAbort, { once: true });
  const timeout = setTimeout(() => controller.abort(), STRUCTURE_BLUEPRINT_TIMEOUT_MS);

  const slideList = input.outline.slides
    .map(
      (s, i) =>
        `P${i + 1} role=${s.role} archetype=${s.archetype} rhythm=${s.rhythm} | 标题：${s.title} | 锚点：${s.visualAnchor ?? "无"} | 要点数：${s.items.length} | 配图：${s.image ? "有" : "无"}`,
    )
    .join("\n");
  const refList = input.structureRefs
    .map(
      (r) =>
        `- P${r.slideNumber}（${r.title}）参考 ${r.sourceKind === "dataviz" ? "可视化图表" : "同页型结构"}「${r.item.title}」：${r.item.description ?? ""}`,
    )
    .join("\n");
  const promptText = [
    "已锁定的整套 Deck DESIGN.md（颜色/字阶/材质以此为准）：",
    input.deckDesignMarkdown.slice(0, 1400),
    "待规划每页具体结构的大纲：",
    slideList,
    refList ? `复杂页匹配到的结构参考（仅借骨架与图表几何，严禁抄原色）：\n${refList}` : "",
    "请为 P1 到 P" +
      String(input.outline.slides.length) +
      " 每一页输出清晰、可执行的分区比例与视觉/SVG/图标结构蓝图 JSON。",
  ]
    .filter(Boolean)
    .join("\n\n");

  const effectiveModel: AgentRunModel =
    input.runModel.provider === "grok-cli" && !input.runModel.thinkingLevel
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
        instructions: STRUCTURE_BLUEPRINT_INSTRUCTIONS,
        prompt: promptText,
        ...(input.allowVisionInput && input.structureRefImages.length > 0
          ? { currentTurnImages: [...input.structureRefImages.slice(0, MAX_STRUCTURE_REF_IMAGES)] }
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
      if (event.type === "text" && event.text) chunks.push(event.text);
      else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        doneText = event.text;
      }
    }
    const parsed = parseStructureBlueprintsJson(chunks.join("").trim() || doneText || "");
    if (parsed.size === 0) return fallback;
    // Merge parsed blueprints over deterministic fallback so every slide stays covered.
    const merged = new Map(fallback);
    for (const [slideNum, spec] of parsed) {
      merged.set(slideNum, spec);
    }
    return merged;
  } catch (err) {
    getLogger().warn("loom_presentation.structure_blueprint_fallback", {
      error: err instanceof Error ? err.message : String(err),
    });
    return fallback;
  } finally {
    clearTimeout(timeout);
    input.signal?.removeEventListener("abort", onParentAbort);
  }
}

async function loadNormalizedLibraryImage(
  inspSvc: LoomInspirationService,
  kind: "slides" | "dataviz",
  item: WebInspirationItem,
  namePrefix: string,
): Promise<AgentInputImage | null> {
  try {
    const raw = await loadInspirationItemImageBytes(inspSvc, {
      kind,
      id: item.id,
      imagePath: item.imagePath,
      thumbnailUrl: item.thumbnailUrl,
    });
    if (!raw || raw.byteLength === 0) return null;
    const mime = detectImageMimeType(raw);
    if (!mime) return null;
    const normalized = await normalizeReferenceImageForModel(raw, mime, 1024);
    const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
    return {
      name: `${namePrefix}.${ext}`,
      mimeType: normalized.mimeType,
      data: normalized.data,
    };
  } catch {
    return null;
  }
}

/**
 * Unified 4-stage PPT independent preparation pipeline shared by BOTH Chat (`loom_generate_artifact`)
 * and Canvas Card (`loom-canvas-artifact-jobs`):
 *   Stage 1: Plan Outline + Lock 1 Design Aesthetic (from 6 canonical PPT aesthetics)
 *   Stage 2: Pull 2-3 Same-Aesthetic Style Anchors -> Synthesize & Freeze Deck DESIGN.md
 *   Stage 3A (parallel): Pull Structure-Only Refs for Complex Pages -> Write Per-Slide Blueprints
 *   Stage 3B (parallel): Pre-launch 2-4 Art-Directed AI Images guided by Deck DESIGN.md
 */
export async function preparePresentationDeckContext(
  input: PreparePresentationDeckInput,
): Promise<PresentationPipelineResult> {
  const deckMode = inferDeckReadingMode(
    `${input.title}\n${input.prompt}\n${input.designBrief ?? ""}`,
  );
  const allowVision = input.allowVisionInput ?? true;
  const specPath = deckSpecPathFor(input.workspacePath, input.outputPath, input.title);

  // Revisions without upstream edits preserve existing deck structure & reload persisted Deck DESIGN.md.
  if (
    input.existingContent?.trim() &&
    !input.forceFullPipeline &&
    !input.upstreamProcessState?.hasAnyUserModification
  ) {
    const persisted = !input.explicitDesignSystem
      ? tryReadPersistedDeckDesign(specPath)
      : undefined;
    const { aesthetic, tone } = inferDeckAestheticAndTone({
      title: input.title,
      prompt: input.prompt,
      designBrief: input.designBrief,
    });
    const effectiveDs =
      input.explicitDesignSystem ??
      (persisted
        ? {
            name: `${input.title} · Deck DESIGN.md`,
            markdown: persisted,
            persistedPath: specPath,
          }
        : undefined);
    return {
      deckMode,
      deckAesthetic: aesthetic,
      deckTone: tone,
      ...(effectiveDs ? { deckDesignSystem: effectiveDs } : {}),
      styleAnchorImages: [],
      structureRefImages: [],
      referenceTurnImages: [...(input.explicitReferenceImages ?? [])],
      earlyImageSpecs: [],
      earlyImagePromise: Promise.resolve(),
      earlyLaunchedTasks: [],
      styleAnchorCount: 0,
      structureRefCount: 0,
    };
  }

  const upstream = input.upstreamProcessState;
  const dismissedRoles = new Set<ProcessArtifactRole>(upstream?.dismissedRoles ?? []);
  const hasUpstreamInsightEdit = Boolean(upstream?.insight?.lockedByUser);
  const hasUpstreamMoodboardEdit = Boolean(upstream?.moodboard?.lockedByUser);
  const keepUnchangedSiblings = Boolean(
    upstream?.hasAnyUserModification || input.preserveUnchangedUpstream,
  );

  // Stage 1: Plan titles-first outline + pick 1 canonical PPT aesthetic & polarity
  // (causally preserving user-edited OR approved-unchanged blueprint cards when only style/colors changed!).
  let slideOutline: SlideOutline | undefined;
  let userLockedStructureBlueprints: Map<number, string> | undefined;
  let blueprintPreserved = false;
  const canReuseUpstreamBlueprint = Boolean(
    upstream?.blueprint?.markdown.trim() &&
      (upstream.blueprint.lockedByUser || (keepUnchangedSiblings && !hasUpstreamInsightEdit)),
  );
  if (canReuseUpstreamBlueprint && upstream?.blueprint?.markdown.trim()) {
    const parsedUserBp = parseDeckBlueprintMarkdown(upstream.blueprint.markdown, {
      mode: deckMode,
      slides: input.slides,
    });
    if (parsedUserBp) {
      slideOutline = parsedUserBp.outline;
      userLockedStructureBlueprints = parsedUserBp.structureBlueprints;
      blueprintPreserved = true;
    }
  }
  if (!slideOutline && input.runtime && input.runModel) {
    await input.onProgress?.("正在规划演示大纲与流派…");
    slideOutline = await planSlideOutline({
      runtime: input.runtime,
      runModel: input.runModel,
      botId: input.botId,
      spaceId: input.spaceId,
      userId: input.userId,
      traceId: input.traceId,
      title: input.title,
      prompt: input.prompt,
      mode: deckMode,
      slides: input.slides,
      designBrief: input.designBrief,
      ...(upstream?.insight?.markdown.trim() ? { insightMarkdown: upstream.insight.markdown } : {}),
      designSystemName: input.explicitDesignSystem?.name,
      signal: input.signal,
      enableInTests: input.enableOutlineInTests,
    });
  }

  const { aesthetic: deckAesthetic, tone: deckTone } = inferDeckAestheticAndTone({
    title: input.title,
    prompt: input.prompt,
    designBrief: input.designBrief,
    outline: slideOutline,
  });

  // Compute dynamic milestones selected by the AI under the 3-Question Director Test.
  const hasLibraryOrCustomExplicitDs = Boolean(
    input.explicitDesignSystem || upstream?.hasBoundLibraryDesignSystem,
  );
  const rawPlannedRoles: ProcessArtifactRole[] = slideOutline?.canvasMilestones
    ? [...slideOutline.canvasMilestones]
    : slideOutline && slideOutline.slides.length >= 4
      ? ["moodboard", "design-spec", "blueprint"]
      : [];
  const plannedRoles = rawPlannedRoles.filter(
    (role) =>
      !dismissedRoles.has(role) &&
      !(hasLibraryOrCustomExplicitDs && (role === "moodboard" || role === "design-spec")),
  );
  // Causal guardrail: whenever a deck synthesizes its own Deck DESIGN.md from style anchors
  // (no bound library/custom DS and user has not dismissed moodboard), always surface the 2-3
  // fetched style anchors as a moodboard card wired into the DESIGN.md card instead of letting
  // the outline LLM silently drop "moodboard".
  if (
    plannedRoles.includes("design-spec") &&
    !plannedRoles.includes("moodboard") &&
    !hasLibraryOrCustomExplicitDs &&
    !dismissedRoles.has("moodboard")
  ) {
    const specIdx = plannedRoles.indexOf("design-spec");
    plannedRoles.splice(specIdx, 0, "moodboard");
  }
  const shouldEmitBlueprint = plannedRoles.includes("blueprint") && !blueprintPreserved;
  const shouldEmitMoodboard = plannedRoles.includes("moodboard");
  const shouldEmitDesignSpec = plannedRoles.includes("design-spec");
  const shouldEmitInsight = plannedRoles.includes("insight");

  let insightNodeId = upstream?.insight?.nodeId;
  if (
    input.onProcessMilestone &&
    shouldEmitInsight &&
    slideOutline?.insightSummary?.trim() &&
    !upstream?.insight?.lockedByUser &&
    !dismissedRoles.has("insight")
  ) {
    const res = await input.onProcessMilestone({
      role: "insight",
      title: `${input.title} · 核心洞察`,
      markdown: slideOutline.insightSummary.trim(),
      plannedRoles,
    });
    if (res && typeof res.nodeId === "string" && res.nodeId) {
      insightNodeId = res.nodeId;
    }
  }

  if (
    input.onProcessMilestone &&
    shouldEmitBlueprint &&
    slideOutline &&
    !upstream?.blueprint?.lockedByUser &&
    !dismissedRoles.has("blueprint")
  ) {
    const initialBpMd = formatDeckBlueprintMarkdown({
      title: input.title,
      aesthetic: deckAesthetic,
      tone: deckTone,
      outline: slideOutline,
    });
    await input.onProcessMilestone({
      role: "blueprint",
      title: `${input.title} · 演示架构蓝图`,
      markdown: initialBpMd,
      ...(insightNodeId ? { derivedFromNodeId: insightNodeId } : {}),
      plannedRoles,
    });
  }

  // Stage 2: Pick 2-3 style anchors (Personal Asset Library FIRST -> Public Inspiration supplement)
  // while causally reusing locked or unchanged upstream moodboard when user edited blueprint/design-spec.
  const refStrategy = parseReferenceStrategy(input.referenceStrategy, "auto");
  const styleAnchorItems: WebInspirationItem[] = [];
  const styleAnchorImages: AgentInputImage[] = [];
  const styleAnchorLabels: string[] = [];
  const styleAnchorOrigins: ReferenceOrigin[] = [];
  const explicitImgs = [...(input.explicitReferenceImages ?? [])];
  const canReuseUpstreamMoodboard = Boolean(
    !hasLibraryOrCustomExplicitDs &&
      upstream?.moodboard?.images.length &&
      (hasUpstreamMoodboardEdit || keepUnchangedSiblings),
  );

  if (canReuseUpstreamMoodboard && upstream?.moodboard) {
    styleAnchorImages.push(...upstream.moodboard.images.slice(0, MAX_STYLE_ANCHOR_IMAGES));
    for (let idx = 0; idx < styleAnchorImages.length; idx += 1) {
      styleAnchorLabels.push(`风格锚点 ${idx + 1}`);
    }
  } else if (!hasLibraryOrCustomExplicitDs && explicitImgs.length === 0) {
    const initialAnchorPlan = planLayeredReferenceCounts(refStrategy, MAX_STYLE_ANCHOR_IMAGES, 0);
    if (
      initialAnchorPlan.allowPersonal &&
      initialAnchorPlan.personalCap > 0 &&
      input.personalAssetStore
    ) {
      try {
        const personalAnchors = await recallPersonalStyleReferences({
          store: input.personalAssetStore,
          modality: "slides",
          query: `${input.title} ${input.prompt}`.slice(0, 240),
          maxRefs: initialAnchorPlan.personalCap,
          strategy: refStrategy,
        });
        for (const hit of personalAnchors) {
          if (styleAnchorImages.length >= initialAnchorPlan.personalCap) break;
          const bytes = hit.readBytes();
          if (!bytes) continue;
          const mime = detectImageMimeType(bytes);
          if (!mime) continue;
          const normalized = await normalizeReferenceImageForModel(bytes, mime, 1024).catch(
            () => null,
          );
          if (!normalized) continue;
          const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
          styleAnchorImages.push({
            name: `slides-personal-anchor-${hit.assetId.slice(0, 12)}.${ext}`,
            mimeType: normalized.mimeType,
            data: normalized.data,
          });
          styleAnchorLabels.push(`个人资产 · ${hit.title}`);
          styleAnchorOrigins.push("personal-library");
          styleAnchorItems.push({
            id: hit.id,
            sourceId: "personal-library",
            sourceName: "personal-library",
            title: hit.title,
            category: "个人资产库演示参考",
            scope: "module",
            carrier: "screenshot",
            styles: hit.style ? [hit.style] : [],
            tags: [],
            description: hit.usage ?? "",
            thumbnailUrl: "",
            fetchedAt: Date.now(),
          });
        }
      } catch {
        // Non-blocking: fall through cleanly to public supplement if allowed.
      }
    }

    const { allowPublic, publicNeeded } = planLayeredReferenceCounts(
      refStrategy,
      MAX_STYLE_ANCHOR_IMAGES,
      styleAnchorImages.length,
    );
    if (allowPublic && publicNeeded > 0 && input.inspirationService) {
      try {
        const anchorArgs = {
          style: deckAesthetic,
          tone: deckTone,
          q: `${input.title} ${input.prompt}`.slice(0, 200),
        };
        const anchorSet =
          typeof input.inspirationService.pickSlidesAnchorSetAsync === "function"
            ? await input.inspirationService.pickSlidesAnchorSetAsync(anchorArgs)
            : input.inspirationService.pickSlidesAnchorSet(anchorArgs);
        const pickedPublic = anchorSet.items.slice(0, publicNeeded);
        const loaded = await Promise.all(
          pickedPublic.map((item, idx) =>
            loadNormalizedLibraryImage(
              input.inspirationService!,
              "slides",
              item,
              `slides-anchor-${idx === 0 ? "cover" : idx === 1 ? "metrics" : "content"}`,
            ),
          ),
        );
        for (let idx = 0; idx < pickedPublic.length; idx += 1) {
          const item = pickedPublic[idx]!;
          styleAnchorItems.push(item);
          const img = loaded[idx];
          if (img) {
            styleAnchorImages.push(img);
            styleAnchorLabels.push(item.title || `风格锚点 ${styleAnchorImages.length}`);
            styleAnchorOrigins.push("public-inspiration");
          }
        }
      } catch {
        // Non-blocking: proceed with fallback Deck DESIGN.md if slides library unavailable
      }
    }
  }

  let moodboardNodeId = upstream?.moodboard?.nodeId;
  if (
    input.onProcessMilestone &&
    shouldEmitMoodboard &&
    !hasLibraryOrCustomExplicitDs &&
    !canReuseUpstreamMoodboard &&
    !upstream?.moodboard?.lockedByUser &&
    !dismissedRoles.has("moodboard") &&
    styleAnchorImages.length > 0
  ) {
    const res = await input.onProcessMilestone({
      role: "moodboard",
      title: `风格参考 · ${deckAesthetic}`,
      images: styleAnchorImages.slice(0, MAX_STYLE_ANCHOR_IMAGES).map((image, idx) => ({
        image,
        label: styleAnchorLabels[idx] || styleAnchorItems[idx]?.title || `风格锚点 ${idx + 1}`,
      })),
      plannedRoles,
    });
    if (res && typeof res.nodeId === "string" && res.nodeId) {
      moodboardNodeId = res.nodeId;
    }
  }

  const canReuseUpstreamDesignSpec = Boolean(
    !input.explicitDesignSystem &&
      upstream?.designSpec?.markdown.trim() &&
      (upstream.designSpec.lockedByUser || (!hasUpstreamMoodboardEdit && keepUnchangedSiblings)),
  );
  let deckDesignSystem:
    | {
        readonly name: string;
        readonly markdown: string;
        readonly persistedPath?: string | undefined;
      }
    | undefined = input.explicitDesignSystem
    ? {
        name: input.explicitDesignSystem.name,
        markdown: input.explicitDesignSystem.markdown,
      }
    : canReuseUpstreamDesignSpec && upstream?.designSpec
      ? {
          name: upstream.designSpec.title || `${deckAesthetic} · 视觉规范`,
          markdown: upstream.designSpec.markdown,
          ...(specPath ? { persistedPath: specPath } : {}),
        }
      : undefined;

  if (!deckDesignSystem) {
    await input.onProgress?.("正在提炼整套 Deck DESIGN.md 视觉规范…");
    const synthesisImages =
      styleAnchorImages.length > 0
        ? styleAnchorImages
        : explicitImgs.slice(0, MAX_STYLE_ANCHOR_IMAGES);
    const synthesizedMd = await synthesizeDeckDesignMarkdown({
      runtime: input.runtime,
      runModel: input.runModel,
      botId: input.botId,
      spaceId: input.spaceId,
      userId: input.userId,
      traceId: input.traceId,
      title: input.title,
      prompt: input.prompt,
      aesthetic: deckAesthetic,
      tone: deckTone,
      outline: slideOutline,
      anchorItems: styleAnchorItems,
      anchorImages: synthesisImages,
      allowVisionInput: allowVision,
      signal: input.signal,
      enableInTests: input.enablePipelineLlmInTests,
    });
    const persistedPath = tryPersistDeckDesign(specPath, synthesizedMd);
    deckDesignSystem = {
      name: `${deckAesthetic} · Deck DESIGN.md`,
      markdown: synthesizedMd,
      ...(persistedPath ? { persistedPath } : {}),
    };
  }

  if (
    input.onProcessMilestone &&
    shouldEmitDesignSpec &&
    !hasLibraryOrCustomExplicitDs &&
    !canReuseUpstreamDesignSpec &&
    !upstream?.designSpec?.lockedByUser &&
    !dismissedRoles.has("design-spec") &&
    deckDesignSystem
  ) {
    await input.onProcessMilestone({
      role: "design-spec",
      title: `${deckAesthetic} · 视觉规范`,
      markdown: deckDesignSystem.markdown,
      ...(moodboardNodeId ? { derivedFromNodeId: moodboardNodeId } : {}),
      plannedRoles,
    });
  }

  // Stage 3B (EARLY PARALLEL): Launch 2-4 art-directed AI images immediately using the locked
  // Deck DESIGN.md so images generate IN PARALLEL with Stage 3A structure blueprinting!
  const earlyImageSpecs: ArtifactImageSpec[] = [];
  const imageSlotBySlide = new Map<number, string>();
  const earlyLaunchedTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }> =
    [];
  const canLaunchEarlyImages =
    !input.skipEarlyImages &&
    Boolean(slideOutline) &&
    Boolean(input.mediaHost) &&
    Boolean(input.mediaCapabilities?.hasImage) &&
    input.effectiveMediaTier !== "code-only" &&
    (!process.env.VITEST || Boolean(input.enablePipelineLlmInTests));

  const deckBgHexMatch = /--bg\s*:\s*(#[0-9A-Fa-f]{6})/i.exec(deckDesignSystem.markdown);
  const deckBgHex =
    deckBgHexMatch?.[1]?.toUpperCase() ?? (deckTone === "dark" ? "#090D16" : "#FAF8F4");

  if (canLaunchEarlyImages && slideOutline) {
    for (let i = 0; i < slideOutline.slides.length; i += 1) {
      if (earlyImageSpecs.length >= MAX_EARLY_DECK_IMAGES) break;
      const slide = slideOutline.slides[i];
      if (!slide?.image?.trim()) continue;
      const slideNum = i + 1;
      const slot = `deck-slide-${slideNum}`;
      const treatment =
        slide.imageTreatment ?? (slide.role === "cover" ? "seamless-bleed" : "editorial-shape");
      const isTransparent = treatment === "cutout" || treatment === "layered-depth";
      const nativeTransparent = Boolean(input.mediaCapabilities?.hasNativeTransparent);
      const safeZone =
        treatment === "seamless-bleed"
          ? slide.role === "cover"
            ? "left-50"
            : "edge-frame"
          : treatment === "illustrated-plate"
            ? "edge-frame"
            : undefined;
      imageSlotBySlide.set(slideNum, slot);
      earlyImageSpecs.push({
        slot,
        prompt: slide.image.trim(),
        role: treatment === "seamless-bleed" && slide.role === "cover" ? "atmosphere" : "subject",
        treatment,
        cutout: isTransparent,
        nativeTransparent,
        bgHex: deckBgHex,
        ...(safeZone ? { safeZone } : {}),
        aspectRatio:
          treatment === "cutout" || treatment === "layered-depth"
            ? "1:1"
            : slide.role === "cover"
              ? "16:9"
              : "4:3",
      });
    }
  }

  const mediaDna = extractDesignSystemMediaDna(deckDesignSystem.markdown, input.designBrief);
  const resolvedImageVisualsBySlide = new Map<number, AgentInputImage>();
  const resolvedImageInspectionsBySlide = new Map<number, GeneratedImageSurfaceReport>();
  const slideNumBySlot = new Map<string, number>();
  const followsHeroBySlot = new Map<string, boolean>();
  for (const [sNum, sSlot] of imageSlotBySlide) {
    slideNumBySlot.set(sSlot, sNum);
    const slideItem = slideOutline?.slides[sNum - 1];
    if (sNum > 1 && slideItem?.followsHeroSubject === true) {
      followsHeroBySlot.set(sSlot, true);
    }
  }
  const earlyImagePromise: Promise<void> =
    earlyImageSpecs.length > 0 && input.mediaHost
      ? (async () => {
          try {
            await input.mediaHost!.mediaReady;
            const supportsRefImg = Boolean(input.mediaCapabilities?.supportsReferenceImages);
            const heroSpec = earlyImageSpecs.find((s) => slideNumBySlot.get(s.slot) === 1);
            const heroAnchorPrompt = heroSpec?.prompt?.trim().slice(0, 140) ?? "";
            let heroGeneratedRelPath: string | undefined;

            const runEarlyImageSpec = async (spec: ArtifactImageSpec): Promise<void> => {
              const slideNum = slideNumBySlot.get(spec.slot);
              const isSeriesFollowup = Boolean(followsHeroBySlot.get(spec.slot));
              const useHeroI2i = Boolean(
                isSeriesFollowup && supportsRefImg && heroGeneratedRelPath,
              );
              const effectiveRawPrompt =
                isSeriesFollowup && heroAnchorPrompt
                  ? useHeroI2i
                    ? `Same exact physical product/architecture from the reference image (matching geometry, material finish, seam accents, and colorway), photographed from a new camera angle: ${spec.prompt}`
                    : `${spec.prompt} (Must depict the EXACT same physical product/architecture design as Slide 1: ${heroAnchorPrompt} — keep identical geometry, material finish, and accent colorway from this new camera angle.)`
                  : spec.prompt;

              const task = await input.mediaHost!.mediaService.generate({
                agentId: input.mediaHost!.scopedKey,
                surface: "image",
                prompt: buildArtDirectedImagePrompt({
                  rawPrompt: effectiveRawPrompt,
                  role: spec.role,
                  treatment: spec.treatment,
                  cutout: spec.cutout,
                  nativeTransparent: spec.nativeTransparent,
                  bgHex: spec.bgHex,
                  safeZone: spec.safeZone,
                  designSystemText: deckDesignSystem?.markdown,
                  styleAnchor: mediaDna.styleAnchor,
                }),
                ...(useHeroI2i && heroGeneratedRelPath ? { image: heroGeneratedRelPath } : {}),
                aspect: spec.aspectRatio ?? "16:9",
                projectId: input.mediaHost!.projectId,
              });
              earlyLaunchedTasks.push({ spec, taskId: task.taskId });
              const done = await input.mediaHost!.mediaService.waitForTask(task.taskId, 0);
              if (done.status !== "done" || !done.file?.name) return;

              let activeRelPath = done.file.name;
              let url = encodeWorkspaceFileUrl(input.mediaHost!.agentId, activeRelPath);
              if (slideNum === 1) {
                heroGeneratedRelPath = activeRelPath;
              }

              if (slideNum && input.workspacePath) {
                try {
                  const imgFile = path.join(input.workspacePath, activeRelPath);
                  if (existsSync(imgFile)) {
                    let activeBytes: Buffer = readFileSync(imgFile);
                    let report = await inspectGeneratedImageSurface(activeBytes, spec.bgHex);

                    // Adaptive transparent cutout extraction ONLY for isolated studio cutout/layered-depth
                    // slides with clean uniform backgrounds — never touches full-bleed photography.
                    const wantsCutout =
                      spec.treatment === "cutout" || spec.treatment === "layered-depth";
                    if (wantsCutout && !report.hasRealAlpha && !report.hasCheckerboardArtifact) {
                      const mattedPng = await extractVerifiedCutoutPng(activeBytes, report).catch(
                        () => null,
                      );
                      if (mattedPng) {
                        const ext = path.extname(activeRelPath);
                        const cutoutRelPath = `${activeRelPath.slice(0, activeRelPath.length - ext.length)}-cutout.png`;
                        const cutoutAbsPath = path.join(input.workspacePath, cutoutRelPath);
                        writeFileSync(cutoutAbsPath, mattedPng);
                        activeRelPath = cutoutRelPath;
                        activeBytes = mattedPng;
                        url = encodeWorkspaceFileUrl(input.mediaHost!.agentId, activeRelPath);
                        report = await inspectGeneratedImageSurface(activeBytes, spec.bgHex);
                      }
                    }

                    resolvedImageInspectionsBySlide.set(slideNum, report);
                    if (allowVision) {
                      const detectedMime = detectImageMimeType(activeBytes) ?? "image/png";
                      const normalized = await normalizeReferenceImageForModel(
                        activeBytes,
                        detectedMime,
                        768,
                      ).catch(() => null);
                      if (normalized) {
                        const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
                        resolvedImageVisualsBySlide.set(slideNum, {
                          name: `generated-slide-${slideNum}.${ext}`,
                          mimeType: normalized.mimeType,
                          data: normalized.data,
                        });
                      }
                    }
                  }
                } catch {
                  // Non-blocking: proceed even if local pixel probe fails.
                }
              }

              input.resolvedImages?.set(spec.slot, url);
              await input.onImageSlotReady?.({ slot: spec.slot, url });
            };

            const wave1 = earlyImageSpecs.filter((s) => !followsHeroBySlot.get(s.slot));
            const wave2 = earlyImageSpecs.filter((s) => Boolean(followsHeroBySlot.get(s.slot)));
            await Promise.allSettled(wave1.map((spec) => runEarlyImageSpec(spec)));
            if (wave2.length > 0) {
              await Promise.allSettled(wave2.map((spec) => runEarlyImageSpec(spec)));
            }
          } catch {
            // Non-blocking: HTML generation proceeds cleanly even if media generation fails.
          }
        })()
      : Promise.resolve();

  // Stage 3A (PARALLEL WITH 3B): Match slides to category-matched layout or dataviz references
  // following unified Reference Hub strategy (`auto` balances personal & public; explicit overrides honored).
  const structureRefs: ComplexSlideStructureRef[] = [];
  const structureRefImages: AgentInputImage[] = [];
  const structureRefImageBySlide = new Map<number, AgentInputImage>();
  const structureRefMetaBySlide = new Map<number, ComplexSlideStructureRef>();
  const structPlan = planLayeredReferenceCounts(refStrategy, MAX_STRUCTURE_REF_IMAGES, 0);
  if (slideOutline && (structPlan.allowPersonal || structPlan.allowPublic)) {
    const usedIds = new Set<string>(styleAnchorItems.map((i) => i.id));
    const personalStructImagesById = new Map<string, AgentInputImage>();
    const personalDatavizQueue: WebInspirationItem[] = [];
    const personalSlidesQueue: WebInspirationItem[] = [];

    if (structPlan.allowPersonal && structPlan.personalCap > 0 && input.personalAssetStore) {
      const loadPersonalQueue = async (
        modality: "dataviz" | "slides",
        targetQueue: WebInspirationItem[],
      ) => {
        try {
          const hits = await recallPersonalStyleReferences({
            store: input.personalAssetStore,
            modality,
            query: `${input.title} ${input.prompt}`.slice(0, 240),
            maxRefs: structPlan.personalCap,
            strategy: refStrategy,
          });
          for (const hit of hits) {
            if (usedIds.has(hit.id)) continue;
            const bytes = hit.readBytes();
            if (!bytes) continue;
            const mime = detectImageMimeType(bytes);
            if (!mime) continue;
            const normalized = await normalizeReferenceImageForModel(bytes, mime, 1024).catch(
              () => null,
            );
            if (!normalized) continue;
            const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
            personalStructImagesById.set(hit.id, {
              name: `personal-struct-${modality}-${hit.assetId.slice(0, 12)}.${ext}`,
              mimeType: normalized.mimeType,
              data: normalized.data,
            });
            targetQueue.push({
              id: hit.id,
              sourceId: "personal-library",
              sourceName: "personal-library",
              title: hit.title,
              category: modality === "dataviz" ? "个人资产库图表参考" : "个人资产库版式参考",
              scope: "module",
              carrier: "screenshot",
              styles: hit.style ? [hit.style] : [],
              tags: [],
              description: hit.usage ?? "",
              thumbnailUrl: "",
              fetchedAt: Date.now(),
            });
          }
        } catch {
          // Non-blocking
        }
      };
      await Promise.all([
        loadPersonalQueue("dataviz", personalDatavizQueue),
        loadPersonalQueue("slides", personalSlidesQueue),
      ]);
    }

    for (let i = 0; i < slideOutline.slides.length; i += 1) {
      if (structureRefs.length >= MAX_STRUCTURE_REF_IMAGES) break;
      const slide = slideOutline.slides[i];
      if (!slide) continue;
      const spec = classifySlideLayoutReference(slide);
      try {
        let picked: WebInspirationItem | undefined;
        const personalQueue =
          spec.sourceKind === "dataviz" ? personalDatavizQueue : personalSlidesQueue;
        const personalMatch = personalQueue.find((it) => !usedIds.has(it.id));
        if (personalMatch) {
          picked = personalMatch;
        } else if (structPlan.allowPublic && input.inspirationService) {
          const searchDataviz = (
            q: Parameters<LoomInspirationService["searchDatavizInspiration"]>[0],
          ) =>
            typeof input.inspirationService?.searchDatavizInspirationAsync === "function"
              ? input.inspirationService.searchDatavizInspirationAsync(q)
              : Promise.resolve(input.inspirationService!.searchDatavizInspiration(q));
          const searchSlides = (
            q: Parameters<LoomInspirationService["searchSlidesInspiration"]>[0],
          ) =>
            typeof input.inspirationService?.searchSlidesInspirationAsync === "function"
              ? input.inspirationService.searchSlidesInspirationAsync(q)
              : Promise.resolve(input.inspirationService!.searchSlidesInspiration(q));
          if (spec.sourceKind === "dataviz") {
            const pickBestUnused = (
              items: readonly WebInspirationItem[],
            ): WebInspirationItem | undefined => {
              const unused = items.filter((it) => !usedIds.has(it.id));
              if (unused.length === 0) return undefined;
              return [...unused].sort((a, b) => {
                const scoreA = a.taxonomy?.aestheticScore ?? 0;
                const scoreB = b.taxonomy?.aestheticScore ?? 0;
                return scoreB - scoreA;
              })[0];
            };
            const strictRes = await searchDataviz({
              ...(spec.category ? { category: spec.category } : {}),
              tone: deckTone,
              minScore: 8,
              limit: 20,
            });
            picked = pickBestUnused(strictRes.items);
            if (!picked && spec.category) {
              const catOnlyRes = await searchDataviz({
                category: spec.category,
                limit: 20,
              });
              picked = pickBestUnused(catOnlyRes.items) ?? catOnlyRes.items[0];
            }
            if (!picked) {
              const fallbackRes = await searchDataviz({
                tone: deckTone,
                limit: 16,
              });
              picked =
                pickBestUnused(fallbackRes.items) ?? strictRes.items[0] ?? fallbackRes.items[0];
            }
          } else {
            const sameStyleRes = await searchSlides({
              ...(spec.category ? { category: spec.category } : {}),
              style: deckAesthetic,
              limit: 12,
            });
            picked = sameStyleRes.items.find((it: WebInspirationItem) => !usedIds.has(it.id));
            if (!picked) {
              const catRes = await searchSlides({
                ...(spec.category ? { category: spec.category } : {}),
                limit: 16,
              });
              picked =
                catRes.items.find((it: WebInspirationItem) => !usedIds.has(it.id)) ??
                catRes.items[0] ??
                sameStyleRes.items[0];
            }
          }
        }
        if (picked) {
          usedIds.add(picked.id);
          const ref: ComplexSlideStructureRef = {
            slideNumber: i + 1,
            role: slide.role,
            title: slide.title,
            sourceKind: spec.sourceKind,
            item: picked,
          };
          structureRefs.push(ref);
          structureRefMetaBySlide.set(ref.slideNumber, ref);
        }
      } catch {
        // Non-blocking
      }
    }

    // Load visual layout/chart references for EVERY matched slide (up to MAX_STRUCTURE_REF_IMAGES=10)
    const visualCandidates = structureRefs.slice(0, MAX_STRUCTURE_REF_IMAGES);
    const loadedStruct = await Promise.all(
      visualCandidates.map(async (ref) => {
        const preloadedPersonal = personalStructImagesById.get(ref.item.id);
        if (preloadedPersonal) {
          return { slideNumber: ref.slideNumber, img: preloadedPersonal };
        }
        if (!input.inspirationService) {
          return { slideNumber: ref.slideNumber, img: null };
        }
        return {
          slideNumber: ref.slideNumber,
          img: await loadNormalizedLibraryImage(
            input.inspirationService,
            ref.sourceKind,
            ref.item,
            `structure-ref-p${ref.slideNumber}-${ref.sourceKind}`,
          ),
        };
      }),
    );
    for (const entry of loadedStruct) {
      if (entry.img) {
        structureRefImages.push(entry.img);
        structureRefImageBySlide.set(entry.slideNumber, entry.img);
      }
    }
  }

  let structureBlueprints: Map<number, string> | undefined = userLockedStructureBlueprints;
  if (
    slideOutline &&
    (!userLockedStructureBlueprints || userLockedStructureBlueprints.size === 0)
  ) {
    await input.onProgress?.("正在细化每页版式与复杂图表结构…");
    structureBlueprints = await planSlideStructureBlueprints({
      runtime: input.runtime,
      runModel: input.runModel,
      botId: input.botId,
      spaceId: input.spaceId,
      userId: input.userId,
      traceId: input.traceId,
      outline: slideOutline,
      deckDesignMarkdown: deckDesignSystem.markdown,
      structureRefs,
      structureRefImages,
      allowVisionInput: allowVision,
      signal: input.signal,
      enableInTests: input.enablePipelineLlmInTests,
    });
  }

  // Enrich the canvas blueprint card in-place with Stage 3A structure blueprints & references
  // (skipped if the user manually locked or causally preserved the blueprint card).
  if (
    input.onProcessMilestone &&
    shouldEmitBlueprint &&
    !blueprintPreserved &&
    slideOutline &&
    !upstream?.blueprint?.lockedByUser &&
    !dismissedRoles.has("blueprint")
  ) {
    const enrichedBpMd = formatDeckBlueprintMarkdown({
      title: input.title,
      aesthetic: deckAesthetic,
      tone: deckTone,
      outline: slideOutline,
      structureBlueprints,
      structureRefs: structureRefs.map((r) => ({
        slideNumber: r.slideNumber,
        title: r.title,
        sourceKind: r.sourceKind,
        refTitle: r.item.title,
      })),
    });
    await input.onProcessMilestone({
      role: "blueprint",
      title: `${input.title} · 演示架构蓝图`,
      markdown: enrichedBpMd,
      ...(insightNodeId ? { derivedFromNodeId: insightNodeId } : {}),
      plannedRoles,
    });
  }

  const slideOutlineBlock = slideOutline
    ? formatSlideOutlineBlock(slideOutline, {
        structureBlueprints,
        imageSlotBySlide: imageSlotBySlide.size > 0 ? imageSlotBySlide : undefined,
        allowImageGeneration: canLaunchEarlyImages,
      })
    : undefined;

  // Compose focused reference turn images: explicit user refs + up to 3 style anchors + up to 2 structure refs.
  const referenceTurnImages: AgentInputImage[] = [];
  const pushUnique = (img: AgentInputImage): void => {
    if (referenceTurnImages.length >= 5) return;
    if (
      referenceTurnImages.some(
        (existing) =>
          existing.name === img.name && existing.data.byteLength === img.data.byteLength,
      )
    ) {
      return;
    }
    referenceTurnImages.push(img);
  };
  for (const img of explicitImgs) pushUnique(img);
  for (const img of styleAnchorImages) pushUnique(img);
  for (const img of structureRefImages) pushUnique(img);

  const contextLines: string[] = [];
  const activeInsightMd =
    upstream?.insight?.markdown.trim() ||
    (!dismissedRoles.has("insight") ? slideOutline?.insightSummary?.trim() : "") ||
    "";
  if (activeInsightMd) {
    contextLines.push(
      "[核心洞察提炼（整套幻灯片的叙事与论点必须紧扣以下洞察）]",
      activeInsightMd.slice(0, 1600),
    );
  }
  if (styleAnchorItems.length > 0) {
    contextLines.push(
      `[PPT 同流派风格锚点（流派：${deckAesthetic} · ${deckTone === "dark" ? "暗色基调" : "浅色基调"}，已提炼为上方 Deck DESIGN.md）]`,
      ...styleAnchorItems.map(
        (item, idx) =>
          `- 锚点 ${idx + 1}（${item.category}）：${item.title}${item.description ? ` — ${item.description.slice(0, 120)}` : ""}`,
      ),
    );
  }
  if (structureRefs.length > 0) {
    contextLines.push(
      "[复杂页结构参考（仅借几何结构与图表画法，严禁抄原色，颜色 100% 收回 Deck DESIGN.md）]",
      ...structureRefs.map(
        (r) =>
          `- 第 ${r.slideNumber} 页「${r.title}」→ 参考 ${r.sourceKind === "dataviz" ? "可视化图表" : "同页型骨架"}「${r.item.title}」`,
      ),
    );
  }

  const provenanceLines: string[] = [];
  if (styleAnchorItems.length > 0) {
    provenanceLines.push(
      "### 风格锚点（2–3 张同流派）",
      ...styleAnchorItems.map(
        (item, idx) =>
          `- Anchor ${idx + 1}: \`${item.id}\` | ${item.category} | ${item.title} | \`${item.imagePath ?? item.thumbnailUrl ?? ""}\``,
      ),
    );
  }
  if (structureRefs.length > 0) {
    provenanceLines.push(
      "### 复杂页结构参考（剥色仅借骨架）",
      ...structureRefs.map(
        (r) =>
          `- P${r.slideNumber}「${r.title}」→ \`${r.item.id}\` (${r.sourceKind}) | ${r.item.category} | ${r.item.title} | \`${r.item.imagePath ?? r.item.thumbnailUrl ?? ""}\``,
      ),
    );
  }
  if (provenanceLines.length > 0 && deckDesignSystem?.persistedPath) {
    const withProvenance = [
      deckDesignSystem.markdown.trim(),
      "",
      "## 参考溯源",
      ...provenanceLines,
    ].join("\n");
    tryPersistDeckDesign(deckDesignSystem.persistedPath, withProvenance);
  }

  // Image-First Wait: wait (bounded) for Stage 3B images + pixel probes to settle so Slide 1
  // and Slides 2..N NEVER author blind CSS/layouts without seeing the actual generated images!
  if (earlyImageSpecs.length > 0 && !input.signal?.aborted) {
    await input.onProgress?.("正在实测配图像素与融底策略…");
    await Promise.race([
      earlyImagePromise,
      new Promise<void>((resolve) => setTimeout(resolve, 45_000)),
    ]);
  }

  return {
    deckMode: slideOutline?.mode ?? deckMode,
    deckAesthetic,
    deckTone,
    ...(slideOutline ? { slideOutline } : {}),
    ...(slideOutlineBlock ? { slideOutlineBlock } : {}),
    deckDesignSystem,
    styleAnchorImages,
    structureRefImages,
    ...(structureBlueprints ? { structureBlueprints } : {}),
    ...(structureRefImageBySlide.size > 0 ? { structureRefImageBySlide } : {}),
    ...(structureRefMetaBySlide.size > 0 ? { structureRefMetaBySlide } : {}),
    ...(imageSlotBySlide.size > 0 ? { imageSlotBySlide } : {}),
    ...(resolvedImageVisualsBySlide.size > 0 ? { resolvedImageVisualsBySlide } : {}),
    ...(resolvedImageInspectionsBySlide.size > 0 ? { resolvedImageInspectionsBySlide } : {}),
    referenceTurnImages,
    ...(contextLines.length > 0 ? { promptContextBlock: contextLines.join("\n") } : {}),
    earlyImageSpecs,
    earlyImagePromise,
    earlyLaunchedTasks,
    styleAnchorCount: styleAnchorItems.length,
    ...(styleAnchorOrigins.length > 0 ? { styleAnchorOrigins } : {}),
    structureRefCount: structureRefs.length,
  };
}
