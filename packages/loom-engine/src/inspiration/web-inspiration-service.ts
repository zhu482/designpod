import { createHash } from "node:crypto";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import {
  APP_STYLE_SPECS,
  computeAestheticScoreBoost,
  countMatchedTaxonomyAxes,
  matchTaxonomyOption,
  taxonomyToSearchTerms,
} from "@designpod/canvas-contracts/asset-taxonomy";
import type {
  PromptGalleryFacetValue,
  WebInspirationItem,
  WebInspirationPlatform,
  WebInspirationQueryInput,
  WebInspirationResponse,
  WebInspirationScope,
  WebInspirationSourceStat,
  WebInspirationTone,
  WebInspirationWebScope,
} from "@designpod/canvas-contracts/inspiration";
import { resolveWebInspirationMirrorBase } from "../cloud-mirror.js";
import {
  diversifyRankedCandidates,
  scoreDesignCandidate,
  tokenizeAndExpandDesignQuery,
} from "../design-query-engine.js";
import { isLoomZhLocale } from "../locale-utils.js";
import {
  applyWebFineFiltersWithSoftFallback,
  buildWebAntiRepeatPoolKey,
  buildWebDiversityStyleKey,
} from "./web-grounding-core.js";

const WEB_IMAGE_FILE_RE = /^[a-f0-9]{10,64}\.(?:webp|png|jpe?g|avif|gif)$/i;
const WEB_IMAGE_MAX_BYTES = 6 * 1024 * 1024;
const WEB_IMAGE_MEM_MAX_ENTRIES = 300;
const WEB_IMAGE_MEM_MAX_BYTES = 64 * 1024 * 1024;

function mimeFromImageFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".gif")) return "image/gif";
  return "image/jpeg";
}

function extractMirrorImageFilename(imagePath: string | undefined): string | null {
  if (!imagePath) return null;
  const trimmed = imagePath.trim().replace(/^\/+/, "");
  const name = trimmed.startsWith("images/") ? trimmed.slice("images/".length) : trimmed;
  return WEB_IMAGE_FILE_RE.test(name) ? name : null;
}

export interface CloudWebInspirationManifest {
  readonly schemaVersion: 1;
  readonly updatedAt: string;
  readonly facets?: {
    readonly fullSiteCategories: readonly string[];
    readonly moduleCategories: readonly string[];
    readonly styles: readonly string[];
  };
  readonly items: WebInspirationItem[];
  readonly sourceStatus?: Record<string, { ok: boolean; error?: string }>;
}

interface WebSourceDef {
  readonly id: string;
  readonly name: string;
  readonly scope: WebInspirationScope;
  readonly url: string;
  readonly parse: (html: string, fetchedAt: number) => WebInspirationItem[];
}

interface StoredWebInspirationFile {
  readonly schemaVersion?: number;
  readonly updatedAt: string;
  readonly syncedAt?: string;
  readonly items: WebInspirationItem[];
  readonly sourceStatus: Record<string, { ok: boolean; error?: string }>;
}

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const FETCH_TIMEOUT_MS = 12_000;
const STALE_MS = 6 * 60 * 60_000;

export const WEB_FULL_SITE_CATEGORIES = [
  "AI 与科技",
  "SaaS 工具",
  "创意机构",
  "个人作品集",
  "电商消费",
  "文化内容",
  "金融与空间",
] as const;

export const WEB_SECTION_CATEGORIES = [
  "Hero 首屏",
  "导航栏",
  "特性与 Bento",
  "定价页",
  "CTA 召唤",
  "页脚",
  "用户评价",
  "FAQ 与表单",
  "404 与空状态",
  "背景与 Shader",
] as const;

export const APP_INSPIRATION_CATEGORIES = [
  "AI 智能",
  "效率协作",
  "商业数据",
  "社交影音",
  "创作工具",
  "金融理财",
  "健康教育",
  "消费生活",
] as const;

export type AppInspirationCategory = (typeof APP_INSPIRATION_CATEGORIES)[number];

export const WEB_B_END_CATEGORIES = APP_INSPIRATION_CATEGORIES;

export const MOBILE_CATEGORIES = APP_INSPIRATION_CATEGORIES;

export const WEB_MODULE_CATEGORIES = [
  ...WEB_SECTION_CATEGORIES,
  ...APP_INSPIRATION_CATEGORIES,
] as const;

const APP_CATEGORY_SET = new Set<string>(APP_INSPIRATION_CATEGORIES);
const WEB_SECTION_CATEGORY_SET = new Set<string>(WEB_SECTION_CATEGORIES);

const MARKETING_STRAY_PAGE_TYPES = new Set<string>([
  "pricing",
  "landing",
  "portfolio",
  "homepage",
  "ecommerce",
  "brand-about",
]);

export function classifyAppInspirationCategory(
  item: WebInspirationItem,
  options?: { readonly force?: boolean },
): AppInspirationCategory {
  if (!options?.force && APP_CATEGORY_SET.has(item.category)) {
    return item.category as AppInspirationCategory;
  }

  const tax = item.taxonomy;
  const webTax = tax && (tax.kind === "web" || tax.kind === "design-system") ? tax : undefined;
  const domains = (tax?.domain ?? []).map((d) => d.toLowerCase());
  const primaryDomain = domains[0] ?? "";
  const uiPatterns = (webTax?.uiPatterns ?? []).join(" ");
  const coreText = [
    item.title,
    item.description ?? "",
    item.industry ?? "",
    item.category,
    ...item.tags,
  ]
    .join(" ")
    .toLowerCase();
  const fullText = `${coreText} ${(tax?.visualSummary ?? "").toLowerCase()} ${uiPatterns.toLowerCase()}`;

  // 1. AI-native apps & assistants (primary AI domain or explicit AI agent/chat surface)
  if (
    item.category === "AI 与对话" ||
    /\b(chatgpt|claude|gemini|perplexity|copilot|chatbot|llm|gpt|prompt|voice ai|ai assistant|ai agent|ai chat)\b/.test(
      coreText,
    ) ||
    /(人工智能|智能体|大模型|ai\s*对话|对话助手|ai\s*助手|ai\s*语音助手)/.test(coreText) ||
    (primaryDomain === "ai" &&
      !/\b(crm|erp|funnel|marketing|observability|telemetry|invoice|payroll)\b/.test(coreText))
  ) {
    return "AI 智能";
  }

  // 2. Finance & crypto apps
  if (
    primaryDomain === "fintech" ||
    /\b(fintech|bank|banking|finance|financial|wallet|crypto|defi|trading|stock|stocks|invest|investment|portfolio tracker|payment|payments|invoice|accounting|payroll|expense|treasury|exchange|coinbase|stripe|robinhood|revolut|wise|mercury)\b/.test(
      coreText,
    ) ||
    /(金融|银行|钱包|股票|交易|理财|财富|贷款|加密|支付结算|外汇)/.test(coreText)
  ) {
    return "金融理财";
  }

  // 3. Health, wellness & education
  if (
    primaryDomain === "health" ||
    /\b(health|healthcare|medical|medicine|fitness|workout|gym|sleep|meditation|mindfulness|wellness|therapy|clinic|hospital|doctor|patient|calorie|nutrition|diet|strava|whoop|oura|headspace|calm|education|learning|course|study|flashcard|duolingo|language learning|quiz|tutor|school|university)\b/.test(
      coreText,
    ) ||
    /(健康|医疗|健身|体征|心率|睡眠|冥想|饮食|卡路里|教育|学习|课程|背单词)/.test(coreText)
  ) {
    return "健康教育";
  }

  // 4. Business & analytics dashboards (BI, CRM, ops, observability, data tables)
  if (
    item.category === "数据表格" ||
    /\b(analytics|telemetry|observability|metrics|kpi|bi|funnel|cohort|retention|crm|erp|sales|revenue|marketing|seo|admin|operations|inventory|supply chain|data table|monitor)\b/.test(
      fullText,
    ) ||
    /(数据表格|商业数据|销售漏斗|归因|营收|可观测|云监控|算力用量|运营后台|管理后台|数据分析|数据看板)/.test(
      fullText,
    ) ||
    (item.sourceId === "pinterest-curated-dataviz" &&
      !/\b(task|todo|calendar|notes|mail|music|video|social)\b/.test(coreText))
  ) {
    return "商业数据";
  }

  // 5. Productivity & team collaboration (tasks, notes, docs, mail, calendar, SaaS workspace flows)
  if (
    item.category === "设置与账单" ||
    item.category === "登录与引导" ||
    item.category === "弹窗与筛选" ||
    item.category === "空状态表单" ||
    /\b(task|todo|kanban|project|notes|note|notion|docs|document|wiki|calendar|schedule|reminder|email|inbox|mail|slack|teams|lark|feishu|zoom|meeting|collaboration|productivity|workflow|automation|time track|file|drive|storage|bookmark|password|settings|onboarding|auth|login)\b/.test(
      fullText,
    ) ||
    /(效率|协作|笔记|文档|待办|日程|日历|邮件|任务|时间追踪|项目管理|网盘|设置与账单|登录与引导|弹窗与筛选|空状态表单)/.test(
      fullText,
    )
  ) {
    return "效率协作";
  }

  // 6. Creative & developer tools (editors, canvas, 3D, IDE, terminal)
  if (
    primaryDomain === "creative" ||
    primaryDomain === "dev-tech" ||
    item.category === "编辑器画布" ||
    /\b(figma|sketch|canvas|whiteboard|design tool|3d|shader|spline|blender|framer|webflow|editor|ide|vscode|terminal|cli|git|github|devtools|developer|api|sdk|code|coding|photo editor|video editor|camera|daw|synth|audio editor|typography|font)\b/.test(
      fullText,
    ) ||
    /(编辑器画布|设计工具|画布|白板|绘图|剪辑|摄影|代码|开发|终端|创作)/.test(fullText)
  ) {
    return "创作工具";
  }

  // 7. Social, community & media players
  if (
    primaryDomain === "media" ||
    /\b(social|community|forum|feed|followers|dating|tinder|hinge|instagram|tiktok|youtube|spotify|apple music|music|podcast|audio player|player|streaming|radio|cinema|movie|tv|live stream|reddit|threads|bluesky)\b/.test(
      fullText,
    ) ||
    /(社交|社区|音乐|播客|音频|播放器|视频流|直播|影音)/.test(fullText)
  ) {
    return "社交影音";
  }

  // 8. Consumer & lifestyle (shopping, travel, food, maps, weather, smart home)
  if (
    primaryDomain === "consumer" ||
    /\b(shop|shopping|store|ecommerce|cart|checkout|delivery|uber|ubereats|doordash|airbnb|travel|flight|hotel|booking|ticket|map|maps|navigation|weather|recipe|food|restaurant|smart home|homekit|thermostat|lifestyle)\b/.test(
      fullText,
    ) ||
    /(电商|购物|外卖|美食|菜谱|出行|打车|地图|导航|旅行|酒店|机票|天气|智能家居|消费生活)/.test(
      fullText,
    )
  ) {
    return "消费生活";
  }

  // Secondary domain array fallback
  if (domains.includes("saas")) return "效率协作";
  if (domains.includes("fintech")) return "金融理财";
  if (domains.includes("health")) return "健康教育";
  if (domains.includes("ai")) return "AI 智能";
  if (domains.includes("creative") || domains.includes("dev-tech")) return "创作工具";
  if (domains.includes("media")) return "社交影音";
  if (domains.includes("consumer")) return "消费生活";

  const isWorkspaceLike =
    item.webScope === "b-end" ||
    webTax?.pageType === "workspace" ||
    item.sourceId === "saasui" ||
    item.sourceId === "saasinterface" ||
    item.sourceId === "appinspo";

  if (isWorkspaceLike && item.sourceId === "pinterest-curated-dataviz") {
    return "商业数据";
  }

  return isWorkspaceLike ? "效率协作" : "消费生活";
}

