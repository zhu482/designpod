export type DesignIntentCategory =
  | "webpage"
  | "presentation"
  | "visual-media"
  | "storyboard"
  | "brand-campaign";

const NON_DESIGN_GUARD_RE =
  /^(?:调试|修\s*bug|报错|stack\s*trace|git\s+|sql|prisma|vitest|单测|类型检查|日程|邮件|飞书|钉钉|slack)/i;

const STORYBOARD_RE = /(?:分镜|storyboard|镜头脚本|分镜表|短剧|广告片拍摄)/i;
const PRESENTATION_RE = /(?:ppt|slides|deck|演示文稿|幻灯片|路演|发布会演讲|汇报材料)/i;
const WEBPAGE_RE =
  /(?:网页|网站|官网|落地页|landing\s*page|webapp|h5|原型页面|前端界面|管理后台|控制台|仪表盘|数据看板|dashboard|portfolio|个人主页)/i;
const BRAND_CAMPAIGN_RE =
  /(?:整套|系列|一套|全套|品牌视觉|brand\s*identity|vi\s*系统|主视觉.*官网|官网.*ppt|活动专题)/i;
const VISUAL_MEDIA_RE =
  /(?:海报|poster|主视觉|key\s*visual|\bkv\b|封面|banner|配图|插画|产品图|摄影|生图|出图|宣传图|小红书|详情页|卡片视觉|图生图|视频生成|广告片|3d\s*图标|立体图标|字效|艺术字|创意字体|盲盒|潮玩|吉祥物|ip\s*(?:形象|角色|公仔)|包装视觉|画一[张只个幅]|生成一[张只个幅].*图)/i;

/**
 * Classifies a turn prompt into a concrete design intent category so the main assistant
 * automatically receives positive Design Director craft rules without relying on manual `skill_read`.
 */
export function detectDesignIntent(promptText: string): DesignIntentCategory | null {
  const clean = promptText.trim();
  if (!clean || NON_DESIGN_GUARD_RE.test(clean)) return null;

  const hasWebpage = WEBPAGE_RE.test(clean);
  const hasDeck = PRESENTATION_RE.test(clean);
  const hasVisual = VISUAL_MEDIA_RE.test(clean);
  const hasStoryboard = STORYBOARD_RE.test(clean);

  if (
    BRAND_CAMPAIGN_RE.test(clean) ||
    [hasWebpage, hasDeck, hasVisual, hasStoryboard].filter(Boolean).length >= 2
  ) {
    return "brand-campaign";
  }
  if (hasStoryboard) return "storyboard";
  if (hasDeck) return "presentation";
  if (hasWebpage) return "webpage";
  if (hasVisual) return "visual-media";
  return null;
}

const SHARED_DESIGN_DIRECTOR_LOOP = [
  "1. **先用设计师视角破题**：先定谁看、第一眼记住什么、唯一主动作是什么，以及该删掉什么噪音；若缺少决定大方向的核心前提（如受众、品牌气质、单页还是多卡），先反问 1–2 个高杠杆问题并附默认推荐；方向够清直接先出强 v1。",
  '2. **三入口动态勘察（Beat 1 · 按意图判断来源）**：结合 `<loom-canvas-map>` 与 `<loom-library-summary>` 自行判断查哪边，不搞一刀切——延续当前项目调 `loom_canvas_query`；复用用户的产品实图、Logo、文档、收藏参考或自建设计规范调 `loom_library`；探索新方向、查官方设计规范或行业标杆调 `loom_inspiration`；复合需求并行双查。挑好参考直接传给生成工具（`reference_images` / `inspiration_ids` / `design_system_id`），底层 100% 尊重不覆盖；用户明确指定来源时严格传 `reference_strategy: "library_only"` 或 `"inspiration_only"`。',
  '3. **结构化蓝图与直通分工**：生成网页（`loom_webpage(action: "generate")`）或演示文稿（`loom_slides(action: "generate")`）前，绝不把一句大白话直接丢进生成器，先收敛为 4 段 `design_brief`：(a) 平台与页面形态；(b) 视觉锚点（`DESIGN.md` / 极性 / 主底色与唯一强调色 / 真实视觉介质）；(c) 编号区块清单（`1. 顶栏 → 2. 首屏主角骨架 → 3..N 核心区块 → 页脚`）；(d) 关键交互态与禁区。若是**海报/视觉单图**简短需求，直接调 `loom_media(action: "generate")` 传简洁主题与文案诉求（并设 `poster_mode: "direct"`），不要替用户自行脑补扩写成一大段常规摄影描述，把搜参考图与立意交给内置海报导演。',
  "4. **全量交接 + 看图验收（Beat 2）**：一次性传透 `design_brief`、`design_system_id`、`existing_assets`、`reference_images` 与 `inspiration_ids`；后续修改先看实机图，保住已认可结构只做定点精修。",
].join("\n");

