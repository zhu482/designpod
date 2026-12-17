/**
 * L3 Webpage Director & Dynamic Capability Orchestrator.
 *
 * Bridges L2's symmetric 2x2 asset model (`site` | `section` x `full` | `visual`) into L4/L5 via
 * ONE deterministic, contradiction-free orchestration decision:
 * - Route A (`depth: "full"`): subtractive mode — locks `DESIGN.md` as sole authority, disables
 *   competing skeleton/motion/fallback-token injections, drops source screenshots (`[]`), and raises
 *   the spec budget to 36,000+ chars so modular acts & native motion kernels are never truncated.
 * - Route B (`depth: "visual"` / uploaded image / unanchored): constructive mode — adds anti-slop
 *   skeleton cadence + color-neutral clean scroll motion while keeping crisp reference images.
 * - Section granularity (`A2` / `B2`): enforces strict host-page theme inheritance so modular
 *   sections never overwrite whole-site `:root` colors or typography.
 * - 4 On-Demand High-Order Skills (`signature-fx`, `play-tactile`, `clean-plate-depth`,
 *   `precision-svg`): activated strictly by explicit user/environment signals, never blindly forced.
 */

import type { AppViewTypeId } from "@designpod/canvas-contracts/asset-taxonomy";
import type {
  DesignSystemDepth,
  DesignSystemGranularity,
} from "@designpod/canvas-contracts/design-system";
import { resolveDesignSystemDepth } from "../design-system/compiler.js";
import type { AppPrimitiveId } from "./app-component-kit.js";
import { buildOnDemandAppComponentBundle } from "./app-component-kit.js";
import { loadWebCraftReferenceMarkdown, shouldAttachPlayTactileCraft } from "./craft-directives.js";
import type { L1AppViewport } from "./l1-entry-router.js";
import {
  detectAppViewport,
  inferAppSearchHints,
  LIGHT_POLARITY_HOSPITALITY_DOMAIN_RE,
} from "./l1-entry-router.js";
import type { LoomMediaCapabilities, LoomMediaTierPreference } from "./motion-recipes.js";

export type L3WebpageRoute =
  | "A1-full-site"
  | "A2-full-section"
  | "B1-visual-site"
  | "B2-visual-section"
  | "edit-patch"
  | "app-ui"
  | "app-edit-patch";

export type L3SkillId =
  | "skeleton-cadence"
  | "scroll-motion"
  | "signature-fx"
  | "play-tactile"
  | "clean-plate-depth"
  | "precision-svg"
  | "optical-craft";

export interface L3QaProfile {
  readonly route: L3WebpageRoute;
  /** Route A preserves bespoke native motion & negative space instead of enforcing generic scroll rules. */
  readonly preserveNativeMotion: boolean;
  /** Route B & App UI verify aesthetic fidelity against attached reference images. */
  readonly verifyReferenceFidelity: boolean;
  /** Section mode scopes QA to the authored section block without demanding full-page chrome. */
  readonly sectionOnly: boolean;
  /** True when this artifact is Channel B (Software / App UI). */
  readonly isAppUi?: boolean | undefined;
  /** Target viewport for App UI (`"mobile"` 390×844 vs `"desktop"` 1440×900). */
  readonly appViewport?: L1AppViewport | undefined;
}

export interface L3OrchestrationInput {
  readonly title: string;
  readonly prompt: string;
  readonly isAppUi?: boolean | undefined;
  readonly appViewport?: L1AppViewport | undefined;
  readonly appViewType?: AppViewTypeId | undefined;
  readonly appRefComponents?: readonly string[] | undefined;
  readonly appRefCraftBrief?: string | undefined;
  readonly hasExistingContent?: boolean | undefined;
  readonly hasUserReferenceImages?: boolean | undefined;
  readonly designSystem?:
    | {
        readonly name: string;
        readonly markdown: string;
        readonly schemaVersion?: string | undefined;
        readonly depth?: DesignSystemDepth | undefined;
        readonly granularity?: DesignSystemGranularity | undefined;
      }
    | undefined;
  readonly requestedGranularity?: DesignSystemGranularity | undefined;
  readonly mediaCapabilities?: Partial<LoomMediaCapabilities> | undefined;
  readonly preferredTier?: LoomMediaTierPreference | undefined;
  readonly hasPendingVideoSlots?: boolean | undefined;
  readonly refsDirOverride?: string | undefined;
  readonly componentsDirOverride?: string | undefined;
}

