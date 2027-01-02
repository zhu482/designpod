import type {
  WebInspirationItem,
  WebInspirationPlatform,
  WebInspirationResponse,
  WebInspirationTone,
  WebInspirationWebScope,
} from "@designpod/canvas-contracts/inspiration";
import { bestEffort } from "@designpod/logging/best-effort";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  BarChart3,
  Film,
  Globe,
  Image as ImageIcon,
  Layers,
  LoaderCircle,
  Pipette,
  Play,
  Presentation,
  RefreshCw,
} from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DesignSystemColorHue } from "../../../components/design-system/design-system-filters";
import {
  DESIGN_SYSTEM_HUE_OPTIONS,
  DESIGN_SYSTEM_STYLE_OPTIONS,
} from "../../../components/design-system/design-system-filters";
import {
  InspirationColumnTailSkeletons,
  InspirationMasonrySkeleton,
  InspirationTopProgressBar,
  ProgressiveGalleryImage,
} from "../../../components/inspiration/InspirationLoadingPrimitives";
import {
  PrefetchPageBuffer,
  shouldAutoPrefetch,
  warmImageUrls,
} from "../../../components/inspiration/inspiration-prefetch";
import { useInfiniteScrollSentinel } from "../../../components/inspiration/use-infinite-scroll-sentinel";
import { resolveGalleryImageSources } from "../../../lib/loom/gallery-image-url";
import { loomInspirationApi } from "../../../lib/loom/loom-api-client";
import type { ExploreChannelOption, ExploreSegmentedOption } from "./LoomExploreFilterSidebar";
import {
  ExploreBrandHueRow,
  ExploreChannelGroup,
  ExploreFilterGrid,
  ExploreFilterPill,
  ExploreFilterSection,
  ExploreSegmentedBar,
  LoomExploreFilterSidebar,
  resolveExploreLabel,
} from "./LoomExploreFilterSidebar";
import { GalleryCardBottomAction } from "./LoomGalleryCardOverlay";
import { LoomWebDetailModal } from "./LoomWebDetailModal";

export type GalleryChannel = "visual" | "web" | "dataviz" | "slides" | "design-system" | "motion";
export type PresentationSubScope = "slides" | "dataviz";

export const GALLERY_CHANNEL_OPTIONS: readonly ExploreChannelOption<GalleryChannel>[] = [
  { id: "visual", label: msg`Visual Gallery`, icon: ImageIcon, testId: "gallery-channel-visual" },
  { id: "web", label: msg`UI Inspiration`, icon: Globe, testId: "gallery-channel-web" },
  {
    id: "slides",
    label: msg({ id: "gallery.channel.presentations", message: "Presentations" }),
    zhFallback: "\u6f14\u793a",
    icon: Presentation,
    testId: "gallery-channel-slides",
  },
  {
    id: "motion",
    label: msg`Motion`,
    zhFallback: "\u52a8\u6548\u7075\u611f",
    icon: Film,
    testId: "gallery-channel-motion",
  },
];

function computeWebColumnCount(width: number, isMobileView: boolean): number {
  if (isMobileView) {
    if (width >= 1380) return 5;
    if (width >= 960) return 4;
    if (width >= 600) return 3;
    return 2;
  }
  if (width >= 1380) return 4;
  if (width >= 960) return 3;
  if (width >= 600) return 2;
  return 1;
}

let lastMeasuredWebContainerWidth = 0;

function estimateInitialWebColumnCount(isMobileView: boolean): number {
  if (lastMeasuredWebContainerWidth > 0) {
    return computeWebColumnCount(lastMeasuredWebContainerWidth, isMobileView);
  }
  if (typeof window !== "undefined") {
    // Main waterfall sits beside the 56px app rail and 256px filter sidebar.
    const estimatedWidth = Math.max(360, window.innerWidth - 312);
    return computeWebColumnCount(estimatedWidth, isMobileView);
  }
  return isMobileView ? 4 : 3;
}

const webInspirationCache = new Map<string, WebInspirationResponse>();
const WEB_INSPIRATION_SNAPSHOT_KEY = "dp:web-insp-first-page:v1";
const WEB_INSPIRATION_SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const WEB_INSPIRATION_SNAPSHOT_MAX_ENTRIES = 8;

interface PersistedWebSnapshotRecord {
  readonly at: number;
  readonly response: WebInspirationResponse;
}

function readPersistedWebSnapshot(cacheKey: string): WebInspirationResponse | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(WEB_INSPIRATION_SNAPSHOT_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as Record<string, PersistedWebSnapshotRecord>;
    const entry = store?.[cacheKey];
    if (
      !entry ||
      typeof entry.at !== "number" ||
      Date.now() - entry.at > WEB_INSPIRATION_SNAPSHOT_MAX_AGE_MS ||
      !Array.isArray(entry.response?.items) ||
      entry.response.items.length === 0 ||
      entry.response.refreshing
    ) {
      return null;
    }
    return entry.response;
  } catch {
    return null;
  }
}

function writePersistedWebSnapshot(cacheKey: string, response: WebInspirationResponse): void {
  if (typeof window === "undefined" || response.refreshing || response.items.length === 0) return;
  try {
    const raw = window.localStorage.getItem(WEB_INSPIRATION_SNAPSHOT_KEY);
    const store: Record<string, PersistedWebSnapshotRecord> = raw
      ? (JSON.parse(raw) as Record<string, PersistedWebSnapshotRecord>)
      : {};
    store[cacheKey] = { at: Date.now(), response };
    const entries = Object.entries(store);
    if (entries.length > WEB_INSPIRATION_SNAPSHOT_MAX_ENTRIES) {
      entries.sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0));
      const trimmed: Record<string, PersistedWebSnapshotRecord> = {};
      for (const [k, v] of entries.slice(0, WEB_INSPIRATION_SNAPSHOT_MAX_ENTRIES)) {
        trimmed[k] = v;
      }
      window.localStorage.setItem(WEB_INSPIRATION_SNAPSHOT_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(WEB_INSPIRATION_SNAPSHOT_KEY, JSON.stringify(store));
  } catch {
    // non-fatal storage quota / privacy mode
  }
}

const warmedWebChannelLocales = new Set<string>();

/**
 * Background pre-warms default first-page feeds and first-fold CDN thumbnails for Presentations
 * (slides & dataviz) and UI Inspiration (sections & desktop apps) so channel switches open at 0ms.
 */
export function warmWebChannelDefaults(locale: string): void {
  if (!shouldAutoPrefetch()) return;
  const safeLocale = locale || "en";
  if (warmedWebChannelLocales.has(safeLocale)) return;
  warmedWebChannelLocales.add(safeLocale);

  const targets: Array<{
    readonly feedKey: "slides" | "dataviz" | "web";
    readonly query: Record<string, unknown>;
    readonly load: () => Promise<WebInspirationResponse>;
    readonly warmCount: number;
  }> = [
    {
      feedKey: "slides",
      query: { sort: "score", offset: 0, limit: 36 },
      load: () =>
        loomInspirationApi.searchSlidesInspiration({ sort: "score", offset: 0, limit: 36 }),
      warmCount: 12,
    },
    {
      feedKey: "web",
      query: { platform: "web", webScope: "section", sort: "score", offset: 0, limit: 36 },
      load: () =>
        loomInspirationApi.searchWebInspiration({
          platform: "web",
          webScope: "section",
          sort: "score",
          offset: 0,
          limit: 36,
        }),
      warmCount: 12,
    },
    {
      feedKey: "web",
      query: { platform: "web", webScope: "b-end", sort: "score", offset: 0, limit: 36 },
      load: () =>
        loomInspirationApi.searchWebInspiration({
          platform: "web",
          webScope: "b-end",
          sort: "score",
          offset: 0,
          limit: 36,
        }),
      warmCount: 8,
    },
    {
      feedKey: "dataviz",
      query: { sort: "score", offset: 0, limit: 36 },
      load: () =>
        loomInspirationApi.searchDatavizInspiration({ sort: "score", offset: 0, limit: 36 }),
      warmCount: 8,
    },
  ];

  for (const target of targets) {
    const cacheKey = `${target.feedKey}:${safeLocale}:${JSON.stringify(target.query)}`;
    const existing = webInspirationCache.get(cacheKey);
    if (existing && !existing.refreshing && existing.items.length > 0) {
      warmImageUrls(
        existing.items.map((it) => resolveGalleryImageSources(it.thumbnailUrl).primary),
        { maxCount: target.warmCount },
      );
      continue;
    }
    void bestEffort(
      `inspiration.warm.${target.feedKey}`,
      target.load().then((res) => {
        if (!res || res.refreshing || res.items.length === 0) return;
        webInspirationCache.set(cacheKey, res);
        writePersistedWebSnapshot(cacheKey, res);
        warmImageUrls(
          res.items.map((it) => resolveGalleryImageSources(it.thumbnailUrl).primary),
          { maxCount: target.warmCount },
        );
      }),
    );
  }
}