function resolveSectionCategoryForStray(item: WebInspirationItem): string {
  if (WEB_SECTION_CATEGORY_SET.has(item.category)) {
    return item.category;
  }
  const webTax =
    item.taxonomy && (item.taxonomy.kind === "web" || item.taxonomy.kind === "design-system")
      ? item.taxonomy
      : undefined;
  const pt = webTax?.pageType?.toLowerCase() ?? "";
  if (pt === "pricing") return "定价页";
  if (pt === "auth-onboarding" || pt === "faq") return "FAQ 与表单";
  if (pt === "landing" || pt === "homepage" || pt === "brand-about") return "Hero 首屏";
  return "特性与 Bento";
}

export function normalizeUiInspirationItem(
  item: WebInspirationItem,
  options?: { readonly forceAppCategory?: boolean },
): WebInspirationItem {
  const webTax =
    item.taxonomy && (item.taxonomy.kind === "web" || item.taxonomy.kind === "design-system")
      ? item.taxonomy
      : undefined;
  const resolvedPlatform: WebInspirationPlatform =
    item.platform === "web" || item.platform === "mobile"
      ? item.platform
      : item.category === "移动端界面" ||
          item.sourceId === "60fps" ||
          item.sourceId === "screensdesign"
        ? "mobile"
        : "web";

  const resolvedWebScope: WebInspirationWebScope | undefined =
    resolvedPlatform === "mobile"
      ? undefined
      : item.webScope === "full-site" || item.webScope === "section" || item.webScope === "b-end"
        ? item.webScope
        : item.scope === "full-site"
          ? "full-site"
          : item.sourceId === "saasinterface" ||
              item.sourceId === "saasui" ||
              item.sourceId === "appinspo"
            ? "b-end"
            : "section";

  if (resolvedPlatform === "web" && resolvedWebScope === "b-end") {
    const isCuratedAppItem =
      item.sourceId.startsWith("curated-app-5k") || Boolean(webTax?.appStyle);
    const isTallMobileCurated =
      item.sourceId === "pinterest-curated-dataviz" &&
      (/移动|手机|\bmobile\b/i.test(item.title) ||
        (typeof item.imageWidth === "number" &&
          typeof item.imageHeight === "number" &&
          item.imageWidth > 0 &&
          item.imageHeight / item.imageWidth >= 1.65));
    if (!isCuratedAppItem && (webTax?.surfaceScope === "mobile-ui" || isTallMobileCurated)) {
      const { webScope: _ignored, ...rest } = item;
      return {
        ...rest,
        platform: "mobile",
        scope: "module",
        tags: enrichAppFunctionalTags(item, webTax),
        category: classifyAppInspirationCategory(item, {
          force: options?.forceAppCategory,
        }),
      };
    }

    const pageType = webTax?.pageType?.toLowerCase() ?? "";
    if (
      item.sourceId === "unsection" ||
      (!isCuratedAppItem && MARKETING_STRAY_PAGE_TYPES.has(pageType))
    ) {
      return {
        ...item,
        platform: "web",
        webScope: "section",
        scope: "module",
        category: resolveSectionCategoryForStray(item),
      };
    }

    return {
      ...item,
      platform: "web",
      webScope: "b-end",
      scope: "module",
      tags: enrichAppFunctionalTags(item, webTax),
      category: classifyAppInspirationCategory(item, {
        force: options?.forceAppCategory,
      }),
    };
  }

  if (resolvedPlatform === "mobile") {
    const { webScope: _ignored, ...rest } = item;
    return {
      ...rest,
      platform: "mobile",
      scope: "module",
      tags: enrichAppFunctionalTags(item, webTax),
      category: classifyAppInspirationCategory(item, {
        force: options?.forceAppCategory,
      }),
    };
  }

  return item;
}

const LEGACY_APP_PATTERN_CATEGORIES = new Set<string>([
  "仪表盘工作台",
  "数据表格",
  "编辑器画布",
  "设置与账单",
  "登录与引导",
  "弹窗与筛选",
  "空状态表单",
  "首页核心页",
  "交互微动效",
  "引导与登录",
  "付费墙订阅",
  "AI 与对话",
  "个人与设置",
  "搜索与发现",
]);

function enrichAppFunctionalTags(
  item: WebInspirationItem,
  webTax:
    | {
        readonly pageType?: string | undefined;
        readonly heroMedium?: string | undefined;
      }
    | undefined,
): readonly string[] {
  const out = new Set<string>(item.tags);
  if (LEGACY_APP_PATTERN_CATEGORIES.has(item.category)) {
    out.add(item.category);
  }
  const text = [
    item.title,
    item.description ?? "",
    item.category,
    ...item.tags,
    item.taxonomy?.visualSummary ?? "",
    item.taxonomy?.visualSummaryEn ?? "",
  ].join(" ");

  const isDataViz =
    webTax?.heroMedium === "data-viz" ||
    /\b(chart|charts|graph|plot|analytics|metrics|telemetry|kpi|dataviz|visualization)\b|可视化|图表|趋势图|折线图|柱状图|热力图|数据看板|统计图/i.test(
      text,
    );
  if (isDataViz) {
    out.add("数据可视化");
    if (
      webTax?.pageType === "workspace" ||
      /\b(dashboard|overview|console|monitor)\b|仪表盘|看板|监控台/i.test(text)
    ) {
      out.add("仪表盘");
    }
  } else if (/\b(dashboard|overview|console|monitor)\b|仪表盘|看板|监控台/i.test(text)) {
    out.add("仪表盘");
  }

  if (
    /\b(table|data table|datagrid|spreadsheet|ledger|rows)\b|数据表|数据表格|明细表|列表页/i.test(
      text,
    )
  ) {
    out.add("数据表格");
  }

  if (
    /\b(canvas|whiteboard|node graph|flow editor|code editor|ide|builder)\b|画布|白板|节点编辑器|代码编辑器/i.test(
      text,
    )
  ) {
    out.add("编辑器画布");
  }

  if (
    webTax?.pageType === "auth-onboarding" ||
    /\b(sign in|sign up|login|onboarding|auth)\b|登录|注册|引导页/i.test(text)
  ) {
    out.add("登录与引导");
  }

  return [...out];
}

export const DATAVIZ_INSPIRATION_CATEGORIES = [
  "折线 / 面积图",
  "柱状 / 条形图",
  "环形 / 饼图",
  "KPI 指标卡",
  "进度条 / 仪表盘",
  "桑基 / 漏斗图",
  "热力 / 矩阵图",
  "散点 / 气泡图",
  "雷达 / 极坐标",
  "数据明细表",
  "地理 / 地图可视化",
  "组合信息图",
  "架构与流程图",
] as const;

export const SLIDES_INSPIRATION_CATEGORIES = [
  "封面 / 章节过渡",
  "核心指标 / KPI",
  "数据图表",
  "对比 / 矩阵",
  "要点 / Bento 卡片",
  "产品 / 案例展示",
  "架构 / 流程拆解",
  "路线图 / 时间轴",
  "观点宣言 / 结尾",
] as const;

export const SLIDES_INSPIRATION_STYLES = [
  "国际瑞士网格",
  "当代编辑社论",
  "科技发布会",
  "工程蓝图",
  "先锋品牌视觉",
  "静奢画册",
] as const;

export const WEB_STYLE_BUCKETS = [
  "极简克制",
  "编辑杂志",
  "科技未来",
  "3D 立体",
  "毛玻璃",
  "插画趣味",
  "复古印刷",
] as const;

export const WEB_INDUSTRY_BUCKETS = [
  "AI",
  "SaaS",
  "金融",
  "电商",
  "社交",
  "出行",
  "健康",
  "效率工具",
  "媒体内容",
  "创意设计",
] as const;

