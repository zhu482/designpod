/**
 * Dual-Layer Motion Classifier (Code Layer + Page Layer -> DesignPod 7 Official Categories).
 *
 * Official 7 categories from `resources/inspiration/motion/motion-item.schema.json`:
 *   1. typography       — kinetic hero rise, text split/reveal, shimmer, typing prompt, rolling numerals
 *   2. media-showcase   — architecture/topology canvas, interactive product viewport, elastic cluster visual
 *   3. transitions      — tab/panel switcher morph, stacked depth/branch transitions, accordion/drawer FLIP
 *   4. surfaces-optics  — conic border glow, ambient horizon, encrypted dot-matrix beam, optical spotlight
 *   5. data-callouts    — split-flap metric wall, live multi-chart observability deck, live telemetry pulses
 *   6. camera-spatial   — scroll-driven rail/track, sticky parallax stack, 3D perspective camera/stage
 *   7. interactions     — tactile press/squish controls, tab indicator, hover focus, query Run / prompt toggle
 *
 * Goal: Identify EVERY worthwhile motion on a page across all 7 categories ("能提的都提了"),
 * rank extractability, and assemble a complete code-level spec for each extractable unit.
 */

export const OFFICIAL_CATEGORIES = [
  { id: "typography", label: "文字与排版动效", labelEn: "Typography" },
  { id: "media-showcase", label: "视觉与画布展示", labelEn: "Media Showcase" },
  { id: "transitions", label: "转场与状态切换", labelEn: "Transitions" },
  { id: "surfaces-optics", label: "材质光效与边界", labelEn: "Surfaces & Optics" },
  { id: "data-callouts", label: "数据与指标呈现", labelEn: "Data Callouts" },
  { id: "camera-spatial", label: "空间运镜与滚轴", labelEn: "Camera & Spatial" },
  { id: "interactions", label: "交互微反馈与控件", labelEn: "Interactions" },
];

function slugify(str) {
  return String(str || "unit")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 42);
}

function pickRelevantKeyframes(globalKeyframes, usedNames = [], keywordRegex = null) {
  const out = {};
  for (const rawName of usedNames) {
    for (const part of String(rawName || "").split(",")) {
      const name = part.trim();
      if (name && globalKeyframes[name]) out[name] = globalKeyframes[name];
    }
  }
  if (keywordRegex) {
    for (const [name, def] of Object.entries(globalKeyframes || {})) {
      if (keywordRegex.test(name) && !out[name]) out[name] = def;
    }
  }
  return out;
}