/**
 * Maps canonical Chinese backend bucket values (escaped as `\uXXXX` to keep UI source free of
 * raw CJK literals) to Lingui MessageDescriptors so filter pills and card badges render in the
 * active UI locale while preserving the canonical `value` sent to the API.
 */
const WEB_BUCKET_LABEL_DESCRIPTORS: Readonly<Record<string, MessageDescriptor>> = {
  // Full-site categories
  "AI \u4e0e\u79d1\u6280": msg`AI & Tech`, // AI 与科技
  "AI \u4ea7\u54c1": msg`AI Products`, // AI 产品
  "SaaS \u5de5\u5177": msg`SaaS Tools`, // SaaS 工具
  "SaaS \u5e94\u7528": msg`SaaS Apps`, // SaaS 应用
  "\u521b\u610f\u673a\u6784": msg`Creative Agency`, // 创意机构
  "\u4e2a\u4eba\u4f5c\u54c1\u96c6": msg`Personal Portfolio`, // 个人作品集
  "\u4f5c\u54c1\u96c6": msg`Portfolio`, // 作品集
  "\u7535\u5546\u6d88\u8d39": msg`E-commerce & Consumer`, // 电商消费
  "\u7535\u5546\u4e0e\u6d88\u8d39": msg`E-commerce & Consumer`, // 电商与消费
  "\u6587\u5316\u5185\u5bb9": msg`Culture & Media`, // 文化内容
  "\u91d1\u878d\u4e0e\u7a7a\u95f4": msg`Finance & Spatial`, // 金融与空间
  "\u5f00\u53d1\u4e0e\u79d1\u6280": msg`Dev & Tech`, // 开发与科技
  "\u91d1\u878d\u4e0e Web3": msg`Finance & Web3`, // 金融与 Web3
  "\u5efa\u7ad9\u6a21\u677f": msg`Site Templates`, // 建站模板
  "\u5065\u5eb7\u4e0e\u751f\u6d3b": msg`Health & Lifestyle`, // 健康与生活
  "\u6559\u80b2\u4e0e\u5185\u5bb9": msg`Education & Media`, // 教育与内容
  "\u5efa\u7b51\u4e0e\u7a7a\u95f4": msg`Architecture & Spatial`, // 建筑与空间
  "\u4ea7\u54c1\u843d\u5730\u9875": msg`Product Landing`, // 产品落地页
  "\u5b98\u7f51\u54c1\u724c": msg`Brand Website`, // 官网品牌

  // Web section categories
  "Hero \u9996\u5c4f": msg`Hero Section`, // Hero 首屏
  "\u5bfc\u822a\u680f": msg`Navigation Bar`, // 导航栏
  "\u7279\u6027\u4e0e Bento": msg`Features & Bento`, // 特性与 Bento
  "Bento \u7f51\u683c": msg`Bento Grid`, // Bento 网格
  "\u7279\u6027\u5c55\u793a": msg`Feature Showcase`, // 特性展示
  "\u5b9a\u4ef7\u9875": msg`Pricing`, // 定价页
  "CTA \u53ec\u5524": msg`Call to Action`, // CTA 召唤
  "CTA \u884c\u52a8\u53ec\u5524": msg`Call to Action`, // CTA 行动召唤
  "\u9875\u811a": msg`Footer`, // 页脚
  "\u7528\u6237\u8bc4\u4ef7": msg`Testimonials`, // 用户评价
  "\u7528\u6237\u8bc4\u4ef7\u4e0e\u4fe1\u4efb": msg`Testimonials & Trust`, // 用户评价与信任
  "FAQ \u4e0e\u8868\u5355": msg`FAQ & Forms`, // FAQ 与表单
  "FAQ \u4e0e\u8868\u5355\u8054\u7cfb": msg`FAQ & Contact`, // FAQ 与表单联系
  "404 \u4e0e\u7a7a\u72b6\u6001": msg`404 & Empty States`, // 404 与空状态
  "404 / \u7a7a\u72b6\u6001": msg`404 & Empty States`, // 404 / 空状态
  "\u80cc\u666f\u4e0e Shader": msg`Backgrounds & Shaders`, // 背景与 Shader
  "\u52a8\u6001 Shader": msg`Animated Shaders`, // 动态 Shader
  "\u80cc\u666f\u7eb9\u7406": msg`Background Textures`, // 背景纹理

  // App categories (desktop & mobile unified)
  "AI \u667a\u80fd": msg`AI & Agents`,
  "\u6548\u7387\u534f\u4f5c": msg`Productivity`,
  "\u5546\u4e1a\u6570\u636e": msg`Business & Analytics`,
  "\u793e\u4ea4\u5f71\u97f3": msg`Social & Media`,
  "\u521b\u4f5c\u5de5\u5177": msg`Creative & Dev`,
  "\u91d1\u878d\u7406\u8d22": msg`Finance & Crypto`,
  "\u5065\u5eb7\u6559\u80b2": msg`Health & Education`,
  "\u6d88\u8d39\u751f\u6d3b": msg`Consumer & Lifestyle`,

  // Web B2B / module categories (legacy fallback labels)
  "\u4eea\u8868\u76d8\u5de5\u4f5c\u53f0": msg`Dashboard & Workspace`, // 仪表盘工作台
  "\u6570\u636e\u8868\u683c": msg`Data Tables`, // 数据表格
  "\u7f16\u8f91\u5668\u753b\u5e03": msg`Editor & Canvas`, // 编辑器画布
  "\u8bbe\u7f6e\u4e0e\u8d26\u5355": msg`Settings & Billing`, // 设置与账单
  "\u767b\u5f55\u4e0e\u5f15\u5bfc": msg`Auth & Onboarding`, // 登录与引导
  "\u767b\u5f55\u4e0e\u6ce8\u518c": msg`Sign In & Sign Up`, // 登录与注册
  "\u5f39\u7a97\u4e0e\u7b5b\u9009": msg`Modals & Filters`, // 弹窗与筛选
  "\u7a7a\u72b6\u6001\u8868\u5355": msg`Empty States & Forms`, // 空状态表单
  "\u5173\u4e8e\u4e0e\u56e2\u961f": msg`About & Team`, // 关于与团队
  "OG \u793e\u4ea4\u5361\u7247": msg`OG Social Cards`, // OG 社交卡片
  "\u54c1\u724c\u793e\u5a92\u89c6\u89c9": msg`Brand Social Visuals`, // 品牌社媒视觉
  "3D \u4e0e\u52a8\u6548": msg`3D & Motion`, // 3D 与动效
  "UI \u4ea4\u4e92\u7ec4\u4ef6": msg`UI Components`, // UI 交互组件
  "\u79fb\u52a8\u7aef\u754c\u9762": msg`Mobile UI`, // 移动端界面
  "\u56fe\u6807\u5b57\u4f53\u4e0e\u54c1\u724c": msg`Icons, Type & Brand`, // 图标字体与品牌

  // Mobile categories
  "\u9996\u9875\u6838\u5fc3\u9875": msg`Home & Core`, // 首页核心页
  "\u4ea4\u4e92\u5fae\u52a8\u6548": msg`Micro-interactions`, // 交互微动效
  "\u5f15\u5bfc\u4e0e\u767b\u5f55": msg`Onboarding & Auth`, // 引导与登录
  "\u4ed8\u8d39\u5899\u8ba2\u9605": msg`Paywall & Subscription`, // 付费墙订阅
  "AI \u4e0e\u5bf9\u8bdd": msg`AI & Chat`, // AI 与对话
  "\u4e2a\u4eba\u4e0e\u8bbe\u7f6e": msg`Profile & Settings`, // 个人与设置
  "\u641c\u7d22\u4e0e\u53d1\u73b0": msg`Search & Discovery`, // 搜索与发现

  // Brand inspiration categories
  "\u65b0\u54c1\u4e0e\u529f\u80fd\u53d1\u5e03": msg`Launches & Features`, // 新品与功能发布
  "\u54c1\u724c\u4e0e\u6d3b\u52a8\u6d77\u62a5": msg`Brand & Event Posters`, // 品牌与活动海报
  "\u6570\u636e\u4e0e\u878d\u8d44\u91cc\u7a0b\u7891": msg`Metrics & Funding`, // 数据与融资里程碑
  "OG \u793e\u4ea4\u5206\u4eab\u5361": msg`OG Share Cards`, // OG 社交分享卡
  "\u5c01\u9762\u4e0e\u793e\u5a92\u5934\u56fe": msg`Covers & Social Banners`, // 封面与社媒头图
  "Logo \u4e0e\u5b57\u4f53": msg`Logos & Typography`, // Logo 与字体

  // Dataviz & Diagram categories
  "\u6298\u7ebf / \u9762\u79ef\u56fe": msg`Line & Area`, // 折线 / 面积图
  "\u67f1\u72b6 / \u6761\u5f62\u56fe": msg`Bar & Column`, // 柱状 / 条形图
  "\u73af\u5f62 / \u997c\u56fe": msg`Donut & Pie`, // 环形 / 饼图
  "KPI \u6307\u6807\u5361": msg`KPI Metric Cards`, // KPI 指标卡
  "\u8fdb\u5ea6\u6761 / \u4eea\u8868\u76d8": msg`Progress & Gauges`, // 进度条 / 仪表盘
  "\u6851\u57fa / \u6f0f\u6597\u56fe": msg`Sankey & Funnel`, // 桑基 / 漏斗图
  "\u70ed\u529b / \u77e9\u9635\u56fe": msg`Heatmaps & Matrices`, // 热力 / 矩阵图
  "\u6563\u70b9 / \u6c14\u6ce1\u56fe": msg`Scatter & Bubble`, // 散点 / 气泡图
  "\u96f7\u8fbe / \u6781\u5750\u6807": msg`Radar & Polar`, // 雷达 / 极坐标
  "\u6570\u636e\u660e\u7ec6\u8868": msg`Data Tables`, // 数据明细表
  "\u5730\u7406 / \u5730\u56fe\u53ef\u89c6\u5316": msg`Geo & Maps`, // 地理 / 地图可视化
  "\u7ec4\u5408\u4fe1\u606f\u56fe": msg`Multi-Chart Infographics`, // 组合信息图
  "\u67b6\u6784\u4e0e\u6d41\u7a0b\u56fe": msg`Architecture & Diagrams`, // 架构与流程图

  // PPT Slides categories (9 roles)
  "\u5c01\u9762 / \u7ae0\u8282\u8fc7\u6e21": msg`Cover & Section`,
  "\u6838\u5fc3\u6307\u6807 / KPI": msg`KPI & Metrics`,
  "\u6570\u636e\u56fe\u8868": msg`Data Charts`,
  "\u5bf9\u6bd4 / \u77e9\u9635": msg`Comparison & Matrix`,
  "\u8981\u70b9 / Bento \u5361\u7247": msg`Features & Bento`,
  "\u4ea7\u54c1 / \u6848\u4f8b\u5c55\u793a": msg`Product & Case Study`,
  "\u67b6\u6784 / \u6d41\u7a0b\u62c6\u89e3": msg`Architecture & Process`,
  "\u8def\u7ebf\u56fe / \u65f6\u95f4\u8f74": msg`Roadmap & Timeline`,
  "\u89c2\u70b9\u5ba3\u8a00 / \u7ed3\u5c3e": msg`Statement & Closing`,

  // PPT Slides aesthetics (6 styles)
  "\u56fd\u9645\u745e\u58eb\u7f51\u683c": msg`Swiss International`,
  "\u5f53\u4ee3\u7f16\u8f91\u793e\u8bba": msg`Contemporary Editorial`,
  "\u79d1\u6280\u53d1\u5e03\u4f1a": msg`Keynote Minimal`,
  "\u5de5\u7a0b\u84dd\u56fe": msg`Technical Schematic`,
  "\u5148\u950b\u54c1\u724c\u89c6\u89c9": msg`Bold Brand`,
  "\u9759\u5962\u753b\u518c": msg`Quiet Luxury`,

  // Visual styles
  "\u6781\u7b80\u514b\u5236": msg`Minimalist`, // 极简克制
  "\u6781\u7b80\u7559\u767d": msg`Minimalist`, // 极简留白
  "\u7f16\u8f91\u6742\u5fd7": msg`Editorial`, // 编辑杂志
  "\u79d1\u6280\u672a\u6765": msg`Futuristic Tech`, // 科技未来
  "\u6697\u9ed1\u79d1\u6280": msg`Dark Tech`, // 暗黑科技
  "\u521b\u610f\u52a8\u6548": msg`Creative Motion`, // 创意动效
  "3D \u7acb\u4f53": msg`3D & Spatial`, // 3D 立体
  "\u6bdb\u73bb\u7483": msg`Frosted Glass`, // 毛玻璃
  "\u63d2\u753b\u8da3\u5473": msg`Playful Illustration`, // 插画趣味
  "\u8272\u5f69\u9c9c\u660e": msg`Vibrant Color`, // 色彩鲜明
  "\u590d\u53e4\u5370\u5237": msg`Retro Print`, // 复古印刷
  "\u590d\u53e4\u6392\u7248": msg`Retro Typography`, // 复古排版

  // Industries
  "\u91d1\u878d": msg`Finance`, // 金融
  "\u7535\u5546": msg`E-commerce`, // 电商
  "\u793e\u4ea4": msg`Social`, // 社交
  "\u51fa\u884c": msg`Mobility`, // 出行
  "\u5065\u5eb7": msg`Health`, // 健康
  "\u6548\u7387\u5de5\u5177": msg`Productivity`, // 效率工具
  "\u5a92\u4f53\u5185\u5bb9": msg`Media & Content`, // 媒体内容
  "\u521b\u610f\u8bbe\u8ba1": msg`Creative Design`, // 创意设计
};

