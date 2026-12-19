#!/usr/bin/env npx tsx
/**
 * Deterministic ingester for distilled `gold_md_v6/*.md` full-depth templates:
 * 1. Ingests all `gold_md_v6/*.md` files as official `depth: "full", granularity: "site"`
 *    DesignSystemAssets (`v6-site-<sid>`) with WebP previews in `shared-media/`.
 * 2. Automatically slices every substantive Act (`### Act N [...]`) from each full site into
 *    a standalone `depth: "full", granularity: "section"` capsule (`v6-sec-<sid>-act<N>`)
 *    carrying the parent's Section 1 World Kernel + exact Act spec + exact `preview_kf` WebP.
 * 3. Merges cleanly into the local catalog (`items/*.json` + `index.json`), preserving all
 *    user assets and upgraded `ref-*` visual specs, 100% idempotent.
 *
 * Usage:
 *   npx tsx scripts/ingest-v6-full-design-systems.ts [--dry-run]
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const requireFromAdapters = createRequire(resolve("packages/adapters/package.json"));
const sharp = requireFromAdapters("sharp") as typeof import("sharp");

import type {
  AssetTaxonomy,
  DesignSystemAsset,
  DesignSystemDensity,
} from "../packages/loom-contracts/src/design-system.js";
import {
  auditDesignSystemMarkdown,
  buildTokensCss,
} from "../packages/loom-engine/src/design-system/compiler.js";
import { summarizeAsset } from "../packages/loom-engine/src/design-system/store.js";

const GOLD_DIR = resolve("data/loom-engine/loom-inspiration/web-training-v1/gold_md_v6");
const SITES_DIR = resolve("data/loom-engine/loom-inspiration/web-training-v1/sites");
const TARGET_DIR = resolve("data/loom-engine/design-systems/f9fdc5523575b91995814a0e6dff5543");
const SHARED_MEDIA_DIR = resolve("data/loom-engine/design-systems/shared-media");

const TINY_NAV_ROLE_RE =
  /(?:^|-)(?:nav|navbar|header|topbar|ribbon|menu|announcement|utility-bar|masthead-nav|drawer-header)(?:$|-)/i;

interface ParsedActBlock {
  readonly index: number;
  readonly headerLine: string;
  readonly role: string;
  readonly spanVh: number;
  readonly previewKf: string | null;
  readonly body: string;
}

const SECTION_ROLE_ZH_MAP: ReadonlyArray<readonly [RegExp, string, readonly string[]]> = [
  [
    /hero|portal|opening|masthead|cover|stage|billboard|opener/i,
    "首屏英雄区",
    ["首屏", "Hero", "英雄区", "开篇视觉"],
  ],
  [
    /footer|colophon|directory|closing|finale|signoff|cta-footer/i,
    "页脚收束区",
    ["页脚", "Footer", "底部导航", "收束"],
  ],
  [/pricing|plan|tier|billing/i, "价格方案区", ["价格表", "Pricing", "套餐定价", "方案对比"]],
  [/faq|accordion|question/i, "问答折叠区", ["FAQ", "常见问题", "手风琴折叠"]],
  [
    /gallery|carousel|staircase|showcase|portfolio|work|project|archive|case|film|reel|exhibition|lookbook/i,
    "作品画廊展陈",
    ["画廊", "作品集", "案例展陈", "视觉轮播"],
  ],
  [
    /bento|grid|matrix|index|catalog|ledger|table|spec|feature|capabilit|metric|telemetry|architecture/i,
    "结构化功能矩阵",
    ["功能矩阵", "卡片网格", "Bento", "特性展示"],
  ],
  [
    /manifesto|statement|editorial|essay|story|narrative|chapter|about|philosophy|monograph|quote|testimonial|proof|logo|laurel|trust|client/i,
    "社论宣言与背书",
    ["品牌宣言", "社论排版", "客户背书", "信任带"],
  ],
  [/marquee|ticker|strip|banner|ribbon/i, "动态跑马灯条带", ["跑马灯", "Marquee", "动态条带"]],
  [
    /contact|cta|waitlist|newsletter|subscribe|form|demo|book/i,
    "转化行动区",
    ["CTA", "预约转化", "联系表单"],
  ],
];

function inferSectionRoleZh(role: string): { labelZh: string; extraTags: string[] } {
  for (const [re, labelZh, extraTags] of SECTION_ROLE_ZH_MAP) {
    if (re.test(role)) {
      return { labelZh, extraTags: [...extraTags] };
    }
  }
  return { labelZh: "核心视觉区块", extraTags: ["单屏区块", "视觉模块"] };
}

function titleCaseSlug(slug: string): string {
  return slug
    .replace(/^TPL-/i, "")
    .replace(/-\d+$/, "")
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

function yamlQuote(val: string): string {
  const clean = val.replace(/\s+/g, " ").trim().slice(0, 320);
  return `"${clean.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function readSiteLiveUrl(sid: string): string | undefined {
  const donePath = join(SITES_DIR, sid, "done.json");
  if (!existsSync(donePath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(donePath, "utf8")) as {
      readonly url?: unknown;
      readonly final_url?: unknown;
    };
    const primary = typeof parsed.url === "string" ? parsed.url.trim() : "";
    if (/^https?:\/\/[^/\s]+/i.test(primary)) return primary;
    const fallback = typeof parsed.final_url === "string" ? parsed.final_url.trim() : "";
    if (/^https?:\/\/[^/\s]+/i.test(fallback)) return fallback;
  } catch {
    // ignore malformed done.json
  }
  return undefined;
}

function extractYamlField(yamlBlk: string, key: string): string {
  const blockRe = new RegExp(`^${key}:\\s*(?:>|\\|)?\\s*\\n((?:[ \\t]+[^\\n]+\\n?)+)`, "m");
  const bm = blockRe.exec(yamlBlk);
  if (bm) {
    return bm[1]!.replace(/\s+/g, " ").trim();
  }
  const lineRe = new RegExp(`^${key}:\\s*(.+)$`, "m");
  const lm = lineRe.exec(yamlBlk);
  if (!lm) return "";
  return lm[1]!.trim().replace(/^["']|["']$/g, "");
}

function extractYamlList(yamlBlk: string, key: string): string[] {
  const m = new RegExp(`^${key}:\\s*\\n((?:[ \\t]*-\\s*[^\\n]+\\n?)+)`, "m").exec(yamlBlk);
  if (!m) return [];
  return m[1]!
    .split("\n")
    .map((line) =>
      line
        .replace(/^[ \t]*-\s*/, "")
        .trim()
        .replace(/^["']|["']$/g, ""),
    )
    .filter(Boolean);
}

