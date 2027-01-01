/**
 * Loom Capability-Aware Motion Mechanism Router (Style-Agnostic).
 *
 * Pure mechanism primitives — ZERO hardcoded hex palettes, ZERO hardcoded font weights.
 * Visual identity (palette, polarity, typography, surface) is always owned by the active `DESIGN.md`,
 * while these compact recipes supply specialized physical/interactive mechanisms on demand.
 */

import { isLoomZhLocale, pickLoomText } from "../locale-utils.js";
import { classifyWebpageTrack } from "./inspiration-retriever.js";

export type LoomMediaCapabilityTier = "full-media" | "image-only" | "code-only";
export type LoomMediaTierPreference = "auto" | LoomMediaCapabilityTier;
export type LoomArtifactSurface = "webpage" | "presentation";

export type LoomMotionRecipeId =
  | "webgl-fluid-shader"
  | "cursor-paper-tear"
  | "layered-curtain-parallax"
  | "scroll-scrubbed-stage"
  | "liquid-glass-atelier"
  | "b2b-precision-admin"
  | "b2b-telemetry-dashboard";

export interface LoomMediaCapabilities {
  readonly hasImage: boolean;
  readonly hasCutout?: boolean;
  readonly hasNativeTransparent?: boolean;
  readonly supportsReferenceImages?: boolean;
  readonly activeImageModelId?: string;
  readonly activeImageModelLabel?: string;
  readonly hasVideo: boolean;
  readonly activeVideoModelId?: string;
  readonly activeVideoModelLabel?: string;
  readonly supportsImageToVideo?: boolean;
  readonly supportsFirstLastFrameVideo?: boolean;
}

export interface LoomMotionRecipe {
  readonly id: LoomMotionRecipeId;
  readonly title: string;
  readonly zhTitle: string;
  readonly supportedSurfaces: readonly LoomArtifactSurface[];
  readonly minimumTier: LoomMediaCapabilityTier;
  readonly summary: string;
  readonly webpageBlueprint: string;
  readonly presentationBlueprint: string;
  readonly fallbackDiscipline: string;
}

export interface ResolvedMotionRecipe {
  readonly tier: LoomMediaCapabilityTier;
  readonly surface: LoomArtifactSurface;
  readonly recipe: LoomMotionRecipe;
  readonly reason: string;
  readonly promptBlock: string;
}