export const WEB_INSPIRATION_LABEL_EN: Readonly<Record<string, string>> = {
  // Full-site categories
  "AI 与科技": "AI & Tech",
  "SaaS 工具": "SaaS Tools",
  创意机构: "Creative Studios",
  个人作品集: "Portfolios",
  电商消费: "E-Commerce",
  文化内容: "Culture & Media",
  金融与空间: "Finance & Spatial",
  // Web section categories
  "Hero 首屏": "Hero",
  导航栏: "Navigation",
  "特性与 Bento": "Features & Bento",
  定价页: "Pricing",
  "CTA 召唤": "Call to Action",
  "CTA 行动召唤": "Call to Action",
  页脚: "Footer",
  用户评价: "Testimonials",
  用户评价与信任: "Testimonials & Trust",
  "FAQ 与表单": "FAQ & Forms",
  "FAQ 与表单联系": "FAQ & Contact",
  "404 与空状态": "404 & Empty States",
  "背景与 Shader": "Backgrounds & Shaders",
  "动态 Shader": "Animated Shaders",
  背景纹理: "Background Textures",
  "Bento 网格": "Bento Grid",
  特性展示: "Feature Showcase",
  关于与团队: "About & Team",
  登录与注册: "Sign In & Sign Up",
  电商与消费: "E-Commerce & Consumer",
  开发与科技: "Dev & Tech",
  "金融与 Web3": "Finance & Web3",
  建站模板: "Site Templates",
  健康与生活: "Health & Lifestyle",
  教育与内容: "Education & Media",
  建筑与空间: "Architecture & Spatial",
  "OG 社交卡片": "OG Social Cards",
  品牌社媒视觉: "Brand Social Visuals",
  "3D 与动效": "3D & Motion",
  "UI 交互组件": "UI Components",
  图标字体与品牌: "Icons, Type & Brand",
  复古排版: "Retro Typography",
  // App categories (desktop & mobile unified)
  "AI 智能": "AI & Agents",
  效率协作: "Productivity",
  商业数据: "Business & Analytics",
  社交影音: "Social & Media",
  创作工具: "Creative & Dev",
  金融理财: "Finance & Crypto",
  健康教育: "Health & Education",
  消费生活: "Consumer & Lifestyle",
  // App styles (8 styles) & view types (9 morphologies)
  极简主义: "Minimalism",
  液态玻璃: "Liquid Glass",
  弥散柔光: "Soft Aurora",
  精密工程: "Precision UI",
  轻拟物: "Tactile Skeuo",
  纸感编辑: "Editorial",
  波普撞色: "Playful Pop",
  新粗野: "Neobrutalism",
  仪表盘总览: "Dashboard Overview",
  数据图表分析: "Analytics & Dataviz",
  列表表格筛选: "Table & List",
  看板日历排程: "Kanban & Schedule",
  AI对话副驾: "AI Copilot",
  媒体播放沉浸: "Media Stage",
  表单设置抽屉: "Settings & Forms",
  登录引导定价: "Auth & Paywall",
  // Legacy B-end & Mobile categories (kept for historical search labels)
  仪表盘工作台: "Dashboards",
  数据表格: "Data Tables",
  编辑器画布: "Editors & Canvas",
  设置与账单: "Settings & Billing",
  登录与引导: "Auth & Onboarding",
  弹窗与筛选: "Modals & Filters",
  空状态表单: "Empty States & Forms",
  首页核心页: "Home & Core",
  交互微动效: "Micro-Interactions",
  引导与登录: "Onboarding & Auth",
  付费墙订阅: "Paywalls & Subscriptions",
  "AI 与对话": "AI & Chat",
  个人与设置: "Profile & Settings",
  搜索与发现: "Search & Discovery",
  // Brand inspiration categories
  新品与功能发布: "Product & Feature Launches",
  品牌与活动海报: "Brand & Campaign Posters",
  数据与融资里程碑: "Metrics & Funding Milestones",
  "OG 社交分享卡": "OG Social Cards",
  封面与社媒头图: "Covers & Social Banners",
  "Logo 与字体": "Logos & Typography",
  // Dataviz & Diagram categories
  "折线 / 面积图": "Line & Area",
  "柱状 / 条形图": "Bar & Column",
  "环形 / 饼图": "Donut & Pie",
  "KPI 指标卡": "KPI Metric Cards",
  "进度条 / 仪表盘": "Progress & Gauges",
  "桑基 / 漏斗图": "Sankey & Funnel",
  "热力 / 矩阵图": "Heatmaps & Matrices",
  "散点 / 气泡图": "Scatter & Bubble",
  "雷达 / 极坐标": "Radar & Polar",
  数据明细表: "Data Tables",
  "地理 / 地图可视化": "Geo & Maps",
  组合信息图: "Multi-Chart Infographics",
  架构与流程图: "Architecture & Diagrams",
  // PPT Slides categories (9 roles)
  "封面 / 章节过渡": "Cover & Section",
  "核心指标 / KPI": "KPI & Metrics",
  数据图表: "Data Charts",
  "对比 / 矩阵": "Comparison & Matrix",
  "要点 / Bento 卡片": "Features & Bento",
  "产品 / 案例展示": "Product & Case Study",
  "架构 / 流程拆解": "Architecture & Process",
  "路线图 / 时间轴": "Roadmap & Timeline",
  "观点宣言 / 结尾": "Statement & Closing",
  // PPT Slides design aesthetics (6 aesthetics)
  国际瑞士网格: "Swiss International",
  当代编辑社论: "Contemporary Editorial",
  科技发布会: "Keynote Minimal",
  工程蓝图: "Technical Schematic",
  先锋品牌视觉: "Bold Brand",
  静奢画册: "Quiet Luxury",
  // Style buckets
  极简克制: "Minimal",
  编辑杂志: "Editorial",
  科技未来: "Futuristic Tech",
  "3D 立体": "3D",
  毛玻璃: "Glassmorphism",
  插画趣味: "Playful Illustration",
  复古印刷: "Retro Print",
  // Industry buckets
  AI: "AI",
  SaaS: "SaaS",
  金融: "Fintech",
  电商: "E-Commerce",
  社交: "Social",
  出行: "Mobility",
  健康: "Health",
  效率工具: "Productivity",
  媒体内容: "Media & Content",
  创意设计: "Creative & Design",
  // Parser / fallback labels & sources
  极简留白: "Minimal Whitespace",
  暗黑科技: "Dark Tech",
  创意动效: "Creative Motion",
  色彩鲜明: "Vibrant Color",
  "AI 产品": "AI Products",
  "SaaS 应用": "SaaS Apps",
  作品集: "Portfolios",
  产品落地页: "Product Landing Pages",
  官网品牌: "Brand Websites",
  "404 / 空状态": "404 & Empty States",
  移动端界面: "Mobile UI",
  "Dark.Design（示例）": "Dark.Design (Sample)",
};

export type LocalizedWebInspirationFacet = PromptGalleryFacetValue & {
  readonly label?: string | undefined;
};

function normalizeEnglishPunctuation(text: string): string {
  return text
    .replace(/：\s*/g, ": ")
    .replace(/\s*－\s*/g, " - ")
    .replace(/\s*・\s*/g, " · ")
    .replace(/\s*（\s*/g, " (")
    .replace(/\s*）/g, ")");
}

const TITLE_OVERRIDES_EN: Readonly<Record<string, string>> = {
  "PETHROOM（ペスルーム）日本公式オンラインストア": "PETHROOM Japan Official Online Store",
  "日更栏目《999 个小技巧，让你 Vibe 的产品更有质感》 (Nov 2026)":
    "Daily Series: 999 Micro-Tips to Make Your Vibe-Coded Product Feel More Polished (Nov 2026)",
  "Kitasenju Design / 北千住デザイン · OG": "Kitasenju Design · OG",
};

const DESCRIPTION_OVERRIDES_EN: Readonly<Record<string, string>> = {
  "A video from Nov 4, 2026. 001–010 都在我主页，关注我，每天一个让产品更有质感的小技巧. A 39-second vertical video with about 131K views on X. Posted on X by 枯白啃设计. Main colour: blue.":
    "A video from Nov 4, 2026 showcasing daily UI craft tips (episodes 001–010 on the creator's profile). A 39-second vertical video with about 131K views on X, posted by @kubai087. Main colour: blue.",
};

const FIXED_SUFFIX_DESCRIPTIONS_EN: Readonly<Record<string, string>> = {
  "60fps 精选 iOS 交互动效": "Featured iOS interaction from 60fps",
  "SaaSUI 真实 B 端产品界面": "Real B2B SaaS UI screen from SaaSUI",
  "Siteinspire 精选整站灵感": "Featured full-site showcase on Siteinspire",
  "Siteinspire 编辑与设计类精选整站灵感": "Editorial & design showcase on Siteinspire",
  "SaaS Interface 精选 B 端页面": "Featured SaaS Interface screen",
};

const AUTHORED_INSPIRATION_PREFIX_EN: Readonly<Record<string, string>> = {
  "移动端 App 界面设计灵感": "Mobile app UI design inspiration",
  桌面产品界面设计灵感: "Desktop product UI design inspiration",
  应用图标设计设计灵感: "App icon design inspiration",
  应用图标设计灵感: "App icon design inspiration",
  空间计算界面设计灵感: "Spatial computing UI design inspiration",
  智能手表界面设计灵感: "Smartwatch UI design inspiration",
  产品插画视觉设计灵感: "Product illustration visual inspiration",
};

const AUTHORED_INSPIRATION_SUFFIX_RE =
  /^(移动端 App 界面设计灵感|桌面产品界面设计灵感|应用图标设计(?:设计)?灵感|空间计算界面设计灵感|智能手表界面设计灵感|产品插画视觉设计灵感)(?:（by\s+([^）]+)）)?$/;
const SAAS_INTERFACE_SUFFIX_RE = /^SaaS Interface 精选 B 端页面\s*\(([^)]+)\)$/;
const BACKGROUNDS_SUPPLY_RE =
  /^(?:(.+?)\s+—\s+)?(.+?)\s+系列网页视觉背景素材\s*·\s*Backgrounds\.supply$/;

