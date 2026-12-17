/**
 * Unified Asset Taxonomy v1 — Single Source of Truth across all ODB / Loom asset libraries:
 *   - Design Systems (`DESIGN.md` — mother standard, projected deterministically)
 *   - Web Inspiration (16k+ full-sites, modules & mobile UI)
 *   - Brand VI Inspiration (1.9k+ logos, VI, packaging, campaigns)
 *   - Dataviz & Diagram Inspiration (charts, KPI cards, infographics, architecture/flow diagrams)
 *   - Visual Gallery (new curated/original image intakes)
 *   - Personal Assets (user-uploaded files & AI-analyzed assets)
 *
 * Every VLM tagging prompt, CDN publish validation gate, search engine scorer,
 * and UI filter reads directly from this module so vocabularies never drift.
 */

import type { DesignSystemAssetSummary, DesignSystemDensity } from "./design-system.js";
import type {
  DesignSystemColorHue,
  DesignSystemDomainId,
  DesignSystemLayoutId,
  DesignSystemStyleId,
} from "./design-system-filters.js";
import {
  classifyDesignSystemFont,
  classifyDesignSystemHue,
  DESIGN_SYSTEM_DOMAIN_SPECS,
  DESIGN_SYSTEM_LAYOUT_SPECS,
  DESIGN_SYSTEM_STYLE_SPECS,
  isItemDarkTone,
} from "./design-system-filters.js";

export const UNIFIED_ASSET_TAXONOMY_VERSION = 1 as const;

export type UnifiedAssetLibraryKind =
  | "web"
  | "design-system"
  | "brand"
  | "dataviz"
  | "gallery"
  | "personal";

export interface TaxonomyOptionSpec<T extends string = string> {
  readonly id: T;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly aliases: readonly string[];
}

// ---------------------------------------------------------------------------
// 1. Shared Universal Base (Mother Standard: Design Systems)
// ---------------------------------------------------------------------------

export type UnifiedToneId = "light" | "dark";
export type UnifiedColorHueId = Exclude<DesignSystemColorHue, "">;
export type UnifiedDomainId = DesignSystemDomainId;
export type UnifiedStyleId = DesignSystemStyleId;
export type UnifiedDensityId = DesignSystemDensity; // "compact" | "comfortable" | "airy"

export const UNIFIED_TONE_SPECS: readonly TaxonomyOptionSpec<UnifiedToneId>[] = [
  {
    id: "light",
    labelZh: "浅色",
    labelEn: "Light",
    aliases: ["浅色", "亮色", "白底", "light", "bright"],
  },
  {
    id: "dark",
    labelZh: "深色",
    labelEn: "Dark",
    aliases: ["深色", "暗黑", "黑底", "dark", "night", "obsidian"],
  },
];

export const UNIFIED_COLOR_HUE_SPECS: readonly TaxonomyOptionSpec<UnifiedColorHueId>[] = [
  {
    id: "neutral",
    labelZh: "中性灰黑",
    labelEn: "Neutral",
    aliases: [
      "中性",
      "灰白",
      "黑白",
      "米白",
      "暖纸",
      "neutral",
      "monochrome",
      "grayscale",
      "cream",
      "beige",
      "paper",
    ],
  },
  {
    id: "blue",
    labelZh: "蓝色",
    labelEn: "Blue",
    aliases: ["蓝", "蓝色", "钴蓝", "天蓝", "靛蓝", "blue", "cyan", "cobalt", "indigo", "navy"],
  },
  {
    id: "purple",
    labelZh: "紫色",
    labelEn: "Purple",
    aliases: ["紫", "紫色", "薰衣草", "紫罗兰", "purple", "violet", "lavender", "magenta"],
  },
  {
    id: "green",
    labelZh: "绿色",
    labelEn: "Green",
    aliases: [
      "绿",
      "绿色",
      "翠绿",
      "薄荷绿",
      "墨绿",
      "green",
      "emerald",
      "mint",
      "teal",
      "sage",
      "olive",
    ],
  },
  {
    id: "red",
    labelZh: "红色",
    labelEn: "Red",
    aliases: [
      "红",
      "红色",
      "朱红",
      "酒红",
      "洋红",
      "粉红",
      "red",
      "crimson",
      "coral",
      "rose",
      "pink",
    ],
  },
  {
    id: "orange",
    labelZh: "橙色",
    labelEn: "Orange",
    aliases: [
      "橙",
      "橙色",
      "琥珀",
      "赤陶",
      "焦糖",
      "orange",
      "amber",
      "terracotta",
      "peach",
      "copper",
    ],
  },
  {
    id: "yellow",
    labelZh: "黄色",
    labelEn: "Yellow",
    aliases: ["黄", "黄色", "金色", "柠檬黄", "鹅黄", "yellow", "gold", "lime", "mustard"],
  },
];

export const UNIFIED_DOMAIN_SPECS: readonly TaxonomyOptionSpec<UnifiedDomainId>[] = [
  {
    id: "ai",
    labelZh: "AI",
    labelEn: "AI",
    aliases: [
      ...(DESIGN_SYSTEM_DOMAIN_SPECS.find((s) => s.id === "ai")?.keywords ?? []),
      "ai",
      "artificial intelligence",
    ],
  },
  {
    id: "dev-tech",
    labelZh: "开发技术",
    labelEn: "Dev & Tech",
    aliases: [
      ...(DESIGN_SYSTEM_DOMAIN_SPECS.find((s) => s.id === "dev-tech")?.keywords ?? []),
      "dev",
      "developer",
      "tech",
      "devtools",
      "cloud",
      "hardware",
      "robotics",
    ],
  },
  {
    id: "saas",
    labelZh: "SaaS",
    labelEn: "SaaS",
    aliases: [
      ...(DESIGN_SYSTEM_DOMAIN_SPECS.find((s) => s.id === "saas")?.keywords ?? []),
      "saas",
      "productivity",
      "enterprise",
      "workspace",
      "crm",
      "workflow",
    ],
  },
  {
    id: "fintech",
    labelZh: "金融",
    labelEn: "Fintech",
    aliases: [
      ...(DESIGN_SYSTEM_DOMAIN_SPECS.find((s) => s.id === "fintech")?.keywords ?? []),
      "fintech",
      "finance",
      "banking",
      "crypto",
      "payments",
      "trading",
    ],
  },
  {
    id: "creative",
    labelZh: "创意设计",
    labelEn: "Creative & Design",
    aliases: [
      ...(DESIGN_SYSTEM_DOMAIN_SPECS.find((s) => s.id === "creative")?.keywords ?? []),
      "creative",
      "agency",
      "studio",
      "portfolio",
      "design",
      "architecture",
    ],
  },
  {
    id: "consumer",
    labelZh: "消费生活",
    labelEn: "Consumer & Retail",
    aliases: [
      ...(DESIGN_SYSTEM_DOMAIN_SPECS.find((s) => s.id === "consumer")?.keywords ?? []),
      "consumer",
      "ecommerce",
      "retail",
      "fashion",
      "food",
      "coffee",
      "beauty",
      "lifestyle",
      "mobility",
      "automotive",
      "travel",
    ],
  },
  {
    id: "health",
    labelZh: "健康医疗",
    labelEn: "Health & Wellness",
    aliases: [
      ...(DESIGN_SYSTEM_DOMAIN_SPECS.find((s) => s.id === "health")?.keywords ?? []),
      "health",
      "medical",
      "wellness",
      "biotech",
      "fitness",
      "clinic",
    ],
  },
  {
    id: "media",
    labelZh: "媒体文化",
    labelEn: "Media & Culture",
    aliases: [
      ...(DESIGN_SYSTEM_DOMAIN_SPECS.find((s) => s.id === "media")?.keywords ?? []),
      "media",
      "editorial",
      "publishing",
      "education",
      "social",
      "community",
      "gaming",
      "music",
      "art",
      "culture",
    ],
  },
];

export const UNIFIED_STYLE_SPECS: readonly TaxonomyOptionSpec<UnifiedStyleId>[] = [
  {
    id: "minimal",
    labelZh: "极简",
    labelEn: "Minimal",
    aliases: [
      ...(DESIGN_SYSTEM_STYLE_SPECS.find((s) => s.id === "minimal")?.keywords ?? []),
      "minimal",
      "minimalist",
      "clean",
      "restrained",
      "极简克制",
    ],
  },
  {
    id: "editorial",
    labelZh: "编辑杂志",
    labelEn: "Editorial",
    aliases: [
      ...(DESIGN_SYSTEM_STYLE_SPECS.find((s) => s.id === "editorial")?.keywords ?? []),
      "editorial",
      "magazine",
      "typographic",
      "print",
      "vintage",
      "retro",
      "复古印刷",
    ],
  },
  {
    id: "precision",
    labelZh: "精密工程",
    labelEn: "Precision Tech",
    aliases: [
      ...(DESIGN_SYSTEM_STYLE_SPECS.find((s) => s.id === "precision")?.keywords ?? []),
      "precision",
      "technical",
      "industrial",
      "engineered",
      "linear",
      "terminal",
      "科技未来",
    ],
  },
  {
    id: "organic",
    labelZh: "纸感有机",
    labelEn: "Organic & Warm",
    aliases: [
      ...(DESIGN_SYSTEM_STYLE_SPECS.find((s) => s.id === "organic")?.keywords ?? []),
      "organic",
      "warm",
      "tactile",
      "craft",
      "paper",
      "natural",
      "artisanal",
    ],
  },
  {
    id: "dark-glow",
    labelZh: "暗黑流光",
    labelEn: "Dark Glow",
    aliases: [
      ...(DESIGN_SYSTEM_STYLE_SPECS.find((s) => s.id === "dark-glow")?.keywords ?? []),
      "dark-glow",
      "neon",
      "futuristic",
      "cyber",
      "luminous",
      "aurora",
      "暗黑科技",
    ],
  },
  {
    id: "swiss-grid",
    labelZh: "瑞士网格",
    labelEn: "Swiss Grid",
    aliases: [
      ...(DESIGN_SYSTEM_STYLE_SPECS.find((s) => s.id === "swiss-grid")?.keywords ?? []),
      "swiss",
      "swiss-grid",
      "brutalist",
      "modular",
      "bauhaus",
      "neo-brutalism",
    ],
  },
  {
    id: "glass-3d",
    labelZh: "玻璃3D",
    labelEn: "Glass & 3D",
    aliases: [
      ...(DESIGN_SYSTEM_STYLE_SPECS.find((s) => s.id === "glass-3d")?.keywords ?? []),
      "glass",
      "glassmorphism",
      "3d",
      "spatial",
      "frosted",
      "毛玻璃",
      "3d 立体",
    ],
  },
  {
    id: "vibrant",
    labelZh: "活力撞色",
    labelEn: "Vibrant & Playful",
    aliases: [
      ...(DESIGN_SYSTEM_STYLE_SPECS.find((s) => s.id === "vibrant")?.keywords ?? []),
      "vibrant",
      "playful",
      "colorful",
      "bold",
      "pop",
      "illustration",
      "插画趣味",
      "色彩鲜明",
    ],
  },
];

export const UNIFIED_DENSITY_SPECS: readonly TaxonomyOptionSpec<UnifiedDensityId>[] = [
  {
    id: "airy",
    labelZh: "高留白",
    labelEn: "Airy",
    aliases: [
      "高留白",
      "呼吸感",
      "宽松",
      "留白",
      "airy",
      "generous",
      "spacious",
      "generous-gallery",
    ],
  },
  {
    id: "comfortable",
    labelZh: "均衡",
    labelEn: "Comfortable",
    aliases: ["均衡", "适中", "常规", "comfortable", "balanced", "balanced-editorial"],
  },
  {
    id: "compact",
    labelZh: "紧凑",
    labelEn: "Compact",
    aliases: ["紧凑", "高密度", "信息流", "密集", "compact", "dense", "compact-dense"],
  },
];

// ---------------------------------------------------------------------------
// 2. Web Inspiration & Design System Specialized Axes (6 Surgical Knives)
// ---------------------------------------------------------------------------

export type WebSurfaceScopeId = "desktop-full" | "section-module" | "mobile-ui";
export type WebPageTypeId =
  | "homepage"
  | "landing"
  | "pricing"
  | "portfolio"
  | "docs-blog"
  | "workspace"
  | "ecommerce"
  | "auth-onboarding"
  | "brand-about";
export type WebHeroMediumId =
  | "typography-led"
  | "product-ui"
  | "photography"
  | "3d-abstract"
  | "illustration"
  | "data-viz"
  | "video-interactive";
export type WebLayoutId = DesignSystemLayoutId | "masonry";
export type WebSurfaceCraftId =
  | "flat-open"
  | "hairline-grid"
  | "soft-shadow"
  | "frosted-glass"
  | "paper-grain"
  | "glow-gradient"
  | "brutalist-border";
export type WebFontStyleId = "sans" | "geometric" | "serif" | "mono";
export type WebUiPatternId =
  | "oversized-type"
  | "floating-nav"
  | "interactive-demo"
  | "pricing-table"
  | "terminal-frame"
  | "sidebar-nav"
  | "timeline"
  | "card-gallery"
  | "split-scroll"
  | "marquee";

export const WEB_SURFACE_SCOPE_SPECS: readonly TaxonomyOptionSpec<WebSurfaceScopeId>[] = [
  {
    id: "desktop-full",
    labelZh: "桌面整站",
    labelEn: "Desktop Full Site",
    aliases: ["整站", "桌面整站", "full-site", "desktop", "website"],
  },
  {
    id: "section-module",
    labelZh: "局部模块",
    labelEn: "Section / Module",
    aliases: ["模块", "局部模块", "组件", "section", "module", "component"],
  },
  {
    id: "mobile-ui",
    labelZh: "移动端界面",
    labelEn: "Mobile UI",
    aliases: ["移动端", "手机端", "app", "mobile", "ios", "android"],
  },
];

export const WEB_PAGE_TYPE_SPECS: readonly TaxonomyOptionSpec<WebPageTypeId>[] = [
  {
    id: "homepage",
    labelZh: "官网首页",
    labelEn: "Homepage",
    aliases: ["官网", "首页", "官网首页", "homepage", "home", "brand site"],
  },
  {
    id: "landing",
    labelZh: "产品落地页",
    labelEn: "Product Landing",
    aliases: ["落地页", "产品页", "营销页", "landing", "product page", "launch page"],
  },
  {
    id: "pricing",
    labelZh: "定价转化",
    labelEn: "Pricing",
    aliases: ["定价", "价格页", "付费墙", "pricing", "paywall", "plans", "cta"],
  },
  {
    id: "portfolio",
    labelZh: "作品集案例",
    labelEn: "Portfolio & Case Study",
    aliases: ["作品集", "案例", "工作室", "portfolio", "case study", "showcase"],
  },
  {
    id: "docs-blog",
    labelZh: "文档博客",
    labelEn: "Docs & Blog",
    aliases: ["文档", "博客", "文章", "新闻", "docs", "blog", "editorial", "changelog"],
  },
  {
    id: "workspace",
    labelZh: "后台工作台",
    labelEn: "Dashboard & Workspace",
    aliases: [
      "工作台",
      "后台",
      "仪表盘",
      "看板",
      "b端",
      "dashboard",
      "workspace",
      "console",
      "admin",
      "editor",
    ],
  },
  {
    id: "ecommerce",
    labelZh: "电商列表详情",
    labelEn: "E-Commerce",
    aliases: [
      "电商",
      "商店",
      "商品页",
      "零售",
      "ecommerce",
      "store",
      "shop",
      "catalog",
      "product detail",
    ],
  },
  {
    id: "auth-onboarding",
    labelZh: "登录引导",
    labelEn: "Auth & Onboarding",
    aliases: ["登录", "注册", "引导", "表单", "auth", "login", "signup", "onboarding", "modal"],
  },
  {
    id: "brand-about",
    labelZh: "品牌关于页",
    labelEn: "About & Brand Story",
    aliases: ["关于", "品牌故事", "团队", "招聘", "about", "story", "careers", "manifesto"],
  },
];

