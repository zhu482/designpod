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
  "2. **真图勘察（Beat 1）**：并行查缺口——`loom_search_library_assets`（复用个人库真产品图/Logo）、`loom_design_system`（绑定或检索 `DESIGN.md`）与 `loom_inspiration`（网页/品牌/画廊视觉标杆），直接看图定调，不瞎猜风格。",
  "3. **Stitch 4 段结构化蓝图再发单**：绝不把用户的一句大白话直接丢进生成器；调 `loom_generate_artifact` 前把 `design_brief` 收敛为 4 段：(a) 平台与页面形态；(b) 视觉锚点（`DESIGN.md` / 极性 / 主底色与唯一强调色 / 真实视觉介质，清洗冲突随口形容词）；(c) 编号区块清单（`1. 顶栏 → 2. 首屏主角骨架 → 3..N 核心区块 → 页脚`）；(d) 关键交互态与禁区。",
  "4. **全量交接 + 看图验收（Beat 2）**：一次性传透 `design_brief`、`design_system_id`、`existing_assets`、`reference_images` 与 `inspiration_ids`；后续修改先看实机图，保住已认可结构只做定点精修。",
].join("\n");

const CATEGORY_CRAFT_GUIDANCE: Readonly<Record<DesignIntentCategory, string>> = {
  webpage:
    "**网页专项工艺**：优先用块不用框（留白与微明度分层，禁满屏圆角卡片墙与僵尸 3 KPI 条）；中文主标题多用 400/500 纯色字（禁渐变字/紫蓝霓虹/假指标/大尺寸手绘 SVG）；个人库真图走 `existing_assets`，新配图交由 HTML 流式按区块声明（不提前盲传通用 `images[]`），至少含 1 处真实可操作交互。",
  presentation:
    '**演示文稿专项工艺**：先问场合定密度（演讲型少字靠画面，传阅型信息完整；缺场合、受众、页数、气质中两项以上时最多问 3 题并附推荐项，用户说「直接做」就不问）。`loom_generate_artifact(format: "presentation")` 已内置「先写大纲、逐页生成、逐页体检并一轮修补」，你只需一次传全 `slides`、`design_brief`、`design_system_id`、`existing_assets`；要求标题串起来就是故事、每页只讲 1 个观点、相邻页版式不重样、数据只用用户给的；返回 `visualQaCompleted: true` 后直接交付，改单页用 `update_slide`。',
  "visual-media":
    '**视觉/海报专项工艺**：若个人库已有产品主体/人物表/品牌 Logo，优先通过 `reference_images`（`personal-asset:<id>`）保持主体一致；若用户未给参考图且风格开放，可按 `DesignPod Visual Direction` 轻查一次 `loom_inspiration(action: "search_gallery")` 看图借鉴构图、材质与光影（已有参考图或简单直出时直接跳过）；提示词写清 `[主体] + [景别构图] + [光线材质] + [标题留白安全区]`。',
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