function formatCuratorHandle(rawAuthor: string | undefined): string {
  const trimmed = rawAuthor?.trim() ?? "";
  if (!trimmed || trimmed === "@![" || trimmed === "![") return "";
  const cleaned = trimmed.replace(/^@https?:\/\/(?:x|twitter)\.com\//i, "@");
  return ` (by ${cleaned})`;
}

function translateDescriptionSuffix(suffix: string): string | null {
  const fixed = FIXED_SUFFIX_DESCRIPTIONS_EN[suffix];
  if (fixed) return fixed;

  const saasInterfaceMatch = SAAS_INTERFACE_SUFFIX_RE.exec(suffix);
  if (saasInterfaceMatch) {
    return `Featured SaaS Interface screen (${saasInterfaceMatch[1]!.trim()})`;
  }

  const authoredMatch = AUTHORED_INSPIRATION_SUFFIX_RE.exec(suffix);
  if (authoredMatch) {
    const base = AUTHORED_INSPIRATION_PREFIX_EN[authoredMatch[1]!];
    if (base) {
      return `${base}${formatCuratorHandle(authoredMatch[2])}`;
    }
  }

  return null;
}

/**
 * Localizes a canonical web/brand inspiration category, style, industry, tag, or source label
 * for display without mutating persisted keys.
 */
export function localizeWebInspirationLabel(value: string, locale?: string | null): string {
  if (isLoomZhLocale(locale)) return value;
  return WEB_INSPIRATION_LABEL_EN[value] ?? normalizeEnglishPunctuation(value);
}

/**
 * Localizes an inspiration item title for non-Chinese UI locales while keeping canonical Chinese intact.
 */
export function localizeWebInspirationTitle(
  title: string,
  locale?: string | null,
  titleEn?: string,
): string {
  if (isLoomZhLocale(locale)) return title;
  if (titleEn && titleEn.trim()) return titleEn.trim();
  const override = TITLE_OVERRIDES_EN[title];
  if (override) return override;
  return normalizeEnglishPunctuation(title);
}

/**
 * Localizes an inspiration item description from Chinese curation templates into English.
 */
export function localizeWebInspirationDescription(
  description: string | undefined,
  locale?: string | null,
  descriptionEn?: string,
): string | undefined {
  if (!description || isLoomZhLocale(locale)) return description;
  if (descriptionEn && descriptionEn.trim()) return descriptionEn.trim();
  const override = DESCRIPTION_OVERRIDES_EN[description];
  if (override) return override;

  const bgMatch = BACKGROUNDS_SUPPLY_RE.exec(description);
  if (bgMatch) {
    const prefix = bgMatch[1] ? `${localizeWebInspirationTitle(bgMatch[1], locale)} — ` : "";
    return `${prefix}${bgMatch[2]!.trim()} web visual background asset · Backgrounds.supply`;
  }

  const sepIdx = description.lastIndexOf(" — ");
  if (sepIdx >= 0) {
    const prefix = description.slice(0, sepIdx);
    const suffix = description.slice(sepIdx + 3).trim();
    const translatedSuffix = translateDescriptionSuffix(suffix);
    const localizedPrefix = localizeWebInspirationTitle(prefix, locale);
    if (translatedSuffix) {
      return `${localizedPrefix} — ${translatedSuffix}`;
    }
    return `${localizedPrefix} — ${normalizeEnglishPunctuation(suffix)}`;
  }

  const directSuffix = translateDescriptionSuffix(description.trim());
  if (directSuffix) return directSuffix;

  return normalizeEnglishPunctuation(description);
}

function sha1Short(input: string): string {
  return createHash("sha1").update(input).digest("hex").slice(0, 14);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#x27;|&#39;|&apos;/gi, "'")
    .replace(/&#8217;|&#x2019;/gi, "'")
    .replace(/&#8211;|&#x2013;/gi, "–")
    .replace(/&#8212;|&#x2014;/gi, "—")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanExternalUrl(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const decoded = decodeHtmlEntities(raw).trim();
  if (!/^https?:\/\//i.test(decoded)) return undefined;
  try {
    const u = new URL(decoded);
    const drop = /^(utm_|ref$|via$|source$|partner$|campaign_)/i;
    for (const key of [...u.searchParams.keys()]) {
      if (drop.test(key)) u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return decoded;
  }
}

function normalizeUrlKey(raw?: string | null): string {
  if (!raw) return "";
  try {
    const u = new URL(raw.trim());
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "").toLowerCase()}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

function inferStyles(text: string, defaults: readonly string[] = []): string[] {
  const hay = text.toLowerCase();
  const out = new Set<string>(defaults);
  if (/\b(minimal|clean|simple|white|monochrome|swiss)\b/.test(hay)) out.add("极简留白");
  if (/\b(dark|black|neon|cyber|obsidian|night)\b/.test(hay)) out.add("暗黑科技");
  if (/\b(3d|animated|motion|webgl|interactive|scroll|playful|fun)\b/.test(hay))
    out.add("创意动效");
  if (/\b(editorial|magazine|typography|serif|brutalist|publishing|blog)\b/.test(hay))
    out.add("编辑杂志");
  if (/\b(blur|blurred|glass|translucent|frosted|gradient)\b/.test(hay)) out.add("毛玻璃");
  if (/\b(colorful|vibrant|illustrated|illustration|pastel|bold)\b/.test(hay)) out.add("色彩鲜明");
  if (out.size === 0) out.add("极简留白");
  return [...out];
}

function inferFullSiteCategory(text: string, fallback: string): string {
  const hay = text.toLowerCase();
  if (/\b(ai|llm|agent|gpt|copilot|machine learning|neural|model)\b/.test(hay)) return "AI 产品";
  if (/\b(saas|dashboard|software|platform|analytics|devtool|developer|cloud|api|app)\b/.test(hay))
    return "SaaS 应用";
  if (/\b(studio|agency|creative|design studio|labs|collective)\b/.test(hay)) return "创意机构";
  if (/\b(portfolio|designer|engineer|architect|personal|freelance|photographer)\b/.test(hay))
    return "作品集";
  if (/\b(landing|launch|waitlist|product|startup)\b/.test(hay)) return "产品落地页";
  return fallback;
}

// ---------------------------------------------------------------------------
// Source Parsers (all 8 live-verified)
// ---------------------------------------------------------------------------

function parseDarkDesign(html: string, fetchedAt: number): WebInspirationItem[] {
  const items: WebInspirationItem[] = [];
  const seen = new Set<string>();
  const unescaped = html.replace(/\\"/g, '"');
  const re =
    /"url":"(https?:\/\/[^"]+)","slug":"([^"]+)","description":"((?:[^"\\]|\\.)*)","screenshot_url":"(https?:\/\/[^"]+)"[\s\S]{0,420}?"categories":\{"id":"[^"]+","name":"([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(unescaped)) !== null) {
    const liveUrl = cleanExternalUrl(match[1]);
    const slug = match[2] ?? "";
    const description = decodeHtmlEntities((match[3] ?? "").replace(/\\n/g, " "));
    const thumbnailUrl = match[4] ?? "";
    const rawCat = decodeHtmlEntities(match[5] ?? "");
    if (!liveUrl || !thumbnailUrl || /sponsor/i.test(thumbnailUrl)) continue;
    const key = normalizeUrlKey(liveUrl);
    if (seen.has(key)) continue;
    seen.add(key);

    const slugTitle = slug
      .replace(/-\d{10,}$/, "")
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();
    const title = slugTitle || new URL(liveUrl).hostname.replace(/^www\./, "");
    const category = inferFullSiteCategory(`${rawCat} ${title} ${description}`, "官网品牌");
    const styles = inferStyles(`${rawCat} ${description}`, ["暗黑科技"]);

    items.push({
      id: `web:dark:${sha1Short(liveUrl)}`,
      title,
      ...(description ? { description: description.slice(0, 180) } : {}),
      thumbnailUrl,
      scope: "full-site",
      carrier: "live-page",
      liveUrl,
      detailUrl: `https://www.dark.design/website/${slug}`,
      category,
      styles,
      tags: rawCat ? [rawCat] : [],
      sourceId: "dark-design",
      sourceName: "Dark.Design",
      fetchedAt,
    });
  }
  return items;
}

function parse404sDesign(html: string, fetchedAt: number): WebInspirationItem[] {
  const items: WebInspirationItem[] = [];
  const seen = new Set<string>();
  const blockRe = /data-gallery-item([^>]*)>([\s\S]{0,2200}?)(?=data-gallery-item|<\/section>|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(html)) !== null) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    const color = /data-color="(#[0-9a-fA-F]{3,8})"/i.exec(attrs)?.[1];
    const filterName = /data-filter-name="([^"]*)"/i.exec(attrs)?.[1] ?? "";
    const ariaLabel = /aria-label="([^"]+)"/i.exec(body)?.[1] ?? "";
    const detailSlug = /href="(\/sites\/[^"]+)"/i.exec(body)?.[1];
    const imgSrc = /<img[^>]+src="(https:\/\/cdn\.sanity\.io\/images\/[^"]+)"/i.exec(body)?.[1];
    const extUrl =
      /<a[^>]+href="(https?:\/\/[^"]+(?:via=404sdesign|\/404)[^"]*)"/i.exec(body)?.[1] ??
      /<a[^>]+href="(https?:\/\/(?!www\.mobbin|mobbin|404s\.design|x\.com|twitter\.com)[^"]+)"/i.exec(
        body,
      )?.[1];

    if (!imgSrc) continue;
    const thumbnailUrl = decodeHtmlEntities(imgSrc);
    const liveUrl = cleanExternalUrl(extUrl);
    const detailUrl = detailSlug
      ? `https://www.404s.design${detailSlug}`
      : "https://www.404s.design/";
    const dedupKey = normalizeUrlKey(liveUrl || detailUrl || thumbnailUrl);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const rawTitle = decodeHtmlEntities(
      ariaLabel || detailSlug?.replace(/^\/sites\//, "") || "404 页面",
    );
    const title = rawTitle.replace(/\s+404\s+page$/i, "").trim() + " · 404";
    const filterTokens = filterName.split(/\s+/).filter((t) => t && !t.startsWith("color-"));
    const styles = inferStyles(filterName, ["创意动效"]);

    items.push({
      id: `web:404:${sha1Short(dedupKey)}`,
      title,
      thumbnailUrl,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category: "404 / 空状态",
      styles,
      tags: filterTokens.slice(0, 4),
      ...(color ? { color } : {}),
      sourceId: "404s-design",
      sourceName: "404s.design",
      fetchedAt,
    });
    if (items.length >= 48) break;
  }
  return items;
}