export const WEB_HERO_MEDIUM_SPECS: readonly TaxonomyOptionSpec<WebHeroMediumId>[] = [
  {
    id: "typography-led",
    labelZh: "纯排版大字",
    labelEn: "Typography-Led",
    aliases: ["纯文字", "纯排版", "大字", "文字主导", "typography", "type-led", "text-only"],
  },
  {
    id: "product-ui",
    labelZh: "产品界面截图",
    labelEn: "Product UI Mockup",
    aliases: [
      "界面截图",
      "产品ui",
      "应用预览",
      "ui mockup",
      "screenshot",
      "product ui",
      "interface",
      "dashboard preview",
    ],
  },
  {
    id: "photography",
    labelZh: "实拍摄影人像",
    labelEn: "Photography",
    aliases: [
      "摄影",
      "实拍",
      "人像",
      "产品照",
      "photography",
      "photo",
      "portrait",
      "editorial photo",
    ],
  },
  {
    id: "3d-abstract",
    labelZh: "3D与抽象图形",
    labelEn: "3D & Abstract",
    aliases: ["3d", "抽象图形", "shader", "几何", "3d render", "abstract", "webgl", "spline"],
  },
  {
    id: "illustration",
    labelZh: "品牌插画",
    labelEn: "Illustration",
    aliases: ["插画", "手绘", "矢量插画", "illustration", "vector art", "drawing"],
  },
  {
    id: "data-viz",
    labelZh: "数据图表",
    labelEn: "Data Visualization",
    aliases: [
      "图表",
      "可视化",
      "数据可视化",
      "dataviz",
      "data visualization",
      "指标",
      "data",
      "chart",
      "metrics",
      "analytics",
    ],
  },
  {
    id: "video-interactive",
    labelZh: "动态视频交互",
    labelEn: "Video & Interactive",
    aliases: ["视频", "动效", "交互画布", "video", "motion", "interactive", "canvas"],
  },
];

export const WEB_LAYOUT_SPECS: readonly TaxonomyOptionSpec<WebLayoutId>[] = [
  {
    id: "centered",
    labelZh: "居中聚焦",
    labelEn: "Centered",
    aliases: [
      ...(DESIGN_SYSTEM_LAYOUT_SPECS.find((s) => s.id === "centered")?.keywords ?? []),
      "centered",
      "center-focus",
    ],
  },
  {
    id: "bento",
    labelZh: "Bento网格",
    labelEn: "Bento Grid",
    aliases: [
      ...(DESIGN_SYSTEM_LAYOUT_SPECS.find((s) => s.id === "bento")?.keywords ?? []),
      "bento",
      "bento-modular",
    ],
  },
  {
    id: "split",
    labelZh: "左右分栏",
    labelEn: "Split / Asymmetric",
    aliases: [
      ...(DESIGN_SYSTEM_LAYOUT_SPECS.find((s) => s.id === "split")?.keywords ?? []),
      "split",
      "asymmetric",
      "two-column",
    ],
  },
  {
    id: "fullbleed",
    labelZh: "全幅沉浸",
    labelEn: "Full-Bleed",
    aliases: [
      ...(DESIGN_SYSTEM_LAYOUT_SPECS.find((s) => s.id === "fullbleed")?.keywords ?? []),
      "fullbleed",
      "full-bleed",
      "immersive",
    ],
  },
  {
    id: "single-col",
    labelZh: "编辑单栏",
    labelEn: "Single Column",
    aliases: [
      ...(DESIGN_SYSTEM_LAYOUT_SPECS.find((s) => s.id === "single-col")?.keywords ?? []),
      "single-col",
      "editorial-column",
      "narrow",
    ],
  },
  {
    id: "workspace",
    labelZh: "多栏工作台",
    labelEn: "Workspace",
    aliases: [
      ...(DESIGN_SYSTEM_LAYOUT_SPECS.find((s) => s.id === "workspace")?.keywords ?? []),
      "workspace",
      "sidebar-workbench",
      "app-shell",
    ],
  },
  {
    id: "masonry",
    labelZh: "瀑布流画廊",
    labelEn: "Masonry Gallery",
    aliases: ["瀑布流", "画廊网格", "多列展示", "masonry", "gallery-grid"],
  },
];

export const WEB_SURFACE_CRAFT_SPECS: readonly TaxonomyOptionSpec<WebSurfaceCraftId>[] = [
  {
    id: "flat-open",
    labelZh: "极平无框",
    labelEn: "Flat & Open",
    aliases: ["极平", "无框", "无阴影", "flat", "borderless", "open"],
  },
  {
    id: "hairline-grid",
    labelZh: "极细线网格",
    labelEn: "Hairline Grid",
    aliases: [
      "细线",
      "极细描边",
      "1px边框",
      "网格线",
      "hairline",
      "wireframe",
      "1px border",
      "crisp border",
    ],
  },
  {
    id: "soft-shadow",
    labelZh: "柔影卡片",
    labelEn: "Soft Shadow Cards",
    aliases: ["柔影", "卡片阴影", "悬浮卡片", "soft shadow", "elevated", "cards"],
  },
  {
    id: "frosted-glass",
    labelZh: "磨砂玻璃",
    labelEn: "Frosted Glass",
    aliases: [
      "磨砂",
      "毛玻璃",
      "液态玻璃",
      "半透明",
      "glass",
      "frosted",
      "translucent",
      "backdrop-blur",
    ],
  },
  {
    id: "paper-grain",
    labelZh: "纸感肌理",
    labelEn: "Paper & Grain",
    aliases: ["纸感", "肌理", "噪点", "复古纸张", "paper", "grain", "texture", "linen"],
  },
  {
    id: "glow-gradient",
    labelZh: "流光渐变",
    labelEn: "Glow & Gradient",
    aliases: ["流光", "渐变", "光晕", "霓虹发光", "glow", "gradient", "mesh gradient", "aurora"],
  },
  {
    id: "brutalist-border",
    labelZh: "粗野硬边框",
    labelEn: "Brutalist Border",
    aliases: ["粗边框", "硬阴影", "粗野", "高对比边框", "brutalist", "hard shadow", "thick border"],
  },
];

export const WEB_FONT_STYLE_SPECS: readonly TaxonomyOptionSpec<WebFontStyleId>[] = [
  {
    id: "sans",
    labelZh: "现代无衬线",
    labelEn: "Modern Sans",
    aliases: ["无衬线", "黑体", "sans", "inter", "geist", "helvetica"],
  },
  {
    id: "geometric",
    labelZh: "几何展示体",
    labelEn: "Geometric Display",
    aliases: ["几何", "展示体", "grotesk", "geometric", "display", "clash", "syne"],
  },
  {
    id: "serif",
    labelZh: "衬线编辑体",
    labelEn: "Editorial Serif",
    aliases: ["衬线", "宋体", "编辑体", "serif", "garamond", "playfair", "instrument serif"],
  },
  {
    id: "mono",
    labelZh: "等宽技术体",
    labelEn: "Technical Mono",
    aliases: ["等宽", "代码字体", "终端字体", "mono", "monospace", "jetbrains mono", "fira code"],
  },
];

export const WEB_UI_PATTERN_SPECS: readonly TaxonomyOptionSpec<WebUiPatternId>[] = [
  {
    id: "oversized-type",
    labelZh: "巨型标题",
    labelEn: "Oversized Type",
    aliases: ["巨型标题", "超大字体", "大字报", "oversized", "display type", "giant headline"],
  },
  {
    id: "floating-nav",
    labelZh: "悬浮导航",
    labelEn: "Floating Nav",
    aliases: ["悬浮导航", "胶囊导航", "floating nav", "pill nav", "glass nav"],
  },
  {
    id: "interactive-demo",
    labelZh: "交互演示框",
    labelEn: "Interactive Demo",
    aliases: ["交互演示", "产品演示", "沙盒", "demo", "playground", "interactive widget"],
  },
  {
    id: "pricing-table",
    labelZh: "对比价目表",
    labelEn: "Pricing Table",
    aliases: ["价目表", "对比表", "套餐卡", "pricing table", "comparison"],
  },
  {
    id: "terminal-frame",
    labelZh: "终端窗口",
    labelEn: "Terminal Frame",
    aliases: ["终端", "命令行", "代码块", "terminal", "cli", "code block"],
  },
  {
    id: "sidebar-nav",
    labelZh: "侧边导航栏",
    labelEn: "Sidebar Rail",
    aliases: ["侧边栏", "左侧导航", "sidebar", "rail", "drawer"],
  },
  {
    id: "timeline",
    labelZh: "时间轴流程",
    labelEn: "Timeline & Steps",
    aliases: ["时间轴", "步骤条", "路线图", "timeline", "steps", "roadmap"],
  },
  {
    id: "card-gallery",
    labelZh: "卡片画廊",
    labelEn: "Card Gallery",
    aliases: ["卡片画廊", "作品网格", "案例卡", "card gallery", "showcase grid"],
  },
  {
    id: "split-scroll",
    labelZh: "分屏滚动",
    labelEn: "Split Scroll",
    aliases: ["分屏", "粘性滚动", "sticky", "split scroll"],
  },
  {
    id: "marquee",
    labelZh: "跑马灯标识墙",
    labelEn: "Marquee & Logo Wall",
    aliases: ["跑马灯", "客户logo墙", "marquee", "logo wall", "trust bar"],
  },
];

export type AppStyleId =
  | "minimalism"
  | "liquid-glass"
  | "soft-aurora"
  | "precision-ui"
  | "tactile-skeuo"
  | "editorial"
  | "playful-pop"
  | "neobrutalism";

export type AppViewTypeId =
  | "dashboard-overview"
  | "analytics-dataviz"
  | "table-list"
  | "kanban-schedule"
  | "ai-copilot"
  | "editor-canvas"
  | "media-stage"
  | "settings-form"
  | "auth-paywall";

export const APP_STYLE_SPECS: readonly TaxonomyOptionSpec<AppStyleId>[] = [
  {
    id: "minimalism",
    labelZh: "极简主义",
    labelEn: "Minimalism",
    aliases: ["极简", "极简白", "克制", "apple", "clean", "minimal", "minimalist", "notion"],
  },
  {
    id: "liquid-glass",
    labelZh: "液态玻璃",
    labelEn: "Liquid Glass",
    aliases: [
      "毛玻璃",
      "玻璃拟态",
      "半透明",
      "空间感",
      "frosted",
      "glass",
      "glassmorphism",
      "visionos",
      "translucent",
      "blur",
    ],
  },
  {
    id: "soft-aurora",
    labelZh: "弥散柔光",
    labelEn: "Soft Aurora",
    aliases: [
      "弥散渐变",
      "流光",
      "柔光",
      "极光",
      "渐变背景",
      "aurora",
      "mesh gradient",
      "soft glow",
      "pastel gradient",
    ],
  },
  {
    id: "precision-ui",
    labelZh: "精密工程",
    labelEn: "Precision UI",
    aliases: [
      "精工",
      "细线网格",
      "开发者工具",
      "终端感",
      "linear",
      "vercel",
      "raycast",
      "hairline",
      "technical",
      "precision",
      "mono",
      "devtool",
    ],
  },
  {
    id: "tactile-skeuo",
    labelZh: "轻拟物",
    labelEn: "Tactile Skeuo",
    aliases: [
      "新拟物",
      "物理质感",
      "实体按钮",
      "旋钮",
      "阴影质感",
      "skeuomorphic",
      "neumorphism",
      "tactile",
      "hardware",
      "knob",
      "physical",
    ],
  },
  {
    id: "editorial",
    labelZh: "纸感编辑",
    labelEn: "Editorial",
    aliases: [
      "暖纸感",
      "衬线",
      "杂志感",
      "阅读排版",
      "paper",
      "warm paper",
      "serif",
      "magazine",
      "editorial",
      "substack",
      "reader",
    ],
  },
  {
    id: "playful-pop",
    labelZh: "波普撞色",
    labelEn: "Playful Pop",
    aliases: [
      "高饱和",
      "明快撞色",
      "游戏化",
      "插画卡片",
      "playful",
      "pop",
      "colorful",
      "vibrant",
      "duolingo",
      "gamified",
    ],
  },
  {
    id: "neobrutalism",
    labelZh: "新粗野",
    labelEn: "Neobrutalism",
    aliases: [
      "粗黑描边",
      "硬阴影",
      "粗野主义",
      "brutalist",
      "neo-brutalism",
      "hard shadow",
      "thick border",
    ],
  },
];

export const APP_VIEW_TYPE_SPECS: readonly TaxonomyOptionSpec<AppViewTypeId>[] = [
  {
    id: "dashboard-overview",
    labelZh: "仪表盘总览",
    labelEn: "Dashboard Overview",
    aliases: ["仪表盘", "总览", "工作台", "首页概览", "dashboard", "overview", "kpi", "home"],
  },
  {
    id: "analytics-dataviz",
    labelZh: "数据图表分析",
    labelEn: "Analytics & Dataviz",
    aliases: [
      "数据分析",
      "可视化",
      "报表",
      "统计图表",
      "analytics",
      "dataviz",
      "charts",
      "metrics",
      "reports",
    ],
  },
  {
    id: "table-list",
    labelZh: "列表表格筛选",
    labelEn: "Table & List",
    aliases: [
      "表格",
      "列表",
      "数据表",
      "收件箱",
      "筛选列表",
      "table",
      "list",
      "grid",
      "inbox",
      "crm",
    ],
  },
  {
    id: "kanban-schedule",
    labelZh: "看板日历排程",
    labelEn: "Kanban & Schedule",
    aliases: [
      "看板",
      "日历",
      "甘特图",
      "排程",
      "时间轴",
      "任务流",
      "kanban",
      "calendar",
      "schedule",
      "timeline",
      "gantt",
    ],
  },
  {
    id: "ai-copilot",
    labelZh: "AI对话副驾",
    labelEn: "AI Copilot",
    aliases: [
      "ai对话",
      "副驾",
      "智能体",
      "聊天",
      "提示词",
      "copilot",
      "ai chat",
      "agent",
      "assistant",
      "prompt",
    ],
  },
  {
    id: "editor-canvas",
    labelZh: "编辑器画布",
    labelEn: "Editor & Canvas",
    aliases: [
      "编辑器",
      "画布",
      "文档",
      "节点流",
      "白板",
      "代码编辑",
      "editor",
      "canvas",
      "whiteboard",
      "workflow",
      "node",
    ],
  },
  {
    id: "media-stage",
    labelZh: "媒体播放沉浸",
    labelEn: "Media Stage",
    aliases: [
      "播放器",
      "音视频",
      "视频会议",
      "播客",
      "相册",
      "媒体",
      "player",
      "media",
      "video",
      "audio",
      "music",
      "podcast",
      "meeting",
    ],
  },
  {
    id: "settings-form",
    labelZh: "表单设置抽屉",
    labelEn: "Settings & Forms",
    aliases: [
      "设置",
      "偏好设置",
      "表单",
      "账户设置",
      "配置页",
      "settings",
      "preferences",
      "form",
      "profile",
      "config",
    ],
  },
  {
    id: "auth-paywall",
    labelZh: "登录引导定价",
    labelEn: "Auth & Paywall",
    aliases: [
      "登录",
      "注册",
      "新手引导",
      "付费墙",
      "订阅",
      "套餐",
      "auth",
      "login",
      "onboarding",
      "paywall",
      "pricing",
      "billing",
    ],
  },
];