function splitCjkTags(tags: readonly string[]): { zh: string[]; en: string[] } {
  const zh: string[] = [];
  const en: string[] = [];
  for (const raw of tags) {
    const t = raw.trim();
    if (!t) continue;
    if (/[\u4e00-\u9fff]/.test(t)) {
      if (!zh.includes(t)) zh.push(t);
    } else {
      if (!en.includes(t)) en.push(t);
    }
  }
  return { zh, en };
}

function inferDensity(whitespaceDensity: string): DesignSystemDensity {
  const low = whitespaceDensity.toLowerCase();
  if (/very-high|airy|expansive|generous|5\d|6\d|7\d/.test(low)) return "airy";
  if (/compact|dense|tight|high-density|1\d|2\d/.test(low)) return "compact";
  return "comfortable";
}

function inferTaxonomy(params: {
  readonly isDark: boolean;
  readonly polarityText: string;
  readonly archetype: string;
  readonly typographyPairing: string;
  readonly cornerGrammar: string;
  readonly scenarios: readonly string[];
  readonly moodTags: readonly string[];
  readonly density: DesignSystemDensity;
  readonly visualSummary: string;
  readonly isSection: boolean;
  readonly sectionRole?: string;
}): AssetTaxonomy {
  const corpus = [
    params.polarityText,
    params.archetype,
    params.typographyPairing,
    params.cornerGrammar,
    ...params.scenarios,
    ...params.moodTags,
    params.sectionRole ?? "",
  ]
    .join(" ")
    .toLowerCase();

  const tone: AssetTaxonomy["tone"] = /polarity-shift|dual|invert|alternat/.test(corpus)
    ? "mixed"
    : params.isDark
      ? "dark"
      : "light";

  const colorHue: AssetTaxonomy["colorHue"] =
    /warm|alabaster|cream|sand|terracotta|espresso|ochre|amber|gold|paper|ivory|暖|米白|纸白/.test(
      corpus,
    )
      ? "warm"
      : /blue|cobalt|cyan|indigo|ice|slate|steel|arctic|冷|蓝/.test(corpus)
        ? "cool"
        : /vivid|chromatic|neon|acid|emerald|coral|vermilion|bauhaus|原色|撞色/.test(corpus)
          ? "vibrant"
          : "neutral";

  const domains: string[] = [];
  if (
    /saas|software|cloud|api|dev|developer|ai|model|robotics|infra|analytics|telemetry|tech|科技|开发/.test(
      corpus,
    )
  ) {
    domains.push("dev-tech");
  }
  if (
    /studio|agency|design|creative|architect|portfolio|folio|monograph|gallery|museum|curatorial|设计|建筑|画廊|工作室/.test(
      corpus,
    )
  ) {
    domains.push("creative-studio");
  }
  if (
    /luxury|fashion|maison|atelier|hospitality|hotel|botanical|perfume|ceramic|coffee|food|wine|dtc|retail|高奢|品牌|咖啡|器物|零售/.test(
      corpus,
    )
  ) {
    domains.push("brand-commerce");
  }
  if (
    /editorial|publish|magazine|journal|culture|art|book|music|film|社论|杂志|出版|文化/.test(
      corpus,
    )
  ) {
    domains.push("editorial-media");
  }
  if (/fintech|finance|venture|capital|advisory|legal|law|enterprise|金融|咨询|企业/.test(corpus)) {
    domains.push("enterprise-finance");
  }
  if (domains.length === 0) domains.push("brand-commerce");

  const styles: string[] = [];
  if (/editorial|serif|monograph|magazine|literary|社论|杂志/.test(corpus))
    styles.push("editorial");
  if (/minimal|void|quiet|swiss|clean|sparse|极简|留白|瑞士/.test(corpus)) styles.push("minimal");
  if (/brutal|raw|industrial|archive|粗野|工业/.test(corpus)) styles.push("brutalist");
  if (/luxury|atelier|maison|gallery|高奢|奢华/.test(corpus)) styles.push("luxury");
  if (/precision|hardware|instrument|technical|grid|hairline|精密|科技/.test(corpus))
    styles.push("precision");
  if (/kinetic|webgl|3d|motion|interactive|动效|互动/.test(corpus)) styles.push("kinetic");
  if (styles.length === 0) styles.push("editorial");

  const fontStyle: AssetTaxonomy["fontStyle"] = /serif/.test(params.typographyPairing.toLowerCase())
    ? /sans|grotesk|grotesque|mono/.test(params.typographyPairing.toLowerCase())
      ? "mixed"
      : "serif"
    : /mono/.test(params.typographyPairing.toLowerCase())
      ? "mono"
      : "sans";

  const surfaceCraft: AssetTaxonomy["surfaceCraft"] = /glass|frosted|blur|磨砂/.test(corpus)
    ? "glass"
    : /hairline|grid|ledger|swiss|细线|网格/.test(corpus)
      ? "hairline-grid"
      : /paper|grain|tactile|stone|matte|纸|肌理/.test(corpus)
        ? "tactile-paper"
        : "flat-clean";

  return {
    taxonomyVersion: 1,
    kind: "design-system",
    tone,
    colorHue,
    domain: domains.slice(0, 3),
    style: styles.slice(0, 3),
    density: params.density,
    aestheticScore: 9,
    surfaceScope: params.isSection ? "desktop-section" : "desktop-full",
    pageType: params.isSection ? "section" : "homepage",
    heroMedium: /webgl|3d|reel|video|film|kinetic/.test(corpus)
      ? "motion-3d"
      : /photo|portrait|editorial|gallery|lookbook/.test(corpus)
        ? "photography"
        : /typography|serif|statement|manifesto/.test(corpus)
          ? "typography"
          : "product-ui",
    layout: /bento|grid|mosaic|matrix/.test(corpus)
      ? "bento-grid"
      : /split|asymmetric|diptych/.test(corpus)
        ? "split"
        : "editorial-flow",
    surfaceCraft,
    fontStyle,
    visualSummary: params.visualSummary.slice(0, 140),
  };
}