export const DESIGNPOD_MOTION_RECIPES: readonly LoomMotionRecipe[] = [
  {
    id: "webgl-fluid-shader",
    title: "Real-Time WebGL2 Optical & Material Shader",
    zhTitle: "WebGL2 物理光学着色器机制",
    supportedSurfaces: ["webpage", "presentation"],
    minimumTier: "code-only",
    summary:
      "Zero-asset native WebGL2 fragment shader driven by the active DESIGN.md background & accent variables (no purple-blue neon clouds).",
    webpageBlueprint: [
      "- **原生单文件 WebGL2 片元着色器（底层 `<canvas>`，含降级）**：传入 `u_time`、`u_resolution`、`u_mouse`（阻尼追踪）与 `u_scroll`；若开启 `alpha: true` 必须设 `premultipliedAlpha: false` 防止浅底过曝发白。",
      "- **严格继承当前规范色板**：着色器底色与光带必须完全读取当前 `DESIGN.md` 语义变量（严禁无根据紫蓝霓虹极光与渐变标题）。",
    ].join("\n"),
    presentationBlueprint:
      "- 全局共享 1 个低干扰单色光学背景 `<canvas>`（严禁每页新建上下文），正文数据页降速降亮保证 16:9 阅读清晰。",
    fallbackDiscipline:
      "不支持 WebGL2 或命中 `prefers-reduced-motion: reduce` 时静默退化为静态中性光场，绝不白屏。",
  },
  {
    id: "cursor-paper-tear",
    title: "Interactive Cursor Paper-Tear & Spring Physics Stage",
    zhTitle: "光标物理撕纸揭露与弹簧卡片机制",
    supportedSurfaces: ["webpage", "presentation"],
    minimumTier: "code-only",
    summary:
      "Canvas 2D ragged-edge cursor tear (`destination-out`) revealing an underneath layer, paired with spring-physics flingable cards.",
    webpageBlueprint: [
      "- **双层物理撕裂画布（Canvas 2D `destination-out`）**：光标划过/拖拽实时撕开不规则纤维缺口露出底层视觉，配「重新铺平 / 一键揭开」微控件。",
      "- **物理弹簧卡片叠堆**：支持鼠标拖拽倾斜、甩飞切栈与键盘 `←/→` 切换，配色与字体完全遵循当前 `DESIGN.md`。",
    ].join("\n"),
    presentationBlueprint: "- 封面/揭秘页支持点击或滑动揭开表层，正文页保持 16:9 清晰稳定。",
    fallbackDiscipline:
      "触屏支持手势滑动；`prefers-reduced-motion: reduce` 默认呈现清晰预揭开构图并保留切换按钮。",
  },
  {
    id: "layered-curtain-parallax",
    title: "5-Layer Depth & Curtain-Wipe Showcase",
    zhTitle: "五层 Z 轴景深与帘幕擦除展台机制",
    supportedSurfaces: ["webpage", "presentation"],
    minimumTier: "code-only",
    summary:
      "5-layer Z-axis depth (oversized wordmark -> contact shadow -> hero cutout/subject -> floating accents -> foreground depth) with `clip-path` wipe & differential parallax.",
    webpageBlueprint: [
      "- **五层 Z 轴景深叠层**：超大背景字标 → 接触投影 → 核心主体（有生图时用 `layered-depth`/`cutout` 透明抠图） → 错峰轻浮装饰 → 前景柔和景深。",
      "- **帘幕擦除与差速视差**：切换型号/版本时用 `clip-path: inset(...)` 帘幕擦除并让 5 层按不同速度差依次落位（支持点击与键盘 `←/→`），视觉配色全走 `DESIGN.md` 变量。",
    ].join("\n"),
    presentationBlueprint:
      "- 将多层景深与帘幕擦除映射为 16:9 离散翻页（Magic Move），零竖向滚动条。",
    fallbackDiscipline:
      "`prefers-reduced-motion: reduce` 下停止循环漂浮改为瞬时清晰切换；移动端聚焦主体确保 0px 横向溢出。",
  },
  {
    id: "scroll-scrubbed-stage",
    title: "Scroll-Scrubbed Timeline & Pinned Scrollytelling Stage",
    zhTitle: "卷轴搓帧时间轴与钉屏叙事机制",
    supportedSurfaces: ["webpage", "presentation"],
    minimumTier: "code-only",
    summary:
      "Scroll-linked continuous narrative driving video frame scrubbing (via `#loom-video-manifest`) or procedural Canvas evolution with smooth damping.",
    webpageBlueprint: [
      "- **卷轴搓帧 / 钉屏叙事**：有滚控视频帧时驱动 60fps Canvas 阻尼搓帧（`0.12` lerp），无视频帧时无缝退化为程序化 Canvas 或分镜渐变演进，随滚动往返自然倒放。",
      "- **克制前景留白**：把主视觉留给演进舞台，前景只留精炼标题与轻量状态切换，外观全走当前 `DESIGN.md`。",
    ].join("\n"),
    presentationBlueprint:
      "- 16:9 离散翻页：仅章节开场播一次定格（Play-Once-to-Freeze），正文页保持静止可读。",
    fallbackDiscipline:
      "离线或 `prefers-reduced-motion: reduce` 下自动定格在最佳关键帧，首屏文字立即可见。",
  },
  {
    id: "liquid-glass-atelier",
    title: "3-Layer Atmospheric Field + Interactive Workbench",
    zhTitle: "三层呼吸光影场与活产品舞台机制",
    supportedSurfaces: ["webpage", "presentation"],
    minimumTier: "code-only",
    summary:
      "3-layer Z-axis composition pairing an atmospheric backdrop, sculptural wordmark behind foreground, and a genuinely interactive product stage.",
    webpageBlueprint: [
      "- **三层空间叠层**：底层微呼吸氛围图/光影场 → 中层超大标题穿过前景背后 → 前景真实可操作的交互窗口（支持真实切换标签、搜索过滤或即时状态反馈）。",
      "- **外观零覆盖**：玻璃折射、边框、字阶与明暗极性全部继承当前 `DESIGN.md`。",
    ].join("\n"),
    presentationBlueprint: "- 统一氛围底场 + 可切换维度的现场交互信息舱，严格 16:9 无滚动条。",
    fallbackDiscipline: "首屏核心元素首帧即见；离线或减动效环境保留完整排版与可操作交互。",
  },
  {
    id: "b2b-precision-admin",
    title: "B2B Precision Enterprise Admin Workbench",
    zhTitle: "B 端精密业务工作台机制（零 WebGL）",
    supportedSurfaces: ["webpage"],
    minimumTier: "code-only",
    summary:
      "High-legibility enterprise workbench mechanics: right non-blocking detail drawers, single primary action, inline filters, and tabular numerals — zero WebGL.",
    webpageBlueprint: [
      "- **B 端交互纪律（零 WebGL / 零营销海报头）**：详情编辑优先用右侧非阻断抽屉保留列表上下文；顶栏仅 1 个实心主按钮；`<=5` 态筛选用分段胶囊，所有表头/按钮 `nowrap`、数字锁定 `tabular-nums` 右对齐。",
      "- **皮肤完全继承**：明暗底色、边框与强调色严格遵循当前 `DESIGN.md`。",
    ].join("\n"),
    presentationBlueprint: "- 16:9 高可读业务架构与数据表页，等宽数字对齐，零装饰炫技。",
    fallbackDiscipline:
      "零 WebGL 低功耗流畅；移动端侧栏自动收为抽屉，表格独立横滚且整页 0px 溢出。",
  },
  {
    id: "b2b-telemetry-dashboard",
    title: "Real-Time Telemetry & Analytics Dashboard",
    zhTitle: "实时观测与精密图表仪表盘机制（零 WebGL）",
    supportedSurfaces: ["webpage"],
    minimumTier: "code-only",
    summary:
      "Observability and BI mechanics: synchronized time-range switchers, 3-4 KPI tiles, interactive crosshair SVG charts, and filterable alerts — zero WebGL.",
    webpageBlueprint: [
      "- **观测交互纪律（零 WebGL / 零霓虹光晕）**：顶部时间范围与维度切换必须真实联动刷新 3–4 张等宽数字 KPI、主矢量曲线图（含悬停十字准星与读数浮层）及告警列表。",
      "- **皮肤完全继承**：画布明暗与 1–2 个图表语义色完全继承当前 `DESIGN.md`。",
    ].join("\n"),
    presentationBlueprint: "- 16:9 核心指标与双线对比趋势图，清晰留白零发光特效。",
    fallbackDiscipline: "零 WebGL 低功耗；移动端 KPI 网格自动折行且整页 0px 横向溢出。",
  },
];

