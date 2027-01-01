/**
 * L3 Webpage Director & Orthogonal Skill Orchestrator.
 *
 * Pure scheduler — zero hardcoded design essays or color rules.
 * - Visual Authority (`DESIGN.md` / reference): owns palette, polarity, typography & core skeleton.
 * - Orthogonal Specialist Craft Skills (loaded on demand from single-source `skills/`
 *   and strictly inheriting the active `DESIGN.md` variables without overriding colors):
 *   1. `scroll-motion` (`skills/dp-motion-director/references/01..04`, sliced to only the 1–3
 *      needed handbooks per scene) — ALWAYS co-mounted on BOTH Route A & Route B so motion rises
 *      from basic fades to material-matched physics, scroll choreography & crisp micro-interactions.
 *   2. `precision-svg` (`svg-craft.md`) — mounted for diagrams, charts, hardware/acoustic/architecture specs,
 *      custom emblems, or code-only runs (with strict anti-illustration scope gate when image models exist).
 *   3. `skeleton-cadence` / `clean-plate-depth` / `play-tactile` (sliced cleanly from `layout-and-media-craft.md`).
 *   4. `signature-fx` (color-neutral mechanisms in `motion-recipes.ts`) — activated on explicit FX or code-only.
 */

import type { AppViewTypeId } from "@designpod/canvas-contracts/asset-taxonomy";
import type {
  DesignSystemDepth,
  DesignSystemGranularity,
} from "@designpod/canvas-contracts/design-system";
import { resolveDesignSystemDepth } from "../design-system/compiler.js";
import type { AppPrimitiveId } from "./app-component-kit.js";
import { buildOnDemandAppComponentBundle } from "./app-component-kit.js";
import type { MotionDirectorRefId } from "./craft-directives.js";
import {
  LAYOUT_MEDIA_CRAFT_FILE,
  loadMotionDirectorMediumLens,
  loadMotionDirectorReferenceMarkdown,
  loadSvgCraftDirective,
  loadVisualDirectorDirective,
  loadWebCraftMarkdownSection,
  loadWebCraftReferenceMarkdown,
  MOTION_CRAFT_FILE,
  shouldAttachPlayTactileCraft,
} from "./craft-directives.js";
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
  readonly motionRefsDirOverride?: string | undefined;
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
  /** On-demand `dp-motion-director` handbook IDs (`01`..`04`) mounted for website motion craft. */
  readonly selectedMotionRefs?: readonly MotionDirectorRefId[] | undefined;
  /** On-demand sliced standard component IDs for Channel B (App UI); empty for websites. */
  readonly appComponentIds?: readonly AppPrimitiveId[] | undefined;
  /** Whether Channel B App UI genuinely needs generated imagery (false for pure data/admin consoles). */
  readonly appNeedsGeneratedImages?: boolean | undefined;
  readonly qaProfile: L3QaProfile;
  readonly reasons: readonly string[];
}

export const L3_ROUTE_A_MAX_SPEC_CHARS = 120_000;
export const L3_ROUTE_B_MAX_SPEC_CHARS = 18_000;

const EXPLICIT_SIGNATURE_FX_RE =
  /(?:webgl|glsl|shader|着色器|流体光影|物理撕纸|撕纸|paper[\s-]?tear|幕布视差|curtain[\s-]?parallax|滚控搓帧|scroll[\s-]?scrub|3d\s*舞台|炫酷特效)/i;

const EXPLICIT_OPTICS_FX_RE =
  /(?:液态玻璃|折射|探照灯|透视镜|x-?ray|融球|水波|重打光|胶片颗粒|glsl|shader|webgl|three\.?js|3d\s*(?:相机|摄影机|巡游|空间|雕塑)|liquid\s*glass|metaball|relight|spotlight\s*border)/i;

const EXPLICIT_STACK_REF_RE =
  /(?:gsap|lenis|scrolltrigger|importmap|three\.?js|ogl|waapi|技术栈|起手式)/i;