function parseNavbarGallery(html: string, fetchedAt: number): WebInspirationItem[] {
  const items: WebInspirationItem[] = [];
  const seen = new Set<string>();
  const re =
    /<div\s+class="card"\s+data-slug="([^"]+)"\s+data-site="([^"]*)"\s+data-types="([^"]*)"\s+data-styles="([^"]*)"[^>]*>[\s\S]{0,900}?<img[^>]+src="(https:\/\/cdn\.navbar\.gallery\/[^"]+)"[^>]*alt="([^"]*)"/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const slug = match[1] ?? "";
    const liveUrl = cleanExternalUrl(match[2]);
    const typesRaw = match[3] ?? "";
    const stylesRaw = match[4] ?? "";
    const thumbnailUrl = decodeHtmlEntities(match[5] ?? "");
    const alt = decodeHtmlEntities(match[6] ?? slug);
    if (!thumbnailUrl) continue;
    const dedupKey = normalizeUrlKey(liveUrl || thumbnailUrl);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const cleanName = alt.replace(/\s+navbar$/i, "").trim() || slug;
    const rawTags = [...typesRaw.split("|"), ...stylesRaw.split("|")].filter(Boolean);
    const styles = inferStyles(stylesRaw, ["极简留白"]);

    items.push({
      id: `web:nav:${sha1Short(dedupKey)}`,
      title: `${cleanName} · 导航栏`,
      thumbnailUrl,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl: `https://www.navbar.gallery/navbar/${slug}`,
      category: "导航栏",
      styles,
      tags: rawTags.slice(0, 4),
      sourceId: "navbar-gallery",
      sourceName: "Navbar Gallery",
      fetchedAt,
    });
    if (items.length >= 36) break;
  }
  return items;
}

function parsePricingPages(html: string, fetchedAt: number): WebInspirationItem[] {
  const items: WebInspirationItem[] = [];
  const seen = new Set<string>();
  const blocks = html.split(/class="gallery_item w-dyn-item"/i).slice(1);
  for (const block of blocks) {
    const snippet = block.slice(0, 2600);
    const title = decodeHtmlEntities(/aria-label="([^"]+)"/i.exec(snippet)?.[1] ?? "");
    const imgSrc = /<img[^>]+src="(https:\/\/cdn\.prod\.website-files\.com\/[^"]+)"/i.exec(
      snippet,
    )?.[1];
    const detailSlug = /href="(\/sites\/[^"]+)"/i.exec(snippet)?.[1];
    const extUrl =
      /<a\s+href="(https?:\/\/[^"]+)"[^>]*class="button tertiary/i.exec(snippet)?.[1] ??
      /<a[^>]+href="(https?:\/\/(?!www\.google\.com|cdn\.prod\.website-files)[^"]+)"[^>]*>[\s\S]{0,60}?Visit site/i.exec(
        snippet,
      )?.[1];
    if (!title || !imgSrc) continue;
    const liveUrl = cleanExternalUrl(extUrl);
    const thumbnailUrl = decodeHtmlEntities(imgSrc);
    const dedupKey = normalizeUrlKey(liveUrl || thumbnailUrl);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    items.push({
      id: `web:pricing:${sha1Short(dedupKey)}`,
      title: `${title} · 定价页`,
      thumbnailUrl,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl: detailSlug
        ? `https://www.pricingpages.design${detailSlug}`
        : "https://www.pricingpages.design/",
      category: "定价页",
      styles: inferStyles(title, ["极简留白"]),
      tags: ["Pricing", "SaaS"],
      sourceId: "pricing-pages",
      sourceName: "Pricing Pages",
      fetchedAt,
    });
    if (items.length >= 30) break;
  }
  return items;
}

function parseFooterDesign(html: string, fetchedAt: number): WebInspirationItem[] {
  const items: WebInspirationItem[] = [];
  const seen = new Set<string>();
  const blocks = html.split(/class="gallery_item w-dyn-item"/i).slice(1);
  for (const block of blocks) {
    const snippet = block.slice(0, 2200);
    const title = decodeHtmlEntities(/aria-label="([^"]+)"/i.exec(snippet)?.[1] ?? "");
    const imgSrc = /<img[^>]+src="(https:\/\/cdn\.prod\.website-files\.com\/[^"]+)"/i.exec(
      snippet,
    )?.[1];
    const detailSlug = /href="(\/sites\/[^"]+)"/i.exec(snippet)?.[1];
    const extUrl =
      /<a[^>]+href="(https?:\/\/(?!www\.google\.com|cdn\.prod\.website-files|footr\.substack)[^"]+)"/i.exec(
        snippet,
      )?.[1];
    if (!title || !imgSrc) continue;
    const liveUrl = cleanExternalUrl(extUrl);
    const thumbnailUrl = decodeHtmlEntities(imgSrc);
    const dedupKey = normalizeUrlKey(liveUrl || thumbnailUrl);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    items.push({
      id: `web:footer:${sha1Short(dedupKey)}`,
      title: `${title} · 页脚`,
      thumbnailUrl,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl: detailSlug
        ? `https://www.footer.design${detailSlug}`
        : "https://www.footer.design/",
      category: "页脚",
      styles: inferStyles(title, ["极简留白"]),
      tags: ["Footer"],
      sourceId: "footer-design",
      sourceName: "Footer.design",
      fetchedAt,
    });
    if (items.length >= 30) break;
  }
  return items;
}

const WEB_INSPIRATION_SOURCES: readonly WebSourceDef[] = [
  {
    id: "dark-design",
    name: "Dark.Design（示例）",
    scope: "full-site",
    url: "https://www.dark.design/",
    parse: parseDarkDesign,
  },
  {
    id: "404s-design",
    name: "404s.design",
    scope: "module",
    url: "https://www.404s.design/",
    parse: parse404sDesign,
  },
  {
    id: "navbar-gallery",
    name: "Navbar Gallery",
    scope: "module",
    url: "https://www.navbar.gallery/",
    parse: parseNavbarGallery,
  },
  {
    id: "pricing-pages",
    name: "Pricing Pages",
    scope: "module",
    url: "https://www.pricingpages.design/",
    parse: parsePricingPages,
  },
  {
    id: "footer-design",
    name: "Footer.design",
    scope: "module",
    url: "https://www.footer.design/",
    parse: parseFooterDesign,
  },
];

function interleaveBySource(items: readonly WebInspirationItem[]): WebInspirationItem[] {
  const buckets = new Map<string, WebInspirationItem[]>();
  for (const item of items) {
    const arr = buckets.get(item.sourceId) ?? [];
    arr.push(item);
    buckets.set(item.sourceId, arr);
  }
  const queues = [...buckets.values()];
  const out: WebInspirationItem[] = [];
  let round = 0;
  let remaining = true;
  while (remaining) {
    remaining = false;
    for (const q of queues) {
      const it = q[round];
      if (it) {
        out.push(it);
        remaining = true;
      }
    }
    round += 1;
  }
  return out;
}

function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let s = (Math.floor(seed) || 1) >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