export const APP_COMPONENT_SPECS: readonly TaxonomyOptionSpec<string>[] = [
  {
    id: "侧边栏导航",
    labelZh: "侧边栏导航",
    labelEn: "Sidebar Nav",
    aliases: ["sidebar", "nav", "navigation", "侧边栏", "导航栏"],
  },
  {
    id: "顶部Tab/分段切换",
    labelZh: "顶部Tab/分段切换",
    labelEn: "Top Tabs & Segmented",
    aliases: ["tabs", "segmented control", "switcher", "tab", "分段切换", "标签页"],
  },
  {
    id: "命令面板",
    labelZh: "命令面板",
    labelEn: "Command Palette",
    aliases: ["command palette", "cmd+k", "search bar", "spotlight", "搜索框"],
  },
  {
    id: "指标卡/KPI",
    labelZh: "指标卡/KPI",
    labelEn: "KPI Card",
    aliases: ["kpi", "metric card", "stat card", "指标卡", "数字卡片"],
  },
  {
    id: "折线/面积/柱图",
    labelZh: "折线/面积/柱图",
    labelEn: "Line, Area & Bar Chart",
    aliases: ["line chart", "area chart", "bar chart", "折线图", "面积图", "柱状图", "图表"],
  },
  {
    id: "环形/仪表/热力图",
    labelZh: "环形/仪表/热力图",
    labelEn: "Donut, Gauge & Heatmap",
    aliases: ["donut", "ring", "gauge", "heatmap", "环形图", "仪表图", "热力图"],
  },
  {
    id: "数据表格",
    labelZh: "数据表格",
    labelEn: "Data Table",
    aliases: ["data table", "table", "表格", "明细表"],
  },
  {
    id: "筛选栏/标签组",
    labelZh: "筛选栏/标签组",
    labelEn: "Filter Bar & Chips",
    aliases: ["filter bar", "chips", "tags", "筛选栏", "标签组"],
  },
  {
    id: "右侧详情抽屉",
    labelZh: "右侧详情抽屉",
    labelEn: "Detail Drawer",
    aliases: ["drawer", "inspector", "side panel", "抽屉", "详情面板"],
  },
  {
    id: "模态弹窗",
    labelZh: "模态弹窗",
    labelEn: "Modal Dialog",
    aliases: ["modal", "dialog", "弹窗", "对话框"],
  },
  {
    id: "AI对话流/输入框",
    labelZh: "AI对话流/输入框",
    labelEn: "AI Chat & Prompt Input",
    aliases: ["chat", "prompt input", "composer", "对话流", "输入框"],
  },
  {
    id: "看板卡片列",
    labelZh: "看板卡片列",
    labelEn: "Kanban Column",
    aliases: ["kanban column", "board card", "看板列", "看板卡片"],
  },
  {
    id: "日历/时间轴",
    labelZh: "日历/时间轴",
    labelEn: "Calendar & Timeline",
    aliases: ["calendar", "timeline", "gantt", "日历", "时间轴"],
  },
  {
    id: "底部悬浮工具栏",
    labelZh: "底部悬浮工具栏",
    labelEn: "Floating Dock",
    aliases: ["floating dock", "toolbar", "bottom bar", "悬浮栏", "悬浮工具栏", "工具栏"],
  },
  {
    id: "音视频播放器",
    labelZh: "音视频播放器",
    labelEn: "Media Player",
    aliases: ["audio player", "video player", "player", "播放器", "波形"],
  },
  {
    id: "分步表单/开关组",
    labelZh: "分步表单/开关组",
    labelEn: "Stepper Form & Toggles",
    aliases: ["stepper", "toggle", "switch", "form", "开关", "开关组", "分步表单"],
  },
  {
    id: "连线流程节点",
    labelZh: "连线流程节点",
    labelEn: "Node Graph",
    aliases: ["node graph", "workflow nodes", "流程图节点", "节点连线"],
  },
];

// ---------------------------------------------------------------------------
// 3. Brand VI Specialized Axes (5 Axes)
// ---------------------------------------------------------------------------

export type BrandCarrierId =
  | "logo-mark"
  | "wordmark-type"
  | "vi-system"
  | "packaging"
  | "og-social"
  | "poster-print"
  | "brand-film"
  | "spatial-merch";
export type BrandVisualCraftId =
  | "wordmark-only"
  | "geometric-mark"
  | "illustration-mascot"
  | "editorial-photo"
  | "3d-material"
  | "grid-typography"
  | "retro-badge";
export type BrandCampaignRoleId =
  | "product-launch"
  | "rebrand"
  | "social-card"
  | "event-key-visual"
  | "evergreen-brand";
export type BrandTierId =
  | "luxury-editorial"
  | "tech-pioneer"
  | "approachable-consumer"
  | "indie-culture"
  | "enterprise-b2b";
export type BrandTextureId =
  | "matte-paper"
  | "metallic-chrome"
  | "neon-vivid"
  | "film-photo"
  | "flat-minimal"
  | "organic-craft";

export const BRAND_CARRIER_SPECS: readonly TaxonomyOptionSpec<BrandCarrierId>[] = [
  {
    id: "logo-mark",
    labelZh: "Logo标识",
    labelEn: "Logo Mark",
    aliases: ["logo", "标志", "图标", "徽标", "symbol", "icon"],
  },
  {
    id: "wordmark-type",
    labelZh: "字标排版",
    labelEn: "Wordmark & Type",
    aliases: ["字标", "字体设计", "wordmark", "logotype", "typography"],
  },
  {
    id: "vi-system",
    labelZh: "完整VI手册",
    labelEn: "VI System",
    aliases: ["vi", "品牌规范", "视觉识别", "brand guidelines", "identity system"],
  },
  {
    id: "packaging",
    labelZh: "产品包装",
    labelEn: "Packaging",
    aliases: ["包装", "瓶身", "礼盒", "packaging", "box", "bottle", "label"],
  },
  {
    id: "og-social",
    labelZh: "OG与社媒图",
    labelEn: "OG & Social Card",
    aliases: ["og", "社媒", "分享卡", "封面", "头图", "social", "banner", "og image"],
  },
  {
    id: "poster-print",
    labelZh: "海报与线下物料",
    labelEn: "Poster & Print",
    aliases: ["海报", "印刷", "画册", "名片", "poster", "print", "brochure"],
  },
  {
    id: "brand-film",
    labelZh: "品牌宣传短片",
    labelEn: "Brand Film / Motion",
    aliases: ["短片", "宣传片", "动效", "视频", "film", "teaser", "motion", "launch video"],
  },
  {
    id: "spatial-merch",
    labelZh: "空间与周边",
    labelEn: "Spatial & Merch",
    aliases: ["空间", "导视", "周边", "门店", "周边物料", "merch", "signage", "retail space"],
  },
];

export const BRAND_VISUAL_CRAFT_SPECS: readonly TaxonomyOptionSpec<BrandVisualCraftId>[] = [
  {
    id: "wordmark-only",
    labelZh: "纯字标排版",
    labelEn: "Wordmark-Led",
    aliases: ["纯字标", "文字排布", "wordmark", "type-only"],
  },
  {
    id: "geometric-mark",
    labelZh: "极简几何符号",
    labelEn: "Geometric Symbol",
    aliases: ["几何符号", "极简图形", "geometric", "monogram", "abstract mark"],
  },
  {
    id: "illustration-mascot",
    labelZh: "插画与IP形象",
    labelEn: "Illustration & Mascot",
    aliases: ["插画", "ip", "吉祥物", "角色", "mascot", "illustration"],
  },
  {
    id: "editorial-photo",
    labelZh: "摄影大片主导",
    labelEn: "Editorial Photography",
    aliases: ["摄影", "大片", "实拍", "photography", "campaign photo"],
  },
  {
    id: "3d-material",
    labelZh: "3D材质与光影",
    labelEn: "3D & Material",
    aliases: ["3d", "材质", "光影", "渲染", "3d render", "cgi"],
  },
  {
    id: "grid-typography",
    labelZh: "网格系统排版",
    labelEn: "Grid Typography",
    aliases: ["网格排版", "瑞士排版", "信息图表", "grid", "swiss", "data card"],
  },
  {
    id: "retro-badge",
    labelZh: "复古徽章印刷",
    labelEn: "Retro Badge & Stamp",
    aliases: ["复古", "徽章", "印章", "衬线经典", "retro", "badge", "emblem", "heritage"],
  },
];

export const BRAND_CAMPAIGN_ROLE_SPECS: readonly TaxonomyOptionSpec<BrandCampaignRoleId>[] = [
  {
    id: "product-launch",
    labelZh: "新品发布",
    labelEn: "Product Launch",
    aliases: ["新品", "发布", "功能上线", "launch", "release", "announcement"],
  },
  {
    id: "rebrand",
    labelZh: "品牌重塑",
    labelEn: "Rebrand",
    aliases: ["重塑", "升级", "焕新", "rebrand", "refresh", "new identity"],
  },
  {
    id: "social-card",
    labelZh: "社媒传播",
    labelEn: "Social Card",
    aliases: ["社媒", "传播卡", "数据里程碑", "融资", "social", "milestone", "funding"],
  },
  {
    id: "event-key-visual",
    labelZh: "活动主视觉",
    labelEn: "Event Key Visual",
    aliases: ["活动", "大会", "主视觉", "展览", "event", "conference", "key visual"],
  },
  {
    id: "evergreen-brand",
    labelZh: "日常品牌资产",
    labelEn: "Evergreen Brand",
    aliases: ["常规", "品牌沉淀", "基础规范", "evergreen", "core brand"],
  },
];

export const BRAND_TIER_SPECS: readonly TaxonomyOptionSpec<BrandTierId>[] = [
  {
    id: "luxury-editorial",
    labelZh: "轻奢高端",
    labelEn: "Luxury Editorial",
    aliases: ["轻奢", "高端", "奢华", "luxury", "premium", "high-end"],
  },
  {
    id: "tech-pioneer",
    labelZh: "先锋科技",
    labelEn: "Tech Pioneer",
    aliases: ["科技", "先锋", "前沿", "ai", "tech", "pioneer", "futuristic"],
  },
  {
    id: "approachable-consumer",
    labelZh: "亲和消费",
    labelEn: "Approachable Consumer",
    aliases: ["亲和", "大众消费", "潮流快消", "consumer", "friendly", "playful"],
  },
  {
    id: "indie-culture",
    labelZh: "独立文化",
    labelEn: "Indie & Cultural",
    aliases: ["独立", "文艺", "小众", "艺术", "indie", "culture", "artistic", "boutique"],
  },
  {
    id: "enterprise-b2b",
    labelZh: "专业B端",
    labelEn: "Enterprise B2B",
    aliases: ["专业", "b端", "企业级", "信赖", "enterprise", "b2b", "corporate"],
  },
];

export const BRAND_TEXTURE_SPECS: readonly TaxonomyOptionSpec<BrandTextureId>[] = [
  {
    id: "matte-paper",
    labelZh: "哑光纸感",
    labelEn: "Matte Paper",
    aliases: ["哑光", "纸感", "棉纸", "matte", "paper", "print"],
  },
  {
    id: "metallic-chrome",
    labelZh: "金属镀铬",
    labelEn: "Metallic & Chrome",
    aliases: ["金属", "镀铬", "拉丝", "银色", "metallic", "chrome", "aluminum"],
  },
  {
    id: "neon-vivid",
    labelZh: "高饱和霓虹",
    labelEn: "Neon & Vivid",
    aliases: ["高饱和", "霓虹", "撞色", "荧光", "neon", "vivid", "electric"],
  },
  {
    id: "film-photo",
    labelZh: "胶片写实",
    labelEn: "Film Photo",
    aliases: ["胶片", "写实", "自然光", "film", "analog", "editorial photo"],
  },
  {
    id: "flat-minimal",
    labelZh: "纯平极简",
    labelEn: "Flat Minimal",
    aliases: ["纯平", "极简", "矢量平涂", "flat", "minimal", "clean vector"],
  },
  {
    id: "organic-craft",
    labelZh: "有机手作",
    labelEn: "Organic Craft",
    aliases: ["有机", "手作", "陶瓷", "织物", "木纹", "organic", "craft", "tactile"],
  },
];

// ---------------------------------------------------------------------------
// 4. Visual Gallery Specialized Axes (for new curated / original intakes)
// ---------------------------------------------------------------------------

export type GallerySubjectTypeId =
  | "product-still"
  | "portrait"
  | "lifestyle-scene"
  | "architecture-space"
  | "nature-landscape"
  | "abstract-texture"
  | "3d-icon-element"
  | "graphic-poster";
export type GalleryRenderMediumId =
  | "studio-photo"
  | "film-photo"
  | "3d-render"
  | "flat-vector"
  | "textured-illustration"
  | "oriental-ink"
  | "experimental";
export type GalleryCompositionId =
  | "centered-subject"
  | "left-subject-right-space"
  | "right-subject-left-space"
  | "macro-closeup"
  | "wide-scene"
  | "flatlay-topdown"
  | "seamless-texture";
export type GalleryLightingId =
  | "soft-natural"
  | "clean-studio"
  | "dramatic-contrast"
  | "neon-rim"
  | "translucent-glass";
export type GalleryWebFitId =
  | "hero-backdrop"
  | "card-visual"
  | "clean-cutout"
  | "ambient-texture"
  | "inspiration-only-with-text";

export const GALLERY_SUBJECT_TYPE_SPECS: readonly TaxonomyOptionSpec<GallerySubjectTypeId>[] = [
  {
    id: "product-still",
    labelZh: "单品静物",
    labelEn: "Product Still Life",
    aliases: ["静物", "产品", "单品", "product", "still life", "object"],
  },
  {
    id: "portrait",
    labelZh: "人物肖像",
    labelEn: "Portrait",
    aliases: ["人像", "人物", "时尚", "portrait", "fashion", "model"],
  },
  {
    id: "lifestyle-scene",
    labelZh: "使用场景",
    labelEn: "Lifestyle Scene",
    aliases: ["场景", "生活", "日常", "lifestyle", "scene", "usage"],
  },
  {
    id: "architecture-space",
    labelZh: "建筑空间",
    labelEn: "Architecture & Space",
    aliases: ["建筑", "室内", "空间", "architecture", "interior", "space"],
  },
  {
    id: "nature-landscape",
    labelZh: "自然风景",
    labelEn: "Nature & Landscape",
    aliases: ["自然", "风景", "植物", "山海", "nature", "landscape", "botanical"],
  },
  {
    id: "abstract-texture",
    labelZh: "抽象光影肌理",
    labelEn: "Abstract & Texture",
    aliases: ["抽象", "光影", "背景", "纹理", "abstract", "texture", "gradient", "mesh"],
  },
  {
    id: "3d-icon-element",
    labelZh: "3D图标元素",
    labelEn: "3D Icon & Element",
    aliases: ["图标", "元素", "3d图标", "icon", "3d element", "badge"],
  },
  {
    id: "graphic-poster",
    labelZh: "平面排版海报",
    labelEn: "Graphic Poster",
    aliases: ["海报", "平面", "排版", "poster", "graphic", "typography"],
  },
];

