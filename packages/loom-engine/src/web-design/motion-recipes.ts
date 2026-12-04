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

export type LoomMediaCapabilityTier = "full-media" | "image-only" | "code-only";
export type LoomMediaTierPreference = "auto" | LoomMediaCapabilityTier;
export type LoomArtifactSurface = "webpage" | "presentation";

export type LoomMotionRecipeId =
  | "webgl-fluid-shader"
  | "cursor-paper-tear"
  | "layered-curtain-parallax"
  | "scroll-scrubbed-stage"
  | "liquid-glass-atelier";

export interface LoomMediaCapabilities {
  readonly hasImage: boolean;
  readonly hasCutout?: boolean;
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

export const LOOM_MOTION_RECIPES: readonly LoomMotionRecipe[] = [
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
      "- **原生单文件 WebGL2 片元着色器（`<canvas>` 铺满底层 `fixed inset: 0; z-index: 0`，含 WebGL1/CSS 无损降级）**：基于 domain-warped FBM 与解析法线渲染宽阔有雕塑感的实时物理光影；传入 `u_time`、`u_resolution`、`u_mouse`（0.08 阻尼追踪）、`u_scroll` 与 `u_mode`。",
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
      "- **严格五层 Z 轴叠层（由底到顶）**：(1) 跨屏超大品牌/系列底字（精准基线居中、无截断） → (2) 柔和椭圆接触投影层 → (3) 核心产品雕塑主体（有透明抠图时用真图，纯代码档用高精细度多图层光学质感 SVG 工业设计硬件，含拉丝金属高光、倒角阴影与精密微细节，严禁粗糙简笔画！） → (4) 中景缓慢独立上下浮动元素（随机 `3.2s–5.0s` 周期、零同步呆板感） → (5) 前景角落放大并加 `filter: blur(8px–12px)` 的浅景深虚化前景件。",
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

export function getMotionRecipeById(id: LoomMotionRecipeId): LoomMotionRecipe {
  return LOOM_MOTION_RECIPES.find((r) => r.id === id) ?? LOOM_MOTION_RECIPES[0]!;
}

function extractBrandPaletteHint(designSystemText?: string): {
  readonly background?: string;
  readonly accent?: string;
} {
  if (!designSystemText) return {};
  const isDark = /measured dark polarity|matte-dark|dark mode|background:\s*["']?#0[0-9a-f]{5}/i.test(
    designSystemText,
  );
  const darkBg = /dark:\s*\n[\s\S]*?background:\s*["']?(#[0-9a-fA-F]{6})["']?/i.exec(designSystemText)?.[1];
  const lightBg = /light:\s*\n[\s\S]*?background:\s*["']?(#[0-9a-fA-F]{6})["']?/i.exec(designSystemText)?.[1];
  const accent =
    /(?:accent|primary):\s*["']?(#[0-9a-fA-F]{6})["']?/i.exec(designSystemText)?.[1];
  const background = isDark ? darkBg ?? lightBg : lightBg ?? darkBg;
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
}): ResolvedMotionRecipe {
  const tier = resolveEffectiveMediaTier(input.capabilities, input.preferredTier);
  const surface = input.format;
  const paletteHint = extractBrandPaletteHint(input.designSystemText);

  if (input.preferredRecipeId) {
    const recipe = getMotionRecipeById(input.preferredRecipeId);
    return buildResolved(tier, surface, recipe, `显式指定招牌引擎 ${recipe.id}`, paletteHint);
  }

  const hay = `${input.prompt}\n${input.designSystemText ?? ""}`.toLowerCase();
  const nonTech = isNonTechLifestyleDomain(hay);

  // 1. Explicit tear / playful studio / interactive portfolio / paper craft
  if (
    /撕纸|折页|手撕|物理卡片|叠堆|纸面|tear|peel|paper|playful|taffy|studio|实验室|作品集|portfolio|creative\s+agency/.test(
      hay,
    )
  ) {
    const recipe = getMotionRecipeById("cursor-paper-tear");
    return buildResolved(
      tier,
      surface,
      recipe,
      "创意/工作室/互动叙事题材 -> 光标撕纸与弹簧卡片引擎",
      paletteHint,
    );
  }

  // 2. Physical consumer hardware / beverage / fashion / colorway showcase / mechanical instrument
  if (
    /耳机|音箱|硬件|计时器|旋钮|手机|相机|饮品|果汁|香水|美妆|球鞋|手表|汽车|配色|型号|展台|smoothie|bottle|headphone|hardware|timer|dial|product\s+launch|showcase|colorway/.test(
      hay,
    )
  ) {
    const recipe = getMotionRecipeById("layered-curtain-parallax");
    return buildResolved(
      tier,
      surface,
      recipe,
      "实体产品/工业硬件与多配色展示题材 -> 五层景深与 970ms 帘幕视差引擎",
      paletteHint,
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
      "非科技人文/实体空间题材（行业分流禁暗黑着色器） -> 自然光影留白与克制质感舞台",
      paletteHint,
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
      "光影/材质/前沿科技题材 -> 原生 WebGL2 单色物理光学着色器引擎",
      paletteHint,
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
        ? "满配视频档/卷轴叙事题材 -> 90 帧卷轴搓帧舞台"
        : "卷轴叙事题材（无视频自动平替） -> 程序化 Canvas 卷轴时间轴舞台",
      paletteHint,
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
        ? "纯代码档幻灯片默认 -> 五层神奇移动帘幕翻页"
        : "纯代码档科技网页默认 -> WebGL2 单色光学材质（零图零视频高质感兜底）",
      paletteHint,
    );
  }

  const recipe = getMotionRecipeById("liquid-glass-atelier");
  return buildResolved(
    tier,
    surface,
    recipe,
    "软件/工具/品牌默认 -> 三层呼吸光影 + 活产品工作台",
    paletteHint,
  );
}

function buildResolved(
  tier: LoomMediaCapabilityTier,
  surface: LoomArtifactSurface,
  recipe: LoomMotionRecipe,
  reason: string,
  paletteHint?: { readonly background?: string; readonly accent?: string },
): ResolvedMotionRecipe {
  const tierLabel =
    tier === "full-media"
      ? "满配多媒体档（视频 + 生图 + 抠图）"
      : tier === "image-only"
        ? "图像档（生图可用，无视频模型）"
        : "纯代码档（零图零视频，严禁虚构外部图片/视频路径，必须靠纯代码视觉与物理交互出彩）";

  const paletteLine =
    paletteHint?.background || paletteHint?.accent
      ? `- 品牌色盘强绑定（来自 DESIGN.md，Shader 与视觉层必须严格锁定，禁自由发挥成蓝紫）：底色 ${paletteHint.background ?? "跟随规范"} · 唯一强调色 ${paletteHint.accent ?? "克制单色"}`
      : "- 反 AI 蓝紫默认色盘锁：无 DESIGN.md 时严禁青+蓝+紫三色极光渐变！请从「纯炭黑×暖钛银」「暖白棉纸×单色陶土/朱红」「纯黑暗房×单色琥珀」「1-bit 黑白印刷」中锁死一套单一中性灰阶 + 至多 1 个克制强调色。";

  const body = surface === "presentation" ? recipe.presentationBlueprint : recipe.webpageBlueprint;
  const promptBlock = [
    `[Loom 能力路由与单一招牌引擎装配]`,
    `- 当前能力档位：${tierLabel}`,
    `- 命中招牌引擎：${recipe.zhTitle}（${recipe.id}）`,
    `- 路由依据：${reason}`,
    paletteLine,
    `- 铁律：整页只把视觉与动效火力集中在这一套招牌引擎上，其余外壳（导航、边框、按钮、标签）保持静默。`,
    `- 反 AI 味硬地板（吸收 taste-skill / hallmark / unslop / impeccable）：严禁紫蓝或粉紫跨色相渐变、严禁渐变文字（大标题一律用纯色）、严禁彩色发光阴影与发光霓虹雷达图、严禁标题上方全大写宽字距英文眉标（如 \`02 / ARCHITECTURE\`）、严禁中间点硬拼假遥测串（如 \`ENGINE · MODE · STAGE\`）、严禁装饰性脉冲小圆点、严禁短标题/按钮末尾加句号、严禁凭空编造 \`99.9% / 10,000+ / 10x\` 虚假数据或 Emoji 图标。`,
    body,
    `- 兜底与降级纪律：${recipe.fallbackDiscipline}`,
  ].join("\n");

  return { tier, surface, recipe, reason, promptBlock };
}