const CATEGORY_CRAFT_GUIDANCE: Readonly<Record<DesignIntentCategory, string>> = {
  webpage:
    '**网页/应用专项工艺（先分流再写码）**：① **官网/落地页（`dp-web-design`）**：用块不用框，中文标题 400/500 纯色字（禁渐变字/紫蓝霓虹/假指标/大尺寸手绘 SVG），按需从 `loom_library(action: "search", kind: "design_system")` 选用户自建规范或从 `loom_inspiration(action: "search_design_systems")` 选官方整站标杆；② **桌面软件/SaaS 工作台/看板/移动端 App（`dp-app-design`）**：优先调 `loom_inspiration(action: "search_web", platform: "web"|"mobile", web_scope: "b-end", app_style, view_type, q)` 从 2,100+ 张 8–9 分应用参考图选风格（如 `minimalism`/`liquid-glass`/`soft-aurora`/`precision-ui`/`tactile-skeuo`）与页面形态，并做通真实搜索、筛选、滑出抽屉与状态反馈；个人库真图走 `existing_assets`。',
  presentation:
    '**演示文稿专项工艺**：先问场合定密度（演讲型少字靠画面，传阅型信息完整；缺场合、受众、页数、气质中两项以上时最多问 3 题并附推荐项，用户说「直接做」就不问）。`loom_slides(action: "generate")` 已内置「先写大纲、逐页生成、逐页体检并一轮修补」，你只需一次传全 `slides`、`design_brief`、`design_system_id`、`existing_assets`；要求标题串起来就是故事、每页只讲 1 个观点、相邻页版式不重样、数据只用用户给的；返回 `visualQaCompleted: true` 后直接交付，改单页用 `loom_slides(action: "update_slide")`。',
  "visual-media":
    '**视觉生图统一闭环（覆盖海报/产品静物/包装/人像IP/3D图标/插画 4 大视觉域）**：① 用户已写详细画面提示词或要求原样直出时，传 `poster_mode: "bypass"` 原样直通；② 用户给简短开放需求（如「做张高级中秋礼盒海报」「画个极简3D玻璃耳机图标」），**切忌自己扩写 200 字平庸词，也不要在外面重复查库**——直接把简洁主题、文案与个人库真实产品/Logo（`reference_images: ["personal-asset:<id>"]`）和 `design_system_id` 传进 `loom_media(action: "generate")`，由内置视觉导演自动完成「轻创意起意 → 云端纯美学搜 6 拼图选 1 → 定向写参考词直出 → P0 硬伤哨兵」；③ 只有用户明确说「先找几张参考图给我挑」时，才先调 `loom_inspiration` 展示候选；④ 局部修改或延展多尺寸时传上一版主图 + `edit_mode: "refine"` / `"extend"`；要无字底图或透明抠图传 `poster_mode: "layered"` / `operation: "cutout"`；⑤ 若返回 `posterDirector.selectedRefTitle`，如实告知来自「个人资产库」还是「公共灵感库」。',
  storyboard:
    "**分镜专项工艺**：先定角色/场景设定表并绑定参考资产（`personal-asset:<id>`），再按镜头语言（景别、运镜、光影、台词与时长）逐镜生成，确保全片人物服装、产品外观与色调连贯。",
  "brand-campaign":
    "**多卡品牌系列（Stitch-Loop 接力）**：先确认或绑定项目唯一 `DESIGN.md` 与核心资产，优先产出 1 张旗舰首屏/主视觉锚点卡定调，随后再延展官网、PPT、海报与分镜，确保整块画布是一套统一品牌作品。",
};

/**
 * Builds the concise `<loom-design-director-protocol>` prompt block when design intent is detected.
 */
export function buildDesignDirectorProtocol(
  intent: DesignIntentCategory | null,
): string | undefined {
  if (!intent) return undefined;
  return [
    `<loom-design-director-protocol category="${intent}">`,
    SHARED_DESIGN_DIRECTOR_LOOP,
    CATEGORY_CRAFT_GUIDANCE[intent],
    "</loom-design-director-protocol>",
  ].join("\n");
}