export const GALLERY_RENDER_MEDIUM_SPECS: readonly TaxonomyOptionSpec<GalleryRenderMediumId>[] = [
  {
    id: "studio-photo",
    labelZh: "棚拍商业摄影",
    labelEn: "Studio Photo",
    aliases: ["棚拍", "商业摄影", "studio", "commercial photo"],
  },
  {
    id: "film-photo",
    labelZh: "自然胶片摄影",
    labelEn: "Film Photo",
    aliases: ["胶片", "自然光摄影", "film", "analog", "editorial photo"],
  },
  {
    id: "3d-render",
    labelZh: "3D渲染",
    labelEn: "3D Render",
    aliases: ["3d", "c4d", "octane", "blender", "cg", "3d render"],
  },
  {
    id: "flat-vector",
    labelZh: "扁平矢量",
    labelEn: "Flat Vector",
    aliases: ["矢量", "扁平", "vector", "flat illustration"],
  },
  {
    id: "textured-illustration",
    labelZh: "肌理手绘",
    labelEn: "Textured Illustration",
    aliases: ["手绘", "插画", "水彩", "油画", "illustration", "painterly", "risograph"],
  },
  {
    id: "oriental-ink",
    labelZh: "东方水墨",
    labelEn: "Oriental & Ink",
    aliases: ["国风", "水墨", "东方", "oriental", "ink", "chinese style"],
  },
  {
    id: "experimental",
    labelZh: "实验视觉",
    labelEn: "Experimental",
    aliases: ["实验", "故障", "赛博", "拼贴", "experimental", "glitch", "collage"],
  },
];

export const GALLERY_COMPOSITION_SPECS: readonly TaxonomyOptionSpec<GalleryCompositionId>[] = [
  {
    id: "centered-subject",
    labelZh: "居中主体",
    labelEn: "Centered Subject",
    aliases: ["居中", "中心构图", "centered", "symmetry"],
  },
  {
    id: "left-subject-right-space",
    labelZh: "左主体·右留白",
    labelEn: "Subject Left / Space Right",
    aliases: ["左主体右留白", "右侧留白", "left subject", "right negative space"],
  },
  {
    id: "right-subject-left-space",
    labelZh: "右主体·左留白",
    labelEn: "Subject Right / Space Left",
    aliases: ["右主体左留白", "左侧留白", "right subject", "left negative space"],
  },
  {
    id: "macro-closeup",
    labelZh: "微距特写",
    labelEn: "Macro Close-up",
    aliases: ["微距", "特写", "细节", "macro", "closeup", "detail"],
  },
  {
    id: "wide-scene",
    labelZh: "广角大景",
    labelEn: "Wide Scene",
    aliases: ["广角", "全景", "大场景", "wide", "cinematic wide"],
  },
  {
    id: "flatlay-topdown",
    labelZh: "俯拍平铺",
    labelEn: "Top-Down Flatlay",
    aliases: ["俯拍", "平铺", "topdown", "flatlay", "overhead"],
  },
  {
    id: "seamless-texture",
    labelZh: "纯背景纹理",
    labelEn: "Seamless Texture",
    aliases: ["纯背景", "无主体", "肌理底图", "seamless", "backdrop", "pattern"],
  },
];

export const GALLERY_LIGHTING_SPECS: readonly TaxonomyOptionSpec<GalleryLightingId>[] = [
  {
    id: "soft-natural",
    labelZh: "自然柔光",
    labelEn: "Soft Natural",
    aliases: ["自然光", "柔和光", "日光", "soft natural", "daylight", "window light"],
  },
  {
    id: "clean-studio",
    labelZh: "干净棚拍",
    labelEn: "Clean Studio",
    aliases: ["棚拍光", "干净布光", "影棚", "clean studio", "softbox"],
  },
  {
    id: "dramatic-contrast",
    labelZh: "明暗戏剧光",
    labelEn: "Dramatic Contrast",
    aliases: ["明暗对比", "戏剧光", "暗调光影", "dramatic", "chiaroscuro", "moody"],
  },
  {
    id: "neon-rim",
    labelZh: "霓虹轮廓光",
    labelEn: "Neon Rim",
    aliases: ["霓虹", "轮廓光", "赛博光", "neon", "rim light", "cyber"],
  },
  {
    id: "translucent-glass",
    labelZh: "通透玻璃折射",
    labelEn: "Translucent Refraction",
    aliases: ["通透", "背光", "玻璃折射", "焦散", "translucent", "caustics", "refraction"],
  },
];

export const GALLERY_WEB_FIT_SPECS: readonly TaxonomyOptionSpec<GalleryWebFitId>[] = [
  {
    id: "hero-backdrop",
    labelZh: "Hero底图",
    labelEn: "Hero Backdrop",
    aliases: ["hero底图", "首屏背景", "横幅底图", "hero backdrop", "banner bg"],
  },
  {
    id: "card-visual",
    labelZh: "卡片配图",
    labelEn: "Card Visual",
    aliases: ["卡片配图", "内容插图", "card visual", "feature image"],
  },
  {
    id: "clean-cutout",
    labelZh: "纯底可直贴主物",
    labelEn: "Clean Cutout Object",
    aliases: ["纯底", "去背", "透明底", "白底主物", "cutout", "isolated"],
  },
  {
    id: "ambient-texture",
    labelZh: "氛围肌理",
    labelEn: "Ambient Texture",
    aliases: ["氛围底纹", "纹理背景", "ambient texture", "wallpaper"],
  },
  {
    id: "inspiration-only-with-text",
    labelZh: "含文字仅灵感参考",
    labelEn: "Inspiration Only (Has Text)",
    aliases: ["含文字", "带字", "仅参考", "has text", "poster with text"],
  },
];

// ---------------------------------------------------------------------------
// 5. Personal Asset Specialized Axes (Placement & Usability)
// ---------------------------------------------------------------------------

export type PersonalAssetRoleId =
  | "brand-logo"
  | "real-product"
  | "ui-screenshot"
  | "people-team"
  | "scene-atmosphere"
  | "style-reference-only"
  | "brand-document";
export type PersonalSlotFitId =
  | "nav-logo"
  | "hero-visual"
  | "feature-card"
  | "background-texture"
  | "avatar-proof"
  | "not-for-embed";
export type PersonalOrientationId = "landscape" | "square" | "portrait";
export type PersonalCompositionId =
  | "centered-subject"
  | "text-safe-space"
  | "transparent-or-clean-bg"
  | "full-bleed-scene";
export type PersonalCleanlinessId =
  | "clean-no-text"
  | "minimal-brand-text"
  | "heavy-text-or-watermark";

export const PERSONAL_ASSET_ROLE_SPECS: readonly TaxonomyOptionSpec<PersonalAssetRoleId>[] = [
  {
    id: "brand-logo",
    labelZh: "品牌Logo",
    labelEn: "Brand Logo",
    aliases: ["logo", "商标", "标识", "品牌标志", "icon"],
  },
  {
    id: "real-product",
    labelZh: "真实产品图",
    labelEn: "Real Product Photo",
    aliases: ["产品图", "产品实拍", "商品图", "实物图", "product", "hardware", "packaging"],
  },
  {
    id: "ui-screenshot",
    labelZh: "产品界面截图",
    labelEn: "UI Screenshot",
    aliases: ["界面截图", "产品截图", "软件截图", "ui", "screenshot", "app screen", "dashboard"],
  },
  {
    id: "people-team",
    labelZh: "人物团队",
    labelEn: "People & Team",
    aliases: ["人物", "团队", "创始人", "头像", "模特", "portrait", "team", "founder", "avatar"],
  },
  {
    id: "scene-atmosphere",
    labelZh: "场景氛围图",
    labelEn: "Scene & Atmosphere",
    aliases: ["场景图", "氛围图", "空间图", "背景图", "scene", "lifestyle", "atmosphere"],
  },
  {
    id: "style-reference-only",
    labelZh: "仅风格参考(禁直用)",
    labelEn: "Style Reference Only",
    aliases: ["风格参考", "参考图", "竞品截图", "灵感图", "reference", "moodboard", "inspo"],
  },
  {
    id: "brand-document",
    labelZh: "品牌文档",
    labelEn: "Brand Document",
    aliases: ["文档", "规范", "手册", "文案", "brief", "document", "spec", "brand book"],
  },
];

export const PERSONAL_SLOT_FIT_SPECS: readonly TaxonomyOptionSpec<PersonalSlotFitId>[] = [
  {
    id: "nav-logo",
    labelZh: "导航Logo",
    labelEn: "Nav Logo",
    aliases: ["导航logo", "页眉logo", "nav logo", "header logo"],
  },
  {
    id: "hero-visual",
    labelZh: "Hero主视觉",
    labelEn: "Hero Visual",
    aliases: ["hero", "首屏主图", "主视觉", "banner", "hero visual"],
  },
  {
    id: "feature-card",
    labelZh: "功能卡配图",
    labelEn: "Feature Card",
    aliases: ["卡片配图", "功能图", "产品图", "feature card", "card"],
  },
  {
    id: "background-texture",
    labelZh: "背景肌理",
    labelEn: "Background Texture",
    aliases: ["背景", "底纹", "肌理", "background", "texture"],
  },
  {
    id: "avatar-proof",
    labelZh: "头像背书",
    labelEn: "Avatar & Social Proof",
    aliases: ["头像", "背书", "证言", "avatar", "testimonial", "partner logo"],
  },
  {
    id: "not-for-embed",
    labelZh: "不可直嵌",
    labelEn: "Not For Direct Embed",
    aliases: ["不可直嵌", "禁直用", "仅参考", "do not embed", "reference only"],
  },
];

export const PERSONAL_ORIENTATION_SPECS: readonly TaxonomyOptionSpec<PersonalOrientationId>[] = [
  {
    id: "landscape",
    labelZh: "横版宽屏",
    labelEn: "Landscape",
    aliases: ["横版", "宽屏", "横向", "16:9", "4:3", "landscape", "wide"],
  },
  { id: "square", labelZh: "方形", labelEn: "Square", aliases: ["方形", "正方", "1:1", "square"] },
  {
    id: "portrait",
    labelZh: "竖版",
    labelEn: "Portrait",
    aliases: ["竖版", "竖屏", "纵向", "9:16", "3:4", "portrait", "vertical"],
  },
];

export const PERSONAL_COMPOSITION_SPECS: readonly TaxonomyOptionSpec<PersonalCompositionId>[] = [
  {
    id: "centered-subject",
    labelZh: "主体居中",
    labelEn: "Centered Subject",
    aliases: ["主体居中", "居中", "centered"],
  },
  {
    id: "text-safe-space",
    labelZh: "带文字留白",
    labelEn: "Text-Safe Space",
    aliases: ["留白", "可叠字", "文字安全区", "negative space", "text safe"],
  },
  {
    id: "transparent-or-clean-bg",
    labelZh: "透明或纯底",
    labelEn: "Transparent / Clean BG",
    aliases: ["透明底", "纯底", "白底", "黑底", "cutout", "transparent", "isolated"],
  },
  {
    id: "full-bleed-scene",
    labelZh: "满画幅场景",
    labelEn: "Full-Bleed Scene",
    aliases: ["满画幅", "全幅场景", "full bleed", "full scene"],
  },
];

export const PERSONAL_CLEANLINESS_SPECS: readonly TaxonomyOptionSpec<PersonalCleanlinessId>[] = [
  {
    id: "clean-no-text",
    labelZh: "纯净无字(可直用)",
    labelEn: "Clean (No Text)",
    aliases: ["纯净无字", "无字", "干净", "clean", "no text"],
  },
  {
    id: "minimal-brand-text",
    labelZh: "少量品牌字",
    labelEn: "Minimal Brand Text",
    aliases: ["少量文字", "品牌字", "包装字", "minimal text", "logo text"],
  },
  {
    id: "heavy-text-or-watermark",
    labelZh: "含大量文案或水印(避坑)",
    labelEn: "Heavy Text / Watermark",
    aliases: ["水印", "大量文案", "广告字", "watermark", "heavy text", "cluttered"],
  },
];

// ---------------------------------------------------------------------------
// 5.5 Dataviz & Diagram Inspiration Exclusive Dimensions
// ---------------------------------------------------------------------------

export type DatavizVizCategoryId = "chart" | "diagram";

export type DatavizChartTypeId =
  | "line-area"
  | "bar-column"
  | "donut-pie"
  | "kpi-card"
  | "progress-meter"
  | "sankey-funnel"
  | "heatmap-matrix"
  | "scatter-bubble"
  | "radar-polar"
  | "data-table"
  | "geo-map"
  | "multi-chart-infographic"
  | "node-workflow"
  | "isometric-arch"
  | "system-arch"
  | "linear-flow"
  | "cycle-loop"
  | "tree-hierarchy"
  | "timeline-roadmap"
  | "matrix-quadrant";

export type DatavizDataIntentId =
  | "trend"
  | "comparison"
  | "composition"
  | "flow-conversion"
  | "distribution"
  | "kpi-summary"
  | "system-structure"
  | "process-logic";

export type DatavizSurfaceCraftId =
  | "hairline-grid"
  | "card-widget"
  | "editorial-print"
  | "isometric-3d"
  | "flat-vector"
  | "glow-accent";

export type DatavizCarrierFitId = "ppt-slide" | "ui-widget" | "article-report" | "landing-diagram";

export const DATAVIZ_VIZ_CATEGORY_SPECS: readonly TaxonomyOptionSpec<DatavizVizCategoryId>[] = [
  {
    id: "chart",
    labelZh: "数据图表",
    labelEn: "Data Chart",
    aliases: ["图表", "数据可视化", "统计图", "信息图", "chart", "dataviz", "infographic", "plot"],
  },
  {
    id: "diagram",
    labelZh: "架构与流程图",
    labelEn: "Architecture & Diagram",
    aliases: [
      "架构图",
      "流程图",
      "逻辑图",
      "拓扑图",
      "示意图",
      "diagram",
      "architecture",
      "flowchart",
      "workflow",
    ],
  },
];