async function fetchHtml(url: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "user-agent": USER_AGENT,
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export interface WebInspirationServiceOptions {
  readonly fileName?: string;
  readonly imageApiPrefix?: string;
  readonly mirrorBaseResolver?: () => string | null;
  readonly canonicalFullSiteCategories?: readonly string[];
  readonly canonicalModuleCategories?: readonly string[];
  readonly canonicalStyles?: readonly string[];
  readonly disableInlineFallback?: boolean;
}

const LANDSCAPE_APP_QUERY_RE = /(?:横屏|landscape|ipad|tablet|宽屏)/i;

/**
 * Strongly prefers vertical/portrait phone screens for default `platform: "mobile"`
 * inspiration queries so widescreen video-player mockups do not hijack 390×844 mobile flows.
 */
function computeMobileOrientationScore(
  item: WebInspirationItem,
  query: WebInspirationQueryInput,
): number {
  if (query.platform !== "mobile" || LANDSCAPE_APP_QUERY_RE.test(query.q ?? "")) {
    return 0;
  }
  if (
    typeof item.imageWidth !== "number" ||
    typeof item.imageHeight !== "number" ||
    item.imageWidth <= 0 ||
    item.imageHeight <= 0
  ) {
    return 0;
  }
  if (item.imageHeight >= item.imageWidth * 0.95) {
    return 8;
  }
  if (item.imageWidth > item.imageHeight * 1.15) {
    return -18;
  }
  return 0;
}

export class WebInspirationService {
  private readonly filePath: string;
  private readonly thumbsDir: string;
  private readonly imageApiPrefix: string;
  private readonly mirrorBaseResolver: () => string | null;
  private readonly canonicalFullSiteCategories: readonly string[];
  private readonly canonicalModuleCategories: readonly string[];
  private readonly canonicalStyles: readonly string[];
  private readonly disableInlineFallback: boolean;
  private inflight: Promise<void> | null = null;
  private fileCache: {
    mtimeMs: number;
    size: number;
    data: StoredWebInspirationFile;
    fallbackUrlByFilename: Map<string, string>;
  } | null = null;
  private imageMem = new Map<string, { contentType: string; body: Buffer }>();
  private imageMemBytes = 0;
  private imageInflight = new Map<string, Promise<{ contentType: string; body: Buffer } | null>>();

  constructor(
    private readonly dataDir: string,
    options: WebInspirationServiceOptions = {},
  ) {
    this.filePath = path.join(this.dataDir, options.fileName ?? "web-inspiration.json");
    this.thumbsDir = path.join(this.dataDir, "thumbs");
    this.imageApiPrefix = (options.imageApiPrefix ?? "/api/loom/inspiration/web/image").replace(
      /\/+$/,
      "",
    );
    this.mirrorBaseResolver = options.mirrorBaseResolver ?? resolveWebInspirationMirrorBase;
    this.canonicalFullSiteCategories =
      options.canonicalFullSiteCategories ?? WEB_FULL_SITE_CATEGORIES;
    this.canonicalModuleCategories = options.canonicalModuleCategories ?? WEB_MODULE_CATEGORIES;
    this.canonicalStyles = options.canonicalStyles ?? WEB_STYLE_BUCKETS;
    this.disableInlineFallback = options.disableInlineFallback === true;
  }

  private rememberImage(filename: string, val: { contentType: string; body: Buffer }): void {
    const prev = this.imageMem.get(filename);
    if (prev) {
      this.imageMemBytes -= prev.body.byteLength;
      this.imageMem.delete(filename);
    }
    this.imageMem.set(filename, val);
    this.imageMemBytes += val.body.byteLength;
    while (
      this.imageMem.size > WEB_IMAGE_MEM_MAX_ENTRIES ||
      this.imageMemBytes > WEB_IMAGE_MEM_MAX_BYTES
    ) {
      const oldest = this.imageMem.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.imageMemBytes -= this.imageMem.get(oldest)!.body.byteLength;
      this.imageMem.delete(oldest);
    }
  }

  private async fetchCloudManifest(): Promise<StoredWebInspirationFile | null> {
    const mirrorBase = this.mirrorBaseResolver();
    if (!mirrorBase) return null;
    try {
      const res = await fetch(`${mirrorBase}/index.json`, {
        signal: AbortSignal.timeout(60_000),
        headers: { accept: "application/json" },
      });
      if (!res.ok) return null;
      const parsed = (await res.json()) as Partial<CloudWebInspirationManifest>;
      if (!parsed || !Array.isArray(parsed.items) || parsed.items.length === 0) return null;
      return {
        schemaVersion: 1,
        updatedAt:
          typeof parsed.updatedAt === "string" && parsed.updatedAt
            ? parsed.updatedAt
            : new Date().toISOString(),
        syncedAt: new Date().toISOString(),
        items: parsed.items,
        sourceStatus: parsed.sourceStatus ?? {},
      };
    } catch {
      return null;
    }
  }

  /**
   * On-demand read-through image cache for web inspiration thumbnails:
   * 1. In-memory LRU
   * 2. Local disk cache (populated lazily only for thumbnails the user previews)
   * 3. Shared cloud mirror (`${mirrorBase}/images/${filename}`), written through to disk
   * 4. Original upstream `thumbnailUrl` fallback if cloud mirror misses
   */
  async getImage(filename: string): Promise<{ contentType: string; body: Buffer } | null> {
    if (!WEB_IMAGE_FILE_RE.test(filename)) return null;
    const hit = this.imageMem.get(filename);
    if (hit) {
      this.rememberImage(filename, hit);
      return hit;
    }
    const existing = this.imageInflight.get(filename);
    if (existing) return existing;

    const task = this.loadImage(filename).finally(() => {
      this.imageInflight.delete(filename);
    });
    this.imageInflight.set(filename, task);
    return task;
  }

  private async loadImage(filename: string): Promise<{ contentType: string; body: Buffer } | null> {
    const diskPath = path.join(this.thumbsDir, filename);
    try {
      const body = await fsPromises.readFile(diskPath);
      if (body.byteLength > 0 && body.byteLength <= WEB_IMAGE_MAX_BYTES) {
        const val = { contentType: mimeFromImageFilename(filename), body };
        this.rememberImage(filename, val);
        return val;
      }
    } catch {
      // disk miss — fetch online on demand
    }

    const mirrorBase = this.mirrorBaseResolver();
    const candidates: string[] = [];
    if (mirrorBase) {
      candidates.push(`${mirrorBase}/images/${encodeURIComponent(filename)}`);
    }
    const fallbackUrl = this.readFileWithIndex()?.fallbackUrlByFilename.get(filename);
    if (fallbackUrl) {
      candidates.push(fallbackUrl);
    }

    for (const url of candidates) {
      try {
        const res = await fetch(url, {
          signal: AbortSignal.timeout(20_000),
          referrerPolicy: "no-referrer",
          headers: {
            Accept: "image/avif,image/webp,image/*;q=0.8",
            "User-Agent": USER_AGENT,
          },
        });
        if (!res.ok) continue;
        const ct =
          (res.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
        if (ct && (!ct.startsWith("image/") || ct === "image/svg+xml")) continue;
        const body = Buffer.from(await res.arrayBuffer());
        if (body.byteLength === 0 || body.byteLength > WEB_IMAGE_MAX_BYTES) continue;
        const val = {
          contentType: ct.startsWith("image/") ? ct : mimeFromImageFilename(filename),
          body,
        };
        this.rememberImage(filename, val);
        try {
          await fsPromises.mkdir(this.thumbsDir, { recursive: true });
          const tmpImg = `${diskPath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
          await fsPromises.writeFile(tmpImg, body);
          await fsPromises.rename(tmpImg, diskPath);
        } catch {
          // best-effort disk write-through
        }
        return val;
      } catch {
        // try next candidate
      }
    }
    return null;
  }

  private buildFallbackUrlIndex(items: readonly WebInspirationItem[]): Map<string, string> {
    const map = new Map<string, string>();
    for (const it of items) {
      const fn = extractMirrorImageFilename(it.imagePath);
      if (fn && it.thumbnailUrl && /^https?:\/\//i.test(it.thumbnailUrl) && !map.has(fn)) {
        map.set(fn, it.thumbnailUrl);
      }
    }
    return map;
  }

  private readFileWithIndex(): {
    data: StoredWebInspirationFile;
    fallbackUrlByFilename: Map<string, string>;
  } | null {
    try {
      const info = fs.statSync(this.filePath);
      if (
        this.fileCache &&
        this.fileCache.mtimeMs === info.mtimeMs &&
        this.fileCache.size === info.size
      ) {
        return {
          data: this.fileCache.data,
          fallbackUrlByFilename: this.fileCache.fallbackUrlByFilename,
        };
      }
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as StoredWebInspirationFile;
      if (!parsed || !Array.isArray(parsed.items)) return null;
      const data: StoredWebInspirationFile = this.disableInlineFallback
        ? parsed
        : {
            ...parsed,
            items: parsed.items.map((item) => normalizeUiInspirationItem(item)),
          };
      const fallbackUrlByFilename = this.buildFallbackUrlIndex(data.items);
      this.fileCache = {
        mtimeMs: info.mtimeMs,
        size: info.size,
        data,
        fallbackUrlByFilename,
      };
      return { data, fallbackUrlByFilename };
    } catch {
      this.fileCache = null;
      return null;
    }
  }

  private readFile(): StoredWebInspirationFile | null {
    return this.readFileWithIndex()?.data ?? null;
  }

  private writeFile(data: StoredWebInspirationFile): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
    try {
      const info = fs.statSync(this.filePath);
      this.fileCache = {
        mtimeMs: info.mtimeMs,
        size: info.size,
        data,
        fallbackUrlByFilename: this.buildFallbackUrlIndex(data.items),
      };
    } catch {
      this.fileCache = null;
    }
  }

  private async runRefresh(): Promise<void> {
    // Cloud-first bootstrap/sync: load curated catalog directly from the shared cloud mirror
    // so fresh desktop installs get instant results without crawling overseas sites directly.
    const cloud = await this.fetchCloudManifest();
    if (cloud && cloud.items.length > 0) {
      this.writeFile(cloud);
      return;
    }

    const existing = this.readFile();
    // Never overwrite a populated local curated catalog when the cloud mirror is unreachable,
    // and never fall back to legacy web scrapers for dedicated non-web catalogs (e.g. brand).
    if (this.disableInlineFallback || (existing && existing.items.length > 0)) {
      return;
    }

    const now = Date.now();
    const prevBySource = new Map<string, WebInspirationItem[]>();
    for (const item of existing?.items ?? []) {
      const arr = prevBySource.get(item.sourceId) ?? [];
      arr.push(item);
      prevBySource.set(item.sourceId, arr);
    }

    const sourceStatus: Record<string, { ok: boolean; error?: string }> = {};
    const collected: WebInspirationItem[] = [];

    await Promise.all(
      WEB_INSPIRATION_SOURCES.map(async (src) => {
        try {
          const html = await fetchHtml(src.url);
          const parsed = src.parse(html, now);
          if (parsed.length > 0) {
            sourceStatus[src.id] = { ok: true };
            collected.push(...parsed);
          } else {
            sourceStatus[src.id] = { ok: false, error: "empty parse result" };
            collected.push(...(prevBySource.get(src.id) ?? []));
          }
        } catch (err) {
          sourceStatus[src.id] = {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
          collected.push(...(prevBySource.get(src.id) ?? []));
        }
      }),
    );

    // Deduplicate across sources by thumbnail or liveUrl+scope/module-category
    const seen = new Set<string>();
    const deduped: WebInspirationItem[] = [];
    for (const item of collected) {
      const ns = item.scope === "module" ? `module:${item.category}` : "full-site";
      const key = `${ns}:${normalizeUrlKey(item.liveUrl || item.thumbnailUrl)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(item);
    }

    const interleaved = interleaveBySource(deduped);
    this.writeFile({
      updatedAt: new Date(now).toISOString(),
      syncedAt: new Date(now).toISOString(),
      items: interleaved,
      sourceStatus,
    });
  }

  async refresh(
    query: WebInspirationQueryInput & { readonly locale?: string | null } = {},
    options: { locale?: string | null } = {},
  ): Promise<WebInspirationResponse> {
    if (!this.inflight) {
      this.inflight = this.runRefresh().finally(() => {
        this.inflight = null;
      });
    }
    try {
      await this.inflight;
    } catch {
      // non-fatal; return whatever is stored
    }
    return this.search(query, {
      triggerAutoRefresh: false,
      locale: options.locale ?? query.locale,
    });
  }

  getItemById(id: string): WebInspirationItem | null {
    const cleanId = id.trim();
    if (!cleanId) return null;
    const stored = this.readFile();
    const hit = stored?.items.find((item) => item.id === cleanId);
    if (!hit) return null;
    const filename = extractMirrorImageFilename(hit.imagePath);
    return {
      ...hit,
      ...(filename
        ? { thumbnailUrl: `${this.imageApiPrefix}/${encodeURIComponent(filename)}` }
        : {}),
    };
  }

  search(
    query: WebInspirationQueryInput & { readonly locale?: string | null } = {},
    options: {
      triggerAutoRefresh?: boolean;
      locale?: string | null;
      diversify?: boolean;
    } = {},
  ): WebInspirationResponse {
    const locale = options.locale ?? query.locale;
    const isZh = isLoomZhLocale(locale);
    const stored = this.readFile();
    const freshnessAt = stored?.syncedAt ?? stored?.updatedAt;
    const freshnessMs = freshnessAt ? Date.parse(freshnessAt) : NaN;
    const isStale =
      !stored ||
      stored.items.length === 0 ||
      !Number.isFinite(freshnessMs) ||
      Date.now() - freshnessMs > STALE_MS;

    if (options.triggerAutoRefresh !== false && isStale && !this.inflight) {
      this.inflight = this.runRefresh()
        .catch(() => {})
        .finally(() => {
          this.inflight = null;
        });
    }

    const allItems = stored?.items ?? [];

    const resolvePlatform = (it: WebInspirationItem): WebInspirationPlatform => {
      if (it.platform === "web" || it.platform === "mobile") return it.platform;
      if (
        it.category === "移动端界面" ||
        it.sourceId === "60fps" ||
        it.sourceId === "screensdesign"
      ) {
        return "mobile";
      }
      return "web";
    };

    const resolveWebScope = (it: WebInspirationItem): WebInspirationWebScope | undefined => {
      if (resolvePlatform(it) === "mobile") return undefined;
      if (it.webScope === "full-site" || it.webScope === "section" || it.webScope === "b-end") {
        return it.webScope;
      }
      if (it.scope === "full-site") return "full-site";
      if (
        it.sourceId === "saasinterface" ||
        it.sourceId === "saasui" ||
        it.sourceId === "appinspo"
      ) {
        return "b-end";
      }
      return "section";
    };

    const resolveTone = (it: WebInspirationItem): WebInspirationTone => {
      if (it.tone === "light" || it.tone === "dark") return it.tone;
      return it.styles.includes("暗黑科技") || it.styles.includes("科技未来") ? "dark" : "light";
    };

    // Compute top-level facets on full dataset
    const fullSiteItems = allItems.filter((i) => i.scope === "full-site");
    const moduleItems = allItems.filter((i) => i.scope === "module");
    const webItems = allItems.filter((i) => resolvePlatform(i) === "web");
    const mobileItems = allItems.filter((i) => resolvePlatform(i) === "mobile");
    const webFullSiteItems = webItems.filter((i) => resolveWebScope(i) === "full-site");
    const webSectionItems = webItems.filter((i) => resolveWebScope(i) === "section");
    const webBEndItems = webItems.filter((i) => resolveWebScope(i) === "b-end");
    const liveItems = allItems.filter((i) => i.carrier === "live-page");
    const screenshotItems = allItems.filter((i) => i.carrier === "screenshot");

    const countBy = (
      list: readonly WebInspirationItem[],
      keyFn: (i: WebInspirationItem) => string,
    ) => {
      const m = new Map<string, number>();
      for (const it of list) {
        const k = keyFn(it);
        if (k) m.set(k, (m.get(k) ?? 0) + 1);
      }
      return m;
    };

    const fullCatMap = countBy(fullSiteItems, (i) => i.category);
    const modCatMap = countBy(moduleItems, (i) => i.category);
    const sourceCountMap = countBy(allItems, (i) => i.sourceId);

    const buildOrderedFacets = (
      canonical: readonly string[],
      counts: ReadonlyMap<string, number>,
    ): LocalizedWebInspirationFacet[] => {
      const formatFacet = (value: string, count: number): LocalizedWebInspirationFacet =>
        isZh
          ? { value, count }
          : { value, label: localizeWebInspirationLabel(value, locale), count };
      const seen = new Set<string>();
      const ordered: LocalizedWebInspirationFacet[] = [];
      for (const value of canonical) {
        const count = counts.get(value) ?? 0;
        if (count > 0) {
          ordered.push(formatFacet(value, count));
          seen.add(value);
        }
      }
      const extras: LocalizedWebInspirationFacet[] = [];
      for (const [value, count] of counts.entries()) {
        if (!seen.has(value) && count > 0) {
          extras.push(formatFacet(value, count));
        }
      }
      extras.sort((a, b) => b.count - a.count);
      return [...ordered, ...extras];
    };

    const fullSiteCategories = buildOrderedFacets(this.canonicalFullSiteCategories, fullCatMap);
    const moduleCategories = buildOrderedFacets(this.canonicalModuleCategories, modCatMap);

    // Contextual scope subset (used for linked categories, toneCounts, styles, industries)
    let scopedBase = allItems;
    if (query.platform === "web" || query.platform === "mobile") {
      scopedBase = scopedBase.filter((i) => resolvePlatform(i) === query.platform);
    }
    if (
      query.platform !== "mobile" &&
      (query.webScope === "full-site" || query.webScope === "section" || query.webScope === "b-end")
    ) {
      scopedBase = scopedBase.filter((i) => resolveWebScope(i) === query.webScope);
    }
    if (query.scope === "full-site" || query.scope === "module") {
      scopedBase = scopedBase.filter((i) => i.scope === query.scope);
    }

    const activeCatMap = countBy(scopedBase, (i) => i.category);
    const activeCatCanonical =
      query.platform === "mobile"
        ? APP_INSPIRATION_CATEGORIES
        : query.webScope === "full-site"
          ? this.canonicalFullSiteCategories
          : query.webScope === "section"
            ? WEB_SECTION_CATEGORIES
            : query.webScope === "b-end"
              ? APP_INSPIRATION_CATEGORIES
              : [...this.canonicalFullSiteCategories, ...this.canonicalModuleCategories];
    const categories =
      query.platform === "mobile" || (query.webScope && query.webScope !== "all")
        ? buildOrderedFacets(activeCatCanonical, activeCatMap)
        : buildOrderedFacets(activeCatCanonical, activeCatMap).sort((a, b) => b.count - a.count);

    const resolveItemAppStyle = (it: WebInspirationItem) =>
      it.taxonomy && it.taxonomy.kind !== "brand" ? it.taxonomy.appStyle : undefined;
    const isAppQuery = query.platform === "mobile" || query.webScope === "b-end";
    const styles: LocalizedWebInspirationFacet[] = isAppQuery
      ? (() => {
          const appStyleCountMap = new Map<string, number>();
          for (const it of scopedBase) {
            const appSt = resolveItemAppStyle(it);
            if (appSt) {
              appStyleCountMap.set(appSt, (appStyleCountMap.get(appSt) ?? 0) + 1);
            }
          }
          return APP_STYLE_SPECS.map((spec) => ({
            value: spec.id,
            label: isZh ? spec.labelZh : spec.labelEn,
            count: appStyleCountMap.get(spec.id) ?? 0,
          })).filter((facet) => facet.count > 0);
        })()
      : (() => {
          const styleCountMap = new Map<string, number>();
          for (const it of scopedBase) {
            for (const s of it.styles) {
              styleCountMap.set(s, (styleCountMap.get(s) ?? 0) + 1);
            }
          }
          return buildOrderedFacets(this.canonicalStyles, styleCountMap);
        })();
    const industryCountMap = countBy(scopedBase, (i) => i.industry ?? "");
    const industries = buildOrderedFacets(WEB_INDUSTRY_BUCKETS, industryCountMap);
    const toneLightCount = scopedBase.filter((i) => resolveTone(i) === "light").length;
    const toneDarkCount = scopedBase.length - toneLightCount;

    const sourceMeta = new Map<string, { name: string; scope: WebInspirationScope }>();
    for (const it of allItems) {
      if (!sourceMeta.has(it.sourceId)) {
        sourceMeta.set(it.sourceId, { name: it.sourceName || it.sourceId, scope: it.scope });
      }
    }
    const sources: WebInspirationSourceStat[] = [...sourceMeta.entries()]
      .map(([id, meta]) => {
        const st = stored?.sourceStatus?.[id];
        return {
          id,
          name: isZh ? meta.name : localizeWebInspirationLabel(meta.name, locale),
          scope: meta.scope,
          count: sourceCountMap.get(id) ?? 0,
          ...(st ? { ok: st.ok, ...(st.error ? { error: st.error } : {}) } : {}),
        };
      })
      .sort((a, b) => b.count - a.count);

    // Apply structural hard filters first, then alias-normalized & empty-column-aware soft filters
    // (mirrors Track 2 cloud channel_engine.py so offline fallback never zero-kills valid queries).
    let structuralBase = scopedBase;
    if (query.carrier === "live-page" || query.carrier === "screenshot") {
      structuralBase = structuralBase.filter((i) => i.carrier === query.carrier);
    }
    if (query.sourceId?.trim()) {
      const sid = query.sourceId.trim();
      structuralBase = structuralBase.filter((i) => i.sourceId === sid);
    }

    const normalizeOfflineTone = (raw?: string): "light" | "dark" | undefined => {
      const v = raw?.trim().toLowerCase();
      if (!v || v === "all") return undefined;
      if (v === "dark" || v === "深底" || v === "深色" || v === "暗黑" || v === "暗色")
        return "dark";
      if (
        v === "light" ||
        v === "浅底" ||
        v === "浅色" ||
        v === "明亮" ||
        v === "暖色明亮" ||
        v === "清新浅色"
      ) {
        return "light";
      }
      return undefined;
    };
    const normalizeOfflineHue = (raw?: string): string | undefined => {
      const v = raw?.trim().toLowerCase();
      if (!v || v === "all") return undefined;
      const map: Record<string, string> = {
        黑白灰: "neutral",
        中性: "neutral",
        红: "red",
        红色: "red",
        红色系: "red",
        橙: "orange",
        橙色: "orange",
        暖橙棕: "orange",
        黄: "yellow",
        黄色: "yellow",
        绿: "green",
        绿色: "green",
        蓝: "blue",
        蓝色: "blue",
        蓝色系: "blue",
        紫: "purple",
        紫色: "purple",
      };
      return map[v] ?? v;
    };
    const normalizeOfflineIndustry = (raw?: string): string | undefined => {
      const v = raw?.trim();
      if (!v || v.toLowerCase() === "all") return undefined;
      const map: Record<string, string> = {
        ai: "AI",
        人工智能: "AI",
        saas: "SaaS",
        ecommerce: "电商",
        "e-commerce": "电商",
        购物: "电商",
        零售: "电商",
        金融: "金融",
        fintech: "金融",
        创意设计: "创意设计",
        设计: "创意设计",
        效率工具: "效率工具",
      };
      return map[v.toLowerCase()] ?? v;
    };

    const baseLen = Math.max(1, structuralBase.length);
    const hueCoverage =
      structuralBase.filter((i) => Boolean(i.taxonomy?.colorHue)).length / baseLen;
    const industryCoverage =
      structuralBase.filter((i) => Boolean(i.industry?.trim())).length / baseLen;

    let filtered = structuralBase;
    if (query.category?.trim()) {
      const cat = query.category.trim();
      filtered = filtered.filter((i) => i.category === cat);
    }
    const normTone = normalizeOfflineTone(query.tone);
    if (normTone) {
      filtered = filtered.filter((i) => resolveTone(i) === normTone);
    }
    const normHue = normalizeOfflineHue(query.colorHue);
    if (normHue && hueCoverage >= 0.02) {
      filtered = filtered.filter((i) => (i.taxonomy?.colorHue ?? "").toLowerCase() === normHue);
    }
    if (query.style?.trim()) {
      const st = query.style.trim();
      const stLower = st.toLowerCase();
      const matchedAppStyleId = matchTaxonomyOption(st, APP_STYLE_SPECS);
      filtered = filtered.filter((i) => {
        const appSt = resolveItemAppStyle(i);
        return (
          i.styles.includes(st) ||
          i.styles.some(
            (s) => s.toLowerCase().includes(stLower) || stLower.includes(s.toLowerCase()),
          ) ||
          (i.taxonomy?.style?.some((s) => s.toLowerCase() === stLower) ?? false) ||
          appSt?.toLowerCase() === stLower ||
          (matchedAppStyleId !== null && appSt === matchedAppStyleId)
        );
      });
    }
    const normIndustry = normalizeOfflineIndustry(query.industry);
    if (normIndustry && industryCoverage >= 0.02) {
      filtered = filtered.filter((i) => i.industry === normIndustry);
    }
    // Soft fallback: if over-constrained soft filters emptied a non-empty semantic query,
    // fall back to structuralBase so offline search degrades smoothly instead of returning 0.
    if (filtered.length === 0 && structuralBase.length > 0 && query.q?.trim()) {
      filtered = structuralBase;
    }
    let scoredEntries: Array<{ readonly item: WebInspirationItem; readonly score: number }> | null =
      null;
    if (query.q?.trim()) {
      const qLower = query.q.trim().toLowerCase();
      const qWords = qLower.split(/\s+/).filter(Boolean);
      const expanded = tokenizeAndExpandDesignQuery(query.q);
      const exactScored: Array<{ readonly item: WebInspirationItem; readonly score: number }> = [];
      const softScored: Array<{ readonly item: WebInspirationItem; readonly score: number }> = [];
      for (const i of filtered) {
        const raw = i as WebInspirationItem & {
          readonly titleEn?: string;
          readonly descriptionEn?: string;
        };
        const titleText = [
          i.title,
          raw.titleEn,
          localizeWebInspirationTitle(i.title, "en", raw.titleEn),
        ]
          .filter(Boolean)
          .join(" ");
        const taxonomyTerms = taxonomyToSearchTerms(i.taxonomy);
        const facetText = [
          i.category,
          localizeWebInspirationLabel(i.category, "en"),
          i.industry,
          i.industry ? localizeWebInspirationLabel(i.industry, "en") : undefined,
          ...i.styles,
          ...i.styles.map((s) => localizeWebInspirationLabel(s, "en")),
          ...i.tags,
          ...i.tags.map((t) => localizeWebInspirationLabel(t, "en")),
          ...taxonomyTerms,
        ]
          .filter(Boolean)
          .join(" ");
        const descText = [
          i.taxonomy?.visualSummary,
          i.taxonomy?.visualSummaryEn,
          i.description,
          raw.descriptionEn,
          localizeWebInspirationDescription(i.description, "en", raw.descriptionEn),
        ]
          .filter(Boolean)
          .join(" ");
        const metaText = [i.sourceName, i.liveUrl].filter(Boolean).join(" ");
        const combinedLower = `${titleText} ${facetText} ${descText} ${metaText}`.toLowerCase();
        const isExact = qWords.length > 0 && qWords.every((w) => combinedLower.includes(w));

        const hit = scoreDesignCandidate(expanded, [
          { text: titleText, weight: 10 },
          { text: facetText, weight: 7 },
          { text: descText, weight: 5 },
          { text: metaText, weight: 3 },
        ]);
        const axisHits = countMatchedTaxonomyAxes(query.q, i.taxonomy);
        if (!isExact && hit.score <= 0 && axisHits <= 0) continue;

        let finalScore =
          hit.score +
          (isExact ? 6 : 0) +
          axisHits * 6 +
          computeAestheticScoreBoost(i.taxonomy) +
          computeMobileOrientationScore(i, query);
        const tone = i.taxonomy?.tone ?? resolveTone(i);
        if (expanded.wantsDark) finalScore += tone === "dark" ? 4 : -3;
        if (expanded.wantsLight) finalScore += tone === "light" ? 4 : -3;
        if (i.liveUrl) finalScore += 1.5;
        const entry = { item: i, score: finalScore };
        if (isExact) exactScored.push(entry);
        softScored.push(entry);
      }
      const chosen = !options.diversify && exactScored.length > 0 ? exactScored : softScored;
      chosen.sort((a, b) => b.score - a.score);
      scoredEntries = chosen;
      filtered = chosen.map((entry) => entry.item);
    }

    // Apply structured 13-dim fine filters AFTER query.q relevance matching so soft-fallback
    // relaxation always preserves query-relevant candidates instead of relaxing on unrelated items.
    const fineFilterRes = applyWebFineFiltersWithSoftFallback(filtered, {
      pageType: query.pageType,
      heroMedium: query.heroMedium,
      surfaceCraft: query.surfaceCraft,
      layout: query.layout,
      fontStyle: query.fontStyle,
      density: query.density,
      minScore: query.minScore,
      appStyle: query.appStyle,
      viewType: query.viewType,
    });
    filtered = [...fineFilterRes.items];
    if (query.platform === "mobile" && !LANDSCAPE_APP_QUERY_RE.test(query.q ?? "")) {
      const portraitOnly = filtered.filter(
        (item) =>
          !(
            typeof item.imageWidth === "number" &&
            typeof item.imageHeight === "number" &&
            item.imageWidth > item.imageHeight * 1.15
          ),
      );
      if (portraitOnly.length >= Math.min(3, filtered.length) && portraitOnly.length > 0) {
        filtered = portraitOnly;
      }
    }
    if (scoredEntries) {
      const allowedIds = new Set(filtered.map((item) => item.id));
      scoredEntries = scoredEntries.filter((entry) => allowedIds.has(entry.item.id));
    }

    const offset = Math.max(0, Math.floor(query.offset ?? 0));
    const limit = Math.min(300, Math.max(1, Math.floor(query.limit ?? 120)));

    let ordered: WebInspirationItem[];
    if (query.sort === "random") {
      ordered = seededShuffle(filtered, query.seed ?? Date.now());
    } else if (query.sort === "latest") {
      ordered = [...filtered].sort((a, b) => (b.fetchedAt ?? 0) - (a.fetchedAt ?? 0));
    } else if (options.diversify && offset === 0 && filtered.length > 1) {
      const poolEntries =
        scoredEntries ??
        filtered.map((item, idx) => ({
          item,
          score:
            Math.max(1, 20 - idx * 0.01) +
            (item.liveUrl ? 2 : 0) +
            computeAestheticScoreBoost(item.taxonomy) +
            computeMobileOrientationScore(item, query),
        }));
      const diversified = diversifyRankedCandidates(poolEntries, {
        limit: Math.min(limit, poolEntries.length),
        getId: (entry) => entry.item.id,
        getScore: (entry) => entry.score,
        getGroupKey: (entry) =>
          entry.item.title
            .split(/[·|—–-]/)[0]
            ?.trim()
            .toLowerCase() || entry.item.sourceId,
        getStyleKey: (entry) => buildWebDiversityStyleKey(entry.item),
        poolKey: buildWebAntiRepeatPoolKey(this.imageApiPrefix, {
          platform: query.platform,
          webScope: query.webScope,
          scope: query.scope,
        }),
        candidatePoolCap: Math.max(48, limit * 4),
        recordRecent: !process.env.VITEST,
        ...(process.env.VITEST ? { seed: 1 } : {}),
      });
      ordered = diversified.map((entry) => entry.item);
    } else {
      ordered = filtered;
    }

    const resolvedItems = ordered.slice(offset, offset + limit).map((item) => {
      const filename = extractMirrorImageFilename(item.imagePath);
      const rawItem = item as WebInspirationItem & {
        readonly titleEn?: string;
        readonly descriptionEn?: string;
      };
      const { titleEn, descriptionEn, ...baseItem } = rawItem;
      const localizedTitle = isZh
        ? item.title
        : localizeWebInspirationTitle(item.title, locale, titleEn);
      const localizedDescription = isZh
        ? item.description
        : localizeWebInspirationDescription(item.description, locale, descriptionEn);
      const localizedTags = isZh
        ? item.tags
        : [...new Set(item.tags.map((tag) => localizeWebInspirationLabel(tag, locale)))];

      return {
        ...baseItem,
        ...(filename
          ? { thumbnailUrl: `${this.imageApiPrefix}/${encodeURIComponent(filename)}` }
          : {}),
        ...(!isZh
          ? {
              title: localizedTitle,
              ...(localizedDescription !== undefined ? { description: localizedDescription } : {}),
              tags: localizedTags,
            }
          : {}),
      };
    });

    return {
      items: resolvedItems,
      total: ordered.length,
      ...(fineFilterRes.relaxedFilters.length > 0
        ? { relaxedFilters: fineFilterRes.relaxedFilters }
        : {}),
      ...(fineFilterRes.note ? { filterNote: fineFilterRes.note } : {}),
      scopeCounts: {
        all: allItems.length,
        fullSite: fullSiteItems.length,
        module: moduleItems.length,
      },
      platformCounts: {
        web: webItems.length,
        mobile: mobileItems.length,
      },
      webScopeCounts: {
        all: webItems.length,
        fullSite: webFullSiteItems.length,
        section: webSectionItems.length,
        bEnd: webBEndItems.length,
      },
      toneCounts: {
        all: scopedBase.length,
        light: toneLightCount,
        dark: toneDarkCount,
      },
      carrierCounts: {
        all: allItems.length,
        livePage: liveItems.length,
        screenshot: screenshotItems.length,
      },
      categories,
      fullSiteCategories,
      moduleCategories,
      styles,
      industries,
      sources,
      updatedAt: stored?.updatedAt ?? null,
      refreshing: this.inflight !== null,
    };
  }
}