const DESIGN_SYSTEM_STYLE_ZH_FALLBACK: Readonly<Record<string, string>> = {
  minimal: "\u6781\u7b80\u4e3b\u4e49",
  editorial: "\u7f16\u8f91\u6742\u5fd7",
  precision: "\u7cbe\u5bc6\u5de5\u7a0b",
  organic: "\u7eb8\u611f\u6709\u673a",
  "dark-glow": "\u6697\u9ed1\u5149\u5f71",
  "swiss-grid": "\u745e\u58eb\u7f51\u683c",
  "glass-3d": "\u6bdb\u73bb\u7483 \u00b7 3D",
  vibrant: "\u8272\u5f69\u9c9c\u660e",
};

const APP_STYLE_OPTIONS: readonly {
  readonly id: string;
  readonly label: MessageDescriptor;
  readonly zhFallback: string;
}[] = [
  { id: "minimalism", label: msg`Minimalism`, zhFallback: "\u6781\u7b80\u4e3b\u4e49" },
  { id: "liquid-glass", label: msg`Liquid Glass`, zhFallback: "\u6db2\u6001\u73bb\u7483" },
  { id: "soft-aurora", label: msg`Soft Aurora`, zhFallback: "\u5f25\u6563\u67d4\u5149" },
  { id: "precision-ui", label: msg`Precision UI`, zhFallback: "\u7cbe\u5bc6\u5de5\u7a0b" },
  { id: "tactile-skeuo", label: msg`Tactile Skeuo`, zhFallback: "\u8f7b\u62df\u7269" },
  { id: "editorial", label: msg`Editorial`, zhFallback: "\u7eb8\u611f\u7f16\u8f91" },
  { id: "playful-pop", label: msg`Playful Pop`, zhFallback: "\u6ce2\u666e\u649e\u8272" },
  { id: "neobrutalism", label: msg`Neobrutalism`, zhFallback: "\u65b0\u7c97\u91ce" },
];

function localizeWebBucketLabel(
  rawValue: string,
  i18n: ReturnType<typeof useLingui>["i18n"],
): string {
  const descriptor = WEB_BUCKET_LABEL_DESCRIPTORS[rawValue];
  if (!descriptor) return rawValue;
  const translated = i18n._(descriptor);
  // Before catalog extraction/translation, zh-CN falls back to descriptor.message (English);
  // keep the original Chinese bucket key in zh locales so Chinese UI never regresses.
  if (i18n.locale.toLowerCase().startsWith("zh") && translated === descriptor.message) {
    return rawValue;
  }
  return translated;
}