export const DATAVIZ_CHART_TYPE_SPECS: readonly TaxonomyOptionSpec<DatavizChartTypeId>[] = [
  {
    id: "line-area",
    labelZh: "折线 / 面积图",
    labelEn: "Line & Area",
    aliases: [
      "折线图",
      "面积图",
      "趋势图",
      "曲线图",
      "走势图",
      "line chart",
      "area chart",
      "spline",
      "sparkline",
    ],
  },
  {
    id: "bar-column",
    labelZh: "柱状 / 条形图",
    labelEn: "Bar & Column",
    aliases: [
      "柱状图",
      "条形图",
      "堆叠柱图",
      "直方图",
      "bar chart",
      "column chart",
      "histogram",
      "stacked bar",
    ],
  },
  {
    id: "donut-pie",
    labelZh: "环形 / 饼图",
    labelEn: "Donut & Pie",
    aliases: [
      "环形图",
      "饼图",
      "圆环图",
      "占比图",
      "donut chart",
      "pie chart",
      "ring chart",
      "radial ring",
    ],
  },
  {
    id: "kpi-card",
    labelZh: "KPI 指标卡",
    labelEn: "KPI Metric Cards",
    aliases: [
      "指标卡",
      "数据卡片",
      "数字卡",
      "核心指标",
      "kpi",
      "metric card",
      "stat card",
      "scorecard",
    ],
  },
  {
    id: "progress-meter",
    labelZh: "进度条 / 仪表盘",
    labelEn: "Progress & Gauges",
    aliases: [
      "进度条",
      "仪表盘组件",
      "刻度盘",
      "半圆仪表",
      "progress bar",
      "gauge",
      "meter",
      "radial gauge",
      "dial",
    ],
  },
  {
    id: "sankey-funnel",
    labelZh: "桑基 / 漏斗图",
    labelEn: "Sankey & Funnel",
    aliases: [
      "桑基图",
      "漏斗图",
      "流向图",
      "转化漏斗",
      "sankey",
      "funnel",
      "alluvial",
      "flow chart",
      "chord",
    ],
  },
  {
    id: "heatmap-matrix",
    labelZh: "热力 / 矩阵图",
    labelEn: "Heatmaps & Matrices",
    aliases: [
      "热力图",
      "矩阵图",
      "日历热图",
      "方格图",
      "heatmap",
      "calendar grid",
      "matrix",
      "contribution graph",
      "treemap",
    ],
  },
  {
    id: "scatter-bubble",
    labelZh: "散点 / 气泡图",
    labelEn: "Scatter & Bubble",
    aliases: [
      "散点图",
      "气泡图",
      "点图",
      "分布图",
      "scatter plot",
      "bubble chart",
      "dot plot",
      "beeswarm",
    ],
  },
  {
    id: "radar-polar",
    labelZh: "雷达 / 极坐标",
    labelEn: "Radar & Polar",
    aliases: [
      "雷达图",
      "蛛网图",
      "极坐标图",
      "能力图",
      "radar chart",
      "spider chart",
      "polar chart",
      "nightingale",
    ],
  },
  {
    id: "data-table",
    labelZh: "数据明细表",
    labelEn: "Data Tables",
    aliases: [
      "数据表",
      "对比表",
      "排行榜",
      "明细表",
      "data table",
      "comparison table",
      "leaderboard",
      "ranking table",
    ],
  },
  {
    id: "geo-map",
    labelZh: "地理 / 地图可视化",
    labelEn: "Geo & Maps",
    aliases: [
      "地图",
      "地理图",
      "世界地图",
      "区域分布",
      "choropleth",
      "geo map",
      "world map",
      "map visualization",
    ],
  },
  {
    id: "multi-chart-infographic",
    labelZh: "组合信息图",
    labelEn: "Multi-Chart Infographics",
    aliases: [
      "信息图",
      "组合图表",
      "数据报告页",
      "多图看板",
      "infographic",
      "data story",
      "report page",
      "editorial infographic",
    ],
  },
  {
    id: "node-workflow",
    labelZh: "节点工作流图",
    labelEn: "Node Workflow",
    aliases: [
      "工作流",
      "节点图",
      "连线图",
      "编排图",
      "node graph",
      "workflow",
      "pipeline",
      "agent workflow",
    ],
  },
  {
    id: "isometric-arch",
    labelZh: "等距分层架构图",
    labelEn: "Isometric Architecture",
    aliases: ["等距架构", "立体分层", "2.5D架构", "isometric", "layered stack", "3d architecture"],
  },
  {
    id: "system-arch",
    labelZh: "系统架构拓扑",
    labelEn: "System Architecture",
    aliases: [
      "系统架构",
      "技术架构",
      "云架构",
      "模块拓扑",
      "system architecture",
      "cloud architecture",
      "block diagram",
    ],
  },
  {
    id: "linear-flow",
    labelZh: "线性步骤流程",
    labelEn: "Linear Flow",
    aliases: ["步骤图", "线性流程", "流程图", "linear flow", "step flow", "process diagram"],
  },
  {
    id: "cycle-loop",
    labelZh: "闭环 / 飞轮图",
    labelEn: "Cycle & Flywheel",
    aliases: ["飞轮", "闭环图", "循环图", "cycle", "flywheel", "loop diagram"],
  },
  {
    id: "tree-hierarchy",
    labelZh: "树状层级图",
    labelEn: "Tree & Hierarchy",
    aliases: [
      "树状图",
      "组织架构",
      "思维导图",
      "层级图",
      "tree diagram",
      "org chart",
      "hierarchy",
      "mind map",
    ],
  },
  {
    id: "timeline-roadmap",
    labelZh: "时间轴 / 路线图",
    labelEn: "Timeline & Roadmap",
    aliases: ["时间轴", "路线图", "甘特图", "里程碑", "timeline", "roadmap", "gantt", "milestone"],
  },
  {
    id: "matrix-quadrant",
    labelZh: "四象限 / 矩阵框架",
    labelEn: "Matrix & Quadrant",
    aliases: ["四象限", "象限图", "2x2矩阵", "quadrant", "2x2 matrix", "positioning map", "venn"],
  },
];

export const DATAVIZ_DATA_INTENT_SPECS: readonly TaxonomyOptionSpec<DatavizDataIntentId>[] = [
  {
    id: "trend",
    labelZh: "趋势变化",
    labelEn: "Trend Over Time",
    aliases: ["趋势", "走势", "时间变化", "增长", "trend", "time series", "growth"],
  },
  {
    id: "comparison",
    labelZh: "对比排名",
    labelEn: "Comparison & Ranking",
    aliases: ["对比", "比较", "排名", "竞品对比", "comparison", "ranking", "benchmark"],
  },
  {
    id: "composition",
    labelZh: "构成占比",
    labelEn: "Composition & Share",
    aliases: ["占比", "构成", "份额", "比例", "composition", "share", "part to whole"],
  },
  {
    id: "flow-conversion",
    labelZh: "流向转化",
    labelEn: "Flow & Conversion",
    aliases: ["流向", "转化", "漏斗", "资金流", "flow", "conversion", "funnel", "sankey"],
  },
  {
    id: "distribution",
    labelZh: "分布相关性",
    labelEn: "Distribution & Correlation",
    aliases: ["分布", "相关性", "聚类", "地理分布", "distribution", "correlation", "density"],
  },
  {
    id: "kpi-summary",
    labelZh: "核心指标汇总",
    labelEn: "KPI Summary",
    aliases: ["指标汇总", "核心数据", "概览", "kpi", "summary", "metrics", "overview"],
  },
  {
    id: "system-structure",
    labelZh: "系统结构关系",
    labelEn: "System Structure",
    aliases: ["系统结构", "层级关系", "架构", "structure", "architecture", "hierarchy"],
  },
  {
    id: "process-logic",
    labelZh: "流程与逻辑",
    labelEn: "Process & Logic",
    aliases: ["流程", "逻辑", "步骤", "闭环", "process", "logic", "workflow", "steps"],
  },
];

export const DATAVIZ_SURFACE_CRAFT_SPECS: readonly TaxonomyOptionSpec<DatavizSurfaceCraftId>[] = [
  {
    id: "hairline-grid",
    labelZh: "极细工程线框",
    labelEn: "Hairline Engineering Grid",
    aliases: ["细线", "网格", "极细边框", "工程风", "hairline", "wireframe", "grid", "technical"],
  },
  {
    id: "card-widget",
    labelZh: "现代 UI 数据卡片",
    labelEn: "Modern UI Card Widget",
    aliases: ["卡片", "组件", "Bento", "UI卡片", "card", "widget", "bento", "ui component"],
  },
  {
    id: "editorial-print",
    labelZh: "刊物研报印刷风",
    labelEn: "Editorial Print Report",
    aliases: ["刊物", "研报", "杂志", "印刷", "新闻图", "editorial", "print", "magazine", "report"],
  },
  {
    id: "isometric-3d",
    labelZh: "等距 2.5D / 立体材质",
    labelEn: "Isometric 3D",
    aliases: ["等距", "立体", "3D", "2.5D", "isometric", "3d", "glass block"],
  },
  {
    id: "flat-vector",
    labelZh: "极简扁平矢量",
    labelEn: "Flat Clean Vector",
    aliases: ["扁平", "矢量", "纯色", "几何", "flat", "vector", "minimal vector"],
  },
  {
    id: "glow-accent",
    labelZh: "暗黑微光高亮",
    labelEn: "Dark Glow Accent",
    aliases: ["微光", "暗黑发光", "渐变高亮", "霓虹线", "glow", "neon accent", "luminous"],
  },
];

export const DATAVIZ_CARRIER_FIT_SPECS: readonly TaxonomyOptionSpec<DatavizCarrierFitId>[] = [
  {
    id: "ppt-slide",
    labelZh: "PPT / 演示页",
    labelEn: "PPT & Pitch Deck",
    aliases: ["ppt", "演示", "幻灯片", "汇报", "slide", "deck", "presentation"],
  },
  {
    id: "ui-widget",
    labelZh: "产品 UI 组件",
    labelEn: "Product UI Widget",
    aliases: ["ui组件", "卡片组件", "软件界面", "ui widget", "component", "app widget"],
  },
  {
    id: "article-report",
    labelZh: "研报 / 公众号配图",
    labelEn: "Article & Research Report",
    aliases: ["研报", "报告", "文章", "白皮书", "article", "report", "whitepaper", "editorial"],
  },
  {
    id: "landing-diagram",
    labelZh: "官网特性 / 架构展示",
    labelEn: "Landing Page Diagram",
    aliases: ["官网", "落地页", "特性图", "landing", "hero diagram", "product showcase"],
  },
];

// ---------------------------------------------------------------------------
// 6. Structured Taxonomy Interfaces
// ---------------------------------------------------------------------------

export interface UnifiedAssetTaxonomyBase {
  readonly taxonomyVersion: typeof UNIFIED_ASSET_TAXONOMY_VERSION;
  readonly tone: UnifiedToneId;
  readonly colorHue: UnifiedColorHueId;
  readonly domain: readonly UnifiedDomainId[];
  readonly style: readonly UnifiedStyleId[];
  readonly density: UnifiedDensityId;
  /** Optional 1-9 aesthetic curation grade from `odb-inspiration-curation` (8-9 = featured, 7 = selected). */
  readonly aestheticScore?: number | undefined;
  readonly mood?: readonly string[] | undefined;
  readonly visualKeywords?: readonly string[] | undefined;
  readonly visualKeywordsEn?: readonly string[] | undefined;
  readonly visualSummary?: string | undefined;
  readonly visualSummaryEn?: string | undefined;
}

export interface WebAssetTaxonomy extends UnifiedAssetTaxonomyBase {
  readonly kind: "web" | "design-system";
  readonly surfaceScope: WebSurfaceScopeId;
  readonly pageType: WebPageTypeId;
  readonly heroMedium: WebHeroMediumId;
  readonly layout: WebLayoutId;
  readonly surfaceCraft: WebSurfaceCraftId;
  readonly fontStyle: WebFontStyleId;
  readonly uiPatterns?: readonly WebUiPatternId[] | undefined;
  readonly motionTier?: 0 | 1 | 2 | 3 | undefined;
  readonly appStyle?: AppStyleId | undefined;
  readonly viewType?: AppViewTypeId | undefined;
  readonly components?: readonly string[] | undefined;
}

export interface BrandAssetTaxonomy extends UnifiedAssetTaxonomyBase {
  readonly kind: "brand";
  readonly carrier: BrandCarrierId;
  readonly visualCraft: BrandVisualCraftId;
  readonly campaignRole: BrandCampaignRoleId;
  readonly brandTier: BrandTierId;
  readonly brandTexture: BrandTextureId;
}

export interface DatavizAssetTaxonomy extends UnifiedAssetTaxonomyBase {
  readonly kind: "dataviz";
  readonly vizCategory: DatavizVizCategoryId;
  readonly chartType: DatavizChartTypeId;
  readonly dataIntent: DatavizDataIntentId;
  readonly surfaceCraft: DatavizSurfaceCraftId;
  readonly carrierFit: DatavizCarrierFitId;
  readonly orientation?: PersonalOrientationId | undefined;
}

export interface GalleryAssetTaxonomy extends UnifiedAssetTaxonomyBase {
  readonly kind: "gallery";
  readonly subjectType: GallerySubjectTypeId;
  readonly renderMedium: GalleryRenderMediumId;
  readonly composition: GalleryCompositionId;
  readonly lighting: GalleryLightingId;
  readonly webFit: GalleryWebFitId;
}

export interface PersonalAssetTaxonomy
  extends Partial<Omit<UnifiedAssetTaxonomyBase, "taxonomyVersion">> {
  readonly taxonomyVersion: typeof UNIFIED_ASSET_TAXONOMY_VERSION;
  readonly kind: "personal";
  readonly assetRole: PersonalAssetRoleId;
  readonly slotFit: PersonalSlotFitId;
  readonly orientation?: PersonalOrientationId | undefined;
  readonly composition?: PersonalCompositionId | undefined;
  readonly cleanliness: PersonalCleanlinessId;
  readonly subjectEntity?: string | undefined;
}

export type AnyUnifiedAssetTaxonomy =
  | WebAssetTaxonomy
  | BrandAssetTaxonomy
  | DatavizAssetTaxonomy
  | GalleryAssetTaxonomy
  | PersonalAssetTaxonomy;

// ---------------------------------------------------------------------------
// 7. Canonical Normalizers, Validators & Search Term Expansion
// ---------------------------------------------------------------------------

function normalizeLookupText(value: string): string {
  return value.trim().toLowerCase().replace(/[_/]+/g, " ").replace(/\s+/g, " ");
}

export function matchTaxonomyOption<T extends string>(
  raw: unknown,
  specs: readonly TaxonomyOptionSpec<T>[],
): T | null {
  if (typeof raw !== "string") return null;
  const cleaned = normalizeLookupText(raw);
  if (!cleaned) return null;

  // 1. Exact ID / label match
  for (const spec of specs) {
    if (
      cleaned === spec.id.toLowerCase() ||
      cleaned === normalizeLookupText(spec.labelZh) ||
      cleaned === normalizeLookupText(spec.labelEn)
    ) {
      return spec.id;
    }
  }
  // 2. Exact alias match
  for (const spec of specs) {
    if (spec.aliases.some((alias) => normalizeLookupText(alias) === cleaned)) {
      return spec.id;
    }
  }
  // 3. Substring containment match (prefer longest alias first)
  let bestId: T | null = null;
  let bestLen = 0;
  for (const spec of specs) {
    const candidates = [spec.id, spec.labelZh, spec.labelEn, ...spec.aliases];
    for (const candidate of candidates) {
      const norm = normalizeLookupText(candidate);
      if (norm.length < 2) continue;
      if (cleaned.includes(norm) && norm.length > bestLen) {
        bestId = spec.id;
        bestLen = norm.length;
      }
    }
  }
  return bestId;
}

