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
  '2. **三入口按需勘察（Beat 1 · 拒绝盲搜）**：结合 `<loom-canvas-map>` 与 `<loom-library-summary>` 判断来源——延续当前项目调 `loom_canvas_query`；复用用户的产品实图、Logo、文档或收藏参考调 `loom_library`；常规官网建站**无需先在外层多绕一轮搜规范**（底层 L1→L2 会在毫秒内自动按「个人高匹配 → 完整版优先 → 简易版兜底」选定最优规范）；只有用户明确要求先挑参考或做应用 UI / 复杂多卡系列时再调 `loom_inspiration`；用户指定来源时严格传 `reference_strategy: "library_only"` 或 `"inspiration_only"`。',
  '3. **按品类分工直通**：① **官网 / 落地页（`loom_webpage(action: "generate")`）**：`prompt` 与 `design_brief` **只传产品事实、目标受众、业务内容要点与个人库真图（`existing_assets`）**，**严禁私自替下游写配色 Hex、写“黑底Hero→浅底→暗底→表格→表单”这类固定六段分镜作文**——整站版式基因、网格骨架与色板完全交由底层 L1→L2 匹配的真实 `DESIGN.md` 独占掌舵，只有用户本人明确点名某种配色或特殊版式时才原样转述；② **演示文稿（`loom_slides(action: "generate")`）**：先收敛结构化 `design_brief`（场合、视觉锚点、逐页大纲与禁区）；③ **海报/视觉单图（`loom_media(action: "generate")`）**：简短需求直接传主题、文案与 `poster_mode: "direct"`，交给内置视觉导演。',
  "4. **全量交接 + 直接交付与原地定点修补（Beat 2）**：一次性传透 `design_brief`、`design_system_id`、`existing_assets`、`reference_images` 与 `inspiration_ids`；初版生成完直接交付画布链接；需要检查或修改时只对具体缺陷区块做原地最小定点修补（`patch` / `update_slide`），**绝不重新生成整份网页或整套文稿**。",
].join("\n");

const CATEGORY_CRAFT_GUIDANCE: Readonly<Record<DesignIntentCategory, string>> = {
  webpage:
    '**网页/应用专项路由（单一真相源见 `dp-web-design` / `dp-app-design`）**：① **官网/落地页（通道 A）**：直接调用 `loom_webpage(action: "generate")`，`prompt`/`design_brief` 只传干净的产品事实、卖点、内容范围与 `existing_assets`（**绝不自己编造配色表或六段式排版作文去覆盖真实 `DESIGN.md` 的骨架**）；L1→L2 自动选定真实 `DESIGN.md`（如棋盘格画册、瑞士十字准线、杂志分栏等），Stage ② 忠实长出该规范的架构骨架并留好图片/动效/矢量槽，Stage ③ 三位导演并发精装；仅当用户要求先挑风格时调 `loom_inspiration(action: "recommend_styles", channel: "webpage")`；② **桌面软件/SaaS/移动端 App（通道 B）**：同样直调 `loom_webpage(action: "generate")`，L1→L2 自动判视口并捞精选应用参考图，L3 按需切入无样式组件库与软件 `micro-only` 动效分册，写通真实交互状态机。',
  presentation:
    '**演示文稿专项路由（单一真相源见 `dp-slides-design`）**：先问场合定密度（缺两项以上最多问 1 轮并附推荐项，用户说「直接做/出示范稿」就不问）。直接把主题、`slides`、`design_brief`、`design_system_id` 与 `existing_assets` 传进 `loom_slides(action: "generate")`，底层并行冻结大纲、现提 `Deck DESIGN.md` 并按页并发精雕；改单页只用 `loom_slides(action: "update_slide")` 绝不整套重写。',
  "visual-media":
    '**视觉生图统一闭环（单一真相源见 `dp-visual-director`）**：① 用户已写详细画面提示词或要求原样直出时传 `poster_mode: "bypass"`；② 简短开放需求**不要自己扩写 200 字平庸词**，直接把简洁主题、文案与个人库真实产品/Logo（`reference_images: ["personal-asset:<id>"]`）传进 `loom_media(action: "generate")` 交给内置视觉导演；③ 只有用户明确说「先找参考图给我挑」时才先调 `loom_inspiration`；④ 局部修图/延展尺寸传上一版主图 + `edit_mode: "refine"` / `"extend"`；要无字底图或透明抠图传 `poster_mode: "layered"` / `operation: "cutout"`；⑤ 若返回 `posterDirector.selectedRefTitle`，如实说明来源。',
  storyboard:
    "**分镜专项路由（配套 `dp-visual-director/references/video.md`）**：先定角色/产品身份不变式并绑定参考资产（`personal-asset:<id>`），先出 2×2 风格样张确认，再按镜头语言逐镜生成静帧并渐进升级视频，确保全片外观与色调连贯。",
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