export interface L3OrchestrationDecision {
  readonly route: L3WebpageRoute;
  readonly depth: DesignSystemDepth;
  readonly granularity: DesignSystemGranularity;
  /** When true (Route A), bound `DESIGN.md` is the sole styling/layout/motion authority. */
  readonly singleAuthorityLocked: boolean;
  /** Route A forbids feeding source website screenshots; Route B & App UI attach crisp visual refs. */
  readonly allowReferenceImages: boolean;
  /** Suppresses legacy `compactTokensBlock` / fallback preset noise whenever an authority exists. */
  readonly allowFallbackTokens: boolean;
  /** Prevents background auto-recalled style screenshots from diluting Route A or explicit refs. */
  readonly allowAutoStyleRecall: boolean;
  /** Route A raises spec budget to 36K+ so Section 9 Modular Acts & Motion Kernels never clip. */
  readonly maxDesignSystemChars: number;
  readonly enabledSkills: readonly L3SkillId[];
  readonly skillBlocks: readonly string[];
  /** On-demand sliced standard component IDs for Channel B (App UI); empty for websites. */
  readonly appComponentIds?: readonly AppPrimitiveId[] | undefined;
  /** Whether Channel B App UI genuinely needs generated imagery (false for pure data/admin consoles). */
  readonly appNeedsGeneratedImages?: boolean | undefined;
  readonly qaProfile: L3QaProfile;
  readonly reasons: readonly string[];
}

export const L3_ROUTE_A_MAX_SPEC_CHARS = 42_000;
export const L3_ROUTE_B_MAX_SPEC_CHARS = 18_000;

const EXPLICIT_SIGNATURE_FX_RE =
  /(?:webgl|glsl|shader|着色器|流体光影|物理撕纸|撕纸|paper[\s-]?tear|幕布视差|curtain[\s-]?parallax|滚控搓帧|scroll[\s-]?scrub|3d\s*舞台|炫酷特效)/i;

const HOSPITALITY_LIGHT_DOMAIN_RE = LIGHT_POLARITY_HOSPITALITY_DOMAIN_RE;

const CLEAN_PLATE_DEPTH_RE =
  /(?:净板重绘|高概念视觉稿|先出视觉稿|前景遮挡|三层景深|三层空间景深|clean[\s-]?plate|foreground\s*parallax|art\s*plate\s*redraw)/i;

const PRECISION_SVG_INTENT_RE =
  /(?:架构图|流程图|解剖图|结构线框|拓扑图|时间轴图|数据图|雷达图|折线图|柱状图|品牌徽标|logo\s*矢量|architecture\s*diagram|schematic|flowchart|data\s*viz|chart\s*svg|brand\s*emblem)/i;

const SECTION_INTENT_RE =
  /(?:只做.*(?:区块|模块|组件)|新增一个.*(?:区块|模块|定价|页脚)|局部模块|定价表|定价区|页脚组件|pricing\s*section|footer\s*section|single\s*section)/i;

const SECTION_INHERIT_THEME_BLOCK = [
  "[单区块编排约束（严格继承宿主页面皮肤）]",
  "- 本次任务属于局部单区块（`granularity: section`）：只借用参考区块的结构骨架、比例节奏与交互状态，**100% 继承当前宿主页面的 `:root` 色板、字族与圆角**。",
  "- 严禁擅自改写全站导航、页脚或推翻现有主题明暗极性。",
].join("\n");

