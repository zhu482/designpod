/**
 * Loom Signature Motion & Interaction Recipe Library + Capability-Aware Router.
 *
 * Solves the 70 -> 90 point leap across ALL media environments:
 * - Tier 3 (`full-media`: video + cutout + image) -> scroll/cursor-scrubbed video, multi-layer cutout curtain
 * - Tier 2 (`image-only`: image/cutout, no video) -> 5-layer curtain parallax, layered atmosphere + live stage
 * - Tier 1 (`code-only`: zero image/video, pure CLI) -> real-time WebGL2 fluid/optical shaders, Canvas 2D
 *   cursor paper-tear / spring physics, `.liquid-glass` refractive stages (never falling back to dull flat boxes!)
 *
 * Also adapts every recipe cleanly for 16:9 discrete-slide HTML Presentations (Magic Move curtain transitions,
 * single shared WebGL2 backdrop canvas, play-once-then-freeze chapter openers, zero vertical slide scroll).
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
  readonly hasVideo: boolean;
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
    title: "Real-Time WebGL2 Monochrome Optical & Material Shader",
    zhTitle: "WebGL2 单色光学与真实物理材质着色器",
    supportedSurfaces: ["webpage", "presentation"],
    minimumTier: "code-only",
    summary:
      "Zero-external-asset native WebGL2 GLSL fragment shader strictly locked to monochrome/brand physical materials (brushed liquid titanium, warm ceramic light-folds, darkroom single-hue glass refraction, or 1-bit Bayer print dither) — strictly NO purple-blue aurora clouds.",
    webpageBlueprint: [
      "### 招牌创意引擎：WebGL2 单色物理光学着色器 + 克制实心/微玻璃活产品台（零外部素材依赖）",
      "- **原生单文件 WebGL2 片元着色器（`<canvas>` 铺满底层 `fixed inset: 0; z-index: 0`，含 WebGL1/CSS 无损降级）**：基于 domain-warped FBM 与解析法线渲染宽阔有雕塑感的实时物理光影；传入 `u_time`、`u_resolution`、`u_mouse`（0.08 阻尼追踪）、`u_scroll` 与 `u_mode`。**透明度混合铁律**：凡调用 `getContext('webgl2'/'webgl', { alpha: true })` 必须显式传入 `premultipliedAlpha: false`（或输出预乘色 `vec4(col * a, a)` / 不透明 `alpha: false`），严禁在默认 `premultipliedAlpha: true` 下输出未预乘半透明 `vec4(col, 0.55)`（会导致浅色底过曝发白）；且各分段背景应与底层光影自然衔接，避免不透明首屏紧接透明第二屏造成硬截缝。",
      "- **严格反 AI 蓝紫铁律（`never violet`）**：**严禁青+蓝+紫三色极光/霓虹彩雾！**若绑定了 `DESIGN.md`，着色器底色与光带必须严格吃进该品牌的底色与唯一强调色；无设计系统时只允许在 4 套克制物理色域内切换：「暗室液态暖钛银（炭黑 `#0A0A0B` × 暖银 `#E4DFD3`）」「暖白纸墨柔光（`#F4F2EC` × 陶土砂 `#C85A32`）」「暗房单色光学玻璃（纯黑 × 单色琥珀或纯白折射）」「1-bit 黑白印刷网点抖动」。",
      "- **静默外壳 + 唯一焦点**：导航、按钮、面板边界全部走单一微调中性灰阶与 6%–10% 低透细线（禁发光蓝边、禁彩色投影、禁科幻 HUD 假参数角标）；中文主标采用 `400/500` **纯色主文字**（**严禁渐变文字**）。",
    ].join("\n"),
    presentationBlueprint: [
      "### 幻灯片招牌引擎：全套共享单画布单色光学背景（16:9 离散翻页版）",
      "- **全局唯一共享 `<canvas>`（严禁每页新建 WebGL 上下文！）**：底层放 1 个共享单色物理光影画布（**严禁蓝紫极光**，锁定炭黑暖钛银或暖白陶土柔光）；封面、章节转场、封底适度展现光影雕塑感，正文数据页自动压低亮度与流速至近静止深空/纸面绒感，保证 100% 阅读清晰度。",
      "- **严禁科幻 HUD 与发光雷达图**：数据页改用 Dieter Rams / 瑞士印刷风格的实心对比条、大尺度等宽数字标本或清晰架构表，零发光小圆点、零全大写英文假遥测标签，严格 16:9 零竖向滚动条。",
    ].join("\n"),
    fallbackDiscipline:
      "若浏览器不支持 WebGL2 或命中 `prefers-reduced-motion: reduce`，自动静默切换为单一中性色阶微明暗静态光场（禁跨色相渐变），绝不白屏或抛错。",
  },
  {
    id: "cursor-paper-tear",
    title: "Interactive Cursor Paper-Tear & Spring Physics Stage",
    zhTitle: "光标物理撕纸揭露与弹簧卡片桌板",
    supportedSurfaces: ["webpage", "presentation"],
    minimumTier: "code-only",
    summary:
      "A tactile upper paper/editorial layer that physically tears or peels open along the user's cursor trajectory using Canvas 2D ragged-edge compositing (`destination-out` + fibrous drop shadow) to reveal a kinetic studio world underneath, paired with flingable spring-physics cards.",
    webpageBlueprint: [
      "### 招牌创意引擎：光标实时物理撕纸揭露 + 弹簧可甩动桌板卡片（零外部素材依赖）",
      "- **首屏双层物理撕裂画布（Canvas 2D `destination-out` 锯齿纤维遮罩）**：表层是一张带真实纸纹噪点与克制排版的暖白/新闻纸表层；当鼠标划过或拖拽时，沿光标轨迹实时撕开有机不规则锯齿纤维缺口（边缘带 2 层撕裂毛边与投影深度），露出底层高饱和/暗调的灵动创意世界与隐藏彩蛋！提供「重新铺平纸面」和「一键撕开预览」两个轻量微控件，确保触屏与访客零门槛把玩。",
      "- **第二幕物理弹簧卡片桌板**：打造 4~5 张可真实用鼠标抓起、倾斜、甩飞切到栈底的真实物理卡片（`requestAnimationFrame` 弹簧阻尼 `stiffness / damping` + 速度旋转倾角 + 叠堆景深缩放），配点击切换与键盘 `←/→` 支持。",
      "- **排版张力**：表层走克制人文编辑宋体（`400/500`）配极细角标，撕开后的底层走高对比现代几何视觉，形成强烈“一撕见惊喜”的戏剧反差。",
    ].join("\n"),
    presentationBlueprint: [
      "### 幻灯片招牌引擎：纸面揭幕转场与可交互叠堆卡片页（16:9 离散翻页版）",
      "- 封面页与关键揭秘页支持点击/滑动撕开表层揭示核心结论；正文页严格保持 16:9 安静清晰，核心案例页允许演讲者现场拖拽或点击切换物理叠堆卡片。",
    ].join("\n"),
    fallbackDiscipline:
      "移动端支持手指滑动撕开；`prefers-reduced-motion: reduce` 时默认展示优雅预撕开构图并提供一键切换按钮，零性能负担。",
  },
  {
    id: "layered-curtain-parallax",
    title: "5-Layer Depth & Measured 970ms Curtain-Wipe Showcase",
    zhTitle: "五层 Z 轴景深与 970ms 实测帘幕视差展台",
    supportedSurfaces: ["webpage", "presentation"],
    minimumTier: "code-only",
    summary:
      "Full-viewport 5-layer depth stage (oversized background word -> soft floor shadows -> crisp hero hardware/product -> floating mid-depth elements -> blurred foreground corner bokeh elements) transitioning via a 16-point measured 970ms `clip-path` panel wipe and differential layer parallax.",
    webpageBlueprint: [
      "### 招牌创意引擎：五层 Z 轴景深 + 970ms 实测帘幕擦除产品展台（支持纯矢量精工或透明抠图）",
      '- **严格五层 Z 轴叠层（由底到顶）**：(1) 跨屏超大品牌/系列底字（精准基线居中、无截断） → (2) 柔和椭圆接触投影层 → (3) 核心产品主体（有配图能力时直接声明 `<img data-loom-image-prompt="..." data-loom-cutout="true" />` 真图；纯代码档用高质感参数化交互面板、规格卡片或巨型排印聚焦主体，严禁手绘大尺寸复杂 SVG！） → (4) 中景缓慢独立上下浮动元素（随机 `3.2s–5.0s` 周期、零同步呆板感） → (5) 前景角落柔和景深光晕装饰。',
      "- **16 点实测 970ms `clip-path` 帘幕擦除 + 5 层差速视差**：切换配色/型号时（支持顶部/底部标签滑动指示条、左右箭头、键盘 `←/→`、鼠标拖拽滑动），旧幕用分段平滑曲线（前慢、中猛冲、后轻柔落定）从右向左 `clip-path: inset(0 c*100% 0 0)` 擦除并轻微左漂（`0.14` 系数）；新幕 5 层按不同视差系数依次落位（底字 `0.40`、投影 `0.30`、主体 `0.15`、中景 `0.55`、前景虚化 `0.75`）。",
      "- **下半屏/弹层活交互仪表台**：附带可切换参数/规格/声学或性能曲线的精密交互控制台，让产品展台既震撼又可深入探索。",
    ].join("\n"),
    presentationBlueprint: [
      "### 幻灯片招牌引擎：Keynote 级五层神奇移动（Magic Move）帘幕翻页",
      "- 把 5 层景深与 970ms 帘幕擦除直接映射为幻灯片翻页引擎：切页时背景色调、超大底字、主视觉与前景标注按不同速度差错位进出，零竖向滚动条，严格锁死 16:9 视口。",
    ].join("\n"),
    fallbackDiscipline:
      "在 `prefers-reduced-motion: reduce` 下停止漂浮动画并改为瞬时清晰切换；移动端自动聚焦中心主体并隐藏角落虚化件，确保 `0px` 横向溢出。",
  },
  {
    id: "scroll-scrubbed-stage",
    title: "Scroll-Scrubbed Timeline & Pinned Scrollytelling Stage",
    zhTitle: "卷轴搓帧时间轴与钉屏叙事舞台",
    supportedSurfaces: ["webpage", "presentation"],
    minimumTier: "code-only",
    summary:
      "Scroll-linked continuous narrative stage: extracts up to 90 ImageBitmap frames for buttery 0.12-lerp Canvas video scrubbing when video is available, or drives a procedural 3D/optical Canvas & pinned GSAP ScrollTrigger breakdown cleanly when running without video.",
    webpageBlueprint: [
      "### 招牌创意引擎：卷轴时间轴搓帧与钉屏叙事舞台",
      "- **满配视频路径**：固定全屏无字短视频（禁自动播放），离屏抽帧（上限 90 帧 `ImageBitmap`）画入 DPR 限幅 `<canvas>`，用滚轮进度经 `0.12` RAF 阻尼插值平滑搓帧（CORS 不可用时无缝回退 `video.currentTime` 防抖寻址）；首屏与二屏之间留出 `65vh–80vh` 呼吸窗口专门展示形态演变。",
      "- **无视频/纯代码无缝平替路径**：当无视频素材时，用全屏高精 **Canvas 2D / WebGL2 程序化 3D 光纤/粒子/几何拆解动画** 绑定同一套 `0.12` 阻尼滚轮进度 `progress (0→1)`，随滚轮从闭合态丝滑演变到展开核心态！",
      "- **极简前景克制**：前景只浮极少的纯白轻字重标题与 1~2 块透光毛玻璃交互卡（零密集图标卡片墙），把 75% 舞台留给卷轴演进本身。",
    ].join("\n"),
    presentationBlueprint: [
      "### 幻灯片招牌引擎：章节播一次定格背景（16:9 离散翻页版 · Play-Once-to-Freeze）",
      "- 严格锁死 16:9 视口与零竖向滚动条；仅在封面与大章节页播放 2.5~3 秒展开动画后自动定格在末帧高清背景，正文页保持完全静止清晰，不干扰演讲阅读。",
    ].join("\n"),
    fallbackDiscipline:
      "支持离线与 `prefers-reduced-motion: reduce` 自动定格在最佳构图关键帧，首屏文字立即可见，绝不留黑屏等待。",
  },
  {
    id: "liquid-glass-atelier",
    title: "Breathing Atmospheric Field + Liquid-Glass Live Workbench",
    zhTitle: "呼吸感氛围光影场 + 液态玻璃活产品工作台",
    supportedSurfaces: ["webpage", "presentation"],
    minimumTier: "code-only",
    summary:
      "3-layer Z-axis depth pairing a breathing sunlit/darkroom atmospheric backdrop (photo or procedural glow), oversized display wordmark behind the foreground, dual-masked `.liquid-glass` refractive chrome, and a genuinely clickable/typeable live product workbench.",
    webpageBlueprint: [
      "### 招牌创意引擎：三层 Z 轴呼吸光影场 + 液态玻璃活产品舞台",
      "- **三层空间叠层**：底层是缓慢呼吸并随鼠标微视差的氛围光影场（有生图用无字氛围图 + 径向融边，纯代码用柔和多层径向光晕 + 微噪点）；中层是超大衬线或极简描边字标穿过产品窗口之后；前景是带双伪元素 `.liquid-glass` 真实折射描边与 60fps 鼠标追踪微光的活产品窗口。",
      "- **真可把玩的产品微界面**：窗口内部支持真实切换空间/标签、或按下 `⌘K` 真实打字模糊过滤指令并触发执行反馈，让访客一上手就感受到顶级软件质感。",
      "- **物理滚动跟手**：引入 `Lenis` + `GSAP ScrollTrigger`（`scrub: 0.7`，配离线与减动效无损降级）让产品窗体与光影随滚轮连续呼吸。",
    ].join("\n"),
    presentationBlueprint: [
      "### 幻灯片招牌引擎：液态玻璃演示舱与现场可交互数据页",
      "- 统一深/浅氛围底场 + `.liquid-glass` 玻璃信息舱，关键结论页内置现场可切换维度的轻量交互控件，严格 16:9 无滚动条。",
    ].join("\n"),
    fallbackDiscipline:
      "首屏所有主元素入场延迟 `< 0.15s` 且采用 `backwards` 防永久透明坑；离线或减动效环境平滑保留完整排版与交互。",
  },
  {
    id: "b2b-precision-admin",
    title: "B2B Precision Enterprise Admin Workbench",
    zhTitle: "B 端精密业务后台工作台（零 WebGL · 否定判据）",
    supportedSurfaces: ["webpage"],
    minimumTier: "code-only",
    summary:
      "High-legibility light-default enterprise admin console grounded in B-side page archetypes (list/filter/batch/table/right-drawer), 0.5px hairlines, concentric radii, 80%-tint badges, tabular numerals, and strict AvoidWhen rules — strictly zero WebGL or marketing bloat.",
    webpageBlueprint: [
      "### B 端精密工作台引擎（严禁 WebGL / 严禁营销页大字海报 / 严禁暗黑炫技）",
      "- **默认浅色高可读架构**（除非用户显式要求暗色）：浅灰画布 `#F7F8FA` + 纯白 `#FFFFFF` 工作区 + 1px/0.5px `#E4E7EC` 精细分割线 + 单一克制企业主色（如 `#1D4ED8` 或黑曜石 `#111318`）。",
      "- **六大骨架与七大否定判据（AvoidWhen）**：",
      "  1. **模态 ≠ 阻断**：查看/编辑单条记录详情**首选右侧非阻断抽屉（Drawer）**保留列表上下文，仅高危删除才用确认弹窗。",
      "  2. **主操作唯一性**：顶部工具栏严禁并排两个实心 Primary 按钮（主按钮仅 1 个，其余降级为白底细框次按钮）。",
      "  3. **量级与控件匹配**：状态筛选 `<= 5` 项用分段标签/胶囊平铺，多选项（如仓库/部门）用下拉筛选；所有按钮与表头强制 `white-space: nowrap` 绝不折行。",
      "  4. **数据扫读与状态克制**：表格数值/单号/数量/进度全量锁定 `font-variant-numeric: tabular-nums` 且右对齐；状态 Badge 一律用 **10% 浅色微底 + 高对比深字**（禁刺眼高饱和实心红绿块）。",
      "  5. **无衬线 + 等宽字体**：标题与正文严格使用无衬线字体（`Inter` + 思源黑体），严禁在 B 端后台使用杂志衬线宋体。",
    ].join("\n"),
    presentationBlueprint: [
      "### 幻灯片：精密业务架构与清晰数据表（16:9 离散翻页）",
      "- 保持纯白/浅灰高可读表面、1px 细线表格与右对齐等宽数字，零装饰炫技。",
    ].join("\n"),
    fallbackDiscipline:
      "纯静态与低配浏览器 100% 流畅；移动端自动收起左侧导航栏为抽屉按钮并为表格提供独立横向滚动容器（页面外层 0px 横向溢出）。",
  },
  {
    id: "b2b-telemetry-dashboard",
    title: "Real-Time Telemetry & Analytics Dashboard",
    zhTitle: "实时观测与数据监控仪表盘（零 WebGL · 精密图表）",
    supportedSurfaces: ["webpage"],
    minimumTier: "code-only",
    summary:
      "Precision observability and BI dashboard with unified time-range switchers, 3-4 disciplined KPI tiles, interactive hover-crosshair SVG/Canvas charts, dense node/entity health tables, and filterable actionable alerts — strictly zero WebGL background noise or neon glows.",
    webpageBlueprint: [
      "### 实时观测与数据仪表盘引擎（严禁 WebGL 背景着色器 / 严禁霓虹光晕）",
      "- **层次克制与色调准确**：运维/实时集群监控默认使用校准深灰阶梯（`#0B0D11` -> `#131720` -> `#1A202C` + `#232A36` 1px 细线，严禁纯黑配发光霓虹）；财务/经营 BI 看板默认使用高对比浅色账本（`#F5F7FA` + `#FFFFFF`）。",
      "- **信息架构铁律**：",
      "  1. 顶部统一放「时间范围切换（如 15m/1h/6h/24h）+ 集群/维度选择器」，点击切换必须真实联动刷新 KPI、趋势图、节点列表和告警数据。",
      "  2. 核心 KPI 区严控 **3–4 张卡片**，数值全量锁定 `tabular-nums` 等宽字体与明确单位/同比趋势。",
      "  3. 主图表区用精准矢量 SVG 曲线/柱状图，**必须支持鼠标悬停十字准星与实时采样数值浮层**，配色限 2 条主线（禁 6 色彩虹图）。",
      "  4. 严禁装饰性 `animate-pulse` 呼吸圆点、严禁杂志衬线大标题、严禁 WebGL 背景拖慢浏览器。",
    ].join("\n"),
    presentationBlueprint: [
      "### 幻灯片：核心指标与实时趋势数据页（16:9）",
      "- 3-4 项等宽数字 KPI + 1 张双线对比趋势图，清晰留白，零发光特效。",
    ].join("\n"),
    fallbackDiscipline:
      "零 WebGL 依赖，低功耗零卡顿；移动端 KPI 网格自动折为 2 列、列表保持可读且页面 0px 横向溢出。",
  },
];

export function detectMediaCapabilityTier(
  caps?: Partial<LoomMediaCapabilities>,
): LoomMediaCapabilityTier {
  if (caps?.hasVideo) return "full-media";
  if (caps?.hasImage) return "image-only";
  return "code-only";
}

/**
 * Applies an optional user/caller `preferredTier` override against probed hardware/API capabilities:
 * - `"code-only"` always forces pure code (even if image/video models exist).
 * - `"image-only"` caps at `"image-only"` when image is available (never triggers video), or falls back to `"code-only"`.
 * - `"full-media"` activates `"full-media"` when video is available, else degrades cleanly to the highest available tier.
 * - `"auto"` (default) uses the probed capability tier.
 */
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
  // preferredTier === "full-media"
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