const WebInspirationCard = memo(function WebInspirationCard({
  item,
  index,
  extracting,
  hideExtractDesignSystem = false,
  onSelect,
  onExtractDesignSystem,
  onAddToCanvas,
}: {
  item: WebInspirationItem;
  index: number;
  extracting: boolean;
  hideExtractDesignSystem?: boolean;
  onSelect: (index: number) => void;
  onExtractDesignSystem: (item: WebInspirationItem) => void;
  onAddToCanvas?: (item: WebInspirationItem) => Promise<boolean>;
}) {
  const { t, i18n } = useLingui();
  const [loaded, setLoaded] = useState(false);
  const [broken, setBroken] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [videoActivated, setVideoActivated] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const imgSources = useMemo(
    () => resolveGalleryImageSources(item.thumbnailUrl),
    [item.thumbnailUrl],
  );
  const imgSrc = imgSources.primary;

  const previewVideo = loomInspirationApi.resolveInspirationVideoUrl(
    item.previewVideoUrl || item.videoUrl,
  );
  const hasVideo = Boolean(previewVideo) && !videoFailed;

  // Imperatively sync muted + play/pause to bypass React's `muted` attribute autoplay quirk
  // and keep the decoded video element warm in memory for instant 0ms replay on re-hover.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !hasVideo) return;
    if (hovered) {
      el.defaultMuted = true;
      el.muted = true;
      void el.play().catch(() => {
        // retry when canplay fires
      });
    } else {
      el.pause();
      setVideoPlaying(false);
    }
  }, [hasVideo, hovered, videoActivated]);

  // Lock deterministic aspect ratio before image loads so cards NEVER jump or reflow
  const lockedRatio = useMemo(() => {
    if (
      typeof item.imageWidth === "number" &&
      typeof item.imageHeight === "number" &&
      item.imageWidth > 0 &&
      item.imageHeight > 0
    ) {
      const raw = item.imageWidth / item.imageHeight;
      const minRatio = item.platform === "mobile" ? 0.55 : 0.85;
      return Math.min(2.1, Math.max(minRatio, raw));
    }
    return item.platform === "mobile" ? 9 / 16 : 16 / 10;
  }, [item.imageHeight, item.imageWidth, item.platform]);

  const eager = index < 12;
  const intrinsicHeight = Math.round(280 / lockedRatio) + 32;

  return (
    <article
      onMouseEnter={() => {
        setHovered(true);
        if (hasVideo) setVideoActivated(true);
      }}
      onMouseLeave={() => setHovered(false)}
      style={
        loaded && !eager
          ? {
              contentVisibility: "auto",
              containIntrinsicSize: `280px ${intrinsicHeight}px`,
            }
          : undefined
      }
      className="group flex min-w-0 flex-col"
    >
      <div
        className="relative w-full overflow-hidden rounded-2xl border border-border/55 bg-muted/40 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_34px_rgba(12,18,24,0.09)]"
        style={{ aspectRatio: String(lockedRatio) }}
      >
        <button
          type="button"
          onClick={() => onSelect(index)}
          aria-label={item.title}
          className="block size-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {broken ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-4 text-center text-muted-foreground/70">
              <Globe className="size-5 opacity-55" aria-hidden="true" />
              <span className="truncate text-caption">{item.sourceName}</span>
            </div>
          ) : (
            <ProgressiveGalleryImage
              primarySrc={imgSources.primary}
              fallbackSrc={imgSources.fallback}
              alt={item.title}
              colorHint={item.color}
              eager={eager}
              trackPriority={index < 6}
              className="block size-full object-cover object-top group-hover:scale-[1.015]"
              containerClassName="relative size-full overflow-hidden"
              onLoaded={() => setLoaded(true)}
              onBroken={() => {
                setBroken(true);
                setLoaded(true);
              }}
            />
          )}

          {/* Native Video Loop on Hover (stays warm once activated; fades in seamlessly on playing) */}
          {hasVideo && videoActivated ? (
            <video
              ref={videoRef}
              src={previewVideo}
              poster={imgSrc}
              loop
              muted
              playsInline
              preload="auto"
              onCanPlay={(e) => {
                if (!hovered) return;
                const el = e.currentTarget;
                el.defaultMuted = true;
                el.muted = true;
                void el.play().catch(() => {});
              }}
              onPlaying={() => setVideoPlaying(true)}
              onError={() => {
                setVideoFailed(true);
                setVideoPlaying(false);
              }}
              className={`pointer-events-none absolute inset-0 size-full object-cover object-top transition-opacity duration-200 ${
                hovered && videoPlaying ? "opacity-100" : "opacity-0"
              }`}
            />
          ) : null}

          {/* Subtle Top-Right Animated / Buffering Badge */}
          {hasVideo ? (
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-caption font-medium text-white backdrop-blur-sm transition-opacity duration-150 ${
                hovered && videoPlaying ? "opacity-0" : "opacity-100"
              }`}
            >
              {hovered && !videoPlaying ? (
                <LoaderCircle className="size-2.5 animate-spin" />
              ) : (
                <Play className="size-2.5 fill-current" />
              )}
              <span>{hovered && !videoPlaying ? t`Buffering` : t`Motion`}</span>
            </div>
          ) : null}
        </button>

        {/* Unified Bottom-Centered Primary Action */}
        {onAddToCanvas ? (
          <GalleryCardBottomAction
            label={t`Add to canvas`}
            onClick={() => {
              void onAddToCanvas(item);
            }}
          />
        ) : null}
      </div>

      {/* Pure Single-Line Footer Outside Card */}
      <div className="mt-2 flex items-center justify-between gap-2 px-1">
        <button
          type="button"
          onClick={() => onSelect(index)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          {item.color ? (
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/15"
              style={{ backgroundColor: item.color }}
            />
          ) : null}
          <span className="truncate text-body-sm font-medium text-foreground/90 group-hover:text-foreground">
            {item.title}
          </span>
        </button>
        <span className="shrink-0 text-caption text-muted-foreground">
          {localizeWebBucketLabel(item.category, i18n)}
        </span>
      </div>
    </article>
  );
});

export type GalleryChannelCounts = Partial<Record<"visual" | "web" | "slides" | "motion", number>>;

export function LoomWebInspirationView({
  mode = "web",
  initialPlatform = "web",
  initialWebScope = "section",
  initialSlidesScope = "slides",
  fullSiteCount,
  channelCounts,
  visualGalleryEnabled = true,
  searchQuery,
  sort,
  seed,
  refreshSignal,
  onSwitchChannel,
  onRefreshingChange,
  onExtractDesignSystem,
  onAddToCanvas,
}: {
  mode?: "web" | "dataviz" | "slides";
  initialPlatform?: WebInspirationPlatform;
  initialWebScope?: "all" | WebInspirationWebScope;
  initialSlidesScope?: PresentationSubScope;
  fullSiteCount?: number;
  channelCounts?: GalleryChannelCounts;
  visualGalleryEnabled?: boolean;
  searchQuery: string;
  sort: "score" | "latest" | "random";
  seed: number;
  refreshSignal: number;
  onSwitchChannel: (channel: GalleryChannel) => void;
  onRefreshingChange?: (refreshing: boolean) => void;
  onExtractDesignSystem: (item: WebInspirationItem) => Promise<void> | void;
  onAddToCanvas?: (item: WebInspirationItem) => Promise<boolean>;
}) {
  const { t, i18n } = useLingui();
  const isPresentationChannel = mode === "slides" || mode === "dataviz";
  const isWebMode = mode === "web";
  const [slidesScope, setSlidesScope] = useState<PresentationSubScope>(() =>
    mode === "dataviz" ? "dataviz" : initialSlidesScope,
  );
  const isDatavizMode = isPresentationChannel && slidesScope === "dataviz";
  const isSlidesMode = isPresentationChannel && slidesScope === "slides";
  const activeFeedKey = isPresentationChannel ? slidesScope : mode;
  const [platform, setPlatform] = useState<WebInspirationPlatform>(initialPlatform);
  const [webScope, setWebScope] = useState<"all" | WebInspirationWebScope>(() =>
    initialPlatform === "web" && initialWebScope === "all" ? "section" : initialWebScope,
  );
  const [tone, setTone] = useState<"all" | WebInspirationTone>("all");
  const [colorHue, setColorHue] = useState<DesignSystemColorHue>("");
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [style, setStyle] = useState<string | undefined>(undefined);
  const [sourceId, setSourceId] = useState<string | undefined>(undefined);
  const [categoriesExpanded, setCategoriesExpanded] = useState(false);

  const isAppCarrier = isWebMode && (platform === "mobile" || webScope === "b-end");
  const isWebsiteSectionCarrier = isWebMode && !isAppCarrier;

  const initialCacheQuery = useMemo(
    () => ({
      ...(isWebMode
        ? {
            platform,
            ...(platform === "web" && webScope !== "all" ? { webScope } : {}),
            ...(tone !== "all" ? { tone } : {}),
            ...(colorHue ? { colorHue } : {}),
          }
        : isDatavizMode || isSlidesMode
          ? {
              ...(tone !== "all" ? { tone } : {}),
            }
          : {}),
      category,
      style,
      ...(sourceId ? { sourceId } : {}),
      q: searchQuery.trim() || undefined,
      sort,
      seed: sort === "random" ? seed : undefined,
      offset: 0,
      limit: 36,
    }),
    // Only evaluated on mount to hydrate initial state without a 1-frame skeleton flash.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const initialCacheState = useMemo(() => {
    const key = `${activeFeedKey}:${i18n.locale}:${JSON.stringify(initialCacheQuery)}`;
    const mem = webInspirationCache.get(key);
    if (mem && !mem.refreshing && mem.items.length > 0) {
      return { hit: mem, fromPersisted: false };
    }
    const persisted = shouldAutoPrefetch() ? readPersistedWebSnapshot(key) : null;
    if (persisted) {
      return { hit: persisted, fromPersisted: true };
    }
    return { hit: null, fromPersisted: false };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const initialCacheHit = initialCacheState.hit;
  const initialFromPersistedRef = useRef(initialCacheState.fromPersisted);

  const [data, setData] = useState<WebInspirationResponse | null>(() => initialCacheHit);
  const [items, setItems] = useState<WebInspirationItem[]>(() =>
    initialCacheHit ? [...initialCacheHit.items] : [],
  );
  const [loading, setLoading] = useState(() => initialCacheHit === null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [extractingId, setExtractingId] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [detailOverrideItem, setDetailOverrideItem] = useState<WebInspirationItem | null>(null);
  const [columnCount, setColumnCount] = useState(() =>
    estimateInitialWebColumnCount(isWebMode && platform === "mobile"),
  );

  const extractingIdRef = useRef<string | null>(null);
  extractingIdRef.current = extractingId;

  const handleExtractDesignSystem = useCallback(
    async (item: WebInspirationItem) => {
      if (extractingIdRef.current) return;
      setExtractingId(item.id);
      try {
        await onExtractDesignSystem(item);
      } finally {
        setExtractingId((cur) => (cur === item.id ? null : cur));
      }
    },
    [onExtractDesignSystem],
  );

  const handleExtractDesignSystemSync = useCallback(
    (item: WebInspirationItem) => {
      void handleExtractDesignSystem(item);
    },
    [handleExtractDesignSystem],
  );

  const pollTimerRef = useRef<number | null>(null);
  const lastRefreshSignalRef = useRef(refreshSignal);
  const onRefreshingChangeRef = useRef(onRefreshingChange);
  onRefreshingChangeRef.current = onRefreshingChange;
  const loadingMoreRef = useRef(false);
  const loadSeqRef = useRef(0);
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const [scrollContainerEl, setScrollContainerEl] = useState<HTMLElement | null>(null);
  const setScrollContainerNode = useCallback((node: HTMLElement | null) => {
    scrollContainerRef.current = node;
    setScrollContainerEl(node);
  }, []);
  const prefetchBufferRef = useRef<PrefetchPageBuffer<WebInspirationResponse> | null>(null);
  if (!prefetchBufferRef.current) {
    prefetchBufferRef.current = new PrefetchPageBuffer<WebInspirationResponse>();
  }

  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const isMobileView = isWebMode && platform === "mobile";
    const updateCols = (width: number) => {
      if (width <= 0) return;
      lastMeasuredWebContainerWidth = width;
      const next = computeWebColumnCount(width, isMobileView);
      setColumnCount((prev) => (prev === next ? prev : next));
    };
    updateCols(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) updateCols(w);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isWebMode, platform]);

  // Stable row-major column assignment: cards never jump columns when images load or pages append
  const columns = useMemo(() => {
    const cols: Array<Array<{ item: WebInspirationItem; index: number }>> = Array.from(
      { length: columnCount },
      () => [],
    );
    for (let i = 0; i < items.length; i += 1) {
      cols[i % columnCount]!.push({ item: items[i]!, index: i });
    }
    return cols;
  }, [columnCount, items]);

  const PAGE_SIZE = 36;

  const loadWebItems = useCallback(
    async (opts?: {
      silent?: boolean;
      forceRefresh?: boolean;
      append?: boolean;
      offset?: number;
    }) => {
      const append = opts?.append === true;
      const offset = append ? (opts?.offset ?? 0) : 0;
      const buildQuery = (pageOffset: number) => ({
        ...(isWebMode
          ? {
              platform,
              ...(platform === "web" && webScope !== "all" ? { webScope } : {}),
              ...(tone !== "all" ? { tone } : {}),
              ...(colorHue ? { colorHue } : {}),
            }
          : isDatavizMode || isSlidesMode
            ? {
                ...(tone !== "all" ? { tone } : {}),
              }
            : {}),
        category,
        style,
        ...(sourceId ? { sourceId } : {}),
        q: searchQuery.trim() || undefined,
        sort,
        seed: sort === "random" ? seed : undefined,
        offset: pageOffset,
        limit: PAGE_SIZE,
      });
      const fetchChannelPage = (pageOffset: number) => {
        const pageQuery = buildQuery(pageOffset);
        return isDatavizMode
          ? loomInspirationApi.searchDatavizInspiration(pageQuery)
          : isSlidesMode
            ? loomInspirationApi.searchSlidesInspiration(pageQuery)
            : loomInspirationApi.searchWebInspiration(pageQuery);
      };
      const query = buildQuery(offset);
      const baseQueryKey = `${activeFeedKey}:${i18n.locale}:${JSON.stringify(buildQuery(0))}`;
      const cacheKey = `${activeFeedKey}:${i18n.locale}:${JSON.stringify(query)}`;

      const effectiveCapOf = (page: WebInspirationResponse): number =>
        typeof page.browsableTotal === "number"
          ? Math.min(page.total, page.browsableTotal)
          : page.total;
      const canLoadMoreFrom = (page: WebInspirationResponse, loadedCount: number): boolean => {
        if (page.hasMore === false || page.capped === true) return false;
        return loadedCount < effectiveCapOf(page);
      };

      const scheduleNextPrefetch = (loadedCount: number, page: WebInspirationResponse) => {
        if (page.refreshing || loadedCount <= 0 || !canLoadMoreFrom(page, loadedCount)) return;
        const nextToken = String(loadedCount);
        prefetchBufferRef.current?.prefetch(
          baseQueryKey,
          nextToken,
          () => fetchChannelPage(loadedCount),
          {
            onResolved: (nextPage) => {
              warmImageUrls(
                nextPage.items.map((it) => resolveGalleryImageSources(it.thumbnailUrl).primary),
                { maxCount: 20 },
              );
            },
          },
        );
      };

      if (opts?.forceRefresh) {
        webInspirationCache.clear();
        prefetchBufferRef.current?.clear();
      } else if (!opts?.silent && !append) {
        prefetchBufferRef.current?.clear();
        const hit = webInspirationCache.get(cacheKey);
        if (hit && !hit.refreshing && hit.items.length > 0) {
          loadSeqRef.current += 1;
          loadingMoreRef.current = false;
          setLoadingMore(false);
          setLoadMoreError(false);
          itemsLengthRef.current = hit.items.length;
          setData(hit);
          setItems([...hit.items]);
          setLoading(false);
          onRefreshingChangeRef.current?.(false);
          scheduleNextPrefetch(hit.items.length, hit);
          return;
        }
      }
      if (append) {
        if (loadingMoreRef.current) return;
        loadingMoreRef.current = true;
        setLoadMoreError(false);
        const alreadyWarm =
          prefetchBufferRef.current?.hasReady(baseQueryKey, String(offset)) ?? false;
        if (!alreadyWarm) {
          setLoadingMore(true);
        }
      } else {
        loadSeqRef.current += 1;
        loadingMoreRef.current = false;
        setLoadingMore(false);
        setLoadMoreError(false);
        if (!opts?.silent) {
          setLoading(true);
        }
      }
      const seq = loadSeqRef.current;
      if (opts?.forceRefresh) onRefreshingChange?.(true);
      try {
        const res = append
          ? await prefetchBufferRef.current!.consumeOrFetch(baseQueryKey, String(offset), () =>
              fetchChannelPage(offset),
            )
          : await fetchChannelPage(offset);
        if (seq !== loadSeqRef.current) return;
        let nextLoadedCount = res.items.length;
        if (!append) {
          if (!res.refreshing && res.items.length > 0) {
            webInspirationCache.set(cacheKey, res);
            if (
              !category &&
              !style &&
              !sourceId &&
              !searchQuery.trim() &&
              tone === "all" &&
              !colorHue &&
              sort === "score"
            ) {
              writePersistedWebSnapshot(cacheKey, res);
            }
            if (webInspirationCache.size > 32) {
              const oldest = webInspirationCache.keys().next().value as string | undefined;
              if (oldest !== undefined) webInspirationCache.delete(oldest);
            }
          } else {
            webInspirationCache.delete(cacheKey);
          }
          itemsLengthRef.current = res.items.length;
          setData(res);
          setItems([...res.items]);
        } else {
          nextLoadedCount = offset + res.items.length;
          const settledPage = res.items.length === 0 ? { ...res, hasMore: false } : res;
          itemsLengthRef.current = nextLoadedCount;
          setData(settledPage);
          setItems((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            const next = [...prev];
            for (const it of res.items) {
              if (!seen.has(it.id)) {
                seen.add(it.id);
                next.push(it);
              }
            }
            return next;
          });
        }
        const effectivePage = append && res.items.length === 0 ? { ...res, hasMore: false } : res;
        scheduleNextPrefetch(nextLoadedCount, effectivePage);
        onRefreshingChange?.(res.refreshing);
        if (res.refreshing && !append) {
          if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
          pollTimerRef.current = window.setTimeout(() => {
            void loadWebItems({ silent: true });
          }, 2200);
        }
      } catch {
        if (seq === loadSeqRef.current && append) {
          setLoadMoreError(true);
        }
        onRefreshingChange?.(false);
      } finally {
        if (seq === loadSeqRef.current) {
          if (append) {
            loadingMoreRef.current = false;
            setLoadingMore(false);
          } else if (!opts?.silent) {
            setLoading(false);
          }
          if (opts?.forceRefresh) onRefreshingChange?.(false);
        }
      }
    },
    [
      activeFeedKey,
      category,
      colorHue,
      i18n.locale,
      isDatavizMode,
      isSlidesMode,
      isWebMode,
      onRefreshingChange,
      platform,
      searchQuery,
      seed,
      sort,
      sourceId,
      style,
      tone,
      webScope,
    ],
  );

  useEffect(() => {
    const silentHydrate = initialFromPersistedRef.current;
    initialFromPersistedRef.current = false;
    const timer = window.setTimeout(
      () => {
        void loadWebItems(silentHydrate ? { silent: true } : undefined);
      },
      searchQuery ? 160 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [loadWebItems, searchQuery]);

  useEffect(() => {
    if (refreshSignal !== lastRefreshSignalRef.current) {
      lastRefreshSignalRef.current = refreshSignal;
      void loadWebItems({ silent: Boolean(data), forceRefresh: true });
    }
  }, [data, loadWebItems, refreshSignal]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
      prefetchBufferRef.current?.clear();
      onRefreshingChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    setSelectedIdx(null);
    scrollContainerRef.current?.scrollTo({ top: 0 });
  }, [
    category,
    colorHue,
    platform,
    searchQuery,
    slidesScope,
    sort,
    sourceId,
    style,
    tone,
    webScope,
  ]);

  const totalMatched = data?.total ?? items.length;
  const browsableCap =
    typeof data?.browsableTotal === "number"
      ? Math.min(totalMatched, data.browsableTotal)
      : totalMatched;
  const hasMore =
    data?.hasMore === false || data?.capped === true ? false : items.length < browsableCap;

  const itemsLengthRef = useRef(items.length);
  itemsLengthRef.current = items.length;

  const handleLoadMoreWeb = useCallback(() => {
    if (!loadingMoreRef.current && !loadMoreError) {
      void loadWebItems({ append: true, offset: itemsLengthRef.current });
    }
  }, [loadMoreError, loadWebItems]);

  const loadMoreSentinelRef = useInfiniteScrollSentinel({
    enabled: hasMore && !loading && !loadMoreError,
    onLoadMore: handleLoadMoreWeb,
    root: scrollContainerEl,
    preloadMarginPx: 720,
    recheckKey: `${activeFeedKey}:${items.length}:${loadingMore ? 1 : 0}:${hasMore ? 1 : 0}`,
  });

  const moduleCategories = data?.moduleCategories ?? [];
  const contextualCategories = data?.categories ?? [];
  const styles = data?.styles ?? [];
  const sources = data?.sources ?? [];

  const presentationScopeOptions: readonly ExploreSegmentedOption<PresentationSubScope>[] = useMemo(
    () => [
      {
        id: "slides",
        label: msg({ id: "gallery.slides.scope.pages", message: "Slides" }),
        zhFallback: "\u6f14\u793a\u9875",
      },
      {
        id: "dataviz",
        label: msg`Charts & Diagrams`,
        title: t`Charts & Diagrams`,
      },
    ],
    [t],
  );

  const carrierOptions: readonly ExploreSegmentedOption<"app" | "website">[] = useMemo(
    () => [
      {
        id: "app",
        label: msg`Apps`,
        zhFallback: "\u5e94\u7528",
        title: data?.platformCounts
          ? `${i18n.locale.toLowerCase().startsWith("zh") ? "\u5e94\u7528" : "Apps"} (${(data.webScopeCounts?.bEnd ?? 0) + data.platformCounts.mobile})`
          : undefined,
      },
      {
        id: "website",
        label: msg`Websites`,
        zhFallback: "\u7f51\u7ad9",
        title: data?.webScopeCounts
          ? `${i18n.locale.toLowerCase().startsWith("zh") ? "\u7f51\u7ad9" : "Websites"} (${(fullSiteCount ?? data.webScopeCounts.fullSite ?? 0) + data.webScopeCounts.section})`
          : undefined,
      },
    ],
    [data?.platformCounts, data?.webScopeCounts, fullSiteCount, i18n.locale],
  );

  const appDeviceOptions: readonly ExploreSegmentedOption<"desktop" | "mobile">[] = useMemo(
    () => [
      {
        id: "desktop",
        label: msg`Desktop`,
        zhFallback: "\u684c\u9762\u7aef",
        title: data?.webScopeCounts
          ? `${i18n.locale.toLowerCase().startsWith("zh") ? "\u684c\u9762\u7aef" : "Desktop"} (${data.webScopeCounts.bEnd})`
          : undefined,
      },
      {
        id: "mobile",
        label: msg`Mobile`,
        zhFallback: "\u79fb\u52a8\u7aef",
        title: data?.platformCounts
          ? `${i18n.locale.toLowerCase().startsWith("zh") ? "\u79fb\u52a8\u7aef" : "Mobile"} (${data.platformCounts.mobile})`
          : undefined,
      },
    ],
    [data?.platformCounts, data?.webScopeCounts, i18n.locale],
  );

  const websiteScopeOptions: readonly ExploreSegmentedOption<"full-site" | "section">[] = useMemo(
    () => [
      {
        id: "full-site",
        label: msg`Full Site`,
        zhFallback: "\u6574\u7ad9",
        title:
          typeof fullSiteCount === "number" && fullSiteCount > 0
            ? `${t`Full Site`} (${fullSiteCount})`
            : data?.webScopeCounts && data.webScopeCounts.fullSite > 0
              ? `${t`Full Site`} (${data.webScopeCounts.fullSite})`
              : undefined,
      },
      {
        id: "section",
        label: msg`Sections`,
        zhFallback: "\u533a\u5757",
        title: data?.webScopeCounts ? `${t`Sections`} (${data.webScopeCounts.section})` : undefined,
      },
    ],
    [data?.webScopeCounts, fullSiteCount, t],
  );

  const toneOptions: readonly ExploreSegmentedOption<"all" | WebInspirationTone>[] = useMemo(() => {
    const apiTones = data?.tones ?? [];
    const base: ExploreSegmentedOption<"all" | WebInspirationTone>[] = [
      { id: "all", label: msg`All` },
    ];
    for (const entry of apiTones) {
      if (entry.value === "light") {
        base.push({
          id: "light",
          label: msg`Light`,
          title: `${t`Light`} (${entry.count})`,
          icon: (
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-full border border-black/20 bg-white"
            />
          ),
        });
      } else if (entry.value === "dark") {
        base.push({
          id: "dark",
          label: msg`Dark`,
          title: `${t`Dark`} (${entry.count})`,
          icon: (
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-full border border-white/25 bg-primary"
            />
          ),
        });
      }
    }
    return base;
  }, [data?.tones, t]);

  const dynamicHueOptions = useMemo(() => {
    const apiHues = data?.hues ?? [];
    return apiHues
      .map((entry) => DESIGN_SYSTEM_HUE_OPTIONS.find((o) => o.id === entry.value))
      .filter((o): o is (typeof DESIGN_SYSTEM_HUE_OPTIONS)[number] => Boolean(o));
  }, [data?.hues]);

  const dynamicHueCounts = useMemo(
    () => Object.fromEntries((data?.hues ?? []).map((entry) => [entry.value, entry.count])),
    [data?.hues],
  );

  // Dynamically linked categories matching active platform & web scope
  const visibleCategories = useMemo(() => {
    if (isDatavizMode || isSlidesMode) return moduleCategories;
    if (contextualCategories.length > 0) return contextualCategories;
    return moduleCategories;
  }, [contextualCategories, isDatavizMode, isSlidesMode, moduleCategories]);

  const COLLAPSED_ALL_CATEGORY_LIMIT = 8;
  const canCollapseCategories =
    (isDatavizMode || isSlidesMode) && visibleCategories.length > COLLAPSED_ALL_CATEGORY_LIMIT;
  const selectedOutsideCollapsed =
    canCollapseCategories &&
    Boolean(category) &&
    visibleCategories.findIndex((c) => c.value === category) >= COLLAPSED_ALL_CATEGORY_LIMIT;
  const isCategoriesExpanded = categoriesExpanded || selectedOutsideCollapsed;
  const displayedCategories =
    canCollapseCategories && !isCategoriesExpanded
      ? visibleCategories.slice(0, COLLAPSED_ALL_CATEGORY_LIMIT)
      : visibleCategories;

  const allCategoryLabel = isDatavizMode
    ? t`All Charts`
    : isSlidesMode
      ? resolveExploreLabel(msg`All Slides`, "\u5168\u90e8\u6f14\u793a\u9875", i18n)
      : isAppCarrier
        ? resolveExploreLabel(msg`All Apps`, "\u5168\u90e8\u5e94\u7528", i18n)
        : resolveExploreLabel(msg`All Sections`, "\u5168\u90e8\u533a\u5757", i18n);
  const hasFilters = Boolean(
    tone !== "all" ||
      (isWebMode && Boolean(colorHue)) ||
      category ||
      style ||
      sourceId ||
      searchQuery.trim(),
  );

  const resetFilters = () => {
    setTone("all");
    setColorHue("");
    setCategory(undefined);
    setStyle(undefined);
    setSourceId(undefined);
    setCategoriesExpanded(false);
  };

  return (
    <div className="flex min-h-0 flex-1">
      {/* Unified Filter Sidebar (matches Visual Gallery & Daily News pixel-for-pixel) */}
      <LoomExploreFilterSidebar
        ariaLabel={
          isDatavizMode
            ? t`Charts and diagrams filters`
            : isSlidesMode
              ? resolveExploreLabel(msg`Presentation filters`, "\u6f14\u793a\u7b5b\u9009", i18n)
              : t`UI inspiration filters`
        }
      >
        {/* 1. Primary Gallery Channel Switcher */}
        <ExploreChannelGroup
          title={t`Content Type`}
          ariaLabel={t`Content Type`}
          hideActiveDot
          options={(visualGalleryEnabled
            ? GALLERY_CHANNEL_OPTIONS
            : GALLERY_CHANNEL_OPTIONS.filter((opt) => opt.id !== "visual")
          ).map((opt) => {
            const count =
              opt.id === "visual"
                ? channelCounts?.visual
                : opt.id === "web"
                  ? channelCounts?.web
                  : opt.id === "slides"
                    ? channelCounts?.slides
                    : opt.id === "motion"
                      ? channelCounts?.motion
                      : undefined;
            return count !== undefined ? { ...opt, count } : opt;
          })}
          activeId={isPresentationChannel ? "slides" : mode}
          onSelect={onSwitchChannel}
        />

        {/* 2. Presentation Sub-Scope (Presentations channel only: Slides vs Charts & Diagrams) */}
        {isPresentationChannel ? (
          <ExploreFilterSection
            title={t`Content`}
            actionLabel={hasFilters ? t`Reset` : undefined}
            onAction={resetFilters}
          >
            <ExploreSegmentedBar
              ariaLabel={t`Content`}
              columns={2}
              options={presentationScopeOptions}
              activeId={slidesScope}
              onSelect={(nextScope) => {
                if (nextScope === slidesScope) return;
                setSlidesScope(nextScope);
                setCategory(undefined);
                setStyle(undefined);
                setCategoriesExpanded(false);
              }}
            />
          </ExploreFilterSection>
        ) : null}

        {/* 2. UI Carrier (UI mode: Apps vs Websites) */}
        {isWebMode ? (
          <ExploreFilterSection
            title={resolveExploreLabel(msg`UI Carrier`, "\u754c\u9762\u8f7d\u4f53", i18n)}
            actionLabel={hasFilters ? t`Reset` : undefined}
            onAction={resetFilters}
          >
            <ExploreSegmentedBar
              ariaLabel={resolveExploreLabel(msg`UI Carrier`, "\u754c\u9762\u8f7d\u4f53", i18n)}
              columns={2}
              options={carrierOptions}
              activeId={isAppCarrier ? "app" : "website"}
              onSelect={(nextCarrier) => {
                if (nextCarrier === "website") {
                  onSwitchChannel("design-system");
                  return;
                }
                if (!isAppCarrier) {
                  setPlatform("web");
                  setWebScope("b-end");
                  setCategory(undefined);
                  setStyle(undefined);
                  setCategoriesExpanded(false);
                }
              }}
            />
          </ExploreFilterSection>
        ) : null}

        {/* 2.5 App Device Platform (Desktop vs Mobile) OR Website Page Scope (Full Site vs Sections) */}
        {isAppCarrier ? (
          <ExploreFilterSection
            title={resolveExploreLabel(msg`Device Platform`, "\u7ec8\u7aef\u5e73\u53f0", i18n)}
          >
            <ExploreSegmentedBar
              ariaLabel={resolveExploreLabel(
                msg`Device Platform`,
                "\u7ec8\u7aef\u5e73\u53f0",
                i18n,
              )}
              columns={2}
              options={appDeviceOptions}
              activeId={platform === "mobile" ? "mobile" : "desktop"}
              onSelect={(nextDevice) => {
                if (nextDevice === "mobile") {
                  if (platform === "mobile") return;
                  setPlatform("mobile");
                  setWebScope("b-end");
                } else {
                  if (platform === "web" && webScope === "b-end") return;
                  setPlatform("web");
                  setWebScope("b-end");
                }
                setCategory(undefined);
                setCategoriesExpanded(false);
              }}
            />
          </ExploreFilterSection>
        ) : isWebsiteSectionCarrier ? (
          <ExploreFilterSection title={t`Page Scope`}>
            <ExploreSegmentedBar
              ariaLabel={t`Page Scope`}
              columns={2}
              options={websiteScopeOptions}
              activeId="section"
              onSelect={(nextScope) => {
                if (nextScope === "full-site") {
                  onSwitchChannel("design-system");
                }
              }}
            />
          </ExploreFilterSection>
        ) : null}

        {/* 3. App Category / Section Category / Chart Type */}
        <ExploreFilterSection
          title={
            isDatavizMode
              ? t`Chart Type`
              : isSlidesMode
                ? resolveExploreLabel(msg`Slide Role`, "\u9875\u578b", i18n)
                : isAppCarrier
                  ? resolveExploreLabel(msg`App Category`, "\u5e94\u7528\u5206\u7c7b", i18n)
                  : resolveExploreLabel(msg`Section Category`, "\u533a\u5757\u5206\u7c7b", i18n)
          }
          actionLabel={
            canCollapseCategories
              ? isCategoriesExpanded
                ? t`Collapse`
                : t`Expand all (${visibleCategories.length})`
              : undefined
          }
          onAction={
            canCollapseCategories ? () => setCategoriesExpanded((prev) => !prev) : undefined
          }
        >
          <ExploreFilterGrid>
            <ExploreFilterPill
              title={allCategoryLabel}
              active={category === undefined}
              onClick={() => setCategory(undefined)}
            >
              <span className="truncate">{allCategoryLabel}</span>
            </ExploreFilterPill>
            {displayedCategories.map((cat) => {
              const active = category === cat.value;
              const catLabel = localizeWebBucketLabel(cat.value, i18n);
              return (
                <ExploreFilterPill
                  key={cat.value}
                  title={`${catLabel} (${cat.count})`}
                  active={active}
                  onClick={() => setCategory(active ? undefined : cat.value)}
                >
                  <span className="truncate">{catLabel}</span>
                </ExploreFilterPill>
              );
            })}
          </ExploreFilterGrid>
        </ExploreFilterSection>

        {/* 3.5 Color Polarity — 100% online API driven */}
        {toneOptions.length > 1 ? (
          <ExploreFilterSection title={t`Theme Tone`}>
            <ExploreSegmentedBar
              ariaLabel={t`Theme Tone`}
              columns={toneOptions.length <= 2 ? 2 : toneOptions.length === 3 ? 3 : 4}
              options={toneOptions}
              activeId={tone}
              onSelect={setTone}
            />
          </ExploreFilterSection>
        ) : null}

        {/* 3.6 Brand Hue Swatches — 100% online API driven */}
        {isWebMode && dynamicHueOptions.length > 0 ? (
          <ExploreFilterSection
            title={t`Brand Hue`}
            actionLabel={colorHue ? t`All` : undefined}
            onAction={() => setColorHue("")}
          >
            <ExploreBrandHueRow
              ariaLabel={t`Brand Hue`}
              options={dynamicHueOptions}
              counts={dynamicHueCounts}
              showCounts
              activeId={colorHue}
              onSelect={setColorHue}
            />
          </ExploreFilterSection>
        ) : null}

        {/* 4. Visual Style — 100% online API driven (zero hardcoded fallback lists) */}
        {styles.length > 0 ? (
          <ExploreFilterSection title={t`Visual Style`}>
            <ExploreFilterGrid>
              <ExploreFilterPill active={style === undefined} onClick={() => setStyle(undefined)}>
                <span className="truncate">{t`All`}</span>
              </ExploreFilterPill>
              {styles.map((st) => {
                const active = style === st.value;
                const appPreset = APP_STYLE_OPTIONS.find((opt) => opt.id === st.value);
                const dsPreset = DESIGN_SYSTEM_STYLE_OPTIONS.find((opt) => opt.id === st.value);
                const styleLabel = appPreset
                  ? resolveExploreLabel(appPreset.label, appPreset.zhFallback, i18n)
                  : dsPreset
                    ? resolveExploreLabel(
                        dsPreset.label,
                        DESIGN_SYSTEM_STYLE_ZH_FALLBACK[dsPreset.id],
                        i18n,
                      )
                    : localizeWebBucketLabel(st.value, i18n);
                return (
                  <ExploreFilterPill
                    key={st.value}
                    title={`${styleLabel} (${st.count})`}
                    active={active}
                    onClick={() => setStyle(active ? undefined : st.value)}
                  >
                    <span className="truncate">{styleLabel}</span>
                  </ExploreFilterPill>
                );
              })}
            </ExploreFilterGrid>
          </ExploreFilterSection>
        ) : null}
      </LoomExploreFilterSidebar>

      {/* Main Waterfall Area — 100% pure full-bleed waterfall with zero top filter clutter */}
      <main
        ref={setScrollContainerNode}
        className="rk-scroll relative flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4"
      >
        {/* Content Masonry Waterfall */}
        {(loading && !data) || (items.length === 0 && Boolean(data?.refreshing)) ? (
          <InspirationMasonrySkeleton
            variant={isWebMode && platform === "mobile" ? "mobile" : "web"}
            columns={columnCount}
            itemsPerColumn={3}
            srLabel={
              isDatavizMode
                ? t`Loading charts & diagrams…`
                : isSlidesMode
                  ? resolveExploreLabel(
                      msg`Loading presentations…`,
                      "\u6b63\u5728\u52a0\u8f7d\u6f14\u793a\u7075\u611f\u2026",
                      i18n,
                    )
                  : t`Loading web inspiration…`
            }
          />
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border/60 bg-card/75 py-20 text-center">
            {isDatavizMode ? (
              <BarChart3 className="size-7 text-muted-foreground/60" />
            ) : isSlidesMode ? (
              <Presentation className="size-7 text-muted-foreground/60" />
            ) : (
              <Globe className="size-7 text-muted-foreground/60" />
            )}
            <p className="text-body-sm text-muted-foreground">
              {isDatavizMode
                ? t`No matching charts or diagrams under the current filters.`
                : isSlidesMode
                  ? resolveExploreLabel(
                      msg`No matching presentation slides under the current filters.`,
                      "\u5f53\u524d\u7b5b\u9009\u6761\u4ef6\u4e0b\u6682\u65e0\u5339\u914d\u7684\u6f14\u793a\u9875\u3002",
                      i18n,
                    )
                  : t`No matching web inspiration items under the current filters.`}
            </p>
            {hasFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-full bg-primary px-4 py-1.5 text-label font-medium text-primary-foreground hover:bg-primary/90"
              >
                {isDatavizMode
                  ? t`View all charts & diagrams`
                  : isSlidesMode
                    ? resolveExploreLabel(
                        msg`View all presentations`,
                        "\u67e5\u770b\u5168\u90e8\u6f14\u793a\u9875",
                        i18n,
                      )
                    : t`View all web inspiration`}
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <InspirationTopProgressBar active={loading && items.length > 0} />
            <div
              className={`flex items-start gap-4 transition-opacity duration-150 ${
                loading ? "opacity-75" : "opacity-100"
              }`}
            >
              {columns.map((col, colIdx) => (
                <div key={colIdx} className="flex min-w-0 flex-1 flex-col gap-4">
                  {col.map(({ item, index }) => (
                    <WebInspirationCard
                      key={item.id}
                      item={item}
                      index={index}
                      extracting={extractingId === item.id}
                      hideExtractDesignSystem={isDatavizMode}
                      onSelect={setSelectedIdx}
                      onExtractDesignSystem={handleExtractDesignSystemSync}
                      onAddToCanvas={onAddToCanvas}
                    />
                  ))}
                  {loadingMore ? (
                    <InspirationColumnTailSkeletons
                      variant={isWebMode && platform === "mobile" ? "mobile" : "web"}
                      columnIndex={colIdx}
                      count={1}
                    />
                  ) : null}
                </div>
              ))}
            </div>

            <div
              ref={loadMoreSentinelRef}
              className="flex min-h-8 items-center justify-center py-3 text-label text-muted-foreground"
            >
              {loadingMore ? (
                <span className="sr-only">
                  {isDatavizMode
                    ? t`Loading more charts & diagrams…`
                    : isSlidesMode
                      ? resolveExploreLabel(
                          msg`Loading more presentations…`,
                          "\u6b63\u5728\u52a0\u8f7d\u66f4\u591a\u6f14\u793a\u9875\u2026",
                          i18n,
                        )
                      : t`Loading more web inspiration…`}
                </span>
              ) : loadMoreError && hasMore ? (
                <button
                  type="button"
                  onClick={() =>
                    void loadWebItems({ append: true, offset: itemsLengthRef.current })
                  }
                  className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card/90 px-4 py-1.5 text-label font-medium text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.04)] transition-colors hover:bg-card"
                >
                  <RefreshCw className="size-3.5" />
                  <span>{t`Failed to load, click to retry`}</span>
                </button>
              ) : !hasMore ? (
                <span>
                  {isDatavizMode
                    ? t`Showing all ${items.length} charts & diagrams`
                    : isSlidesMode
                      ? i18n.locale.toLowerCase().startsWith("zh")
                        ? `\u5df2\u5c55\u793a\u5168\u90e8 ${items.length} \u9875\u6f14\u793a\u7075\u611f`
                        : t`Showing all ${items.length} presentation slides`
                      : t`Showing all ${items.length} web inspiration items`}
                </span>
              ) : null}
            </div>
          </>
        )}
      </main>

      {/* Split Editorial Detail Modal (Mobbin-style + Similar Aesthetics Waterfall) */}
      <LoomWebDetailModal
        item={detailOverrideItem ?? (selectedIdx !== null ? (items[selectedIdx] ?? null) : null)}
        channel={isDatavizMode ? "dataviz" : isSlidesMode ? "slides" : "web"}
        searchId={data?.searchId}
        onSelectItem={(nextItem) => {
          const foundIdx = items.findIndex((it) => it.id === nextItem.id);
          if (foundIdx >= 0) {
            setDetailOverrideItem(null);
            setSelectedIdx(foundIdx);
          } else {
            setDetailOverrideItem(nextItem);
          }
        }}
        index={selectedIdx ?? 0}
        total={items.length}
        prevThumbnailUrl={
          selectedIdx !== null && items.length > 1
            ? resolveGalleryImageSources(
                items[(selectedIdx - 1 + items.length) % items.length]?.thumbnailUrl,
              ).primary || undefined
            : undefined
        }
        nextThumbnailUrl={
          selectedIdx !== null && items.length > 1
            ? resolveGalleryImageSources(items[(selectedIdx + 1) % items.length]?.thumbnailUrl)
                .primary || undefined
            : undefined
        }
        hideExtractDesignSystem={isDatavizMode}
        onClose={() => {
          setSelectedIdx(null);
          setDetailOverrideItem(null);
        }}
        onPrev={
          items.length > 1
            ? () => {
                setDetailOverrideItem(null);
                setSelectedIdx((prev) =>
                  prev !== null ? (prev - 1 + items.length) % items.length : 0,
                );
              }
            : undefined
        }
        onNext={
          items.length > 1
            ? () => {
                setDetailOverrideItem(null);
                setSelectedIdx((prev) => (prev !== null ? (prev + 1) % items.length : 0));
              }
            : undefined
        }
        extracting={
          selectedIdx !== null && items[selectedIdx]
            ? extractingId === items[selectedIdx]!.id
            : false
        }
        onExtractDesignSystem={(it) => void handleExtractDesignSystem(it)}
        onAddToCanvas={onAddToCanvas}
      />
    </div>
  );
}