export function matchTaxonomyOptions<T extends string>(
  raw: unknown,
  specs: readonly TaxonomyOptionSpec<T>[],
  maxItems = 3,
): T[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,，、/|]+/) : [];
  const out: T[] = [];
  const seen = new Set<T>();
  for (const entry of list) {
    const matched = matchTaxonomyOption(entry, specs);
    if (matched && !seen.has(matched)) {
      seen.add(matched);
      out.push(matched);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

function cleanStringArray(raw: unknown, maxItems: number): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

function cleanOptionalText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

export function normalizeAestheticScore(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return undefined;
  const rounded = Math.round(n);
  if (rounded < 1 || rounded > 9) return undefined;
  return rounded;
}

/**
 * Quality ranking boost derived from `odb-inspiration-curation`'s 1-9 aesthetic grade:
 * 8-9 featured picks float to the top, 7 selected gets a mild lift, <=5 is penalized.
 */
export function computeAestheticScoreBoost(
  taxonomy: AnyUnifiedAssetTaxonomy | null | undefined,
): number {
  const score = normalizeAestheticScore(taxonomy?.aestheticScore);
  if (score === undefined) return 0;
  if (score >= 9) return 8;
  if (score >= 8) return 5;
  if (score >= 7) return 2;
  if (score <= 5) return -12;
  return 0;
}

export function computeOrientationFromDimensions(
  width?: number | null,
  height?: number | null,
): PersonalOrientationId | undefined {
  if (!width || !height || width <= 0 || height <= 0) return undefined;
  const ratio = width / height;
  if (ratio >= 1.18) return "landscape";
  if (ratio <= 0.85) return "portrait";
  return "square";
}

export function normalizeWebAssetTaxonomy(
  raw: Record<string, unknown>,
  fallbackKind: "web" | "design-system" = "web",
): WebAssetTaxonomy | null {
  const tone = matchTaxonomyOption(raw.tone, UNIFIED_TONE_SPECS);
  const colorHue = matchTaxonomyOption(raw.colorHue, UNIFIED_COLOR_HUE_SPECS) ?? "neutral";
  const domain = matchTaxonomyOptions(raw.domain, UNIFIED_DOMAIN_SPECS, 2);
  const style = matchTaxonomyOptions(raw.style, UNIFIED_STYLE_SPECS, 3);
  const density = matchTaxonomyOption(raw.density, UNIFIED_DENSITY_SPECS) ?? "comfortable";
  const surfaceScope =
    matchTaxonomyOption(raw.surfaceScope, WEB_SURFACE_SCOPE_SPECS) ?? "desktop-full";
  const pageType = matchTaxonomyOption(raw.pageType, WEB_PAGE_TYPE_SPECS) ?? "homepage";
  const heroMedium = matchTaxonomyOption(raw.heroMedium, WEB_HERO_MEDIUM_SPECS) ?? "typography-led";
  const layout = matchTaxonomyOption(raw.layout, WEB_LAYOUT_SPECS) ?? "centered";
  const surfaceCraft =
    matchTaxonomyOption(raw.surfaceCraft, WEB_SURFACE_CRAFT_SPECS) ?? "flat-open";
  const fontStyle = matchTaxonomyOption(raw.fontStyle, WEB_FONT_STYLE_SPECS) ?? "sans";
  const uiPatterns = matchTaxonomyOptions(raw.uiPatterns, WEB_UI_PATTERN_SPECS, 4);
  const appStyle = matchTaxonomyOption(raw.appStyle, APP_STYLE_SPECS) ?? undefined;
  const viewType = matchTaxonomyOption(raw.viewType, APP_VIEW_TYPE_SPECS) ?? undefined;
  const components = cleanStringArray(raw.components, 10);
  const mood = cleanStringArray(raw.mood, 4);
  const visualKeywords = cleanStringArray(raw.visualKeywords, 8);
  const visualKeywordsEn = cleanStringArray(raw.visualKeywordsEn, 8);
  const visualSummary = cleanOptionalText(raw.visualSummary, 240);
  const visualSummaryEn = cleanOptionalText(raw.visualSummaryEn, 280);
  const aestheticScore = normalizeAestheticScore(raw.aestheticScore);
  const rawMotion = typeof raw.motionTier === "number" ? raw.motionTier : Number(raw.motionTier);
  const motionTier =
    rawMotion === 0 || rawMotion === 1 || rawMotion === 2 || rawMotion === 3
      ? rawMotion
      : undefined;

  if (!tone || domain.length === 0 || style.length === 0) return null;

  return {
    taxonomyVersion: UNIFIED_ASSET_TAXONOMY_VERSION,
    kind: raw.kind === "design-system" ? "design-system" : fallbackKind,
    tone,
    colorHue,
    domain,
    style,
    density,
    ...(aestheticScore !== undefined ? { aestheticScore } : {}),
    surfaceScope,
    pageType,
    heroMedium,
    layout,
    surfaceCraft,
    fontStyle,
    ...(uiPatterns.length > 0 ? { uiPatterns } : {}),
    ...(motionTier !== undefined ? { motionTier } : {}),
    ...(appStyle ? { appStyle } : {}),
    ...(viewType ? { viewType } : {}),
    ...(components ? { components } : {}),
    ...(mood ? { mood } : {}),
    ...(visualKeywords ? { visualKeywords } : {}),
    ...(visualKeywordsEn ? { visualKeywordsEn } : {}),
    ...(visualSummary ? { visualSummary } : {}),
    ...(visualSummaryEn ? { visualSummaryEn } : {}),
  };
}

export function normalizeBrandAssetTaxonomy(
  raw: Record<string, unknown>,
): BrandAssetTaxonomy | null {
  const tone = matchTaxonomyOption(raw.tone, UNIFIED_TONE_SPECS);
  const colorHue = matchTaxonomyOption(raw.colorHue, UNIFIED_COLOR_HUE_SPECS) ?? "neutral";
  const domain = matchTaxonomyOptions(raw.domain, UNIFIED_DOMAIN_SPECS, 2);
  const style = matchTaxonomyOptions(raw.style, UNIFIED_STYLE_SPECS, 3);
  const density = matchTaxonomyOption(raw.density, UNIFIED_DENSITY_SPECS) ?? "comfortable";
  const carrier = matchTaxonomyOption(raw.carrier, BRAND_CARRIER_SPECS);
  const visualCraft = matchTaxonomyOption(raw.visualCraft, BRAND_VISUAL_CRAFT_SPECS);
  const campaignRole =
    matchTaxonomyOption(raw.campaignRole, BRAND_CAMPAIGN_ROLE_SPECS) ?? "evergreen-brand";
  const brandTier = matchTaxonomyOption(raw.brandTier, BRAND_TIER_SPECS) ?? "tech-pioneer";
  const brandTexture = matchTaxonomyOption(raw.brandTexture, BRAND_TEXTURE_SPECS) ?? "flat-minimal";
  const mood = cleanStringArray(raw.mood, 4);
  const visualKeywords = cleanStringArray(raw.visualKeywords, 8);
  const visualKeywordsEn = cleanStringArray(raw.visualKeywordsEn, 8);
  const visualSummary = cleanOptionalText(raw.visualSummary, 240);
  const visualSummaryEn = cleanOptionalText(raw.visualSummaryEn, 280);
  const aestheticScore = normalizeAestheticScore(raw.aestheticScore);

  if (!tone || domain.length === 0 || style.length === 0 || !carrier || !visualCraft) return null;

  return {
    taxonomyVersion: UNIFIED_ASSET_TAXONOMY_VERSION,
    kind: "brand",
    tone,
    colorHue,
    domain,
    style,
    density,
    ...(aestheticScore !== undefined ? { aestheticScore } : {}),
    carrier,
    visualCraft,
    campaignRole,
    brandTier,
    brandTexture,
    ...(mood ? { mood } : {}),
    ...(visualKeywords ? { visualKeywords } : {}),
    ...(visualKeywordsEn ? { visualKeywordsEn } : {}),
    ...(visualSummary ? { visualSummary } : {}),
    ...(visualSummaryEn ? { visualSummaryEn } : {}),
  };
}

export function normalizeDatavizAssetTaxonomy(
  raw: Record<string, unknown>,
  dimensions?: { readonly width?: number | null; readonly height?: number | null },
): DatavizAssetTaxonomy | null {
  const tone = matchTaxonomyOption(raw.tone, UNIFIED_TONE_SPECS);
  const colorHue = matchTaxonomyOption(raw.colorHue, UNIFIED_COLOR_HUE_SPECS) ?? "neutral";
  const domain = matchTaxonomyOptions(raw.domain, UNIFIED_DOMAIN_SPECS, 2);
  const style = matchTaxonomyOptions(raw.style, UNIFIED_STYLE_SPECS, 3);
  const density = matchTaxonomyOption(raw.density, UNIFIED_DENSITY_SPECS) ?? "comfortable";
  const vizCategory = matchTaxonomyOption(raw.vizCategory, DATAVIZ_VIZ_CATEGORY_SPECS);
  const chartType = matchTaxonomyOption(raw.chartType, DATAVIZ_CHART_TYPE_SPECS);
  const dataIntent =
    matchTaxonomyOption(raw.dataIntent, DATAVIZ_DATA_INTENT_SPECS) ??
    (vizCategory === "diagram" ? "process-logic" : "kpi-summary");
  const surfaceCraft =
    matchTaxonomyOption(raw.surfaceCraft, DATAVIZ_SURFACE_CRAFT_SPECS) ?? "card-widget";
  const carrierFit = matchTaxonomyOption(raw.carrierFit, DATAVIZ_CARRIER_FIT_SPECS) ?? "ui-widget";
  const orientation =
    computeOrientationFromDimensions(dimensions?.width, dimensions?.height) ??
    matchTaxonomyOption(raw.orientation, PERSONAL_ORIENTATION_SPECS) ??
    undefined;
  const mood = cleanStringArray(raw.mood, 4);
  const visualKeywords = cleanStringArray(raw.visualKeywords, 8);
  const visualKeywordsEn = cleanStringArray(raw.visualKeywordsEn, 8);
  const visualSummary = cleanOptionalText(raw.visualSummary, 240);
  const visualSummaryEn = cleanOptionalText(raw.visualSummaryEn, 280);
  const aestheticScore = normalizeAestheticScore(raw.aestheticScore);

  if (!tone || domain.length === 0 || style.length === 0 || !vizCategory || !chartType) {
    return null;
  }

  return {
    taxonomyVersion: UNIFIED_ASSET_TAXONOMY_VERSION,
    kind: "dataviz",
    tone,
    colorHue,
    domain,
    style,
    density,
    ...(aestheticScore !== undefined ? { aestheticScore } : {}),
    vizCategory,
    chartType,
    dataIntent,
    surfaceCraft,
    carrierFit,
    ...(orientation ? { orientation } : {}),
    ...(mood ? { mood } : {}),
    ...(visualKeywords ? { visualKeywords } : {}),
    ...(visualKeywordsEn ? { visualKeywordsEn } : {}),
    ...(visualSummary ? { visualSummary } : {}),
    ...(visualSummaryEn ? { visualSummaryEn } : {}),
  };
}

export function normalizePersonalAssetTaxonomy(
  raw: Record<string, unknown>,
  dimensions?: { readonly width?: number | null; readonly height?: number | null },
): PersonalAssetTaxonomy | null {
  const assetRole = matchTaxonomyOption(raw.assetRole, PERSONAL_ASSET_ROLE_SPECS);
  const slotFit = matchTaxonomyOption(raw.slotFit, PERSONAL_SLOT_FIT_SPECS);
  const cleanliness = matchTaxonomyOption(raw.cleanliness, PERSONAL_CLEANLINESS_SPECS);
  if (!assetRole && !slotFit && !cleanliness) return null;

  const tone = matchTaxonomyOption(raw.tone, UNIFIED_TONE_SPECS) ?? undefined;
  const colorHue = matchTaxonomyOption(raw.colorHue, UNIFIED_COLOR_HUE_SPECS) ?? undefined;
  const domain = matchTaxonomyOptions(raw.domain, UNIFIED_DOMAIN_SPECS, 2);
  const style = matchTaxonomyOptions(raw.style, UNIFIED_STYLE_SPECS, 3);
  const density = matchTaxonomyOption(raw.density, UNIFIED_DENSITY_SPECS) ?? undefined;
  const orientation =
    computeOrientationFromDimensions(dimensions?.width, dimensions?.height) ??
    matchTaxonomyOption(raw.orientation, PERSONAL_ORIENTATION_SPECS) ??
    undefined;
  const composition = matchTaxonomyOption(raw.composition, PERSONAL_COMPOSITION_SPECS) ?? undefined;
  const subjectEntity = cleanOptionalText(raw.subjectEntity, 80);
  const mood = cleanStringArray(raw.mood, 4);
  const visualKeywords = cleanStringArray(raw.visualKeywords, 8);
  const visualKeywordsEn = cleanStringArray(raw.visualKeywordsEn, 8);
  const visualSummary = cleanOptionalText(raw.visualSummary, 240);

  const resolvedRole: PersonalAssetRoleId = assetRole ?? "scene-atmosphere";
  const resolvedSlot: PersonalSlotFitId =
    slotFit ??
    (resolvedRole === "style-reference-only" || resolvedRole === "brand-document"
      ? "not-for-embed"
      : resolvedRole === "brand-logo"
        ? "nav-logo"
        : "feature-card");
  const resolvedCleanliness: PersonalCleanlinessId = cleanliness ?? "clean-no-text";

  return {
    taxonomyVersion: UNIFIED_ASSET_TAXONOMY_VERSION,
    kind: "personal",
    assetRole: resolvedRole,
    slotFit: resolvedSlot,
    cleanliness: resolvedCleanliness,
    ...(orientation ? { orientation } : {}),
    ...(composition ? { composition } : {}),
    ...(subjectEntity ? { subjectEntity } : {}),
    ...(tone ? { tone } : {}),
    ...(colorHue ? { colorHue } : {}),
    ...(domain.length > 0 ? { domain } : {}),
    ...(style.length > 0 ? { style } : {}),
    ...(density ? { density } : {}),
    ...(mood ? { mood } : {}),
    ...(visualKeywords ? { visualKeywords } : {}),
    ...(visualKeywordsEn ? { visualKeywordsEn } : {}),
    ...(visualSummary ? { visualSummary } : {}),
  };
}

export interface TaxonomyValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

function hasValidId<T extends string>(
  value: unknown,
  specs: readonly TaxonomyOptionSpec<T>[],
): boolean {
  return typeof value === "string" && specs.some((s) => s.id === value);
}

export function validateWebAssetTaxonomy(taxonomy: unknown): TaxonomyValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!taxonomy || typeof taxonomy !== "object") {
    return { ok: false, errors: ["missing taxonomy object"], warnings };
  }
  const t = taxonomy as Record<string, unknown>;
  if (t.taxonomyVersion !== UNIFIED_ASSET_TAXONOMY_VERSION) {
    errors.push(`taxonomyVersion must be ${UNIFIED_ASSET_TAXONOMY_VERSION}`);
  }
  if (!hasValidId(t.tone, UNIFIED_TONE_SPECS)) errors.push("invalid tone");
  if (!hasValidId(t.colorHue, UNIFIED_COLOR_HUE_SPECS)) errors.push("invalid colorHue");
  if (
    !Array.isArray(t.domain) ||
    t.domain.length === 0 ||
    !t.domain.every((d) => hasValidId(d, UNIFIED_DOMAIN_SPECS))
  ) {
    errors.push("invalid domain[]");
  }
  if (
    !Array.isArray(t.style) ||
    t.style.length === 0 ||
    !t.style.every((s) => hasValidId(s, UNIFIED_STYLE_SPECS))
  ) {
    errors.push("invalid style[]");
  }
  if (!hasValidId(t.density, UNIFIED_DENSITY_SPECS)) errors.push("invalid density");
  if (!hasValidId(t.surfaceScope, WEB_SURFACE_SCOPE_SPECS)) errors.push("invalid surfaceScope");
  if (!hasValidId(t.pageType, WEB_PAGE_TYPE_SPECS)) errors.push("invalid pageType");
  if (!hasValidId(t.heroMedium, WEB_HERO_MEDIUM_SPECS)) errors.push("invalid heroMedium");
  if (!hasValidId(t.layout, WEB_LAYOUT_SPECS)) errors.push("invalid layout");
  if (!hasValidId(t.surfaceCraft, WEB_SURFACE_CRAFT_SPECS)) errors.push("invalid surfaceCraft");
  if (!hasValidId(t.fontStyle, WEB_FONT_STYLE_SPECS)) errors.push("invalid fontStyle");
  if (t.aestheticScore !== undefined && normalizeAestheticScore(t.aestheticScore) === undefined) {
    errors.push("invalid aestheticScore (expected integer 1..9)");
  }
  if (t.appStyle !== undefined && !hasValidId(t.appStyle, APP_STYLE_SPECS)) {
    errors.push("invalid appStyle");
  }
  if (t.viewType !== undefined && !hasValidId(t.viewType, APP_VIEW_TYPE_SPECS)) {
    errors.push("invalid viewType");
  }
  if (
    t.components !== undefined &&
    (!Array.isArray(t.components) ||
      !t.components.every((c) => typeof c === "string" && c.trim().length > 0))
  ) {
    errors.push("invalid components[]");
  }
  if (typeof t.visualSummary !== "string" || t.visualSummary.trim().length < 8) {
    warnings.push("visualSummary is empty or too short");
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function validateBrandAssetTaxonomy(taxonomy: unknown): TaxonomyValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!taxonomy || typeof taxonomy !== "object") {
    return { ok: false, errors: ["missing taxonomy object"], warnings };
  }
  const t = taxonomy as Record<string, unknown>;
  if (t.taxonomyVersion !== UNIFIED_ASSET_TAXONOMY_VERSION) {
    errors.push(`taxonomyVersion must be ${UNIFIED_ASSET_TAXONOMY_VERSION}`);
  }
  if (!hasValidId(t.tone, UNIFIED_TONE_SPECS)) errors.push("invalid tone");
  if (!hasValidId(t.colorHue, UNIFIED_COLOR_HUE_SPECS)) errors.push("invalid colorHue");
  if (
    !Array.isArray(t.domain) ||
    t.domain.length === 0 ||
    !t.domain.every((d) => hasValidId(d, UNIFIED_DOMAIN_SPECS))
  ) {
    errors.push("invalid domain[]");
  }
  if (
    !Array.isArray(t.style) ||
    t.style.length === 0 ||
    !t.style.every((s) => hasValidId(s, UNIFIED_STYLE_SPECS))
  ) {
    errors.push("invalid style[]");
  }
  if (!hasValidId(t.density, UNIFIED_DENSITY_SPECS)) errors.push("invalid density");
  if (!hasValidId(t.carrier, BRAND_CARRIER_SPECS)) errors.push("invalid carrier");
  if (!hasValidId(t.visualCraft, BRAND_VISUAL_CRAFT_SPECS)) errors.push("invalid visualCraft");
  if (!hasValidId(t.campaignRole, BRAND_CAMPAIGN_ROLE_SPECS)) errors.push("invalid campaignRole");
  if (!hasValidId(t.brandTier, BRAND_TIER_SPECS)) errors.push("invalid brandTier");
  if (!hasValidId(t.brandTexture, BRAND_TEXTURE_SPECS)) errors.push("invalid brandTexture");
  if (t.aestheticScore !== undefined && normalizeAestheticScore(t.aestheticScore) === undefined) {
    errors.push("invalid aestheticScore (expected integer 1..9)");
  }
  if (t.appStyle !== undefined && !hasValidId(t.appStyle, APP_STYLE_SPECS)) {
    errors.push("invalid appStyle");
  }
  if (t.viewType !== undefined && !hasValidId(t.viewType, APP_VIEW_TYPE_SPECS)) {
    errors.push("invalid viewType");
  }
  if (
    t.components !== undefined &&
    (!Array.isArray(t.components) ||
      !t.components.every((c) => typeof c === "string" && c.trim().length > 0))
  ) {
    errors.push("invalid components[]");
  }
  if (typeof t.visualSummary !== "string" || t.visualSummary.trim().length < 8) {
    warnings.push("visualSummary is empty or too short");
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function validateDatavizAssetTaxonomy(taxonomy: unknown): TaxonomyValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!taxonomy || typeof taxonomy !== "object") {
    return { ok: false, errors: ["missing taxonomy object"], warnings };
  }
  const t = taxonomy as Record<string, unknown>;
  if (t.taxonomyVersion !== UNIFIED_ASSET_TAXONOMY_VERSION) {
    errors.push(`taxonomyVersion must be ${UNIFIED_ASSET_TAXONOMY_VERSION}`);
  }
  if (!hasValidId(t.tone, UNIFIED_TONE_SPECS)) errors.push("invalid tone");
  if (!hasValidId(t.colorHue, UNIFIED_COLOR_HUE_SPECS)) errors.push("invalid colorHue");
  if (
    !Array.isArray(t.domain) ||
    t.domain.length === 0 ||
    !t.domain.every((d) => hasValidId(d, UNIFIED_DOMAIN_SPECS))
  ) {
    errors.push("invalid domain[]");
  }
  if (
    !Array.isArray(t.style) ||
    t.style.length === 0 ||
    !t.style.every((s) => hasValidId(s, UNIFIED_STYLE_SPECS))
  ) {
    errors.push("invalid style[]");
  }
  if (!hasValidId(t.density, UNIFIED_DENSITY_SPECS)) errors.push("invalid density");
  if (!hasValidId(t.vizCategory, DATAVIZ_VIZ_CATEGORY_SPECS)) errors.push("invalid vizCategory");
  if (!hasValidId(t.chartType, DATAVIZ_CHART_TYPE_SPECS)) errors.push("invalid chartType");
  if (!hasValidId(t.dataIntent, DATAVIZ_DATA_INTENT_SPECS)) errors.push("invalid dataIntent");
  if (!hasValidId(t.surfaceCraft, DATAVIZ_SURFACE_CRAFT_SPECS)) errors.push("invalid surfaceCraft");
  if (!hasValidId(t.carrierFit, DATAVIZ_CARRIER_FIT_SPECS)) errors.push("invalid carrierFit");
  if (t.orientation !== undefined && !hasValidId(t.orientation, PERSONAL_ORIENTATION_SPECS)) {
    errors.push("invalid orientation");
  }
  if (t.aestheticScore !== undefined && normalizeAestheticScore(t.aestheticScore) === undefined) {
    errors.push("invalid aestheticScore (expected integer 1..9)");
  }
  if (t.appStyle !== undefined && !hasValidId(t.appStyle, APP_STYLE_SPECS)) {
    errors.push("invalid appStyle");
  }
  if (t.viewType !== undefined && !hasValidId(t.viewType, APP_VIEW_TYPE_SPECS)) {
    errors.push("invalid viewType");
  }
  if (
    t.components !== undefined &&
    (!Array.isArray(t.components) ||
      !t.components.every((c) => typeof c === "string" && c.trim().length > 0))
  ) {
    errors.push("invalid components[]");
  }
  if (typeof t.visualSummary !== "string" || t.visualSummary.trim().length < 8) {
    warnings.push("visualSummary is empty or too short");
  }
  return { ok: errors.length === 0, errors, warnings };
}