function parseActsFromV6Markdown(markdown: string): {
  readonly yamlBlock: string;
  readonly section1: string;
  readonly acts: readonly ParsedActBlock[];
} {
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(markdown.trim());
  const yamlBlock = fmMatch?.[1] ?? "";
  const body = fmMatch?.[2] ?? markdown;

  const sec1Start = body.search(/^##\s+1\.\s+GLOBAL\s+WORLD\s+KERNEL/im);
  const sec2Start = body.search(/^##\s+2\.\s+MODULAR\s+SELF-CONTAINED\s+ACTS/im);
  const sec3Start = body.search(/^##\s+3\.\s+ELASTICITY/im);

  const section1 =
    sec1Start >= 0 && sec2Start > sec1Start ? body.slice(sec1Start, sec2Start).trim() : "";
  const sec2Body =
    sec2Start >= 0 ? body.slice(sec2Start, sec3Start > sec2Start ? sec3Start : body.length) : "";

  const actHeaderRe = /^###\s+Act\s+(\d+)\s*\[(.+)\]\s*$/gm;
  const matches = [...sec2Body.matchAll(actHeaderRe)];
  const acts: ParsedActBlock[] = [];
  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i]!;
    const startIdx = m.index ?? 0;
    const endIdx =
      i + 1 < matches.length ? (matches[i + 1]!.index ?? sec2Body.length) : sec2Body.length;
    const rawMeta = m[2] ?? "";
    const roleMatch = /role:\s*([^|\]]+)/i.exec(rawMeta);
    const spanMatch = /span:\s*([0-9.]+)\s*vh/i.exec(rawMeta);
    const kfMatch = /preview_kf:\s*`?(f_\d+\.jpg)`?/i.exec(rawMeta);
    acts.push({
      index: Number.parseInt(m[1] ?? "0", 10),
      headerLine: m[0]!,
      role: (roleMatch?.[1] ?? `act-${m[1]}`).trim(),
      spanVh: spanMatch ? Number.parseFloat(spanMatch[1]!) : 1.0,
      previewKf: kfMatch?.[1] ?? null,
      body: sec2Body.slice(startIdx, endIdx).trim(),
    });
  }

  return { yamlBlock, section1, acts };
}