export function detectMediaCapabilityTier(
  caps?: Partial<LoomMediaCapabilities>,
): LoomMediaCapabilityTier {
  if (caps?.hasVideo) return "full-media";
  if (caps?.hasImage) return "image-only";
  return "code-only";
}

export function resolveEffectiveMediaTier(
  caps?: Partial<LoomMediaCapabilities>,
  preferredTier?: LoomMediaTierPreference,
): LoomMediaCapabilityTier {
  const detected = detectMediaCapabilityTier(caps);
  if (!preferredTier || preferredTier === "auto") return detected;
  if (preferredTier === "code-only") return "code-only";
  if (preferredTier === "image-only") {
    return caps?.hasImage ? "image-only" : "code-only";
  }
  if (caps?.hasVideo) return "full-media";
  return detected;
}

export function getMotionRecipeTitle(
  recipe: Pick<LoomMotionRecipe, "title" | "zhTitle">,
  locale?: string | null,
): string {
  return isLoomZhLocale(locale) ? recipe.zhTitle : recipe.title;
}

export function localizeMotionRecipe(
  recipe: LoomMotionRecipe,
  locale?: string | null,
): LoomMotionRecipe & { readonly displayTitle: string } {
  return {
    ...recipe,
    displayTitle: getMotionRecipeTitle(recipe, locale),
  };
}

export function getMotionRecipeById(id: LoomMotionRecipeId): LoomMotionRecipe {
  return DESIGNPOD_MOTION_RECIPES.find((r) => r.id === id) ?? DESIGNPOD_MOTION_RECIPES[0]!;
}

