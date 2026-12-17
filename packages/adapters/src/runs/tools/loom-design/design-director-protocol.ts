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
  '3. **按品类分工直通**：① **官网 / 落地页（`loom_webpage(action: "generate")`）**：直接传入清晰的业务定位、核心内容模块与个人库真图（`existing_assets`），**不要手写与完整规范打架的配色表或固定 5 幕套壳大作文**；② **演示文稿（`loom_slides(action: "generate")`）**：先收敛结构化 `design_brief`（场合、视觉锚点、逐页大纲与禁区）；③ **海报/视觉单图（`loom_media(action: "generate")`）**：简短需求直接传主题、文案与 `poster_mode: "direct"`，交给内置视觉导演。',
  "4. **全量交接 + 看图验收（Beat 2）**：一次性传透 `design_brief`、`design_system_id`、`existing_assets`、`reference_images` 与 `inspiration_ids`；后续修改先看实机图，保住已认可结构只做定点精修。",
].join("\n");

const CATEGORY_CRAFT_GUIDANCE: Readonly<Record<DesignIntentCategory, string>> = {
  webpage:
    '**网页/应用专项工艺（L1 自动分流 · 少绕弯直出）**：① **官网/落地页（主通道 A）**：常规建站直接调用 `loom_webpage(action: "generate")`（传清晰需求与个人库真图 `existing_assets`），底层 L1→L2 会在毫秒内自动按「个人高匹配 → 完整版优先 → 简易版兜底」选定最优规范并直驱 L3，**无需先在外层多绕一轮搜库，也不要手写与规范冲突的配色/动效长文**；仅当用户明确要求“先挑几套规范/区块看看”时，再调 `loom_inspiration(action: "search_design_systems")`（已合并官方+个人）；② **桌面软件/SaaS 工作台/看板/移动端 App（通道 B · 统一五层直线）**：常规需求同样直接调用 `loom_webpage(action: "generate")`，底层 L1 自动判桌面 `1440×900` 或移动 `390×844`、L2 自动捞 1 张 8–9 分精选应用参考图、L3 通过令牌桥接把统一 `DESIGN.md`（或参考图皮肤）一键换肤到按需切入的无样式组件库（有组件直接拼，没组件照参考图精雕），并写通真实交互状态机；仅当用户要求先浏览挑选参考图时再调 `loom_inspiration(action: "search_web")`；个人库实拍图与 Logo 走 `existing_assets`。',
  presentation:
    '**演示文稿专项工艺（L1–L5 五层收敛 · 真图提炼直出）**：先问场合定密度（演讲型少字靠画面，传阅型信息完整；缺场合、受众、页数、气质中两项以上时最多问 2–3 题并附推荐项，用户说「直接做/出示范稿」就不问）。常规新建无需先在外层绕圈搜图，直接把清晰的主题、页数 `slides`、`design_brief`、`design_system_id`（若已绑定）与个人库真实产品/Logo `existing_assets` 一次性传进 `loom_slides(action: "generate")`——底层会自动并行完成「冻结大纲 ∥ 按主题语义捞 2–3 张真图现提专属 `Deck DESIGN.md`」、0ms 个人实拍直填 + 按页解耦并发精雕、以及初版先解锁后的异步单页隔离体检修补；改单页/顺序用 `loom_slides(action: "update_slide")`。',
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