const EXPLICIT_MICRO_ONLY_RE = /(?:micro-?only|仅微交互)/i;
const EXPLICIT_MOTION_REFS_RE = /motion_refs\s*[:=]\s*\[?\s*([0-4,\s"'`]+)\]?/i;

/**
 * Selects only the 1–3 targeted `dp-motion-director` handbooks (`01`..`04`) needed by the
 * current page so the generator never suffers instruction dilution from dumping all 4 files.
 */
export function selectMotionDirectorRefs(
  combinedText: string,
  options: {
    readonly isPureReadingScene: boolean;
    readonly isSectionOnly: boolean;
    readonly explicitFx: boolean;
    readonly isCodeOnly: boolean;
  },
): readonly MotionDirectorRefId[] {
  // 1. Honor explicit Main Agent SPEC directive first
  if (EXPLICIT_MICRO_ONLY_RE.test(combinedText)) {
    return ["01"];
  }
  const explicitMatch = EXPLICIT_MOTION_REFS_RE.exec(combinedText);
  if (explicitMatch?.[1]) {
    const parsed = Array.from(
      new Set(
        (explicitMatch[1].match(/\b0?[1-4]\b/g) ?? []).map(
          (token) => (token.length === 1 ? `0${token}` : token) as MotionDirectorRefId,
        ),
      ),
    );
    if (parsed.length > 0) {
      return parsed;
    }
  }

  // 2. Scene-driven automatic selection (never dumps all 4 handbooks blindly)
  if (options.isPureReadingScene) {
    return ["01"];
  }
  const refs: MotionDirectorRefId[] = ["01"];
  if (!options.isSectionOnly) {
    refs.push("02");
  }
  if (options.explicitFx || options.isCodeOnly || EXPLICIT_OPTICS_FX_RE.test(combinedText)) {
    refs.push("03");
  } else if (EXPLICIT_STACK_REF_RE.test(combinedText)) {
    refs.push("04");
  }
  return refs;
}

const HOSPITALITY_LIGHT_DOMAIN_RE = LIGHT_POLARITY_HOSPITALITY_DOMAIN_RE;

const CLEAN_PLATE_DEPTH_RE =
  /(?:净板重绘|高概念视觉稿|先出视觉稿|前景遮挡|三层景深|三层空间景深|前后分层|层次感|立体层次|景深|悬浮|抠图|视觉大胆|大胆构图|空间叙事|clean[\s-]?plate|layered[\s-]?depth|cutout|foreground\s*parallax|art\s*plate\s*redraw)/i;

const PURE_READING_DOCS_SCENE_RE =
  /(?:隐私政策|使用条款|服务协议|法律声明|文档中心|API\s*文档|接口文档|使用手册|帮助中心|更新日志|常见问题|FAQ|白皮书正文|changelog|documentation|privacy\s*policy|terms\s*of\s*service|readme|knowledge\s*base)/i;

const PRECISION_SVG_INTENT_RE =
  /(?:架构图|流程图|解剖图|结构线框|剖面|蓝图|声学|频响|拓扑图|时间轴|数据图|雷达图|折线图|柱状图|仪表|品牌徽标|logo\s*矢量|音箱|耳机|硬件|工程|architecture\s*diagram|schematic|flowchart|blueprint|data\s*viz|chart\s*svg|brand\s*emblem|acoustic|hardware|telemetry)/i;

const SECTION_INTENT_RE =
  /(?:只做.*(?:区块|模块|组件)|新增一个.*(?:区块|模块|定价|页脚)|局部模块|定价表|定价区|页脚组件|pricing\s*section|footer\s*section|single\s*section)/i;

const SECTION_INHERIT_THEME_BLOCK =
  "[单区块约束] 局部区块仅借用结构与交互状态，100% 继承当前宿主页面的 `:root` 色板、字族与圆角，严禁改写全站导航、页脚或明暗极性。";

const APP_OPTICAL_CRAFT_BLOCK =
  "[应用光学材质] 仅当参考图或需求明确包含液态玻璃、弥散柔光、轻拟物或人物无框羽化时严格按参考还原，严禁脱离参考加霓虹发光或厚边框。";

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
    const viewport: L1AppViewport =
      input.appViewport ?? detectAppViewport(input.prompt, input.title);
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
      const svgDoc = loadSvgCraftDirective("web", input.refsDirOverride);
      if (svgDoc) {
        skillBlocks.push(
          `[协同工艺 · 矢量微图表与精细图标（严格贴合参考图密度与色板，不加戏）]\n${svgDoc}`,
        );
      }
      reasons.push("app-skill:precision-svg (micro-charts & data visuals)");
    }

    if (!isEdit) {
      const appMotionLens = loadMotionDirectorMediumLens("app", input.motionRefsDirOverride);
      if (appMotionLens) {
        skillBlocks.push(`[协同工艺 · 软件界面专属微交互动效分册（micro-only）]\n${appMotionLens}`);
      }
    }

    if (APP_OPTICAL_SIGNAL_RE.test(fullContext)) {
      enabledSkills.push("optical-craft");
      skillBlocks.push(APP_OPTICAL_CRAFT_BLOCK);
      reasons.push("app-skill:optical-craft (glass/aurora/tactile fidelity)");
    }

    if (shouldAttachPlayTactileCraft(input.prompt, input.title)) {
      enabledSkills.push("play-tactile");
      const playDoc = loadWebCraftMarkdownSection(
        LAYOUT_MEDIA_CRAFT_FILE,
        "## 3.",
        input.refsDirOverride,
      );
      if (playDoc) {
        skillBlocks.push(`[协同工艺 · 强手感交互操控（严格贴合参考图外观，不加戏）]\n${playDoc}`);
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
      const playDoc = loadWebCraftMarkdownSection(
        LAYOUT_MEDIA_CRAFT_FILE,
        "## 3.",
        input.refsDirOverride,
      );
      if (playDoc) {
        skillBlocks.push(`[协同工艺 · 强手感玩法与操控闭环]\n${playDoc}`);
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
  const isV7Full =
    isRouteA &&
    (input.designSystem?.schemaVersion === "7.0" ||
      /^schema:\s*["']?loom\.design-system\/v7["']?/im.test(input.designSystem?.markdown ?? ""));
  const route: L3WebpageRoute = isRouteA
    ? resolvedGranularity === "section"
      ? "A2-full-section"
      : "A1-full-site"
    : resolvedGranularity === "section"
      ? "B2-visual-section"
      : "B1-visual-site";

  if (isRouteA) {
    reasons.push(
      isV7Full
        ? `${route}: V7.7 full DESIGN.md locked as visual & motion authority + multi-screen V7 keyframe craft grounding`
        : `${route}: full DESIGN.md locked as visual authority + orthogonal craft skills co-mounted (zero source screenshots)`,
    );
    if (resolvedGranularity === "section") {
      skillBlocks.push(SECTION_INHERIT_THEME_BLOCK);
    }
  } else {
    reasons.push(
      `${route}: visual/image route — mounting anti-box skeleton cadence + orthogonal craft skills`,
    );
    if (resolvedGranularity === "section") {
      skillBlocks.push(SECTION_INHERIT_THEME_BLOCK);
    } else {
      enabledSkills.push("skeleton-cadence");
      const skeletonDoc = loadWebCraftMarkdownSection(
        LAYOUT_MEDIA_CRAFT_FILE,
        "## 1.",
        input.refsDirOverride,
      );
      if (skeletonDoc) {
        skillBlocks.push(`[协同工艺 · 破格多幕骨架与五维调性]\n${skeletonDoc}`);
      }
    }
  }

  // Orthogonal Skill 1 (ALWAYS co-mounted on BOTH Route A & Route B): Targeted Motion Director Handbooks
  // Mounts ONLY the 1–3 matching `dp-motion-director` handbooks (`01`..`04`) instead of dumping all 4,
  // preserving active `DESIGN.md` colors and falling back to legacy `motion-and-scroll-narrative.md`
  // only when `dp-motion-director/references` is unavailable (e.g. isolated test temp dirs).
  enabledSkills.push("scroll-motion");
  const isPureReadingScene = PURE_READING_DOCS_SCENE_RE.test(combinedText);
  const explicitFx = EXPLICIT_SIGNATURE_FX_RE.test(combinedText);
  const selectedMotionRefs = selectMotionDirectorRefs(combinedText, {
    isPureReadingScene,
    isSectionOnly: resolvedGranularity === "section",
    explicitFx,
    isCodeOnly,
  });

  const motionDirectorDocs = selectedMotionRefs
    .map((refId) => ({
      refId,
      content: loadMotionDirectorReferenceMarkdown(refId, input.motionRefsDirOverride),
    }))
    .filter((entry): entry is { refId: MotionDirectorRefId; content: string } =>
      Boolean(entry.content),
    );

  if (
    motionDirectorDocs.length > 0 &&
    (!input.refsDirOverride || Boolean(input.motionRefsDirOverride))
  ) {
    const motionHeader = isRouteA
      ? `[协同工艺 · 动效导演按需切片（已挂载 ${motionDirectorDocs.map((d) => d.refId).join(", ")} · 100% 继承当前 DESIGN.md 色板与骨架，绝不改色）]`
      : `[协同工艺 · 动效导演按需切片（已挂载 ${motionDirectorDocs.map((d) => d.refId).join(", ")} · 100% 继承当前规范色板，绝不改色）]`;
    skillBlocks.push(
      `${motionHeader}\n${motionDirectorDocs.map((d) => d.content).join("\n\n---\n\n")}`,
    );
    reasons.push(
      `scroll-motion: mounted dp-motion-director refs [${selectedMotionRefs.join(",")}]`,
    );
  } else {
    const legacyMotionDoc = loadWebCraftReferenceMarkdown(MOTION_CRAFT_FILE, input.refsDirOverride);
    if (legacyMotionDoc) {
      const motionHeader = isRouteA
        ? "[协同工艺 · 动效导演与滚动叙事（100% 继承当前 DESIGN.md 色板与骨架，在原生脚本基础上升级材质出场、滚动视差与微交互，绝不改色）]"
        : "[协同工艺 · 动效导演与滚动叙事（100% 继承当前规范色板，绝不改色）]";
      skillBlocks.push(`${motionHeader}\n${legacyMotionDoc}`);
    }
  }

  // Dynamic High-Order Skill Gate 1: Signature FX (color-neutral mechanisms in `motion-recipes.ts`)
  const videoScrubRequested =
    !isRouteA && (Boolean(input.hasPendingVideoSlots) || input.preferredTier === "full-media");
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
    const playDoc = loadWebCraftMarkdownSection(
      LAYOUT_MEDIA_CRAFT_FILE,
      "## 3.",
      input.refsDirOverride,
    );
    if (playDoc) {
      skillBlocks.push(
        `[协同工艺 · 强手感玩法与操控闭环（继承当前规范色板，绝不改色）]\n${playDoc}`,
      );
    }
    reasons.push("play-tactile: interactive game/knob/gacha signal detected");
  }

  // Dynamic High-Order Skill Gate 3: Scene-Aware Layered Depth, Cutouts & Bold Media Staging
  // Automatically mounts on visual showcase/brand sites when image capability is available,
  // while keeping pure reading/docs/legal pages calm and restrained unless explicitly requested.
  const autoShowcaseDepthScene =
    hasImageCap && resolvedGranularity === "site" && !isPureReadingScene;
  if (CLEAN_PLATE_DEPTH_RE.test(combinedText) || autoShowcaseDepthScene) {
    enabledSkills.push("clean-plate-depth");
    const mediaDoc = loadWebCraftMarkdownSection(
      LAYOUT_MEDIA_CRAFT_FILE,
      "## 2.",
      input.refsDirOverride,
    );
    const visualLens = !input.refsDirOverride ? loadVisualDirectorDirective("web") : undefined;
    const combinedMediaBlock = [visualLens, mediaDoc].filter(Boolean).join("\n\n");
    if (combinedMediaBlock) {
      skillBlocks.push(
        `[协同工艺 · 视觉与媒体导演（网页分册）+ 空间景深与分层（绝不改色）]\n${combinedMediaBlock}`,
      );
    }
    reasons.push(
      CLEAN_PLATE_DEPTH_RE.test(combinedText)
        ? "clean-plate-depth: explicit layered depth / cutout / bold composition signal detected"
        : "clean-plate-depth: auto-enabled for visual brand/showcase scene",
    );
  }

  // Dynamic High-Order Skill Gate 4: Precision SVG Craft (layered `dp-svg-craft` Web Lens, Route A & B)
  if (PRECISION_SVG_INTENT_RE.test(combinedText) || isCodeOnly) {
    enabledSkills.push("precision-svg");
    const svgDoc = loadSvgCraftDirective("web", input.refsDirOverride);
    if (svgDoc) {
      skillBlocks.push(`[协同工艺 · 精细矢量图标、出版级图表与技术图解（绝不改色）]\n${svgDoc}`);
    }
    reasons.push("precision-svg: diagram/chart/hardware/emblem intent or code-only tier");
  }

  const hasExplicitAuthority = hasBoundSpec || Boolean(input.hasUserReferenceImages);

  return {
    route,
    depth: resolvedDepth,
    granularity: resolvedGranularity,
    singleAuthorityLocked: isRouteA,
    allowReferenceImages: !isRouteA || isV7Full,
    allowFallbackTokens: !hasExplicitAuthority && resolvedGranularity === "site",
    allowAutoStyleRecall: !isRouteA && !input.hasUserReferenceImages,
    maxDesignSystemChars: isRouteA ? L3_ROUTE_A_MAX_SPEC_CHARS : L3_ROUTE_B_MAX_SPEC_CHARS,
    enabledSkills,
    skillBlocks,
    selectedMotionRefs,
    qaProfile: {
      route,
      preserveNativeMotion: isRouteA,
      verifyReferenceFidelity: isV7Full || (!isRouteA && hasExplicitAuthority),
      sectionOnly: resolvedGranularity === "section",
    },
    reasons,
  };
}