function extractBrandPaletteHint(designSystemText?: string): {
  readonly background?: string;
  readonly accent?: string;
} {
  if (!designSystemText) return {};
  const explicitLight = /measured light polarity/i.test(designSystemText);
  const explicitDark = /measured dark polarity|matte-dark/i.test(designSystemText);
  const isDark = explicitDark
    ? true
    : explicitLight
      ? false
      : /dark mode|^\s*background:\s*["']?#0[0-9a-f]{5}/im.test(designSystemText);
  const darkBg = /dark:\s*\n[\s\S]*?background:\s*["']?(#[0-9a-fA-F]{6})["']?/i.exec(
    designSystemText,
  )?.[1];
  const lightBg = /light:\s*\n[\s\S]*?background:\s*["']?(#[0-9a-fA-F]{6})["']?/i.exec(
    designSystemText,
  )?.[1];
  const accent = /(?:brand-accent|accent|primary):\s*["']?(#[0-9a-fA-F]{6})["']?/i.exec(
    designSystemText,
  )?.[1];
  const background = isDark ? (darkBg ?? lightBg) : (lightBg ?? darkBg);
  return {
    ...(background ? { background: background.toUpperCase() } : {}),
    ...(accent ? { accent: accent.toUpperCase() } : {}),
  };
}

function isNonTechLifestyleDomain(hay: string): boolean {
  return /咖啡|烘焙|面包|餐厅|餐饮|茶馆|茶饮|书屋|书店|民宿|酒店|旅社|花店|陶艺|手作|器物|出版|期刊|画廊|诊所|律所|建筑事务所|cafe|bakery|restaurant|hotel|guesthouse|florist|ceramics|bookstore|editorial|clinic|law\s+firm/.test(
    hay,
  );
}

export function resolveMotionRecipe(input: {
  format: LoomArtifactSurface;
  prompt: string;
  designSystemText?: string;
  capabilities?: Partial<LoomMediaCapabilities>;
  preferredTier?: LoomMediaTierPreference;
  preferredRecipeId?: LoomMotionRecipeId;
  locale?: string | null;
}): ResolvedMotionRecipe {
  const tier = resolveEffectiveMediaTier(input.capabilities, input.preferredTier);
  const surface = input.format;
  const paletteHint = extractBrandPaletteHint(input.designSystemText);
  const locale = input.locale;

  if (input.preferredRecipeId) {
    const recipe = getMotionRecipeById(input.preferredRecipeId);
    return buildResolved(
      tier,
      surface,
      recipe,
      pickLoomText(locale, `显式指定机制 ${recipe.id}`, `Explicitly selected recipe ${recipe.id}`),
      paletteHint,
      locale,
    );
  }

  const hay = `${input.prompt}\n${input.designSystemText ?? ""}`.toLowerCase();
  const track = classifyWebpageTrack(input.prompt, input.designSystemText);

  if (surface === "webpage" && track === "b-side-admin") {
    return buildResolved(
      tier,
      surface,
      getMotionRecipeById("b2b-precision-admin"),
      pickLoomText(locale, "B 端后台管理题材", "B2B admin/operations track"),
      paletteHint,
      locale,
    );
  }
  if (surface === "webpage" && track === "b-side-dashboard") {
    return buildResolved(
      tier,
      surface,
      getMotionRecipeById("b2b-telemetry-dashboard"),
      pickLoomText(locale, "实时监控/数据仪表盘题材", "Real-time telemetry dashboard track"),
      paletteHint,
      locale,
    );
  }

  const promptHay = input.prompt.toLowerCase();
  const nonTech = isNonTechLifestyleDomain(promptHay);

  if (
    /撕纸|折页|手撕|物理卡片|叠堆|纸面|tear|peel|paper\s+craft|playful|taffy|创意工作室|设计工作室|实验室|作品集|portfolio|creative\s+agency/.test(
      promptHay,
    )
  ) {
    return buildResolved(
      tier,
      surface,
      getMotionRecipeById("cursor-paper-tear"),
      pickLoomText(locale, "创意工作室/互动叙事题材", "Creative studio / interactive narrative"),
      paletteHint,
      locale,
    );
  }

  if (
    /耳机|音箱|硬件|计时器|旋钮|手机|相机|饮品|果汁|香水|美妆|球鞋|手表|汽车|配色|型号|展台|smoothie|bottle|headphone|hardware|timer|dial|product\s+launch|showcase|colorway/.test(
      promptHay,
    )
  ) {
    return buildResolved(
      tier,
      surface,
      getMotionRecipeById("layered-curtain-parallax"),
      pickLoomText(locale, "实体硬件与多配色展台题材", "Physical hardware / colorway showcase"),
      paletteHint,
      locale,
    );
  }

  if (nonTech) {
    return buildResolved(
      tier,
      surface,
      surface === "presentation"
        ? getMotionRecipeById("layered-curtain-parallax")
        : getMotionRecipeById("liquid-glass-atelier"),
      pickLoomText(locale, "非科技人文/实体空间题材", "Non-tech lifestyle / hospitality domain"),
      paletteHint,
      locale,
    );
  }

  if (
    /shader|webgl|glsl|流体|光影|渲染|材质|暗黑|光学|引擎|芯片|量子|fluid|optical|mesh/.test(hay)
  ) {
    return buildResolved(
      tier,
      surface,
      getMotionRecipeById("webgl-fluid-shader"),
      pickLoomText(locale, "光学/材质/前沿科技题材", "Optical / material / frontier tech"),
      paletteHint,
      locale,
    );
  }

  if (
    /卷轴|搓帧|分镜|沉浸|电影感|发布会|故事|scroll|cinematic|journey|storytelling|keynote/.test(
      hay,
    ) ||
    (tier === "full-media" && surface === "webpage")
  ) {
    return buildResolved(
      tier,
      surface,
      getMotionRecipeById("scroll-scrubbed-stage"),
      pickLoomText(locale, "卷轴叙事 / 满配视频舞台", "Scroll narrative / full-media stage"),
      paletteHint,
      locale,
    );
  }

  if (tier === "code-only") {
    return buildResolved(
      tier,
      surface,
      surface === "presentation"
        ? getMotionRecipeById("layered-curtain-parallax")
        : getMotionRecipeById("webgl-fluid-shader"),
      surface === "presentation"
        ? pickLoomText(
            locale,
            "纯代码档幻灯片默认机制",
            "Code-only presentation default -> 5-Layer Magic Move Curtain Transition",
          )
        : pickLoomText(
            locale,
            "纯代码档默认机制",
            "Code-only tech webpage default -> WebGL2 Monochrome Optical Shader",
          ),
      paletteHint,
      locale,
    );
  }

  return buildResolved(
    tier,
    surface,
    getMotionRecipeById("liquid-glass-atelier"),
    pickLoomText(locale, "品牌与交互舞台默认机制", "Default brand & interactive stage"),
    paletteHint,
    locale,
  );
}

function buildResolved(
  tier: LoomMediaCapabilityTier,
  surface: LoomArtifactSurface,
  recipe: LoomMotionRecipe,
  reason: string,
  paletteHint?: { readonly background?: string; readonly accent?: string },
  locale?: string | null,
): ResolvedMotionRecipe {
  const tierLabel =
    tier === "full-media"
      ? pickLoomText(locale, "满配多媒体档（视频+生图+抠图）", "Full-Media Tier")
      : tier === "image-only"
        ? pickLoomText(locale, "图像档（并发生图+抠图）", "Image-Only Tier")
        : pickLoomText(locale, "纯代码档（零图零视频）", "Code-Only Tier");

  const paletteLine =
    paletteHint?.background || paletteHint?.accent
      ? pickLoomText(
          locale,
          `- 规范色板绑定：底色 ${paletteHint.background ?? "跟随规范"} · 强调色 ${paletteHint.accent ?? "跟随规范"}（严禁覆盖）`,
          `- Bound palette: background ${paletteHint.background ?? "per spec"} · accent ${paletteHint.accent ?? "per spec"}`,
        )
      : pickLoomText(
          locale,
          "- 视觉权威：100% 继承当前 `DESIGN.md` 配色、字体与明暗极性，绝不改色。",
          "- Visual authority: strictly inherit active DESIGN.md colors, typography, and polarity.",
        );

  const body = surface === "presentation" ? recipe.presentationBlueprint : recipe.webpageBlueprint;
  const promptBlock = [
    pickLoomText(
      locale,
      `[按需特技机制 · ${recipe.zhTitle}（${recipe.id}）]`,
      `[Motion & Composition Engine · ${recipe.title} (${recipe.id})]`,
    ),
    pickLoomText(locale, `- 档位：${tierLabel}（${reason}）`, `- Tier: ${tierLabel} (${reason})`),
    paletteLine,
    body,
    pickLoomText(
      locale,
      `- 降级纪律：${recipe.fallbackDiscipline}`,
      `- Fallback discipline: ${recipe.fallbackDiscipline}`,
    ),
  ].join("\n");

  return { tier, surface, recipe, reason, promptBlock };
}