function shouldKeepActAsSection(act: ParsedActBlock): boolean {
  if (act.body.length < 180) return false;
  if (act.spanVh < 0.35 && TINY_NAV_ROLE_RE.test(act.role)) return false;
  if (act.index === 0 && act.spanVh <= 0.2 && TINY_NAV_ROLE_RE.test(act.role)) return false;
  return true;
}

function buildSectionMarkdown(params: {
  readonly parentTemplateId: string;
  readonly parentYaml: string;
  readonly section1: string;
  readonly act: ParsedActBlock;
  readonly parentZhSummary: string;
  readonly parentEnSummary: string;
  readonly parentMoodTags: readonly string[];
  readonly roleZh: string;
  readonly roleExtraTags: readonly string[];
  readonly liveUrl?: string;
}): string {
  const secTemplateId = `${params.parentTemplateId}-ACT${params.act.index}`;
  const archetype = extractYamlField(params.parentYaml, "archetype") || "editorial-section";
  const polarity = extractYamlField(params.parentYaml, "palette_polarity") || "editorial";
  const typo = extractYamlField(params.parentYaml, "typography_pairing") || "editorial";
  const corner = extractYamlField(params.parentYaml, "corner_grammar") || "sharp";
  const whitespace = extractYamlField(params.parentYaml, "whitespace_density") || "balanced";
  const motionTier = extractYamlField(params.parentYaml, "motion_tier") || "css-and-observer";
  const motionFeel = extractYamlField(params.parentYaml, "motion_feel") || "editorial-glide";

  const mergedTags = Array.from(
    new Set([...params.roleExtraTags, params.act.role, ...params.parentMoodTags.slice(0, 10)]),
  );

  // Extract concise 1-sentence Act Summary from act.body if available
  const actSumMatch = /\*\*Act Summary\*\*\s*:\s*([^\n]+)/i.exec(params.act.body);
  const actSumEn = actSumMatch?.[1]?.trim() || params.parentEnSummary;
  const zhLead = `独立「${params.roleZh}」完整动效区块（源自 ${titleCaseSlug(params.parentTemplateId)} 视觉体系）：${params.parentZhSummary}`;

  const fmLines = [
    "---",
    'schema: "loom.design-system/v6"',
    'schema_version: "6.0"',
    'depth: "full"',
    'granularity: "section"',
    `template_id: ${secTemplateId}`,
    `parent_template_id: ${params.parentTemplateId}`,
    ...(params.liveUrl ? [`liveUrl: ${yamlQuote(params.liveUrl)}`] : []),
    `archetype: ${archetype}`,
    `act_role: ${params.act.role}`,
    `palette_polarity: ${polarity}`,
    `typography_pairing: ${typo}`,
    `corner_grammar: ${corner}`,
    `whitespace_density: ${whitespace}`,
    `motion_tier: ${motionTier}`,
    `motion_feel: ${motionFeel}`,
    "acts_total: 1",
    `act_roles: [${params.act.role}]`,
    "mood_tags:",
    ...mergedTags.map((t) => `  - ${t}`),
    `aesthetic_summary: ${yamlQuote(actSumEn)}`,
    `aesthetic_summary_zh: ${yamlQuote(zhLead)}`,
    "---",
  ].join("\n");

  return [
    fmLines,
    "",
    `# WEB SECTION CAPSULE — \`${secTemplateId}\` (${params.roleZh})`,
    "",
    params.section1,
    "",
    "## 2. MODULAR SELF-CONTAINED ACTS",
    "",
    params.act.body,
    "",
  ].join("\n");
}