const PRECISION_SVG_GUARD_BLOCK = [
  "[精准 SVG 与数据图表边界]",
  "- 内联 `<svg>` 严格仅用于：① 极简品牌徽标 / 细线与网格纹理；② 带真实坐标/刻度的精准数据图表与工艺架构线框图；③ 纯代码无生图环境下的克制几何图形。",
  "- 具备生图能力时，严禁手绘大尺寸人物、场景、产品或装饰插画 SVG 替代真实配图。",
].join("\n");

const APP_PRECISION_SVG_BLOCK = [
  "[L3 应用按需技能 · 高精度矢量微图表（严格还原参考图，绝不乱发挥）]",
  "- 所有数据曲线、脉搏柱、环形仪表与拓扑连线必须用精细 `<svg>`（`<defs>` 柔光渐变、1.25px 顺滑曲线、双层柔光圆点、清晰刻度），严格还原参考图的视觉克制感与比例密度。",
  "- 严禁画 4 条生硬弧线冒充图表，也严禁在参考图没有图表的位置擅自堆砌多余图表。",
].join("\n");

const APP_OPTICAL_CRAFT_BLOCK = [
  "[L3 应用按需技能 · 光学材质还原（严格还原参考图，绝不乱发挥）]",
  "- 仅当参考图或需求明确包含液态玻璃、弥散柔光、轻拟物或人物无框羽化时启用对应光学细节（方向性 `::before` 折射高光环、`mask-image: radial-gradient` 无框羽化、清透明亮洗色）。",
  "- 严禁脱离参考图擅自加霓虹发光、重投影或厚重边框。",
].join("\n");

const APP_OPTICAL_SIGNAL_RE =
  /(?:液态玻璃|毛玻璃|磨砂|弥散柔光|弥散|柔光|轻拟物|拟物|旋钮|光晕|羽化|空间音频|liquid[- ]?glass|soft[- ]?aurora|tactile|skeuo|frosted|aurora|glass)/i;

const APP_IMAGERY_NEEDED_RE =
  /(?:播放器|音乐|播客|冥想|白噪音|声景|专辑|封面|视频|人物|人像|健康|体征|睡眠|摄影|氛围背景|空间音频|液态玻璃|弥散柔光|相册|画廊|壁纸|课程封面|商品图|avatar|portrait|album|cover|media\s*player|soundscape|meditation|wellness|liquid[- ]?glass|soft[- ]?aurora|photo|artwork|video\s*stage)/i;

const APP_DATAVIZ_SIGNAL_RE =
  /(?:仪表盘|看板|图表|折线|曲线|柱状|漏斗|雷达|脉搏|体征|心率|血氧|步数|波形|拓扑|趋势|指标|监控|观测|报表|营收|dashboard|analytics|chart|graph|waveform|telemetry|metrics|vitals|sparkline|funnel|topology)/i;

/**
 * Computes the complete L3 orchestration plan for BOTH Channel A (Website) and Channel B (App UI).
 * Pure, deterministic, and side-effect-free (aside from mtime-cached reference markdown reads).
 */