/**
 * Deterministic capability-aware router: selects EXACTLY ONE signature motion recipe
 * matching the deliverable surface (`webpage` | `presentation`), user brief domain, and
 * real-time media capability tier (`full-media` | `image-only` | `code-only`).
 * Enforces industry gating (non-tech domains never receive dark WebGL/sci-fi shaders)
 * and binds DESIGN.md brand colors when present to eliminate AI blue-purple drift.
 */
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
      pickLoomText(
        locale,
        `显式指定招牌引擎 ${recipe.id}`,
        `Explicitly selected recipe ${recipe.id}`,
      ),
      paletteHint,
      locale,
    );
  }

  const hay = `${input.prompt}\n${input.designSystemText ?? ""}`.toLowerCase();
  const track = classifyWebpageTrack(input.prompt, input.designSystemText);

  // 0. Dedicated B-side tracks: NEVER route admin consoles or dashboards to showcase/WebGL recipes!
  if (surface === "webpage" && track === "b-side-admin") {
    const recipe = getMotionRecipeById("b2b-precision-admin");
    return buildResolved(
      tier,
      surface,
      recipe,
      pickLoomText(
        locale,
        "B 端后台管理/业务系统题材（C/B 分轨） -> B 端精密工作台引擎（浅色高可读 · 零 WebGL）",
        "B2B admin/operations track -> Precision Enterprise Admin Workbench (light-default, zero WebGL)",
      ),
      paletteHint,
      locale,
    );
  }
  if (surface === "webpage" && track === "b-side-dashboard") {
    const recipe = getMotionRecipeById("b2b-telemetry-dashboard");
    return buildResolved(
      tier,
      surface,
      recipe,
      pickLoomText(
        locale,
        "实时监控/数据仪表盘题材（C/B 分轨） -> 实时观测仪表盘引擎（等宽精密图表 · 零 WebGL）",
        "Real-time monitoring/BI dashboard track -> Telemetry & Analytics Dashboard (tabular charts, zero WebGL)",
      ),
      paletteHint,
      locale,
    );
  }

  const promptHay = input.prompt.toLowerCase();
  const nonTech = isNonTechLifestyleDomain(promptHay);

  // 1. Explicit tear / playful studio / interactive portfolio / paper craft (match user prompt only so DESIGN.md prose never hijacks routing)
  if (
    /撕纸|折页|手撕|物理卡片|叠堆|纸面|tear|peel|paper\s+craft|playful|taffy|创意工作室|设计工作室|实验室|作品集|portfolio|creative\s+agency/.test(
      promptHay,
    )
  ) {
    const recipe = getMotionRecipeById("cursor-paper-tear");
    return buildResolved(
      tier,
      surface,
      recipe,
      pickLoomText(
        locale,
        "创意/工作室/互动叙事题材 -> 光标撕纸与弹簧卡片引擎",
        "Creative studio / interactive narrative -> Cursor Paper-Tear & Spring Physics Stage",
      ),
      paletteHint,
      locale,
    );
  }

  // 2. Physical consumer hardware / beverage / fashion / colorway showcase / mechanical instrument
  if (
    /耳机|音箱|硬件|计时器|旋钮|手机|相机|饮品|果汁|香水|美妆|球鞋|手表|汽车|配色|型号|展台|smoothie|bottle|headphone|hardware|timer|dial|product\s+launch|showcase|colorway/.test(
      promptHay,
    )
  ) {
    const recipe = getMotionRecipeById("layered-curtain-parallax");
    return buildResolved(
      tier,
      surface,
      recipe,
      pickLoomText(
        locale,
        "实体产品/工业硬件与多配色展示题材 -> 五层景深与 970ms 帘幕视差引擎",
        "Physical hardware / colorway showcase -> 5-Layer Depth & 970ms Curtain-Wipe Showcase",
      ),
      paletteHint,
      locale,
    );
  }

  // 3. Industry gate: non-tech lifestyle / hospitality / editorial domains never get dark shaders
  if (nonTech) {
    const recipe =
      surface === "presentation"
        ? getMotionRecipeById("layered-curtain-parallax")
        : getMotionRecipeById("liquid-glass-atelier");
    return buildResolved(
      tier,
      surface,
      recipe,
      pickLoomText(
        locale,
        "非科技人文/实体空间题材（行业分流禁暗黑着色器） -> 自然光影留白与克制质感舞台",
        "Non-tech lifestyle / hospitality / editorial domain -> Natural Atmospheric Field & Tactile Stage",
      ),
      paletteHint,
      locale,
    );
  }

  // 4. Explicit shader / rendering / optical / dark sci-tech (tech domains only)
  if (
    /shader|webgl|glsl|流体|光影|渲染|材质|暗黑|光学|引擎|芯片|量子|fluid|optical|mesh/.test(hay)
  ) {
    const recipe = getMotionRecipeById("webgl-fluid-shader");
    return buildResolved(
      tier,
      surface,
      recipe,
      pickLoomText(
        locale,
        "光影/材质/前沿科技题材 -> 原生 WebGL2 单色物理光学着色器引擎",
        "Optical / material / frontier tech -> Native WebGL2 Monochrome Optical Shader",
      ),
      paletteHint,
      locale,
    );
  }

  // 5. Scroll storytelling / cinematic journey / full-media AI launch
  if (
    /卷轴|搓帧|分镜|沉浸|电影感|发布会|故事|scroll|cinematic|journey|storytelling|keynote/.test(
      hay,
    ) ||
    (tier === "full-media" && surface === "webpage")
  ) {
    const recipe = getMotionRecipeById("scroll-scrubbed-stage");
    return buildResolved(
      tier,
      surface,
      recipe,
      tier === "full-media"
        ? pickLoomText(
            locale,
            "满配视频档/卷轴叙事题材 -> 90 帧卷轴搓帧舞台",
            "Full-media / scroll narrative -> 90-Frame Scroll-Scrubbed Stage",
          )
        : pickLoomText(
            locale,
            "卷轴叙事题材（无视频自动平替） -> 程序化 Canvas 卷轴时间轴舞台",
            "Scroll storytelling (procedural Canvas fallback without video) -> Procedural Timeline Stage",
          ),
      paletteHint,
      locale,
    );
  }

  // 6. Default routing by capability tier (never falls back to dull flat boxes!)
  if (tier === "code-only") {
    const recipe =
      surface === "presentation"
        ? getMotionRecipeById("layered-curtain-parallax")
        : getMotionRecipeById("webgl-fluid-shader");
    return buildResolved(
      tier,
      surface,
      recipe,
      surface === "presentation"
        ? pickLoomText(
            locale,
            "纯代码档幻灯片默认 -> 五层神奇移动帘幕翻页",
            "Code-only presentation default -> 5-Layer Magic Move Curtain Transition",
          )
        : pickLoomText(
            locale,
            "纯代码档科技网页默认 -> WebGL2 单色光学材质（零图零视频高质感兜底）",
            "Code-only tech webpage default -> WebGL2 Monochrome Optical Shader",
          ),
      paletteHint,
      locale,
    );
  }

  const recipe = getMotionRecipeById("liquid-glass-atelier");
  return buildResolved(
    tier,
    surface,
    recipe,
    pickLoomText(
      locale,
      "软件/工具/品牌默认 -> 三层呼吸光影 + 活产品工作台",
      "Software / tool / brand default -> 3-Layer Atmospheric Field + Liquid-Glass Workbench",
    ),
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
      ? pickLoomText(
          locale,
          "满配多媒体档（视频 + 生图 + 抠图）",
          "Full-Media Tier (video + image + cutout)",
        )
      : tier === "image-only"
        ? pickLoomText(
            locale,
            "图像档（生图可用，无视频模型）",
            "Image-Only Tier (image generation available, no video model)",
          )
        : pickLoomText(
            locale,
            "纯代码档（零图零视频，严禁虚构外部图片/视频路径，必须靠纯代码视觉与物理交互出彩）",
            "Code-Only Tier (no image/video assets; do not invent external media URLs; rely on pure-code visuals and physical interaction)",
          );

  const paletteLine =
    paletteHint?.background || paletteHint?.accent
      ? pickLoomText(
          locale,
          `- 品牌色盘绑定：底色 ${paletteHint.background ?? "跟随规范"} · 唯一强调色 ${paletteHint.accent ?? "克制单色"}`,
          `- Brand palette binding: background ${paletteHint.background ?? "per spec"} · single accent ${paletteHint.accent ?? "restrained monochrome"}`,
        )
      : pickLoomText(
          locale,
          "- 色盘约束：严禁紫蓝/粉紫渐变，锁定单一中性灰阶 + 至多 1 个克制强调色。",
          "- Palette discipline: strictly no purple-blue/pink-purple gradients; lock to a neutral scale + at most 1 restrained accent.",
        );

  const body = surface === "presentation" ? recipe.presentationBlueprint : recipe.webpageBlueprint;
  const header = pickLoomText(
    locale,
    `[交互与构图引擎 · ${recipe.zhTitle}（${recipe.id}）]`,
    `[Motion & Composition Engine · ${recipe.title} (${recipe.id})]`,
  );
  const tierLine = pickLoomText(
    locale,
    `- 档位：${tierLabel}（依据：${reason}）`,
    `- Tier: ${tierLabel} (Reason: ${reason})`,
  );
  const fallbackLine = pickLoomText(
    locale,
    `- 降级纪律：${recipe.fallbackDiscipline}`,
    `- Fallback discipline: ${recipe.fallbackDiscipline}`,
  );
  const engineeringGuardLine = pickLoomText(
    locale,
    "- 动效工程避坑（强制）：全页锁 1 套定制指数减速曲线 `cubic-bezier(0.22, 1, 0.36, 1)`（离场换加速曲线且短 35%）；禁 `transition: all`；跨纵横比缩放用等比微缩+`clip-path` 禁非等比 `scale(sx,sy)`；弹层离场用 `transitionend` 禁裸 `setTimeout` 并支持 `Esc` + 焦点归还；滚入动画必须在首帧预隐（禁已可见元素闪灭重播）；`@media (prefers-reduced-motion: reduce)` 剥离位移缩放保留柔和透明度淡入。",
    "- Motion engineering guardrails (mandatory): lock 1 signature exponential easing `cubic-bezier(0.22, 1, 0.36, 1)` (exit 35% faster with ease-in); avoid `transition: all`; use `clip-path` instead of non-uniform `scale(sx,sy)`; close overlays via `transitionend` with `Escape` + focus restore; pre-hide scroll reveals to avoid flash-replay; honor `prefers-reduced-motion: reduce` by removing motion while keeping gentle opacity fade.",
  );
  const promptBlock = [
    header,
    tierLine,
    paletteLine,
    body,
    engineeringGuardLine,
    fallbackLine,
  ].join("\n");

  return { tier, surface, recipe, reason, promptBlock };
}