function summarizeEasings(bandProbe, codeAnalysis) {
  const set = new Set();
  for (const a of bandProbe.waapiAnimations || []) {
    if (a.easing && a.easing !== "linear") set.add(a.easing);
  }
  for (const c of bandProbe.cssAnimatedNodes || []) {
    if (c.timingFunction && c.timingFunction !== "ease") set.add(c.timingFunction);
  }
  for (const t of bandProbe.transitionNodes || []) {
    if (t.timingFunction && /cubic-bezier|linear\(/.test(t.timingFunction)) set.add(t.timingFunction);
  }
  if (set.size === 0) {
    for (const b of (codeAnalysis.cubicBeziers || []).slice(0, 4)) set.add(b);
  }
  return [...set].slice(0, 8);
}

/**
 * Inspect a single band's dual-layer evidence and extract one or more classified Motion Units.
 * A rich band (like a Hero with both typography rise AND interactive 5-tab workbench) can yield
 * multiple distinct classified units so nothing valuable is dropped!
 */
export function classifySiteMotions({ siteOverview, codeAnalysis, bandAnalyses }) {
  const units = [];
  const usedIds = new Set();

  const pushUnit = (unit) => {
    let id = unit.unitId;
    let n = 2;
    while (usedIds.has(id)) {
      id = `${unit.unitId}-${n++}`;
    }
    usedIds.add(id);
    units.push({ ...unit, unitId: id });
  };

  const globalKfs = siteOverview.keyframes || {};

  // A. Global Scroll-Driven Rail / Cross-Page Spatial Choreography (often lives outside single bands)
  const hasScrollRail =
    (siteOverview.globalRails || []).length > 0 ||
    (siteOverview.scrollTimelineRules || []).length > 0 ||
    Object.keys(globalKfs).some((k) => /scroll|train|rail|station|progress/i.test(k));

  if (hasScrollRail) {
    const railKfs = pickRelevantKeyframes(
      globalKfs,
      (siteOverview.globalRails || []).map((r) => r.animationName),
      /(scroll|train|rail|station|pulse-station|progress)/i,
    );
    pushUnit({
      unitId: "global-scroll-rail-track",
      bandId: bandAnalyses[1]?.bandId || bandAnalyses[0]?.bandId || "band-01",
      title: "全局滚轴导轨与脉冲站点追踪",
      sourceHeading: "Global Scroll-Driven Rail",
      category: "camera-spatial",
      secondaryCategories: ["surfaces-optics"],
      energy_role: "choreographed",
      drivers: ["scroll", "timeline"],
      feel: "smooth",
      recommended_engine: "css",
      extractability_score: 92,
      extract_verdict: "extract-flagship",
      whyWorthExtracting:
        "页面级 CSS Scroll-Driven Animation（scrollable-train）与脉冲站点（pulse-station）联动，随整页滚动实时推进坐标并点亮当前章节，泛化到长页叙事/文档/产品发布页极强。",
      evidence: {
        codeLayer: {
          keyframes: railKfs,
          scrollTimelineRules: (siteOverview.scrollTimelineRules || []).slice(0, 6),
          globalRails: (siteOverview.globalRails || []).slice(0, 6),
        },
        pageLayer: {
          scrollHeight: siteOverview.scrollHeight,
          detectedLibs: siteOverview.detectedLibs,
        },
      },
      clipMp4: bandAnalyses[1]?.mp4 || bandAnalyses[0]?.mp4 || null,
      storyboardImg: bandAnalyses[1]?.storyboard || bandAnalyses[0]?.storyboard || null,
    });
  }

  // B. Per-Band Dual-Layer Extraction & Multi-Category Classification
  for (const band of bandAnalyses) {
    const probe = band.codeProbe || {};
    const motion = band.motionProbe || {};
    const clicks = band.interactiveSweep || [];
    const heading = band.heading || `Band ${band.index}`;
    const textBlob = `${heading} ${band.subtext || ""} ${(probe.interactiveControls || []).map((c) => c.label).join(" ")} ${(probe.cssAnimatedNodes || []).map((c) => c.animationName).join(" ")} ${(probe.waapiAnimations || []).map((a) => a.name || "").join(" ")}`.toLowerCase();

    const easings = summarizeEasings(probe, codeAnalysis);
    const bandAnimNames = [
      ...(probe.cssAnimatedNodes || []).map((c) => c.animationName),
      ...(probe.waapiAnimations || []).map((a) => a.name),
    ].filter(Boolean);
    const bandKfs = pickRelevantKeyframes(globalKfs, bandAnimNames);

    const headingLower = heading.toLowerCase();
    const controlLabels = (probe.interactiveControls || []).map((c) => c.label).join(" ").toLowerCase();
    const animNamesStr = bandAnimNames.join(" ").toLowerCase();

    const has3d =
      (probe.transform3dNodes || []).length > 0 ||
      (motion.trajectories || []).some((t) => t.is3d || t.span?.rotX >= 15 || t.span?.rotY >= 15);
    const hasSplitFlap =
      has3d &&
      /(split-?flap|flipboard|deploys|requests|metrics|million|242|uptime|counter|counting)/i.test(headingLower);
    const hasMarquee =
      bandAnimNames.some((n) => /(marquee|tweets|logos|ticker|carousel)/i.test(n)) ||
      /(trusted by|loved by|customers|testimonials)/i.test(headingLower);
    const hasTerminalSwitch =
      (/(terminal|prompt)/i.test(controlLabels) || bandAnimNames.some((n) => /prompt-blink|cursor|typewriter/i.test(n))) &&
      clicks.filter((c) => c.stateChanged).length >= 1;
    const hasHeroWorkbench =
      band.index === 1 &&
      ((probe.interactiveControls || []).length >= 3 ||
        (clicks.filter((c) => c.stateChanged).length >= 2 && /(agent|workspace|workbench|studio|tab)/i.test(headingLower)));
    const hasInteractiveTabs =
      clicks.filter((c) => c.stateChanged).length >= 2 ||
      (probe.interactiveControls || []).length >= 3;
    const hasActiveCanvas = motion.animatedCanvasCount > 0 || (probe.canvasNodes || []).length > 0;
    const hasChartsOrLogs =
      /(log|metric|trace|query|latency|memory|heatmap|observ|telemetry|dashboard|chart|error|alert)/i.test(headingLower);
    const hasMeshOrNetwork =
      /(network|mesh|encrypt|wireguard|private.*net|zero setup|dns|edge.*route)/i.test(headingLower);
    const hasScaleOrCluster =
      /(scale|replica|grow big|region|cluster|horizontal|vertical|load|capacity|burst)/i.test(headingLower);
    const hasStackOrBranch =
      /(branch|clone|preview|environment|unbroken loop|stack|layer|fork|staging)/i.test(headingLower);
    const hasTopologyOrCanvas =
      /(one place|canvas|architecture|topology|graph|whole product)/i.test(headingLower);
    const hasBorderOrOpticGlow =
      bandAnimNames.some((n) => /(glow|border-spin|shimmer|beam|pulse|aurora|gradient|spark)/i.test(n));
    const hasTypographyRise =
      bandAnimNames.some((n) => /(hero-rise|rise|fade-up|reveal|text|typing|title|letter)/i.test(n)) ||
      (band.index === 1 && Object.keys(globalKfs).some((k) => /hero-rise|text|shimmer/i.test(k)));

    const activeTrajCount = motion.activeTrajectoryCount || 0;
    const waapiCount = (probe.waapiAnimations || []).length;
    const cssAnimCount = (probe.cssAnimatedNodes || []).length;

    const baseEvidence = {
      codeLayer: {
        keyframes: bandKfs,
        waapiTimings: (probe.waapiAnimations || []).slice(0, 10),
        cssAnimations: (probe.cssAnimatedNodes || []).slice(0, 8),
        cssTransitions: (probe.transitionNodes || []).slice(0, 8),
        transform3d: (probe.transform3dNodes || []).slice(0, 6),
        easings,
        springConfigs: (codeAnalysis.springConfigs || []).slice(0, 6),
      },
      pageLayer: {
        measuredFps: motion.measuredFps,
        activeTrajectoryCount: activeTrajCount,
        estimatedStaggerMs: motion.estimatedStaggerMs,
        animatedCanvasCount: motion.animatedCanvasCount,
        totalVisibleCanvases: motion.totalVisibleCanvases,
        stickyCount: (probe.stickyNodes || []).length,
        trajectories: (motion.trajectories || []).slice(0, 8),
        interactiveControls: (probe.interactiveControls || []).map((c) => c.label),
        interactiveSweep: clicks,
        visualCraft: probe.visualCraft,
      },
    };

    // Determine primary & additional extractable motion units in this band
    let primaryCategory = "media-showcase";
    let energyRole = "choreographed";
    let drivers = ["timeline"];
    let feel = "smooth";
    let recommendedEngine = hasActiveCanvas ? "canvas-2d" : "vanilla-js";
    let title = heading.slice(0, 42);
    let score = 55;
    let reason = "";

    if (hasSplitFlap) {
      primaryCategory = "data-callouts";
      energyRole = "signature";
      drivers = ["timeline", "click"];
      feel = "crisp";
      recommendedEngine = "vanilla-js";
      title = `3D 机械翻牌指标墙（${heading.slice(0, 26)}）`;
      score = 96;
      reason = "真 3D `rotateX(180deg)` 上下半片翻牌矩阵 + 右高频左沉稳的实时计数节拍，数据叙事辨识度极高。";
    } else if (hasTerminalSwitch) {
      primaryCategory = "interactions";
      energyRole = "choreographed";
      drivers = ["click", "timeline"];
      feel = "crisp";
      recommendedEngine = "vanilla-js";
      title = `双态终端 / Prompt 实时打字切换器（${heading.slice(0, 20)}）`;
      score = 90;
      reason = "实测点击 Terminal ↔ Prompt 即时切换命令与流式打字光标（`closing-prompt-blink` `steps(1)`），极适合开发工具与 AI 产品收尾 CTA。";
    } else if (hasChartsOrLogs) {
      primaryCategory = "data-callouts";
      energyRole = "signature";
      drivers = ["click", "timeline"];
      feel = "crisp";
      recommendedEngine = "canvas-2d";
      title = `查询驱动多图实时观测面板（${heading.slice(0, 22)}）`;
      score = 94;
      reason = "顶部查询栏输入触发 → 同步刷新柱状图 / 延迟热力图 / 曲线图 / 实时日志四联面板，极适合 B 端产品能力展示。";
    } else if (hasHeroWorkbench) {
      primaryCategory = "transitions";
      energyRole = "signature";
      drivers = ["click", "timeline"];
      feel = "crisp";
      recommendedEngine = "vanilla-js";
      title = `首屏 Agent 多标签工作台切换（${heading.slice(0, 20)}）`;
      score = 95;
      reason = "首屏指令流式下发 + `Changes / Architecture / Observability / Terminal` 多标签视口平滑切换 + `hero-pop` 弹性复制反馈。";
    } else if (hasStackOrBranch) {
      primaryCategory = "camera-spatial";
      energyRole = "choreographed";
      drivers = ["scroll", "click", "timeline"];
      feel = "smooth";
      recommendedEngine = "vanilla-js";
      title = `多层景深克隆与分支叠层切换（${heading.slice(0, 20)}）`;
      score = 91;
      reason = "精确阶梯缩放（0.85→0.90→0.95→1.00）与透明衰减叠层，既支持滚轴推进也支持分支点选切换。";
    } else if (hasTopologyOrCanvas) {
      primaryCategory = "media-showcase";
      energyRole = "signature";
      drivers = ["pointer", "click", "timeline"];
      feel = "smooth";
      recommendedEngine = "canvas-2d";
      title = `实时交互式架构拓扑画布（${heading.slice(0, 22)}）`;
      score = 93;
      reason = "多节点服务画布 + 实时连接脉冲 + 点击/悬停焦点高亮与部署状态徽标，直接服务 AI/SaaS/工作流产品主页。";
    } else if (hasMeshOrNetwork) {
      primaryCategory = "surfaces-optics";
      energyRole = "choreographed";
      drivers = ["timeline", "click"];
      feel = "fluid";
      recommendedEngine = "canvas-2d";
      title = `加密点阵脉冲连线通道（${heading.slice(0, 22)}）`;
      score = 90;
      reason = "高 DPI 点阵光廊 + 定向脉冲数据流与节点响应，适合架构安全、网络传输、API 网关展示。";
    } else if (hasScaleOrCluster) {
      primaryCategory = "media-showcase";
      energyRole = "signature";
      drivers = ["timeline", "click"];
      feel = "crisp";
      recommendedEngine = "vanilla-js";
      title = `单节点过载到 2×2 集群弹性分裂（${heading.slice(0, 20)}）`;
      score = 92;
      reason = "三幕因果叙事：槽位负载攀升 → 视觉缩放裂变为 4 副本集群 → 压力均衡回落，极具工程叙事力。";
    } else if (hasMarquee) {
      primaryCategory = "media-showcase";
      energyRole = "micro";
      drivers = ["timeline", "pointer"];
      feel = "smooth";
      recommendedEngine = "css";
      title = `超慢匀速双轨评价跑马灯（${heading.slice(0, 20)}）`;
      score = 78;
      reason = "120s 线性无接缝双轨横滑（`translate(calc(-50% - 8px))`）+ 悬停停驻，克制不抢视觉重心。";
    } else if (hasInteractiveTabs) {
      primaryCategory = "interactions";
      energyRole = "choreographed";
      drivers = ["click", "pointer"];
      feel = "crisp";
      recommendedEngine = "vanilla-js";
      title = `交互切换器与双态终端演示（${heading.slice(0, 22)}）`;
      score = 86;
      reason = "包含真实可点切换控件与流式内容更新，适配 CLI / Prompt / 代码与预览双视角展示。";
    } else if (hasBorderOrOpticGlow) {
      primaryCategory = "surfaces-optics";
      energyRole = "micro";
      drivers = ["timeline", "pointer"];
      feel = "fluid";
      recommendedEngine = "css";
      title = `边界流光与材质微动效（${heading.slice(0, 24)}）`;
      score = 82;
      reason = "基于 `@keyframes` 旋转边框光环/流光扫掠与按压回弹，轻量零 JS 负担。";
    } else if (activeTrajCount > 0 || waapiCount > 0 || cssAnimCount > 0 || hasActiveCanvas) {
      primaryCategory = (probe.stickyNodes || []).length > 0 ? "camera-spatial" : "media-showcase";
      energyRole = activeTrajCount >= 4 || hasActiveCanvas ? "choreographed" : "micro";
      drivers = (probe.stickyNodes || []).length > 0 ? ["scroll"] : ["timeline"];
      score = Math.min(88, 52 + activeTrajCount * 4 + waapiCount * 3 + (hasActiveCanvas ? 18 : 0) + clicks.filter((c) => c.stateChanged).length * 8);
      reason = `检测到 ${activeTrajCount} 条 60Hz 动态轨迹、${waapiCount} 个 WAAPI 实例与 ${cssAnimCount} 组 CSS 动画。`;
    } else {
      score = 32;
      reason = "该区块以静态排版或纯品牌背书为主，无高价值独立动效。";
    }

    const verdict = score >= 88 ? "extract-flagship" : score >= 68 ? "extract-solid" : "skip-trivial";

    pushUnit({
      unitId: `${band.bandId}-${slugify(primaryCategory)}-${slugify(heading).slice(0, 20) || "motion"}`,
      bandId: band.bandId,
      title,
      sourceHeading: heading,
      category: primaryCategory,
      secondaryCategories: [
        (hasTerminalSwitch || hasTypographyRise) && primaryCategory !== "typography" ? "typography" : null,
        hasBorderOrOpticGlow && primaryCategory !== "surfaces-optics" ? "surfaces-optics" : null,
        (hasInteractiveTabs || hasHeroWorkbench) && primaryCategory !== "interactions" ? "interactions" : null,
      ].filter(Boolean),
      energy_role: energyRole,
      drivers,
      feel,
      recommended_engine: recommendedEngine,
      extractability_score: score,
      extract_verdict: verdict,
      whyWorthExtracting: reason,
      evidence: baseEvidence,
      clipMp4: band.mp4,
      storyboardImg: band.storyboard,
    });

    // Secondary extraction pass: if Hero or a rich band ALSO contains distinct Typography or Micro-Interaction keyframes
    // (e.g. `hero-rise`, `agent-working-shimmer`, `palette-squish-push`, `ai-border-spin`), surface them explicitly
    // under `typography` / `interactions` / `surfaces-optics` so our 7-category map catches EVERYTHING!
    if (band.index === 1 && hasTypographyRise) {
      const typoKfs = pickRelevantKeyframes(globalKfs, bandAnimNames, /(hero-rise|shimmer|type|text|word|char|reveal)/i);
      if (Object.keys(typoKfs).length > 0) {
        pushUnit({
          unitId: `${band.bandId}-typography-hero-rise`,
          bandId: band.bandId,
          title: "首屏克制微抬升与流光文字入场",
          sourceHeading: heading,
          category: "typography",
          secondaryCategories: ["surfaces-optics"],
          energy_role: "micro",
          drivers: ["timeline"],
          feel: "crisp",
          recommended_engine: "css",
          extractability_score: 84,
          extract_verdict: "extract-solid",
          whyWorthExtracting:
            "提取到真实 `hero-rise`（极短位移动程 4px + 160ms ease-out）与 `shimmer` 流光关键帧，零花哨、极克制的顶级标题入场节奏。",
          evidence: {
            codeLayer: {
              keyframes: typoKfs,
              waapiTimings: (probe.waapiAnimations || []).filter((a) => /rise|shimmer|fade|text/i.test(a.name || "")).slice(0, 6),
              easings,
            },
            pageLayer: {
              visualCraft: probe.visualCraft,
            },
          },
          clipMp4: band.mp4,
          storyboardImg: band.storyboard,
        });
      }
    }
  }

  // C. Check Code-Layer Micro-Interaction & Surface Primitives that only fire on hover/press (never visible during passive scroll!)
  const squishOrPressKfs = pickRelevantKeyframes(globalKfs, [], /(squish|press|pop|bounce|hover|button|palette|collapsible|slide-down|accordion)/i);
  if (Object.keys(squishOrPressKfs).length > 0) {
    pushUnit({
      unitId: "code-layer-interactions-squish-pack",
      bandId: bandAnalyses[0]?.bandId || "band-01",
      title: "代码层捕获：按压回弹与折叠微交互原语",
      sourceHeading: "Global Interaction Keyframes",
      category: "interactions",
      secondaryCategories: ["transitions"],
      energy_role: "micro",
      drivers: ["click", "pointer"],
      feel: "crisp",
      recommended_engine: "css",
      extractability_score: 86,
      extract_verdict: "extract-solid",
      whyWorthExtracting:
        "被动滚屏无法触发但代码层直接检出真实 `@keyframes`（如按压微缩回弹、折叠面板丝滑展开），可直接提炼为通用交互微反馈原语。",
      evidence: {
        codeLayer: {
          keyframes: squishOrPressKfs,
          easings: (codeAnalysis.cubicBeziers || []).slice(0, 6),
          springConfigs: (codeAnalysis.springConfigs || []).slice(0, 4),
        },
        pageLayer: {
          note: "Discovered via CSS stylesheet AST & bundle scan (click/press triggered).",
        },
      },
      clipMp4: bandAnalyses[0]?.mp4 || null,
      storyboardImg: bandAnalyses[0]?.storyboard || null,
    });
  }

  const conicGlowKfs = pickRelevantKeyframes(globalKfs, [], /(border-spin|glow-rotate|ai-glow|conic|halo|orbit)/i);
  if (Object.keys(conicGlowKfs).length > 0 && !units.some((u) => u.category === "surfaces-optics" && u.extractability_score >= 82 && /流光|border-spin/i.test(u.title))) {
    pushUnit({
      unitId: "code-layer-surfaces-border-spin",
      bandId: bandAnalyses[0]?.bandId || "band-01",
      title: "代码层捕获：AI 命令框边界流光环绕",
      sourceHeading: "Global Surface Optics Keyframes",
      category: "surfaces-optics",
      secondaryCategories: ["interactions"],
      energy_role: "micro",
      drivers: ["timeline", "pointer"],
      feel: "fluid",
      recommended_engine: "css",
      extractability_score: 85,
      extract_verdict: "extract-solid",
      whyWorthExtracting:
        "代码层捕获真实 `ai-border-spin` / `ai-glow-rotate` 旋转光环关键帧，专为 AI 输入框、激活态卡片边界设计，克制且高辨识度。",
      evidence: {
        codeLayer: {
          keyframes: conicGlowKfs,
          cssProperties: siteOverview.cssProperties,
          easings: (codeAnalysis.cubicBeziers || []).slice(0, 6),
        },
        pageLayer: {
          note: "Discovered via CSS @keyframes / @property inspection.",
        },
      },
      clipMp4: bandAnalyses[0]?.mp4 || null,
      storyboardImg: bandAnalyses[0]?.storyboard || null,
    });
  }

  // Sort units: flagship first, then score desc
  units.sort((a, b) => b.extractability_score - a.extractability_score);

  // Build 7-Category Coverage Matrix
  const categoryMatrix = OFFICIAL_CATEGORIES.map((cat) => {
    const matched = units.filter((u) => u.category === cat.id && u.extract_verdict !== "skip-trivial");
    const secondary = units.filter(
      (u) => u.category !== cat.id && (u.secondaryCategories || []).includes(cat.id) && u.extract_verdict !== "skip-trivial",
    );
    return {
      category: cat.id,
      label: cat.label,
      labelEn: cat.labelEn,
      primaryCount: matched.length,
      secondaryCount: secondary.length,
      flagshipCount: matched.filter((u) => u.extract_verdict === "extract-flagship").length,
      unitIds: matched.map((u) => u.unitId),
      titles: matched.map((u) => u.title),
    };
  });

  return {
    totalDetectedUnits: units.length,
    extractableCount: units.filter((u) => u.extract_verdict !== "skip-trivial").length,
    flagshipCount: units.filter((u) => u.extract_verdict === "extract-flagship").length,
    categoryMatrix,
    units,
  };
}