async function ensureFrameWebp(
  sid: string,
  frameFile: string,
  dryRun: boolean,
): Promise<string | null> {
  const srcPath = join(SITES_DIR, sid, "hq_frames", frameFile);
  if (!existsSync(srcPath)) return null;
  const stem = basename(frameFile, ".jpg");
  const outName = `v6-${sid}-${stem}.webp`;
  const destPath = join(SHARED_MEDIA_DIR, outName);
  if (!dryRun && !existsSync(destPath)) {
    await sharp(srcPath)
      .resize({ width: 1200, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(destPath);
  }
  return `/api/loom/design-systems/media/${outName}`;
}

async function ensureFullpageMedia(sid: string, dryRun: boolean): Promise<string | null> {
  const srcPath = join(SITES_DIR, sid, "fullpage.jpg");
  if (!existsSync(srcPath)) return null;
  const webpName = `v6-${sid}-fullpage.webp`;
  const jpgName = `v6-${sid}-fullpage.jpg`;
  const webpDest = join(SHARED_MEDIA_DIR, webpName);
  const jpgDest = join(SHARED_MEDIA_DIR, jpgName);
  if (existsSync(webpDest)) return `/api/loom/design-systems/media/${webpName}`;
  if (existsSync(jpgDest)) return `/api/loom/design-systems/media/${jpgName}`;
  const img = sharp(srcPath, { limitInputPixels: false });
  const meta = await img.metadata();
  const targetW = Math.min(1280, meta.width || 1280);
  const estH = meta.width && meta.height ? Math.round((meta.height * targetW) / meta.width) : 0;
  // WebP hard-caps dimensions at 16,383px; fall back to mozjpeg for ultra-tall fullpage captures.
  if (estH > 15_000) {
    if (!dryRun) {
      await sharp(srcPath, { limitInputPixels: false })
        .resize({ width: targetW, withoutEnlargement: true })
        .jpeg({ quality: 82, mozjpeg: true })
        .toFile(jpgDest);
    }
    return `/api/loom/design-systems/media/${jpgName}`;
  }
  if (!dryRun) {
    await sharp(srcPath, { limitInputPixels: false })
      .resize({ width: targetW, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(webpDest);
  }
  return `/api/loom/design-systems/media/${webpName}`;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const startedAt = Date.now();

  if (!existsSync(GOLD_DIR)) throw new Error(`Missing gold dir: ${GOLD_DIR}`);
  const itemsDir = join(TARGET_DIR, "items");
  const indexPath = join(TARGET_DIR, "index.json");
  if (!existsSync(itemsDir) || !existsSync(indexPath)) {
    throw new Error(`Missing items/ or index.json in ${TARGET_DIR}`);
  }
  if (!dryRun) mkdirSync(SHARED_MEDIA_DIR, { recursive: true });

  const mdFiles = readdirSync(GOLD_DIR)
    .filter((f) => f.endsWith(".md"))
    .sort();
  const now = new Date().toISOString();

  const newAssets: DesignSystemAsset[] = [];
  let sitesBuilt = 0;
  let sectionsBuilt = 0;
  let sitesWithLiveUrl = 0;
  let sitesWithFullpage = 0;
  let sectionsWithLiveUrl = 0;
  let skippedThinActs = 0;
  let webpFramesReferenced = 0;
  const seenFrameKeys = new Set<string>();
  let siteAuditPassed = 0;
  let secAuditPassed = 0;

  for (const file of mdFiles) {
    const sid = basename(file, ".md");
    const liveUrl = readSiteLiveUrl(sid);
    const rawMd = readFileSync(join(GOLD_DIR, file), "utf8");
    const { yamlBlock, section1, acts } = parseActsFromV6Markdown(rawMd);
    const templateId = extractYamlField(yamlBlock, "template_id") || `TPL-${sid.toUpperCase()}`;
    const archetype = extractYamlField(yamlBlock, "archetype") || "editorial-flagship";
    const polarity = extractYamlField(yamlBlock, "palette_polarity") || "";
    const typoPairing = extractYamlField(yamlBlock, "typography_pairing") || "";
    const cornerGrammar = extractYamlField(yamlBlock, "corner_grammar") || "";
    const whitespaceDensity = extractYamlField(yamlBlock, "whitespace_density") || "balanced";
    const motionTierRaw = extractYamlField(yamlBlock, "motion_tier") || "curated";
    const moodTags = extractYamlList(yamlBlock, "mood_tags");
    const scenarios = extractYamlList(yamlBlock, "best_for_scenarios");
    const enSummary = extractYamlField(yamlBlock, "aesthetic_summary");
    const zhSummary = extractYamlField(yamlBlock, "aesthetic_summary_zh") || enSummary;
    const { zh: zhTags, en: enTags } = splitCjkTags(moodTags);

    // Ensure site markdown carries explicit `schema: "loom.design-system/v6"`, `depth: "full"`, `granularity: "site"`
    let siteMd = rawMd;
    const fmM = /^---\r?\n([\s\S]*?)\r?\n---/.exec(siteMd);
    if (fmM) {
      let fm = fmM[1]!;
      if (!/^schema\s*:/m.test(fm)) fm = `schema: "loom.design-system/v6"\n${fm}`;
      if (!/^depth\s*:/m.test(fm))
        fm = fm.replace(/^(schema_version\s*:.*)$/m, '$1\ndepth: "full"');
      if (!/^granularity\s*:/m.test(fm))
        fm = fm.replace(/^(depth\s*:.*)$/m, '$1\ngranularity: "site"');
      if (liveUrl && !/^liveUrl\s*:/m.test(fm)) {
        fm = fm.replace(/^(granularity\s*:.*)$/m, `$1\nliveUrl: ${yamlQuote(liveUrl)}`);
      }
      siteMd = `---\n${fm}\n---${siteMd.slice(fmM[0].length)}`;
    }

    const { parsed: siteParsed, audit: siteAudit } = auditDesignSystemMarkdown(siteMd);
    if (siteAudit.gates.allPassed) siteAuditPassed += 1;
    const siteTokensCss = buildTokensCss(siteParsed);
    const siteDensity = inferDensity(whitespaceDensity);

    // Convert key HQ frames to WebP in shared-media
    const hqDir = join(SITES_DIR, sid, "hq_frames");
    const availFrames = existsSync(hqDir)
      ? readdirSync(hqDir)
          .filter((f) => /^f_\d+\.jpg$/.test(f))
          .sort()
      : [];
    const pickSiteFrames =
      availFrames.length >= 4
        ? [
            availFrames[0]!,
            availFrames[Math.floor(availFrames.length * 0.3)]!,
            availFrames[Math.floor(availFrames.length * 0.65)]!,
            availFrames[availFrames.length - 1]!,
          ]
        : availFrames;
    const uniqueSiteFrames = Array.from(new Set(pickSiteFrames));
    const siteFrameUrls: string[] = [];
    for (const ff of uniqueSiteFrames) {
      const url = await ensureFrameWebp(sid, ff, dryRun);
      if (url) {
        siteFrameUrls.push(url);
        if (!seenFrameKeys.has(`${sid}/${ff}`)) {
          seenFrameKeys.add(`${sid}/${ff}`);
          webpFramesReferenced += 1;
        }
      }
    }
    const fullpageUrl = await ensureFullpageMedia(sid, dryRun);
    if (fullpageUrl) sitesWithFullpage += 1;
    const sitePreviewFrames = [
      ...(siteFrameUrls[0] ? [{ url: siteFrameUrls[0], label: "首屏封面" }] : []),
      ...(fullpageUrl ? [{ url: fullpageUrl, label: "全站完整长图（可滚动）" }] : []),
      ...siteFrameUrls.slice(1).map((url, idx) => ({
        url,
        label: `滚动关键帧 ${idx + 2}`,
      })),
    ];

    const siteDisplayName = `${titleCaseSlug(templateId)} · v6`;
    const siteId = `v6-site-${sid}`;
    const provisionalSiteAsset: DesignSystemAsset = {
      id: siteId,
      name: siteDisplayName,
      description: zhSummary,
      descriptionEn: enSummary || zhSummary,
      source: "curated-v6-full",
      ...(liveUrl ? { liveUrl } : {}),
      modality: "web",
      density: siteDensity,
      confidence: "high",
      tags: Array.from(new Set([...zhTags, ...enTags])).slice(0, 14),
      tagsEn: enTags.slice(0, 10),
      isPreset: true,
      isProjectDefault: false,
      currentVersionId: "v6-1",
      versionCount: 1,
      versions: [
        {
          versionId: "v6-1",
          createdAt: now,
          note: "v6.0 完整整站动效规范",
          markdown: siteMd,
          tokensCss: siteTokensCss,
          parsed: siteParsed,
          audit: siteAudit,
        },
      ],
      ...(siteFrameUrls[0] ? { coverImageUrl: siteFrameUrls[0] } : {}),
      ...(siteFrameUrls.length > 0 ? { previewImages: siteFrameUrls } : {}),
      ...(sitePreviewFrames.length > 0 ? { previewFrames: sitePreviewFrames } : {}),
      schemaVersion: "6.0",
      depth: "full",
      granularity: "site",
      aestheticSummary: zhSummary,
      motionTier: motionTierRaw,
      markdown: siteMd,
      tokensCss: siteTokensCss,
      parsed: siteParsed,
      audit: siteAudit,
      createdAt: now,
      updatedAt: now,
    };
    const siteSummaryCheck = summarizeAsset(provisionalSiteAsset);
    const siteTaxonomy = inferTaxonomy({
      isDark: Boolean(siteSummaryCheck.previewTheme?.isDark),
      polarityText: polarity,
      archetype,
      typographyPairing: typoPairing,
      cornerGrammar,
      scenarios,
      moodTags,
      density: siteDensity,
      visualSummary: zhSummary,
      isSection: false,
    });
    newAssets.push({ ...provisionalSiteAsset, taxonomy: siteTaxonomy });
    sitesBuilt += 1;
    if (liveUrl) sitesWithLiveUrl += 1;

    // Extract substantive single-section full capsules
    for (const act of acts) {
      if (!shouldKeepActAsSection(act)) {
        skippedThinActs += 1;
        continue;
      }
      const { labelZh, extraTags } = inferSectionRoleZh(act.role);
      const secMd = buildSectionMarkdown({
        parentTemplateId: templateId,
        parentYaml: yamlBlock,
        section1,
        act,
        parentZhSummary: zhSummary,
        parentEnSummary: enSummary,
        parentMoodTags: moodTags,
        roleZh: labelZh,
        roleExtraTags: extraTags,
        ...(liveUrl ? { liveUrl } : {}),
      });
      const { parsed: secParsed, audit: secAudit } = auditDesignSystemMarkdown(secMd);
      if (secAudit.gates.allPassed) secAuditPassed += 1;
      const secTokensCss = buildTokensCss(secParsed);

      const kfFile =
        act.previewKf && availFrames.includes(act.previewKf)
          ? act.previewKf
          : (availFrames[0] ?? null);
      let kfUrl: string | null = null;
      if (kfFile) {
        kfUrl = await ensureFrameWebp(sid, kfFile, dryRun);
        if (kfUrl && !seenFrameKeys.has(`${sid}/${kfFile}`)) {
          seenFrameKeys.add(`${sid}/${kfFile}`);
          webpFramesReferenced += 1;
        }
      }

      const secId = `v6-sec-${sid}-act${act.index}`;
      const secZhDesc = `${labelZh}（${titleCaseSlug(act.role)}）· ${zhSummary}`;
      const secTags = Array.from(
        new Set([...extraTags, ...zhTags, act.role, ...enTags.slice(0, 4)]),
      ).slice(0, 14);
      const secTaxonomy = inferTaxonomy({
        isDark: Boolean(siteSummaryCheck.previewTheme?.isDark),
        polarityText: polarity,
        archetype,
        typographyPairing: typoPairing,
        cornerGrammar,
        scenarios,
        moodTags: [...moodTags, ...extraTags],
        density: siteDensity,
        visualSummary: secZhDesc,
        isSection: true,
        sectionRole: act.role,
      });

      newAssets.push({
        id: secId,
        name: `${labelZh} · ${titleCaseSlug(act.role)}`,
        description: secZhDesc.slice(0, 240),
        descriptionEn: `${titleCaseSlug(act.role)} section from ${titleCaseSlug(templateId)}`,
        source: `curated-v6-section:${siteId}`,
        ...(liveUrl ? { liveUrl } : {}),
        modality: "web",
        density: siteDensity,
        confidence: "high",
        tags: secTags,
        tagsEn: Array.from(new Set([act.role, ...enTags.slice(0, 6)])),
        isPreset: true,
        isProjectDefault: false,
        currentVersionId: "v6-1",
        versionCount: 1,
        versions: [
          {
            versionId: "v6-1",
            createdAt: now,
            note: "v6.0 单区块完整动效规范",
            markdown: secMd,
            tokensCss: secTokensCss,
            parsed: secParsed,
            audit: secAudit,
          },
        ],
        ...(kfUrl ? { coverImageUrl: kfUrl, previewImages: [kfUrl] } : {}),
        schemaVersion: "6.0",
        depth: "full",
        granularity: "section",
        aestheticSummary: secZhDesc.slice(0, 260),
        motionTier: motionTierRaw,
        taxonomy: secTaxonomy,
        markdown: secMd,
        tokensCss: secTokensCss,
        parsed: secParsed,
        audit: secAudit,
        createdAt: now,
        updatedAt: now,
      });
      sectionsBuilt += 1;
      if (liveUrl) sectionsWithLiveUrl += 1;
    }
  }

  // Merge cleanly into existing catalog:
  // Order: user assets first -> new v6 full sites -> existing ref-* visual sites -> new v6 full sections
  const rawIndex = JSON.parse(readFileSync(indexPath, "utf8")) as {
    schemaVersion?: number;
    seededPresets?: string[];
    summaries: Array<{ id: string; isPreset?: boolean }>;
  };

  const keptPrevSummaries = rawIndex.summaries.filter(
    (s) => !s.id.startsWith("v6-site-") && !s.id.startsWith("v6-sec-"),
  );
  const userSummaries = keptPrevSummaries.filter((s) => !s.isPreset);
  const visualPresetSummaries = keptPrevSummaries.filter((s) => Boolean(s.isPreset));

  const newSiteSummaries = newAssets
    .filter((a) => a.granularity === "site")
    .map((a) => summarizeAsset(a));
  const newSectionSummaries = newAssets
    .filter((a) => a.granularity === "section")
    .map((a) => summarizeAsset(a));

  if (!dryRun) {
    for (const asset of newAssets) {
      writeFileSync(join(itemsDir, `${asset.id}.json`), JSON.stringify(asset), "utf8");
    }
    const mergedSummaries = [
      ...userSummaries,
      ...newSiteSummaries,
      ...visualPresetSummaries,
      ...newSectionSummaries,
    ];
    writeFileSync(
      indexPath,
      JSON.stringify({
        schemaVersion: rawIndex.schemaVersion ?? 2,
        ...(rawIndex.seededPresets ? { seededPresets: rawIndex.seededPresets } : {}),
        summaries: mergedSummaries,
      }),
      "utf8",
    );
  }

  console.log(
    JSON.stringify(
      {
        dryRun,
        elapsedMs: Date.now() - startedAt,
        mdFilesFound: mdFiles.length,
        sitesBuilt,
        sitesWithLiveUrl,
        sitesWithFullpage,
        siteAuditPassed,
        sectionsBuilt,
        sectionsWithLiveUrl,
        secAuditPassed,
        skippedThinActs,
        webpFramesReferenced,
        keptUserAssets: userSummaries.length,
        keptVisualPresets: visualPresetSummaries.length,
        finalTotalSummaries:
          userSummaries.length +
          newSiteSummaries.length +
          visualPresetSummaries.length +
          newSectionSummaries.length,
      },
      null,
      2,
    ),
  );
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  void main();
}
