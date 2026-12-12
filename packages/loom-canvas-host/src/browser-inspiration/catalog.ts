export interface LocalizedText {
  readonly zh: string;
  readonly en: string;
}

export type BrowserSiteBrandId =
  | "godly"
  | "mobbin"
  | "awwwards"
  | "dribbble"
  | "behance"
  | "fontsinuse"
  | "pinterest"
  | "huaban";

export interface BrowserQuickLaunchSite {
  readonly id: BrowserSiteBrandId;
  readonly name: string;
  readonly nameZh?: string;
  readonly url: string;
}

export const BROWSER_QUICK_LAUNCH_SITES: readonly BrowserQuickLaunchSite[] = [
  { id: "godly", name: "Godly", url: "https://godly.website" },
  { id: "mobbin", name: "Mobbin", url: "https://mobbin.com" },
  { id: "awwwards", name: "Awwwards", url: "https://www.awwwards.com" },
  { id: "dribbble", name: "Dribbble", url: "https://dribbble.com" },
  { id: "behance", name: "Behance", url: "https://www.behance.net" },
  { id: "fontsinuse", name: "Fonts In Use", url: "https://fontsinuse.com" },
  { id: "pinterest", name: "Pinterest", url: "https://www.pinterest.com" },
  { id: "huaban", name: "Huaban", nameZh: "花瓣", url: "https://huaban.com" },
];

export type BrowserInspirationCategory =
  | "all"
  | "full-site"
  | "module"
  | "ai-prompt"
  | "ui-component"
  | "motion-visual"
  | "brand-type";

export interface BrowserInspirationCategoryDef {
  readonly id: BrowserInspirationCategory;
  readonly label: LocalizedText;
}

export interface BrowserInspirationSite {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly domain: string;
  readonly category: Exclude<BrowserInspirationCategory, "all">;
  readonly categoryLabel: LocalizedText;
  readonly summary: LocalizedText;
  readonly badge?: LocalizedText;
  readonly mark: string;
  readonly bg: string;
  readonly fg: string;
}

const CAT_FULL_SITE: LocalizedText = { zh: "整站参考", en: "Full Sites" };
const CAT_MODULE: LocalizedText = { zh: "区块", en: "Page Sections" };
const CAT_AI_PROMPT: LocalizedText = { zh: "AI 提示词", en: "AI Prompts" };
const CAT_UI_COMPONENT: LocalizedText = { zh: "UI 组件", en: "UI Components" };
const CAT_MOTION_VISUAL: LocalizedText = { zh: "动效与视觉", en: "Motion & Visual" };
const CAT_BRAND_TYPE: LocalizedText = { zh: "字体与品牌", en: "Type & Brand" };

export const BROWSER_INSPIRATION_CATEGORIES: readonly BrowserInspirationCategoryDef[] = [
  { id: "all", label: { zh: "全部", en: "All" } },
  { id: "full-site", label: CAT_FULL_SITE },
  { id: "module", label: CAT_MODULE },
  { id: "ai-prompt", label: CAT_AI_PROMPT },
  { id: "ui-component", label: CAT_UI_COMPONENT },
  { id: "motion-visual", label: CAT_MOTION_VISUAL },
  { id: "brand-type", label: CAT_BRAND_TYPE },
];