export function orchestrateWebpageL3(input: L3OrchestrationInput): L3OrchestrationDecision {
  const combinedText = `${input.title}\n${input.prompt}`.trim();
  const reasons: string[] = [];
  const enabledSkills: L3SkillId[] = [];
  const skillBlocks: string[] = [];

  const hasBoundSpec = Boolean(input.designSystem?.markdown?.trim());

  // ── Channel B: Unified Single-Line Software / App UI Flow ──────────────────────────────
  if (input.isAppUi) {
    const inferredHints = inferAppSearchHints(input.prompt, input.title);
    const viewport: L1AppViewport = input.appViewport ?? detectAppViewport(input.prompt, input.title);
    const viewType = input.appViewType ?? inferredHints.viewType;
    const isEdit = Boolean(input.hasExistingContent);
    const route: L3WebpageRoute = isEdit ? "app-edit-patch" : "app-ui";
    const fullContext = `${combinedText}\n${input.appRefCraftBrief ?? ""}\n${(input.appRefComponents ?? []).join(" ")}`;

    const appNeedsGeneratedImages =
      input.preferredTier !== "code-only" &&
      Boolean(input.mediaCapabilities?.hasImage) &&
      (viewType === "media-stage" || APP_IMAGERY_NEEDED_RE.test(fullContext));

    const componentBundle = isEdit
      ? undefined
      : buildOnDemandAppComponentBundle({
          prompt: input.prompt,
          title: input.title,
          viewport,
          viewType,
          referenceComponents: input.appRefComponents,
          hasBoundDesignSystem: hasBoundSpec,
          componentsDirOverride: input.componentsDirOverride,
        });

    if (componentBundle) {
      skillBlocks.push(componentBundle.promptBlock);
      reasons.push(
        `app-ui:${viewport}: sliced ${componentBundle.selectedIds.length} on-demand primitives with Token Bridge`,
      );
    } else {
      reasons.push(
        `app-edit-patch:${viewport}: preserving existing App UI structure/tokens for surgical edit`,
      );
    }

    if (input.appRefCraftBrief?.trim() && !isEdit) {
      skillBlocks.push(
        [
          "[L2 自动匹配应用参考图 · 严格视觉还原锚点（绝不脱离参考图乱发挥）]",
          input.appRefCraftBrief.trim(),
        ].join("\n"),
      );
    }

    // On-demand high-order skills for non-component custom areas (strictly faithful to reference!)
    if (
      viewType === "dashboard-overview" ||
      viewType === "analytics-dataviz" ||
      APP_DATAVIZ_SIGNAL_RE.test(fullContext)
    ) {
      enabledSkills.push("precision-svg");
      skillBlocks.push(APP_PRECISION_SVG_BLOCK);
      reasons.push("app-skill:precision-svg (micro-charts & data visuals)");
    }

    if (APP_OPTICAL_SIGNAL_RE.test(fullContext)) {
      enabledSkills.push("optical-craft");
      skillBlocks.push(APP_OPTICAL_CRAFT_BLOCK);
      reasons.push("app-skill:optical-craft (glass/aurora/tactile fidelity)");
    }

    if (shouldAttachPlayTactileCraft(input.prompt, input.title)) {
      enabledSkills.push("play-tactile");
      const playDoc = loadWebCraftReferenceMarkdown(
        "play-and-tactile-interaction.md",
        input.refsDirOverride,
      );
      if (playDoc) {
        skillBlocks.push(
          `[L3 应用按需技能 · 强手感交互操控（严格贴合参考图外观，不加戏）]\n${playDoc}`,
        );
      }
      reasons.push("app-skill:play-tactile");
    }

    reasons.push(
      appNeedsGeneratedImages
        ? "app-media:visual-slots-enabled (max 3 imagery slots)"
        : "app-media:zero-image-fast-path (pure code + Lucide icons + SVG micro-charts)",
    );

    return {
      route,
      depth: "visual",
      granularity: "site",
      singleAuthorityLocked: false,
      allowReferenceImages: true,
      allowFallbackTokens: false,
      allowAutoStyleRecall: false,
      maxDesignSystemChars: L3_ROUTE_B_MAX_SPEC_CHARS,
      enabledSkills,
      skillBlocks,
      ...(componentBundle ? { appComponentIds: componentBundle.selectedIds } : {}),
      appNeedsGeneratedImages,
      qaProfile: {
        route,
        preserveNativeMotion: false,
        verifyReferenceFidelity: !isEdit || Boolean(input.hasUserReferenceImages),
        sectionOnly: false,
        isAppUi: true,
        appViewport: viewport,
      },
      reasons,
    };
  }

  // ── Channel A: Website / Landing Page Flow ─────────────────────────────────────────────
  const resolvedDepth: DesignSystemDepth = hasBoundSpec
    ? (input.designSystem?.depth ??
      resolveDesignSystemDepth({
        schemaVersion: input.designSystem?.schemaVersion,
        markdown: input.designSystem?.markdown,
      }))
    : "visual";

  const resolvedGranularity: DesignSystemGranularity =
    input.requestedGranularity ??
    input.designSystem?.granularity ??
    (SECTION_INTENT_RE.test(combinedText) ? "section" : "site");

  const hasImageCap =
    input.preferredTier !== "code-only" && Boolean(input.mediaCapabilities?.hasImage);
  const hasVideoCap =
    input.preferredTier !== "code-only" &&
    (Boolean(input.mediaCapabilities?.hasVideo) || Boolean(input.hasPendingVideoSlots));
  const isCodeOnly =
    input.preferredTier === "code-only" ||
    (!hasImageCap && !hasVideoCap && input.mediaCapabilities !== undefined);
  const isHospitality = HOSPITALITY_LIGHT_DOMAIN_RE.test(combinedText);

  // Fast lane: iterative edit on existing HTML (do not re-attach heavy layout/motion handbooks)
  if (input.hasExistingContent) {
    reasons.push(
      "edit-patch: preserving existing webpage code and skipping full layout re-assembly",
    );
    if (shouldAttachPlayTactileCraft(input.prompt, input.title)) {
      enabledSkills.push("play-tactile");
      const playDoc = loadWebCraftReferenceMarkdown(
        "play-and-tactile-interaction.md",
        input.refsDirOverride,
      );
      if (playDoc) {
        skillBlocks.push(`[L3 按需能力 · 强手感玩法与操控闭环]\n${playDoc}`);
      }
    }
    if (resolvedGranularity === "section") {
      skillBlocks.push(SECTION_INHERIT_THEME_BLOCK);
    }
    return {
      route: "edit-patch",
      depth: resolvedDepth,
      granularity: resolvedGranularity,
      singleAuthorityLocked: resolvedDepth === "full",
      allowReferenceImages: resolvedDepth !== "full",
      allowFallbackTokens: false,
      allowAutoStyleRecall: false,
      maxDesignSystemChars:
        resolvedDepth === "full" ? L3_ROUTE_A_MAX_SPEC_CHARS : L3_ROUTE_B_MAX_SPEC_CHARS,
      enabledSkills,
      skillBlocks,
      qaProfile: {
        route: "edit-patch",
        preserveNativeMotion: resolvedDepth === "full",
        verifyReferenceFidelity: Boolean(input.hasUserReferenceImages),
        sectionOnly: resolvedGranularity === "section",
      },
      reasons,
    };
  }

  // Primary 2x2 Route Split (A1 / A2 / B1 / B2)
  const isRouteA = hasBoundSpec && resolvedDepth === "full";
  const route: L3WebpageRoute = isRouteA
    ? resolvedGranularity === "section"
      ? "A2-full-section"
      : "A1-full-site"
    : resolvedGranularity === "section"
      ? "B2-visual-section"
      : "B1-visual-site";

  if (isRouteA) {
    reasons.push(
      `${route}: full DESIGN.md locked as sole styling, skeleton, and motion authority (zero source screenshots)`,
    );
    if (resolvedGranularity === "section") {
      skillBlocks.push(SECTION_INHERIT_THEME_BLOCK);
    }
  } else {
    reasons.push(
      `${route}: visual/image route — mounting anti-boilerplate skeleton cadence and color-neutral scroll motion`,
    );
    if (resolvedGranularity === "section") {
      skillBlocks.push(SECTION_INHERIT_THEME_BLOCK);
    } else {
      enabledSkills.push("skeleton-cadence");
      const skeletonDoc = loadWebCraftReferenceMarkdown(
        "hero-skeletons-and-direction.md",
        input.refsDirOverride,
      );
      if (skeletonDoc) {
        skillBlocks.push(`[L3 路线 B · 多幕骨架与破套壳节奏]\n${skeletonDoc}`);
      }
    }

    enabledSkills.push("scroll-motion");
    const motionDoc = loadWebCraftReferenceMarkdown(
      "motion-and-scroll-narrative.md",
      input.refsDirOverride,
    );
    if (motionDoc) {
      skillBlocks.push(
        `[L3 路线 B · 清爽基础滚动叙事（铁律：100% 继承当前规范配色，绝不改色）]\n${motionDoc}`,
      );
    }
  }

  // Dynamic High-Order Skill Gate 1: Signature FX (`motion-recipes.ts`)
  const explicitFx = EXPLICIT_SIGNATURE_FX_RE.test(combinedText);
  const videoScrubRequested =
    Boolean(input.hasPendingVideoSlots) || input.preferredTier === "full-media";
  const codeOnlyFallbackFx = !isRouteA && isCodeOnly && !isHospitality;
  if (explicitFx || videoScrubRequested || codeOnlyFallbackFx) {
    enabledSkills.push("signature-fx");
    reasons.push(
      explicitFx
        ? "signature-fx: explicitly requested by user"
        : videoScrubRequested
          ? "signature-fx: video scroll-scrub / full-media stage active"
          : "signature-fx: code-only fallback on non-hospitality domain",
    );
  }

  // Dynamic High-Order Skill Gate 2: Play & Tactile Interaction (Route A & B)
  if (shouldAttachPlayTactileCraft(input.prompt, input.title)) {
    enabledSkills.push("play-tactile");
    const playDoc = loadWebCraftReferenceMarkdown(
      "play-and-tactile-interaction.md",
      input.refsDirOverride,
    );
    if (playDoc) {
      skillBlocks.push(`[L3 按需能力 · 强手感玩法与操控闭环]\n${playDoc}`);
    }
    reasons.push("play-tactile: interactive game/knob/gacha signal detected");
  }

  // Dynamic High-Order Skill Gate 3: High-Concept Clean-Plate & 3-Layer Depth
  if (CLEAN_PLATE_DEPTH_RE.test(combinedText)) {
    enabledSkills.push("clean-plate-depth");
    const mediaDoc = loadWebCraftReferenceMarkdown(
      "image-ideation-and-media.md",
      input.refsDirOverride,
    );
    if (mediaDoc) {
      skillBlocks.push(`[L3 按需能力 · 高概念视觉稿、净板重绘与三层景深]\n${mediaDoc}`);
    }
    reasons.push("clean-plate-depth: clean-plate / foreground depth signal detected");
  }

  // Dynamic High-Order Skill Gate 4: Precision SVG & Data Diagrams
  if (PRECISION_SVG_INTENT_RE.test(combinedText) || isCodeOnly) {
    enabledSkills.push("precision-svg");
    skillBlocks.push(PRECISION_SVG_GUARD_BLOCK);
    reasons.push("precision-svg: diagram/emblem intent or code-only tier");
  }

  const hasExplicitAuthority = hasBoundSpec || Boolean(input.hasUserReferenceImages);

  return {
    route,
    depth: resolvedDepth,
    granularity: resolvedGranularity,
    singleAuthorityLocked: isRouteA,
    allowReferenceImages: !isRouteA,
    allowFallbackTokens: !hasExplicitAuthority && resolvedGranularity === "site",
    allowAutoStyleRecall: !isRouteA && !input.hasUserReferenceImages,
    maxDesignSystemChars: isRouteA ? L3_ROUTE_A_MAX_SPEC_CHARS : L3_ROUTE_B_MAX_SPEC_CHARS,
    enabledSkills,
    skillBlocks,
    qaProfile: {
      route,
      preserveNativeMotion: isRouteA,
      verifyReferenceFidelity: !isRouteA && hasExplicitAuthority,
      sectionOnly: resolvedGranularity === "section",
    },
    reasons,
  };
}