// ---------------------------------------------------------------------------
// 8. Zero-LLM Deterministic Projection for Existing 885 Design Systems
// ---------------------------------------------------------------------------

/**
 * Projects any existing `DesignSystemAssetSummary` into the unified `WebAssetTaxonomy`
 * deterministically (zero LLM cost), aligning all 885 Design Systems 1:1 with Web Inspiration.
 */
export function projectDesignSystemToWebTaxonomy(item: DesignSystemAssetSummary): WebAssetTaxonomy {
  const tone: UnifiedToneId = isItemDarkTone(item) ? "dark" : "light";
  const colorHue: UnifiedColorHueId = classifyDesignSystemHue(item);
  const density: UnifiedDensityId = item.density || "comfortable";

  const domainHay = [
    ...(item.facets?.domain ?? []),
    ...(item.facets?.pageType ?? []),
    ...item.tags,
    item.description,
  ].join(" ");
  const domain = matchTaxonomyOptions(domainHay, UNIFIED_DOMAIN_SPECS, 2);
  const resolvedDomain: UnifiedDomainId[] = domain.length > 0 ? domain : ["saas"];

  const styleHay = [...(item.facets?.style ?? []), item.materialArchetype, ...item.tags].join(" ");
  const style = matchTaxonomyOptions(styleHay, UNIFIED_STYLE_SPECS, 3);
  const resolvedStyle: UnifiedStyleId[] = style.length > 0 ? style : ["minimal"];

  const layoutHay = [
    ...(item.facets?.layout ?? []),
    ...(item.facets?.pageType ?? []),
    ...item.tags,
  ].join(" ");
  const layout: WebLayoutId = matchTaxonomyOption(layoutHay, WEB_LAYOUT_SPECS) ?? "centered";

  const pageHay = [...(item.facets?.pageType ?? []), ...item.tags, item.description].join(" ");
  const pageType: WebPageTypeId = matchTaxonomyOption(pageHay, WEB_PAGE_TYPE_SPECS) ?? "homepage";

  const craftHay = `${item.materialArchetype} ${item.tags.join(" ")} ${item.description}`;
  const surfaceCraft: WebSurfaceCraftId =
    matchTaxonomyOption(craftHay, WEB_SURFACE_CRAFT_SPECS) ??
    (resolvedStyle.includes("glass-3d")
      ? "frosted-glass"
      : resolvedStyle.includes("dark-glow")
        ? "glow-gradient"
        : resolvedStyle.includes("organic")
          ? "paper-grain"
          : resolvedStyle.includes("precision")
            ? "hairline-grid"
            : "flat-open");

  const heroMedium: WebHeroMediumId =
    matchTaxonomyOption(`${item.description} ${item.tags.join(" ")}`, WEB_HERO_MEDIUM_SPECS) ??
    (resolvedStyle.includes("glass-3d")
      ? "3d-abstract"
      : resolvedStyle.includes("editorial")
        ? "typography-led"
        : resolvedDomain.includes("saas") || resolvedDomain.includes("dev-tech")
          ? "product-ui"
          : "typography-led");

  const rawFont = (item.displayFont || "").toLowerCase();
  const fontStyle: WebFontStyleId = /mono|code|courier|consolas/.test(rawFont)
    ? "mono"
    : classifyDesignSystemFont(item.displayFont);

  const uiPatterns = matchTaxonomyOptions(
    [...item.tags, item.description, ...(item.facets?.layout ?? [])].join(" "),
    WEB_UI_PATTERN_SPECS,
    4,
  );

  const surfaceScope: WebSurfaceScopeId = /mobile|ios|android|移动端|手机/.test(
    `${item.tags.join(" ")} ${pageHay}`.toLowerCase(),
  )
    ? "mobile-ui"
    : "desktop-full";

  return {
    taxonomyVersion: UNIFIED_ASSET_TAXONOMY_VERSION,
    kind: "design-system",
    tone,
    colorHue,
    domain: resolvedDomain,
    style: resolvedStyle,
    density,
    surfaceScope,
    pageType,
    heroMedium,
    layout,
    surfaceCraft,
    fontStyle,
    ...(uiPatterns.length > 0 ? { uiPatterns } : {}),
    ...(item.motionTier !== undefined ? { motionTier: item.motionTier } : {}),
    ...(item.facets?.mood?.length ? { mood: [...item.facets.mood] } : {}),
    ...(item.tags.length > 0 ? { visualKeywords: [...item.tags.slice(0, 8)] } : {}),
    ...(item.tagsEn?.length ? { visualKeywordsEn: [...item.tagsEn.slice(0, 8)] } : {}),
    ...(item.description ? { visualSummary: item.description.slice(0, 240) } : {}),
    ...(item.descriptionEn ? { visualSummaryEn: item.descriptionEn.slice(0, 280) } : {}),
  };
}

// ---------------------------------------------------------------------------
// 9. Bilingual Search Term Expansion & Multi-Axis Scoring Helpers
// ---------------------------------------------------------------------------

function lookupBilingualTokens<T extends string>(
  id: T | undefined,
  specs: readonly TaxonomyOptionSpec<T>[],
): string[] {
  if (!id) return [];
  const spec = specs.find((s) => s.id === id);
  if (!spec) return [id];
  return [spec.id, spec.labelZh, spec.labelEn, ...spec.aliases];
}

function lookupBilingualTokensList<T extends string>(
  ids: readonly T[] | undefined,
  specs: readonly TaxonomyOptionSpec<T>[],
): string[] {
  if (!ids || ids.length === 0) return [];
  const out: string[] = [];
  for (const id of ids) {
    out.push(...lookupBilingualTokens(id, specs));
  }
  return out;
}

/**
 * Expands any unified taxonomy object into compact bilingual search terms
 * (`id` + `labelZh` + `labelEn` + mood + fine visual keywords) for retrieval scoring.
 */