export const BROWSER_INSPIRATION_SITES: readonly BrowserInspirationSite[] = [
  // 1. Full Sites (6)
  {
    id: "land-book",
    name: "Land-book",
    url: "https://land-book.com",
    domain: "land-book.com",
    category: "full-site",
    categoryLabel: CAT_FULL_SITE,
    summary: {
      zh: "精选高水准着陆页与网站画廊，涵盖产品官网、SaaS 与个人作品集。",
      en: "Curated gallery of high-craft landing pages and websites across products, SaaS, and portfolios.",
    },
    mark: "LB",
    bg: "#141518",
    fg: "#FFFFFF",
  },
  {
    id: "godly",
    name: "Godly",
    url: "https://godly.website",
    domain: "godly.website",
    category: "full-site",
    categoryLabel: CAT_FULL_SITE,
    summary: {
      zh: "汇聚获奖创意网站，展示出众的动效、字体排印与视觉工艺。",
      en: "Award-winning creative websites showcasing standout motion, typography, and visual craft.",
    },
    mark: "✦",
    bg: "#18191C",
    fg: "#F0B699",
  },
  {
    id: "recent-design",
    name: "Recent.design",
    url: "https://recent.design",
    domain: "recent.design",
    category: "full-site",
    categoryLabel: CAT_FULL_SITE,
    summary: {
      zh: "持续更新的网页设计灵感库，聚焦现代与前沿视觉审美。",
      en: "Continuously updated web design gallery focused on modern, cutting-edge aesthetics.",
    },
    mark: "Rc",
    bg: "#F4F2F7",
    fg: "#141518",
  },
  {
    id: "landdding",
    name: "Landdding",
    url: "https://landdding.com",
    domain: "landdding.com",
    category: "full-site",
    categoryLabel: CAT_FULL_SITE,
    summary: {
      zh: "高转化、高质感的产品落地页参考，聚焦首屏表现与叙事结构。",
      en: "High-converting, polished product landing page references for hero sections and storytelling.",
    },
    mark: "Ld",
    bg: "#2563EB",
    fg: "#FFFFFF",
  },
  {
    id: "modulify-templates",
    name: "Modulify Templates",
    url: "https://modulify.ai/templates",
    domain: "modulify.ai/templates",
    category: "full-site",
    categoryLabel: CAT_FULL_SITE,
    summary: {
      zh: "免费现代整站网页模板，覆盖多样化业务场景。",
      en: "Free modern full-site web templates covering diverse business scenarios.",
    },
    badge: { zh: "免费模板", en: "Free templates" },
    mark: "MT",
    bg: "#4F46E5",
    fg: "#FFFFFF",
  },
  {
    id: "on-design",
    name: "On.design",
    url: "https://on.design",
    domain: "on.design",
    category: "full-site",
    categoryLabel: CAT_FULL_SITE,
    summary: {
      zh: "设计师与创意团队作品展示平台，聚焦前沿网页与数字设计趋势。",
      en: "Designer and creative team showcase highlighting the latest web and digital design trends.",
    },
    mark: "On",
    bg: "#0F766E",
    fg: "#FFFFFF",
  },

  // 2. Page Sections (4)
  {
    id: "cta-gallery",
    name: "CTA Gallery",
    url: "https://cta.gallery",
    domain: "cta.gallery",
    category: "module",
    categoryLabel: CAT_MODULE,
    summary: {
      zh: "精选行动号召（CTA）区块：包含按钮、定价卡片与注册转化模块。",
      en: "Curated call-to-action sections: buttons, pricing cards, and signup conversion blocks.",
    },
    mark: "CT",
    bg: "#EA580C",
    fg: "#FFFFFF",
  },
  {
    id: "footer-design",
    name: "Footer Design",
    url: "https://footer.design",
    domain: "footer.design",
    category: "module",
    categoryLabel: CAT_MODULE,
    summary: {
      zh: "精选设计考究的网页页脚合集，聚焦收尾布局与信息密度。",
      en: "Collection of well-crafted website footers for clean closing layouts and information density.",
    },
    badge: { zh: "精选", en: "Featured" },
    mark: "Ft",
    bg: "#1F2937",
    fg: "#FFFFFF",
  },
  {
    id: "scrolltide-shaders",
    name: "Scrolltide Shaders",
    url: "https://scrolltide.co/shaders",
    domain: "scrolltide.co/shaders",
    category: "module",
    categoryLabel: CAT_MODULE,
    summary: {
      zh: "200+ 动态首屏着色器背景，含代码、视频及静态参考。",
      en: "200+ animated hero shader backgrounds with code, video, and static references.",
    },
    badge: { zh: "200+ 动效", en: "200+ Motion" },
    mark: "Sh",
    bg: "#312E81",
    fg: "#C7BEDB",
  },
  {
    id: "backgrounds-supply",
    name: "Backgrounds.supply",
    url: "https://backgrounds.supply",
    domain: "backgrounds.supply",
    category: "module",
    categoryLabel: CAT_MODULE,
    summary: {
      zh: "精选背景纹理、渐变与氛围质感，适用于网页与产品设计。",
      en: "Curated background textures, gradients, and atmospheric surfaces for web and product design.",
    },
    mark: "Bg",
    bg: "#FFF0EB",
    fg: "#E85D3F",
  },

  // 3. AI Prompts (3)
  {
    id: "motionsites",
    name: "MotionSites",
    url: "https://motionsites.ai",
    domain: "motionsites.ai",
    category: "ai-prompt",
    categoryLabel: CAT_AI_PROMPT,
    summary: {
      zh: "800+ 精选动效网页与高水准视觉复刻提示词。",
      en: "800+ curated website prompts for animated pages and high-craft visual replication.",
    },
    badge: { zh: "800+ 提示词", en: "800+ Prompts" },
    mark: "MS",
    bg: "#141518",
    fg: "#C7BEDB",
  },
  {
    id: "scrolltide",
    name: "Scrolltide",
    url: "https://scrolltide.co",
    domain: "scrolltide.co",
    category: "ai-prompt",
    categoryLabel: CAT_AI_PROMPT,
    summary: {
      zh: "600+ 包含 3D 元素与滚动动效的网站提示词，可直接复制给 AI 使用。",
      en: "600+ website prompts featuring 3D elements and scroll effects ready to copy into AI.",
    },
    badge: { zh: "600+ 提示词", en: "600+ Prompts" },
    mark: "ST",
    bg: "#0F172A",
    fg: "#38BDF8",
  },
  {
    id: "motionin-design",
    name: "MotionIn Design",
    url: "https://motionin.design",
    domain: "motionin.design",
    category: "ai-prompt",
    categoryLabel: CAT_AI_PROMPT,
    summary: {
      zh: "精选单句提示词生成的动态网页示例合集。",
      en: "Curated examples of dynamic websites generated from a single prompt.",
    },
    badge: { zh: "提示词", en: "Prompt" },
    mark: "MI",
    bg: "#7C3AED",
    fg: "#FFFFFF",
  },

  // 4. UI Components (5)
  {
    id: "21st-dev",
    name: "21st.dev",
    url: "https://21st.dev",
    domain: "21st.dev",
    category: "ui-component",
    categoryLabel: CAT_UI_COMPONENT,
    summary: {
      zh: "由社区维护的可复制 React 与 Tailwind UI 组件库。",
      en: "Community-maintained library of copyable React and Tailwind UI components.",
    },
    mark: "21",
    bg: "#111827",
    fg: "#FFFFFF",
  },
  {
    id: "aceternity-ui",
    name: "Aceternity UI",
    url: "https://ui.aceternity.com",
    domain: "ui.aceternity.com",
    category: "ui-component",
    categoryLabel: CAT_UI_COMPONENT,
    summary: {
      zh: "富有视觉冲击力的动态交互组件，适合科技与 AI 产品展示。",
      en: "High-impact animated interactive components suited for tech and AI product showcases.",
    },
    mark: "Ac",
    bg: "#18181B",
    fg: "#A5B4FC",
  },
  {
    id: "magic-ui",
    name: "Magic UI",
    url: "https://magicui.design",
    domain: "magicui.design",
    category: "ui-component",
    categoryLabel: CAT_UI_COMPONENT,
    summary: {
      zh: "专为产品落地页打造的精致动效组件与微交互方案。",
      en: "Polished animated components and micro-interactions built for product landing pages.",
    },
    mark: "Mg",
    bg: "#4338CA",
    fg: "#FDE68A",
  },
  {
    id: "scrolltide-components",
    name: "Scrolltide Components",
    url: "https://scrolltide.co/components",
    domain: "scrolltide.co/components",
    category: "ui-component",
    categoryLabel: CAT_UI_COMPONENT,
    summary: {
      zh: "开箱即用的网页区块与 UI 模块，助你快速拼装现代界面。",
      en: "Ready-to-use web sections and UI blocks for assembling modern interfaces quickly.",
    },
    mark: "SC",
    bg: "#0369A1",
    fg: "#FFFFFF",
  },
  {
    id: "beui",
    name: "BeUI",
    url: "https://beui.dev",
    domain: "beui.dev",
    category: "ui-component",
    categoryLabel: CAT_UI_COMPONENT,
    summary: {
      zh: "以动效为核心的现代网页 UI 组件合集。",
      en: "Motion-driven collection of modern Web UI components.",
    },
    mark: "Be",
    bg: "#059669",
    fg: "#FFFFFF",
  },

  // 5. Motion & Visual (7)
  {
    id: "60fps-design",
    name: "60fps.design",
    url: "https://60fps.design",
    domain: "60fps.design",
    category: "motion-visual",
    categoryLabel: CAT_MOTION_VISUAL,
    summary: {
      zh: "精选流畅移动端 UI 动效与手势转场细节画廊。",
      en: "Gallery of fluid mobile app UI motion and gesture transition details.",
    },
    mark: "60",
    bg: "#141518",
    fg: "#34D399",
  },
  {
    id: "mobbin",
    name: "Mobbin",
    url: "https://mobbin.com",
    domain: "mobbin.com",
    category: "motion-visual",
    categoryLabel: CAT_MOTION_VISUAL,
    summary: {
      zh: "真实移动端与 Web 应用的端到端 UI 截图基准库。",
      en: "Benchmark library of end-to-end UI screenshots from real-world mobile and web apps.",
    },
    mark: "Mb",
    bg: "#18191C",
    fg: "#FFFFFF",
  },
  {
    id: "wonderlist",
    name: "Wonderlist",
    url: "https://wonderlist.design",
    domain: "wonderlist.design",
    category: "motion-visual",
    categoryLabel: CAT_MOTION_VISUAL,
    summary: {
      zh: "精选高质量 Figma 设计源文件与 UI 设计资源目录。",
      en: "Curated directory of high-quality Figma files and UI design sources.",
    },
    mark: "Wl",
    bg: "#EFF6FF",
    fg: "#2563EB",
  },
  {
    id: "posts-design",
    name: "Posts.design",
    url: "https://posts.design",
    domain: "posts.design",
    category: "motion-visual",
    categoryLabel: CAT_MOTION_VISUAL,
    summary: {
      zh: "来自顶尖品牌的社交媒体视觉海报与创意贴文灵感。",
      en: "Social media visual posters and creative post inspiration from top brands.",
    },
    mark: "Po",
    bg: "#FFF1F2",
    fg: "#E11D48",
  },
  {
    id: "paper-animation",
    name: "Paper Animation",
    url: "https://paperanimation.ai",
    domain: "paperanimation.ai",
    category: "motion-visual",
    categoryLabel: CAT_MOTION_VISUAL,
    summary: {
      zh: "纸艺拼贴与触感动画风格参考及创作工具。",
      en: "Paper-craft collage and tactile animation style references and creation tools.",
    },
    mark: "Pa",
    bg: "#FEF3C7",
    fg: "#B45309",
  },
  {
    id: "sceneai",
    name: "SceneAI",
    url: "https://sceneai.art",
    domain: "sceneai.art",
    category: "motion-visual",
    categoryLabel: CAT_MOTION_VISUAL,
    summary: {
      zh: "精选 AI 视觉提示词库，快速获取构图与风格关键词。",
      en: "Curated AI visual prompt library for quick composition and style keywords.",
    },
    mark: "Sc",
    bg: "#6D28D9",
    fg: "#FFFFFF",
  },
  {
    id: "modulify",
    name: "Modulify",
    url: "https://modulify.ai",
    domain: "modulify.ai",
    category: "motion-visual",
    categoryLabel: CAT_MOTION_VISUAL,
    summary: {
      zh: "AI 驱动的模块化建站与 Vibe Coding 创意工作流工具。",
      en: "AI-powered modular website builder and Vibe Coding creative workflow tool.",
    },
    badge: { zh: "工具", en: "Tool" },
    mark: "Mo",
    bg: "#1E293B",
    fg: "#F0B699",
  },

  // 6. Type & Brand (4)
  {
    id: "fontshare",
    name: "Fontshare",
    url: "https://fontshare.com",
    domain: "fontshare.com",
    category: "brand-type",
    categoryLabel: CAT_BRAND_TYPE,
    summary: {
      zh: "100+ 专业级字体，个人与商用均免费。",
      en: "100+ professional-grade fonts, all free for personal and commercial use.",
    },
    badge: { zh: "免费可商用", en: "Free commercial" },
    mark: "Fs",
    bg: "#141518",
    fg: "#FFFFFF",
  },
  {
    id: "fontinlogo",
    name: "Font in Logo",
    url: "https://fontinlogo.com",
    domain: "fontinlogo.com",
    category: "brand-type",
    categoryLabel: CAT_BRAND_TYPE,
    summary: {
      zh: "快速检索知名品牌 Logo 所使用的字体与字重搭配。",
      en: "Quickly look up typefaces and font pairings used in well-known brand logos.",
    },
    mark: "Fi",
    bg: "#F3F2EE",
    fg: "#1F2328",
  },
  {
    id: "iconly",
    name: "Iconly",
    url: "https://iconly.design",
    domain: "iconly.design",
    category: "brand-type",
    categoryLabel: CAT_BRAND_TYPE,
    summary: {
      zh: "风格统一、制作精良的现代产品图标集与视觉参考。",
      en: "Cohesive, finely crafted modern product icon sets and visual references.",
    },
    mark: "Ic",
    bg: "#2563EB",
    fg: "#DBEAFE",
  },
  {
    id: "logotouse",
    name: "LogoToUse",
    url: "https://logotouse.com",
    domain: "logotouse.com",
    category: "brand-type",
    categoryLabel: CAT_BRAND_TYPE,
    summary: {
      zh: "极简几何与现代科技感 Logo 标识参考。",
      en: "Minimal geometric and modern tech logo mark references.",
    },
    mark: "Lo",
    bg: "#D33A2C",
    fg: "#FFFFFF",
  },
];

const LOCAL_FILE_EXT_RE =
  /\.(?:html?|htm|md|markdown|json|ya?ml|txt|csv|tsx?|jsx?|css|svg|png|jpe?g|webp|gif|pdf|pptx?)$/i;

function looksLikeHostSegment(raw: string): boolean {
  const hostPart = raw.split(/[/?#]/, 1)[0]?.trim() ?? "";
  if (!hostPart) return false;
  if (/^localhost(?::\d+)?$/i.test(hostPart)) return true;
  if (/^\[::1\](?::\d+)?$/.test(hostPart)) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?$/.test(hostPart)) return true;
  // Require a dot inside the host segment itself (never a path suffix like `outputs/pages/foo.html`)
  // and exclude bare filenames like `index.html`.
  const hostWithoutPort = hostPart.replace(/:\d+$/, "");
  if (!hostWithoutPort.includes(".")) return false;
  if (LOCAL_FILE_EXT_RE.test(hostWithoutPort)) return false;
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(hostWithoutPort);
}

export function resolveBrowserAddressInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (!/\s/.test(trimmed) && looksLikeHostSegment(trimmed)) {
    return `https://${trimmed}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}