export function taxonomyToSearchTerms(
  taxonomy: AnyUnifiedAssetTaxonomy | null | undefined,
): string[] {
  if (!taxonomy) return [];
  const terms: string[] = [
    ...lookupBilingualTokens(taxonomy.tone, UNIFIED_TONE_SPECS),
    ...lookupBilingualTokens(taxonomy.colorHue, UNIFIED_COLOR_HUE_SPECS),
    ...lookupBilingualTokensList(taxonomy.domain, UNIFIED_DOMAIN_SPECS),
    ...lookupBilingualTokensList(taxonomy.style, UNIFIED_STYLE_SPECS),
    ...lookupBilingualTokens(taxonomy.density, UNIFIED_DENSITY_SPECS),
    ...(taxonomy.mood ?? []),
    ...(taxonomy.visualKeywords ?? []),
    ...(taxonomy.visualKeywordsEn ?? []),
  ];

  if (taxonomy.kind === "web" || taxonomy.kind === "design-system") {
    terms.push(
      ...lookupBilingualTokens(taxonomy.surfaceScope, WEB_SURFACE_SCOPE_SPECS),
      ...lookupBilingualTokens(taxonomy.pageType, WEB_PAGE_TYPE_SPECS),
      ...lookupBilingualTokens(taxonomy.heroMedium, WEB_HERO_MEDIUM_SPECS),
      ...lookupBilingualTokens(taxonomy.layout, WEB_LAYOUT_SPECS),
      ...lookupBilingualTokens(taxonomy.surfaceCraft, WEB_SURFACE_CRAFT_SPECS),
      ...lookupBilingualTokens(taxonomy.fontStyle, WEB_FONT_STYLE_SPECS),
      ...lookupBilingualTokensList(taxonomy.uiPatterns, WEB_UI_PATTERN_SPECS),
      ...lookupBilingualTokens(taxonomy.appStyle, APP_STYLE_SPECS),
      ...lookupBilingualTokens(taxonomy.viewType, APP_VIEW_TYPE_SPECS),
    );
    for (const comp of taxonomy.components ?? []) {
      terms.push(comp);
      const matchedComp = matchTaxonomyOption(comp, APP_COMPONENT_SPECS);
      if (matchedComp) {
        terms.push(...lookupBilingualTokens(matchedComp, APP_COMPONENT_SPECS));
      }
    }
  } else if (taxonomy.kind === "brand") {
    terms.push(
      ...lookupBilingualTokens(taxonomy.carrier, BRAND_CARRIER_SPECS),
      ...lookupBilingualTokens(taxonomy.visualCraft, BRAND_VISUAL_CRAFT_SPECS),
      ...lookupBilingualTokens(taxonomy.campaignRole, BRAND_CAMPAIGN_ROLE_SPECS),
      ...lookupBilingualTokens(taxonomy.brandTier, BRAND_TIER_SPECS),
      ...lookupBilingualTokens(taxonomy.brandTexture, BRAND_TEXTURE_SPECS),
    );
  } else if (taxonomy.kind === "dataviz") {
    terms.push(
      ...lookupBilingualTokens(taxonomy.vizCategory, DATAVIZ_VIZ_CATEGORY_SPECS),
      ...lookupBilingualTokens(taxonomy.chartType, DATAVIZ_CHART_TYPE_SPECS),
      ...lookupBilingualTokens(taxonomy.dataIntent, DATAVIZ_DATA_INTENT_SPECS),
      ...lookupBilingualTokens(taxonomy.surfaceCraft, DATAVIZ_SURFACE_CRAFT_SPECS),
      ...lookupBilingualTokens(taxonomy.carrierFit, DATAVIZ_CARRIER_FIT_SPECS),
      ...lookupBilingualTokens(taxonomy.orientation, PERSONAL_ORIENTATION_SPECS),
    );
  } else if (taxonomy.kind === "gallery") {
    terms.push(
      ...lookupBilingualTokens(taxonomy.subjectType, GALLERY_SUBJECT_TYPE_SPECS),
      ...lookupBilingualTokens(taxonomy.renderMedium, GALLERY_RENDER_MEDIUM_SPECS),
      ...lookupBilingualTokens(taxonomy.composition, GALLERY_COMPOSITION_SPECS),
      ...lookupBilingualTokens(taxonomy.lighting, GALLERY_LIGHTING_SPECS),
      ...lookupBilingualTokens(taxonomy.webFit, GALLERY_WEB_FIT_SPECS),
    );
  } else if (taxonomy.kind === "personal") {
    terms.push(
      ...lookupBilingualTokens(taxonomy.assetRole, PERSONAL_ASSET_ROLE_SPECS),
      ...lookupBilingualTokens(taxonomy.slotFit, PERSONAL_SLOT_FIT_SPECS),
      ...lookupBilingualTokens(taxonomy.orientation, PERSONAL_ORIENTATION_SPECS),
      ...lookupBilingualTokens(taxonomy.composition, PERSONAL_COMPOSITION_SPECS),
      ...lookupBilingualTokens(taxonomy.cleanliness, PERSONAL_CLEANLINESS_SPECS),
      ...(taxonomy.subjectEntity ? [taxonomy.subjectEntity] : []),
    );
  }

  return [...new Set(terms.map((t) => t.trim()).filter(Boolean))];
}

/**
 * Counts how many distinct structured taxonomy axes match a free-text query.
 * Used for stepped multi-axis re-ranking ("soft-ranked specificity" without over-filtering to 0).
 */
const taxonomyAxisTermBucketsCache = new WeakMap<
  AnyUnifiedAssetTaxonomy,
  readonly (readonly string[])[]
>();

const specNormalizedTermsCache = new WeakMap<
  readonly TaxonomyOptionSpec<string>[],
  ReadonlyMap<string, readonly string[]>
>();

function getSpecNormalizedTermsMap<T extends string>(
  specs: readonly TaxonomyOptionSpec<T>[],
): ReadonlyMap<string, readonly string[]> {
  const cached = specNormalizedTermsCache.get(specs);
  if (cached) return cached;
  const map = new Map<string, readonly string[]>();
  for (const spec of specs) {
    const terms: string[] = [];
    for (const c of [spec.id, spec.labelZh, spec.labelEn, ...spec.aliases]) {
      const norm = normalizeLookupText(c);
      if (norm.length >= 2) terms.push(norm);
    }
    map.set(spec.id, terms);
  }
  specNormalizedTermsCache.set(specs, map);
  return map;
}

function getTaxonomyAxisTermBuckets(
  taxonomy: AnyUnifiedAssetTaxonomy,
): readonly (readonly string[])[] {
  const cached = taxonomyAxisTermBucketsCache.get(taxonomy);
  if (cached) return cached;

  const buckets: (readonly string[])[] = [];
  const pushSingle = <T extends string>(
    val: T | undefined,
    specs: readonly TaxonomyOptionSpec<T>[],
  ) => {
    if (!val) return;
    const terms = getSpecNormalizedTermsMap(specs).get(val);
    if (terms && terms.length > 0) buckets.push(terms);
  };
  const pushMulti = <T extends string>(
    vals: readonly T[] | undefined,
    specs: readonly TaxonomyOptionSpec<T>[],
  ) => {
    if (!vals || vals.length === 0) return;
    const map = getSpecNormalizedTermsMap(specs);
    const merged: string[] = [];
    for (const val of vals) {
      const terms = map.get(val);
      if (terms) merged.push(...terms);
    }
    if (merged.length > 0) buckets.push(merged);
  };

  pushSingle(taxonomy.tone, UNIFIED_TONE_SPECS);
  pushSingle(taxonomy.colorHue, UNIFIED_COLOR_HUE_SPECS);
  pushMulti(taxonomy.domain, UNIFIED_DOMAIN_SPECS);
  pushMulti(taxonomy.style, UNIFIED_STYLE_SPECS);
  pushSingle(taxonomy.density, UNIFIED_DENSITY_SPECS);

  if (taxonomy.kind === "web" || taxonomy.kind === "design-system") {
    pushSingle(taxonomy.surfaceScope, WEB_SURFACE_SCOPE_SPECS);
    pushSingle(taxonomy.pageType, WEB_PAGE_TYPE_SPECS);
    pushSingle(taxonomy.heroMedium, WEB_HERO_MEDIUM_SPECS);
    pushSingle(taxonomy.layout, WEB_LAYOUT_SPECS);
    pushSingle(taxonomy.surfaceCraft, WEB_SURFACE_CRAFT_SPECS);
    pushSingle(taxonomy.fontStyle, WEB_FONT_STYLE_SPECS);
    pushMulti(taxonomy.uiPatterns, WEB_UI_PATTERN_SPECS);
    pushSingle(taxonomy.appStyle, APP_STYLE_SPECS);
    pushSingle(taxonomy.viewType, APP_VIEW_TYPE_SPECS);
    if (taxonomy.components && taxonomy.components.length > 0) {
      const compMap = getSpecNormalizedTermsMap(APP_COMPONENT_SPECS);
      const compTerms: string[] = [];
      for (const comp of taxonomy.components) {
        const compNorm = normalizeLookupText(comp);
        if (compNorm.length >= 2) compTerms.push(compNorm);
        const specId = matchTaxonomyOption(comp, APP_COMPONENT_SPECS);
        if (specId) {
          const terms = compMap.get(specId);
          if (terms) compTerms.push(...terms);
        }
      }
      if (compTerms.length > 0) buckets.push(compTerms);
    }
  } else if (taxonomy.kind === "brand") {
    pushSingle(taxonomy.carrier, BRAND_CARRIER_SPECS);
    pushSingle(taxonomy.visualCraft, BRAND_VISUAL_CRAFT_SPECS);
    pushSingle(taxonomy.campaignRole, BRAND_CAMPAIGN_ROLE_SPECS);
    pushSingle(taxonomy.brandTier, BRAND_TIER_SPECS);
    pushSingle(taxonomy.brandTexture, BRAND_TEXTURE_SPECS);
  } else if (taxonomy.kind === "dataviz") {
    pushSingle(taxonomy.vizCategory, DATAVIZ_VIZ_CATEGORY_SPECS);
    pushSingle(taxonomy.chartType, DATAVIZ_CHART_TYPE_SPECS);
    pushSingle(taxonomy.dataIntent, DATAVIZ_DATA_INTENT_SPECS);
    pushSingle(taxonomy.surfaceCraft, DATAVIZ_SURFACE_CRAFT_SPECS);
    pushSingle(taxonomy.carrierFit, DATAVIZ_CARRIER_FIT_SPECS);
    pushSingle(taxonomy.orientation, PERSONAL_ORIENTATION_SPECS);
  } else if (taxonomy.kind === "gallery") {
    pushSingle(taxonomy.subjectType, GALLERY_SUBJECT_TYPE_SPECS);
    pushSingle(taxonomy.renderMedium, GALLERY_RENDER_MEDIUM_SPECS);
    pushSingle(taxonomy.composition, GALLERY_COMPOSITION_SPECS);
    pushSingle(taxonomy.lighting, GALLERY_LIGHTING_SPECS);
    pushSingle(taxonomy.webFit, GALLERY_WEB_FIT_SPECS);
  } else if (taxonomy.kind === "personal") {
    pushSingle(taxonomy.assetRole, PERSONAL_ASSET_ROLE_SPECS);
    pushSingle(taxonomy.slotFit, PERSONAL_SLOT_FIT_SPECS);
    pushSingle(taxonomy.orientation, PERSONAL_ORIENTATION_SPECS);
    pushSingle(taxonomy.composition, PERSONAL_COMPOSITION_SPECS);
    pushSingle(taxonomy.cleanliness, PERSONAL_CLEANLINESS_SPECS);
  }

  taxonomyAxisTermBucketsCache.set(taxonomy, buckets);
  return buckets;
}

export function countMatchedTaxonomyAxes(
  queryText: string,
  taxonomy: AnyUnifiedAssetTaxonomy | null | undefined,
): number {
  if (!taxonomy || !queryText.trim()) return 0;
  const q = normalizeLookupText(queryText);
  const buckets = getTaxonomyAxisTermBuckets(taxonomy);
  let hits = 0;
  for (const terms of buckets) {
    for (const norm of terms) {
      if (q.includes(norm)) {
        hits += 1;
        break;
      }
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// 10. Dynamic VLM Prompt Spec Generator (Prompts Never Drift From Contract)
// ---------------------------------------------------------------------------

function formatSpecLine(name: string, specs: readonly TaxonomyOptionSpec[], multi = false): string {
  const choices = specs.map((s) => `${s.id}(${s.labelZh})`).join(" | ");
  return `- "${name}": ${multi ? "数组，从以下枚举选 1~3 个" : "单选枚举"} [${choices}]`;
}

export function buildTaxonomyPromptSpec(
  kind: "web" | "brand" | "dataviz" | "gallery" | "personal",
): string {
  const baseLines = [
    formatSpecLine("tone", UNIFIED_TONE_SPECS),
    formatSpecLine("colorHue", UNIFIED_COLOR_HUE_SPECS),
    formatSpecLine("domain", UNIFIED_DOMAIN_SPECS, true),
    formatSpecLine("style", UNIFIED_STYLE_SPECS, true),
    formatSpecLine("density", UNIFIED_DENSITY_SPECS),
    '- "mood": 2~3 个简洁中文情绪氛围词数组（如 ["克制", "冷静", "高级"]）',
  ];

  if (kind === "web") {
    return [
      ...baseLines,
      formatSpecLine("surfaceScope", WEB_SURFACE_SCOPE_SPECS),
      formatSpecLine("pageType", WEB_PAGE_TYPE_SPECS),
      formatSpecLine("heroMedium", WEB_HERO_MEDIUM_SPECS),
      formatSpecLine("layout", WEB_LAYOUT_SPECS),
      formatSpecLine("surfaceCraft", WEB_SURFACE_CRAFT_SPECS),
      formatSpecLine("fontStyle", WEB_FONT_STYLE_SPECS),
      formatSpecLine("uiPatterns", WEB_UI_PATTERN_SPECS, true),
      '- "visualKeywords": 4~8 个精准中文视觉细词（禁空话/站点名套话）',
      '- "visualKeywordsEn": 4~8 个对应英文视觉细词',
      '- "visualSummary": 一句话看图实话（20~60字，说明配色、首屏结构、主角内容和质感，禁止写“某站精选整站灵感”）',
      '- "visualSummaryEn": 1 concise English sentence describing the actual visual layout, color, and centerpiece',
    ].join("\n");
  }

  if (kind === "brand") {
    return [
      ...baseLines,
      formatSpecLine("carrier", BRAND_CARRIER_SPECS),
      formatSpecLine("visualCraft", BRAND_VISUAL_CRAFT_SPECS),
      formatSpecLine("campaignRole", BRAND_CAMPAIGN_ROLE_SPECS),
      formatSpecLine("brandTier", BRAND_TIER_SPECS),
      formatSpecLine("brandTexture", BRAND_TEXTURE_SPECS),
      '- "visualKeywords": 4~8 个精准中文视觉细词',
      '- "visualKeywordsEn": 4~8 个对应英文视觉细词',
      '- "visualSummary": 一句话看图实话（20~60字，描述品牌载体、构图、色彩与质感工艺）',
      '- "visualSummaryEn": 1 concise English sentence describing the brand artifact, craft, and tone',
    ].join("\n");
  }

  if (kind === "dataviz") {
    return [
      ...baseLines,
      formatSpecLine("vizCategory", DATAVIZ_VIZ_CATEGORY_SPECS),
      formatSpecLine("chartType", DATAVIZ_CHART_TYPE_SPECS),
      formatSpecLine("dataIntent", DATAVIZ_DATA_INTENT_SPECS),
      formatSpecLine("surfaceCraft", DATAVIZ_SURFACE_CRAFT_SPECS),
      formatSpecLine("carrierFit", DATAVIZ_CARRIER_FIT_SPECS),
      '- "visualKeywords": 4~8 个精准中文视觉细词（说明图表形态、配色、网格与材质）',
      '- "visualKeywordsEn": 4~8 个对应英文视觉细词',
      '- "visualSummary": 一句话看图实话（20~60字，描述图表类型、布局层次、配色与工艺）',
      '- "visualSummaryEn": 1 concise English sentence describing the chart/diagram craft and layout',
    ].join("\n");
  }

  if (kind === "gallery") {
    return [
      ...baseLines,
      formatSpecLine("subjectType", GALLERY_SUBJECT_TYPE_SPECS),
      formatSpecLine("renderMedium", GALLERY_RENDER_MEDIUM_SPECS),
      formatSpecLine("composition", GALLERY_COMPOSITION_SPECS),
      formatSpecLine("lighting", GALLERY_LIGHTING_SPECS),
      formatSpecLine("webFit", GALLERY_WEB_FIT_SPECS),
      '- "visualKeywords": 4~8 个精准中文视觉细词',
      '- "visualKeywordsEn": 4~8 个对应英文视觉细词',
      '- "visualSummary": 一句话看图实话（主体、构图留白、光线和质感）',
    ].join("\n");
  }

  return [
    formatSpecLine("assetRole", PERSONAL_ASSET_ROLE_SPECS),
    formatSpecLine("slotFit", PERSONAL_SLOT_FIT_SPECS),
    formatSpecLine("composition", PERSONAL_COMPOSITION_SPECS),
    formatSpecLine("cleanliness", PERSONAL_CLEANLINESS_SPECS),
    '- "subjectEntity": 具体主体名称（如 "磨砂黑手冲壶侧面"、"SaaS暗黑仪表盘界面"）',
    ...baseLines,
  ].join("\n");
}
