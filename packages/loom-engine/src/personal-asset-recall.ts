/**
 * Local personal-library recall for Loom agents.
 *
 * Scores names, tags, style, prompts and 1-hop workflow or shared-entity lineage on this
 * computer. No model call. A search returns at most 20 compact YAML cards.
 */

import type { PersonalAssetTaxonomy } from "@designpod/canvas-contracts/asset-taxonomy";
import {
  countMatchedTaxonomyAxes,
  taxonomyToSearchTerms,
} from "@designpod/canvas-contracts/asset-taxonomy";
import type {
  LoomPersonalAsset,
  LoomPersonalAssetGraphLink,
  LoomPersonalAssetGraphLinkKind,
  LoomPersonalAssetKind,
} from "@designpod/canvas-contracts/ipc";
import { Effect } from "effect";
import { matchesLoomBotId } from "./atomic-fs.js";

export interface AssetWorkflowLineageInput {
  workflowId: string;
  workflowTitle: string;
  /** Attachment IDs or asset IDs produced by this workflow. */
  fileIds: readonly string[];
  /** Verified directed derivation edges (upstream -> downstream). */
  derivations: ReadonlyArray<{ fromFileId: string; toFileId: string; label: string }>;
}

/** Optional L3 semantic/vector plug-in scorer. Unused in L1, and not called when omitted. */
export type AssetRecallSemanticScorer = (
  query: string,
  assets: readonly LoomPersonalAsset[],
) => ReadonlyMap<string, number> | Promise<ReadonlyMap<string, number>>;

export interface SearchPersonalAssetsInput {
  query?: string | undefined;
  tags?: readonly string[] | undefined;
  kind?: LoomPersonalAssetKind | undefined;
  folderId?: string | undefined;
  spaceId?: string | undefined;
  currentAgentId?: string | undefined;
  onlyCurrentAgent?: boolean | undefined;
  /** Default 5. Clamped to 1..20. */
  limit?: number | undefined;
  /** Default true. */
  includeLineage?: boolean | undefined;
  /** Optional confirmed bot taste terms used as a gentle ranking boost (never a hard filter). */
  preferenceTerms?: readonly string[] | undefined;
  /** Optional confirmed bot avoid terms used as a gentle ranking penalty when not explicitly requested. */
  avoidTerms?: readonly string[] | undefined;
}

export interface AssetRecallHit {
  assetId: string;
  name: string;
  kind: LoomPersonalAssetKind;
  projectId: string | null;
  score: number;
  matchedBy: string[];
  tags: string[];
  style: string;
  summary: string;
  workflows: Array<{ workflowId: string; title: string }>;
  relatedAssetIds: string[];
}

export interface PersonalAssetRecallResult {
  totalAssets: number;
  matchedCount: number;
  durationMs: number;
  yaml: string;
  hits: AssetRecallHit[];
}

interface RecallLineageEdge {
  assetId: string;
  name: string;
  label: string;
}

interface RecallRelated {
  assetId: string;
  name: string;
}

interface RecallCard extends AssetRecallHit {
  favorite: boolean;
  usage: string;
  promptHint: string;
  taxonomy?: PersonalAssetTaxonomy;
  derivedFrom: RecallLineageEdge[];
  derivedTo: RecallLineageEdge[];
  related: RecallRelated[];
}

export interface AssetStrongGraphEdge {
  readonly targetAssetId: string;
  readonly kind: LoomPersonalAssetGraphLinkKind;
  readonly label: string;
  readonly decay: number;
}

export interface AssetLineageIndex {
  workflowsByAssetId: ReadonlyMap<string, ReadonlyArray<{ workflowId: string; title: string }>>;
  derivedFromByAssetId: ReadonlyMap<string, readonly RecallLineageEdge[]>;
  derivedToByAssetId: ReadonlyMap<string, readonly RecallLineageEdge[]>;
  workflowSiblingsByAssetId: ReadonlyMap<string, readonly RecallRelated[]>;
  entitySiblingsByAssetId: ReadonlyMap<string, readonly RecallRelated[]>;
  strongEdgesByAssetId: ReadonlyMap<string, readonly AssetStrongGraphEdge[]>;
}

/** What `collectWorkflowLineage` needs of a workflow runtime. `WorkflowTools` satisfies this. */
export interface WorkflowLineageReader {
  list(): unknown;
  get(workflowId: string): unknown;
  runs(input: { workflowId: string; limit: number }): unknown;
}

const GENERIC_ASSET_NAME = /^(generated[-_]?image|visual-[a-z0-9-]+|image[-_]?\d*)(\.[a-z0-9]+)?$/i;

/** Filler that must not outrank a real subject. Dropped only when the query still has a specific term. */
const RECALL_STOP_WORDS = new Set([
  "图片",
  "图像",
  "文件",
  "文档",
  "素材",
  "资料",
  "模板",
  "参考",
  "历史",
  "风格",
  "帮我",
  "一下",
  "一个",
  "这个",
  "那个",
  "什么",
  "怎么",
  "可以",
  "需要",
  "想要",
  "给我",
  "看看",
  "找找",
  "表格",
  "数据",
  "内容",
  "视觉",
  "设计",
  "image",
  "images",
  "file",
  "files",
  "asset",
  "assets",
  "template",
  "style",
  "photo",
  "picture",
  "document",
  "data",
  "the",
  "a",
  "an",
  "of",
  "to",
  "for",
  "and",
  "or",
  "with",
  "my",
  "me",
  "please",
]);

const FIELD_WEIGHT = {
  name: 12,
  tags: 10,
  style: 7,
  usage: 5,
  description: 5,
  prompt: 4,
  ocr: 3,
} as const;

const EXPLICIT_TAG_BONUS = 14;
const CURRENT_AGENT_BOOST = 1.25;
const FAVORITE_BOOST = 1.5;
const SEMANTIC_WEIGHT = 8;
const SIBLING_CAP = 6;
const ENTITY_SIBLING_CAP = 4;
const DERIVED_CAP = 6;
const TAG_CAP = 8;
const SUMMARY_CAP = 160;
const USAGE_CAP = 100;
const PROMPT_HINT_CAP = 220;
const WORKFLOW_SCAN_CAP = 16;
const WORKFLOW_RUN_CAP = 6;
const DERIVATION_HOPS = 4;

const DIRECT_IMAGE_LABEL = "参考图衍生";
const DIRECT_FLOW_LABEL = "流程下游";
const TRANSITIVE_LABEL = "同流程衍生";

const STRONG_EDGE_DECAY: Readonly<Record<LoomPersonalAssetGraphLinkKind, number>> = {
  manual: 0.65,
  canvas: 0.58,
  workflow: 0.5,
  chat: 0.35,
};

const GENERIC_SIBLING_STYLE_BLOCKLIST = new Set([
  "极简",
  "极简主义",
  "极简克制",
  "商业",
  "现代",
  "科技",
  "高级",
  "简约",
  "深色",
  "暗黑",
  "浅色",
  "明亮",
  "红色",
  "蓝色",
  "绿色",
  "黄色",
  "白色",
  "黑色",
  "minimal",
  "minimalist",
  "modern",
  "clean",
  "dark",
  "light",
  "commercial",
  "tech",
]);

const PERSONAL_BILINGUAL_BRIDGE: ReadonlyArray<readonly [readonly string[], readonly string[]]> = [
  [
    ["大促", "促销", "双11", "双十一", "618", "年货节", "狂欢", "满减", "折扣", "热卖", "电商"],
    ["promo", "promotion", "sale", "campaign", "ecommerce", "shop", "促销", "大促", "折扣", "活动"],
  ],
  [
    ["美妆", "护肤", "口红", "精华", "香水", "香氛", "彩妆"],
    ["beauty", "skincare", "cosmetic", "perfume", "fragrance", "makeup", "护肤", "美妆", "香水"],
  ],
  [
    ["包装", "礼盒", "瓶身", "静物", "产品图", "实拍"],
    ["packaging", "package", "box", "bottle", "product"],
  ],
  [
    ["奢华", "高端", "轻奢", "尊享", "大牌"],
    ["luxury", "premium", "high-end", "elegant"],
  ],
  [
    ["金色", "金黄", "香槟金", "黑金", "红金", "流金"],
    ["gold", "golden", "champagne"],
  ],
  [
    ["海报", "主视觉", "横幅", "封面", "banner", "kv"],
    ["poster", "banner", "cover", "keyvisual", "campaign"],
  ],
  [
    ["定价", "价格表", "套餐", "订阅", "付费", "会员"],
    ["pricing", "price", "plan", "tier", "subscription", "paywall"],
  ],
  [
    ["网页", "官网", "落地页", "首页", "首屏"],
    ["web", "website", "landing", "hero", "page"],
  ],
  [
    ["科技", "未来", "人工智能", "数码", "硬件", "耳机", "手机"],
    ["tech", "technology", "futuristic", "ai", "hardware", "gadget"],
  ],
  [
    ["建筑", "空间", "室内", "家居", "展厅"],
    ["architecture", "interior", "space", "home", "gallery"],
  ],
  [
    ["时尚", "穿搭", "服装", "人像", "大片"],
    ["fashion", "editorial", "portrait", "lookbook", "apparel"],
  ],
  [
    ["咖啡", "茶饮", "奶茶", "餐饮", "美食", "甜品"],
    ["coffee", "cafe", "tea", "food", "drink", "restaurant", "咖啡", "茶饮", "餐饮"],
  ],
  [
    ["暗黑", "深色", "深底", "炫酷", "赛博", "霓虹"],
    ["dark", "neon", "cyber", "futuristic", "暗黑", "深色"],
  ],
  [
    ["极简", "留白", "克制", "杂志", "编辑风", "瑞士网格"],
    ["minimal", "minimalist", "editorial", "swiss", "clean", "whitespace", "极简", "留白"],
  ],
  [
    ["仪表盘", "控制台", "后台", "看板", "工作台"],
    ["dashboard", "admin", "console", "analytics", "workspace", "仪表盘", "看板"],
  ],
  [
    ["路演", "融资", "汇报", "年终", "财报", "总结"],
    ["pitch", "deck", "report", "summary", "kpi", "metrics", "汇报", "路演"],
  ],
  [
    ["漏斗", "桑基", "折线", "柱状", "地图", "雷达"],
    ["funnel", "sankey", "line", "bar", "map", "radar", "chart", "漏斗", "图表"],
  ],
  [
    ["中秋", "月饼", "春节", "新春", "国潮", "东方"],
    ["mid-autumn", "mooncake", "cny", "oriental", "guochao", "节庆", "国潮", "中式"],
  ],
];

const QUERY_DARK_RE = /(?:暗黑|深色|深底|黑底|夜景|赛博|暗调|dark|noir|obsidian)/i;
const QUERY_LIGHT_RE = /(?:浅色|浅底|白底|明亮|清新|暖白|light|bright|airy)/i;
const QUERY_RICH_RE =
  /(?:大促|促销|双11|双十一|618|年货节|狂欢|满减|高密度|丰富|饱满|撞色|热闹|promo|campaign|vibrant|rich)/i;
const QUERY_MINIMAL_RE =
  /(?:极简|留白|克制|冷淡|禅意|编辑风|瑞士网格|minimal|minimalist|whitespace|editorial)/i;
const QUERY_HUE_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ["red", /(?:红金|红色|朱红|赤红|绯红|红底|\bred\b|crimson)/i],
  ["orange", /(?:橙色|暖橙|琥珀|焦糖|\borange\b|amber)/i],
  ["yellow", /(?:黄色|明黄|金黄|\byellow\b|\bgold\b)/i],
  ["green", /(?:绿色|翠绿|抹茶|森系|\bgreen\b|emerald)/i],
  ["blue", /(?:蓝色|深蓝|克莱因蓝|青蓝|\bblue\b|cobalt|navy)/i],
  ["purple", /(?:紫色|紫罗兰|薰衣草|\bpurple\b|violet)/i],
];

interface QueryVisualSignals {
  readonly wantsDark: boolean;
  readonly wantsLight: boolean;
  readonly wantsRich: boolean;
  readonly wantsMinimal: boolean;
  readonly wantedHue: string | undefined;
  readonly synonymTokens: readonly string[];
}

function extractQueryVisualSignals(
  rawQuery: string,
  baseTokens: readonly string[],
): QueryVisualSignals {
  const lower = normalize(rawQuery);
  const wantsMinimal = QUERY_MINIMAL_RE.test(lower);
  const wantsRich = QUERY_RICH_RE.test(lower) && !wantsMinimal;
  const wantsDark = QUERY_DARK_RE.test(lower);
  const wantsLight = QUERY_LIGHT_RE.test(lower) && !wantsDark;
  let wantedHue: string | undefined;
  for (const [hue, re] of QUERY_HUE_PATTERNS) {
    if (re.test(lower)) {
      wantedHue = hue;
      break;
    }
  }
  const baseSet = new Set(baseTokens);
  const synSet = new Set<string>();
  for (const [triggers, expansions] of PERSONAL_BILINGUAL_BRIDGE) {
    if (triggers.some((t) => lower.includes(t))) {
      for (const exp of expansions) {
        const normExp = normalize(exp);
        if (normExp.length >= 2 && !baseSet.has(normExp)) {
          synSet.add(normExp);
        }
      }
    }
  }
  return {
    wantsDark,
    wantsLight,
    wantsRich,
    wantsMinimal,
    wantedHue,
    synonymTokens: [...synSet].slice(0, 24),
  };
}

let querySegmenter: Intl.Segmenter | null = null;

function segmenter(): Intl.Segmenter {
  querySegmenter ??= new Intl.Segmenter("zh", { granularity: "word" });
  return querySegmenter;
}

function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

function clip(value: string, max: number): string {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : flat.slice(0, max);
}

function uniqueStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const clean = value.trim();
    if (!clean) continue;
    const key = normalize(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/** Entity tags the knowledge graph would keep: short, specific, not a generic bucket. */
export function normalizeEntityTag(raw: string): string | null {
  const clean = raw.replace(/^#+/, "").trim();
  if (clean.length < 2 || clean.length > 12) return null;
  if (RECALL_STOP_WORDS.has(normalize(clean))) return null;
  return clean;
}

function entityTagKeys(asset: LoomPersonalAsset): string[] {
  const subject = asset.taxonomy?.subjectEntity?.trim();
  return uniqueStrings([
    ...(subject ? [subject] : []),
    ...(asset.tags ?? []),
    ...(asset.aiTags ?? []),
  ])
    .map((tag) => normalizeEntityTag(tag))
    .filter((tag): tag is string => tag !== null)
    .map((tag) => normalize(tag));
}

function mergedTags(asset: LoomPersonalAsset): string[] {
  return uniqueStrings([...(asset.tags ?? []), ...(asset.aiTags ?? [])]).slice(0, TAG_CAP);
}

function optionalPromptString(prompt: object, key: "zh" | "en"): string {
  if (!(key in prompt)) return "";
  const value = (prompt as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

function promptBlob(asset: LoomPersonalAsset): string {
  const prompt = asset.prompt;
  if (!prompt) return "";
  return [prompt.text, optionalPromptString(prompt, "zh"), optionalPromptString(prompt, "en")]
    .filter((part) => part.trim().length > 0)
    .join("\n");
}

/**
 * A generated filename such as `generated-image.png` is replaced by the first two real tags,
 * the same way the Library knowledge graph labels the node.
 */
export function resolveAssetDisplayName(asset: LoomPersonalAsset): string {
  const raw = asset.name.trim();
  if (!GENERIC_ASSET_NAME.test(raw)) return asset.name;
  const tags = uniqueStrings([...(asset.tags ?? []), ...(asset.aiTags ?? [])])
    .map((tag) => normalizeEntityTag(tag))
    .filter((tag): tag is string => tag !== null);
  if (tags.length >= 2) return `${tags[0]}·${tags[1]}`;
  if (tags.length === 1) return tags[0]!;
  return asset.name;
}

function pushToken(tokens: string[], seen: Set<string>, raw: string): void {
  const token = normalize(raw.trim());
  if (token.length < 2 || seen.has(token)) return;
  seen.add(token);
  tokens.push(token);
}

/**
 * Chinese compounds come from the word segmenter plus adjacent Han bigrams.
 * ASCII words are lowercase NFKC tokens. Generic fillers drop out when a specific term remains.
 */
export function tokenizeRecallQuery(query: string): string[] {
  const normalized = query.normalize("NFKC").trim();
  if (!normalized) return [];
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const part of segmenter().segment(normalized)) {
    if (part.isWordLike === false) continue;
    pushToken(tokens, seen, part.segment);
  }
  for (const run of normalized.match(/\p{Script=Han}+/gu) ?? []) {
    if (run.length >= 2 && run.length <= 8) pushToken(tokens, seen, run);
    for (let index = 0; index < run.length - 1; index += 1) {
      pushToken(tokens, seen, run.slice(index, index + 2));
    }
  }
  for (const word of normalized.match(/[A-Za-z0-9]+/g) ?? []) pushToken(tokens, seen, word);
  const specific = tokens.filter((token) => !RECALL_STOP_WORDS.has(token));
  return specific.length > 0 ? specific : tokens;
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return 5;
  return Math.min(20, Math.max(1, Math.trunc(limit)));
}

function isLiveAsset(asset: LoomPersonalAsset): boolean {
  return asset.deletedAt === null && asset.kind !== "folder";
}

function containsToken(haystack: string, token: string): boolean {
  return haystack.length > 0 && haystack.includes(token);
}

interface RankedAsset {
  asset: LoomPersonalAsset;
  score: number;
  matchedBy: string[];
  agentMatch: boolean;
}

interface NormalizedAssetSnapshot {
  readonly nameBlob: string;
  readonly normTags: readonly string[];
  readonly styleBlob: string;
  readonly usageBlob: string;
  readonly descriptionBlob: string;
  readonly prompt: string;
  readonly ocr: string;
  readonly visualBlob: string;
}

const normalizedSnapshotCache = new WeakMap<LoomPersonalAsset, NormalizedAssetSnapshot>();

function getNormalizedSnapshot(asset: LoomPersonalAsset): NormalizedAssetSnapshot {
  const cached = normalizedSnapshotCache.get(asset);
  if (cached) return cached;
  const displayName = resolveAssetDisplayName(asset);
  const nameBlob = normalize(uniqueStrings([asset.name, displayName]).join("\n"));
  const taxTerms = taxonomyToSearchTerms(asset.taxonomy);
  const tagList = uniqueStrings([...(asset.tags ?? []), ...(asset.aiTags ?? []), ...taxTerms]);
  const normTags = tagList.map((tag) => normalize(tag)).filter((t) => t.length > 0);
  const styleBlob = normalize(asset.style ?? "");
  const usageBlob = normalize(asset.usage ?? "");
  const descriptionBlob = normalize(asset.description);
  const prompt = normalize(promptBlob(asset));
  const ocr = normalize(asset.ocrText ?? "");
  const visualBlob = `${styleBlob} ${descriptionBlob} ${normTags.join(" ")}`;
  const snap: NormalizedAssetSnapshot = {
    nameBlob,
    normTags,
    styleBlob,
    usageBlob,
    descriptionBlob,
    prompt,
    ocr,
    visualBlob,
  };
  normalizedSnapshotCache.set(asset, snap);
  return snap;
}

function normTagsMatchToken(normTags: readonly string[], token: string): boolean {
  for (const norm of normTags) {
    if (norm.includes(token)) return true;
    if (norm.length >= 2 && token.includes(norm)) return true;
  }
  return false;
}

function scoreAsset(
  asset: LoomPersonalAsset,
  tokens: readonly string[],
  tokensJoined: string,
  explicitTagsNorm: readonly string[],
  currentAgentId: string | undefined,
  semanticScore: number,
  browsing: boolean,
  signals: QueryVisualSignals,
  useCount: number,
  tasteTokens: readonly string[],
  avoidTokens: readonly string[],
): RankedAsset {
  const snap = getNormalizedSnapshot(asset);
  let score = 0;
  const matched = new Set<string>();
  const hit = (field: keyof typeof FIELD_WEIGHT, matchedField: boolean, mult = 1) => {
    if (!matchedField) return;
    score += FIELD_WEIGHT[field] * mult;
    matched.add(field === "ocr" ? "ocr" : field === "description" ? "description" : field);
  };
  for (const token of tokens) {
    hit("name", containsToken(snap.nameBlob, token));
    hit("tags", normTagsMatchToken(snap.normTags, token));
    hit("style", containsToken(snap.styleBlob, token));
    hit("usage", containsToken(snap.usageBlob, token));
    hit("description", containsToken(snap.descriptionBlob, token));
    hit("prompt", containsToken(snap.prompt, token));
    hit("ocr", containsToken(snap.ocr, token));
  }
  // Bilingual & scenario synonym bridge (proportional field weight so cross-lingual hits stay competitive)
  for (const syn of signals.synonymTokens) {
    let synBonus = 0;
    if (containsToken(snap.nameBlob, syn)) synBonus += 9;
    if (normTagsMatchToken(snap.normTags, syn)) synBonus += 7;
    if (
      synBonus === 0 &&
      (containsToken(snap.styleBlob, syn) ||
        containsToken(snap.descriptionBlob, syn) ||
        containsToken(snap.usageBlob, syn))
    ) {
      synBonus += 5;
    }
    if (synBonus > 0) {
      score += synBonus;
      matched.add("bilingual-synonym");
    }
  }
  if (tokens.length > 0 && asset.taxonomy) {
    const axisHits = countMatchedTaxonomyAxes(tokensJoined, asset.taxonomy);
    if (axisHits > 0) {
      score += axisHits * 6;
      matched.add("taxonomy");
    }
  }
  for (const needle of explicitTagsNorm) {
    if (!normTagsMatchToken(snap.normTags, needle)) continue;
    score += EXPLICIT_TAG_BONUS;
    matched.add("tags");
  }
  if (semanticScore > 0) {
    score += semanticScore * SEMANTIC_WEIGHT;
    matched.add("semantic");
  }

  // Directional visual-coordinate scoring using AI-extracted taxonomy (tone / density / colorHue)
  if (score > 0 && asset.taxonomy) {
    const tax = asset.taxonomy;
    if (signals.wantsDark && tax.tone) {
      score += tax.tone === "dark" ? 4 : -6;
    } else if (signals.wantsLight && tax.tone) {
      score += tax.tone === "light" ? 4 : -6;
    }
    if (signals.wantsRich && tax.density) {
      if (tax.density === "compact") score += 5;
      else if (tax.density === "airy") score -= 6;
    } else if (signals.wantsMinimal && tax.density) {
      if (tax.density === "airy") score += 4;
      else if (tax.density === "compact") score -= 5;
    }
    if (signals.wantedHue && tax.colorHue === signals.wantedHue) {
      score += 3;
      matched.add("hue");
    }
    score = Math.max(1, score);
  }

  const agentMatch = matchesLoomBotId(asset.source.projectId, currentAgentId);
  if (score > 0 || browsing) {
    if (agentMatch) {
      score *= CURRENT_AGENT_BOOST;
      matched.add("project");
    }
    if (asset.favorite) {
      score += FAVORITE_BOOST;
      matched.add("favorite");
    }
    if (useCount > 0) {
      score += Math.min(4, Math.log2(1 + useCount) * 1.2);
      matched.add("reused");
    }
    if (tasteTokens.length > 0) {
      let tasteBoost = 0;
      for (const term of tasteTokens) {
        if (term.length < 2) continue;
        if (snap.visualBlob.includes(term)) {
          tasteBoost += 1.5;
          if (tasteBoost >= 4.5) break;
        }
      }
      if (tasteBoost > 0) {
        score += tasteBoost;
        matched.add("taste");
      }
    }
    if (avoidTokens.length > 0) {
      for (const term of avoidTokens) {
        if (term.length < 2 || tokensJoined.includes(term)) continue;
        if (snap.visualBlob.includes(term)) {
          score = Math.max(browsing ? 0 : 0.5, score - 1.5);
          break;
        }
      }
    }
  }
  if (browsing && matched.size === 0) matched.add("recent");
  return { asset, score, matchedBy: [...matched], agentMatch };
}

function compareIds(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function emptyIndex(): AssetLineageIndex {
  return {
    workflowsByAssetId: new Map(),
    derivedFromByAssetId: new Map(),
    derivedToByAssetId: new Map(),
    workflowSiblingsByAssetId: new Map(),
    entitySiblingsByAssetId: new Map(),
    strongEdgesByAssetId: new Map(),
  };
}

function pushCapped<T>(
  map: Map<string, T[]>,
  key: string,
  value: T,
  cap: number,
  same: (item: T) => boolean,
): void {
  const list = map.get(key);
  if (!list) {
    map.set(key, [value]);
    return;
  }
  if (list.length >= cap || list.some(same)) return;
  list.push(value);
}

/**
 * Workflow membership, verified derivation edges, same-workflow siblings, and assets that share
 * at least two entity tags. Caps keep a card to a 1-hop neighborhood.
 */
export function buildAssetLineageIndex(
  assets: readonly LoomPersonalAsset[],
  workflows: readonly AssetWorkflowLineageInput[],
  graphLinks: readonly LoomPersonalAssetGraphLink[] = [],
  focusAssetIds?: ReadonlySet<string>,
): AssetLineageIndex {
  const live = assets.filter(isLiveAsset);
  const byId = new Map(live.map((asset) => [asset.id, asset]));
  const assetIdByKey = new Map<string, string>();
  for (const asset of live) {
    assetIdByKey.set(asset.id, asset.id);
    const attachmentId = asset.source.attachmentId;
    if (attachmentId) assetIdByKey.set(attachmentId, asset.id);
  }
  const resolve = (fileId: string) => assetIdByKey.get(fileId.replace(/^asset:/, ""));

  const workflowsByAssetId = new Map<string, Array<{ workflowId: string; title: string }>>();
  const derivedFromByAssetId = new Map<string, RecallLineageEdge[]>();
  const derivedToByAssetId = new Map<string, RecallLineageEdge[]>();
  const workflowSiblingsByAssetId = new Map<string, RecallRelated[]>();
  const strongEdgesByAssetId = new Map<string, AssetStrongGraphEdge[]>();

  const pushStrongEdge = (
    fromId: string,
    toId: string,
    kind: LoomPersonalAssetGraphLinkKind,
    label: string,
    decay: number,
  ) => {
    if (fromId === toId) return;
    pushCapped(
      strongEdgesByAssetId,
      fromId,
      { targetAssetId: toId, kind, label, decay },
      DERIVED_CAP * 2,
      (item) => item.targetAssetId === toId && item.kind === kind,
    );
  };

  for (const workflow of workflows) {
    const memberIds = uniqueStrings(
      workflow.fileIds.map((fileId) => resolve(fileId) ?? "").filter(Boolean),
    );
    const title = workflow.workflowTitle.trim() || workflow.workflowId;
    for (const assetId of memberIds) {
      pushCapped(
        workflowsByAssetId,
        assetId,
        { workflowId: workflow.workflowId, title },
        4,
        (item) => item.workflowId === workflow.workflowId,
      );
    }
    for (const assetId of memberIds) {
      for (const siblingId of memberIds) {
        if (siblingId === assetId) continue;
        const sibling = byId.get(siblingId);
        if (!sibling) continue;
        pushCapped(
          workflowSiblingsByAssetId,
          assetId,
          { assetId: siblingId, name: resolveAssetDisplayName(sibling) },
          SIBLING_CAP,
          (item) => item.assetId === siblingId,
        );
      }
    }
    for (const edge of workflow.derivations) {
      const fromId = resolve(edge.fromFileId);
      const toId = resolve(edge.toFileId);
      if (!fromId || !toId || fromId === toId) continue;
      const fromAsset = byId.get(fromId);
      const toAsset = byId.get(toId);
      if (!fromAsset || !toAsset) continue;
      const label = edge.label.trim() || DIRECT_FLOW_LABEL;
      pushCapped(
        derivedToByAssetId,
        fromId,
        { assetId: toId, name: resolveAssetDisplayName(toAsset), label },
        DERIVED_CAP,
        (item) => item.assetId === toId,
      );
      pushCapped(
        derivedFromByAssetId,
        toId,
        { assetId: fromId, name: resolveAssetDisplayName(fromAsset), label },
        DERIVED_CAP,
        (item) => item.assetId === fromId,
      );
      pushStrongEdge(fromId, toId, "workflow", label, STRONG_EDGE_DECAY.workflow);
      pushStrongEdge(toId, fromId, "workflow", label, STRONG_EDGE_DECAY.workflow * 0.9);
    }
  }

  // Unified persisted factual edges (user manual links, canvas wires, workflow/chat links)
  for (const link of graphLinks) {
    const fromId = resolve(link.sourceAssetId);
    const toId = resolve(link.targetAssetId);
    if (!fromId || !toId || fromId === toId) continue;
    const fromAsset = byId.get(fromId);
    const toAsset = byId.get(toId);
    if (!fromAsset || !toAsset) continue;
    const label =
      link.label.trim() ||
      (link.kind === "manual"
        ? "手动关联"
        : link.kind === "canvas"
          ? "画布关联"
          : DIRECT_FLOW_LABEL);
    const decay = STRONG_EDGE_DECAY[link.kind] ?? 0.5;
    pushCapped(
      derivedToByAssetId,
      fromId,
      { assetId: toId, name: resolveAssetDisplayName(toAsset), label },
      DERIVED_CAP,
      (item) => item.assetId === toId,
    );
    pushCapped(
      derivedFromByAssetId,
      toId,
      { assetId: fromId, name: resolveAssetDisplayName(fromAsset), label },
      DERIVED_CAP,
      (item) => item.assetId === fromId,
    );
    pushStrongEdge(fromId, toId, link.kind, label, decay);
    pushStrongEdge(toId, fromId, link.kind, label, link.kind === "manual" ? decay : decay * 0.92);
  }

  return {
    workflowsByAssetId,
    derivedFromByAssetId,
    derivedToByAssetId,
    workflowSiblingsByAssetId,
    entitySiblingsByAssetId: entitySiblings(live, focusAssetIds),
    strongEdgesByAssetId,
  };
}

function entitySiblings(
  assets: readonly LoomPersonalAsset[],
  focusAssetIds?: ReadonlySet<string>,
): Map<string, RecallRelated[]> {
  if (focusAssetIds && focusAssetIds.size === 0) return new Map();
  const dfCap =
    assets.length >= 10 ? Math.max(4, Math.floor(assets.length * 0.4)) : Number.POSITIVE_INFINITY;
  const postings = new Map<string, string[]>();
  const tagsByAssetId = new Map<string, readonly string[]>();
  for (const asset of assets) {
    const keys = [...new Set(entityTagKeys(asset))].filter(
      (tag) => !GENERIC_SIBLING_STYLE_BLOCKLIST.has(tag),
    );
    if (focusAssetIds?.has(asset.id)) {
      tagsByAssetId.set(asset.id, keys);
    }
    for (const tag of keys) {
      const list = postings.get(tag);
      if (list) list.push(asset.id);
      else postings.set(tag, [asset.id]);
    }
  }
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const result = new Map<string, RecallRelated[]>();

  if (focusAssetIds) {
    for (const targetId of focusAssetIds) {
      const keys = tagsByAssetId.get(targetId);
      if (!keys || keys.length < 2) continue;
      const counts = new Map<string, number>();
      for (const tag of keys) {
        const ids = postings.get(tag);
        if (!ids || ids.length < 2 || ids.length > dfCap) continue;
        for (const otherId of ids) {
          if (otherId === targetId) continue;
          counts.set(otherId, (counts.get(otherId) ?? 0) + 1);
        }
      }
      const pairs = [...counts.entries()].filter(([, count]) => count >= 2);
      if (pairs.length === 0) continue;
      pairs.sort((left, right) => right[1] - left[1] || compareIds(left[0], right[0]));
      const ranked: RecallRelated[] = [];
      for (const [assetId] of pairs) {
        if (ranked.length >= ENTITY_SIBLING_CAP) break;
        const sibling = byId.get(assetId);
        if (!sibling) continue;
        ranked.push({ assetId, name: resolveAssetDisplayName(sibling) });
      }
      if (ranked.length > 0) result.set(targetId, ranked);
    }
    return result;
  }

  const shared = new Map<string, Map<string, number>>();
  const bump = (left: string, right: string) => {
    let row = shared.get(left);
    if (!row) {
      row = new Map();
      shared.set(left, row);
    }
    row.set(right, (row.get(right) ?? 0) + 1);
  };
  for (const ids of postings.values()) {
    if (ids.length < 2 || ids.length > dfCap) continue;
    for (let left = 0; left < ids.length; left += 1) {
      const leftId = ids[left]!;
      for (let right = left + 1; right < ids.length; right += 1) {
        const rightId = ids[right]!;
        bump(leftId, rightId);
        bump(rightId, leftId);
      }
    }
  }
  for (const asset of assets) {
    const row = shared.get(asset.id);
    if (!row) continue;
    const ranked: RecallRelated[] = [];
    const pairs = [...row.entries()].filter(([, count]) => count >= 2);
    pairs.sort((left, right) => right[1] - left[1] || compareIds(left[0], right[0]));
    for (const [assetId] of pairs) {
      if (ranked.length >= ENTITY_SIBLING_CAP) break;
      const sibling = byId.get(assetId);
      if (!sibling) continue;
      ranked.push({ assetId, name: resolveAssetDisplayName(sibling) });
    }
    if (ranked.length > 0) result.set(asset.id, ranked);
  }
  return result;
}

function yamlScalar(value: string | number | boolean): string {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "0";
    const rounded = Math.round(value * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : String(rounded);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  return JSON.stringify(value);
}

function yamlFlow(values: readonly string[]): string {
  return `[${values.map((value) => JSON.stringify(value)).join(", ")}]`;
}

function appendLine(lines: string[], indent: number, text: string): void {
  lines.push(`${"  ".repeat(indent)}${text}`);
}

/** Compact YAML for the cards an agent should read. Strings are JSON-quoted, so colons and quotes stay valid. */
export function formatAssetRecallYaml(input: {
  totalAssets: number;
  matchedCount: number;
  durationMs: number;
  hits: readonly RecallCard[];
}): string {
  const lines: string[] = ["recall:"];
  appendLine(lines, 1, `total_assets: ${input.totalAssets}`);
  appendLine(lines, 1, `matched: ${input.matchedCount}`);
  appendLine(lines, 1, `showing: ${input.hits.length}`);
  appendLine(lines, 1, `duration_ms: ${yamlScalar(input.durationMs)}`);
  appendLine(lines, 0, "assets:");
  if (input.hits.length === 0) {
    appendLine(lines, 1, "[]");
    return lines.join("\n");
  }
  for (const hit of input.hits) {
    appendLine(lines, 1, `- asset_id: ${yamlScalar(hit.assetId)}`);
    appendLine(lines, 2, `name: ${yamlScalar(hit.name)}`);
    appendLine(lines, 2, `kind: ${yamlScalar(hit.kind)}`);
    appendLine(lines, 2, `project: ${yamlScalar(hit.projectId || "global")}`);
    appendLine(lines, 2, `favorite: ${yamlScalar(hit.favorite)}`);
    appendLine(lines, 2, `score: ${yamlScalar(hit.score)}`);
    appendLine(lines, 2, `matched_by: ${yamlFlow(hit.matchedBy)}`);
    appendLine(lines, 2, `tags: ${yamlFlow(hit.tags)}`);
    appendLine(lines, 2, `style: ${yamlScalar(hit.style)}`);
    appendLine(lines, 2, `summary: ${yamlScalar(hit.summary)}`);
    appendLine(lines, 2, `usage: ${yamlScalar(hit.usage)}`);
    appendLine(lines, 2, `prompt_hint: ${yamlScalar(hit.promptHint)}`);
    if (hit.taxonomy) {
      const t = hit.taxonomy;
      appendLine(
        lines,
        2,
        `taxonomy: { role: ${yamlScalar(t.assetRole)}, slot: ${yamlScalar(t.slotFit)}, cleanliness: ${yamlScalar(t.cleanliness)}${t.orientation ? `, orientation: ${yamlScalar(t.orientation)}` : ""}${t.tone ? `, tone: ${yamlScalar(t.tone)}` : ""}${t.subjectEntity ? `, subject: ${yamlScalar(t.subjectEntity)}` : ""} }`,
      );
    }
    const hasLineage =
      hit.workflows.length > 0 ||
      hit.derivedFrom.length > 0 ||
      hit.derivedTo.length > 0 ||
      hit.related.length > 0;
    if (!hasLineage) continue;
    appendLine(lines, 2, "lineage:");
    if (hit.workflows.length > 0) {
      appendLine(lines, 3, "workflows:");
      for (const workflow of hit.workflows) {
        appendLine(lines, 4, `- workflow_id: ${yamlScalar(workflow.workflowId)}`);
        appendLine(lines, 5, `title: ${yamlScalar(workflow.title)}`);
      }
    }
    const writeEdges = (key: string, edges: readonly RecallLineageEdge[]) => {
      if (edges.length === 0) return;
      appendLine(lines, 3, `${key}:`);
      for (const edge of edges) {
        appendLine(lines, 4, `- asset_id: ${yamlScalar(edge.assetId)}`);
        appendLine(lines, 5, `name: ${yamlScalar(edge.name)}`);
        appendLine(lines, 5, `label: ${yamlScalar(edge.label)}`);
      }
    };
    writeEdges("derived_from", hit.derivedFrom);
    writeEdges("derived_to", hit.derivedTo);
    if (hit.related.length > 0) {
      appendLine(lines, 3, "related_assets:");
      for (const related of hit.related) {
        appendLine(lines, 4, `- asset_id: ${yamlScalar(related.assetId)}`);
        appendLine(lines, 5, `name: ${yamlScalar(related.name)}`);
      }
    }
  }
  return lines.join("\n");
}

function toCard(
  ranked: RankedAsset,
  index: AssetLineageIndex,
  includeLineage: boolean,
): RecallCard {
  const { asset } = ranked;
  const workflows = includeLineage ? [...(index.workflowsByAssetId.get(asset.id) ?? [])] : [];
  const derivedFrom = includeLineage ? [...(index.derivedFromByAssetId.get(asset.id) ?? [])] : [];
  const derivedTo = includeLineage ? [...(index.derivedToByAssetId.get(asset.id) ?? [])] : [];
  const related: RecallRelated[] = [];
  if (includeLineage) {
    const seen = new Set<string>();
    for (const item of [
      ...(index.workflowSiblingsByAssetId.get(asset.id) ?? []),
      ...(index.entitySiblingsByAssetId.get(asset.id) ?? []),
    ]) {
      if (seen.has(item.assetId)) continue;
      seen.add(item.assetId);
      related.push(item);
    }
  }
  return {
    assetId: asset.id,
    name: resolveAssetDisplayName(asset),
    kind: asset.kind,
    projectId: asset.source.projectId ?? null,
    favorite: asset.favorite,
    score: Math.round(ranked.score * 100) / 100,
    matchedBy: ranked.matchedBy,
    tags: mergedTags(asset),
    style: clip(asset.style ?? "", 80),
    summary: clip(asset.description, SUMMARY_CAP),
    usage: clip(asset.usage ?? "", USAGE_CAP),
    promptHint: clip(promptBlob(asset), PROMPT_HINT_CAP),
    ...(asset.taxonomy ? { taxonomy: asset.taxonomy } : {}),
    workflows,
    derivedFrom,
    derivedTo,
    related,
    relatedAssetIds: related.map((item) => item.assetId),
  };
}

function toHit(card: RecallCard): AssetRecallHit {
  return {
    assetId: card.assetId,
    name: card.name,
    kind: card.kind,
    projectId: card.projectId,
    score: card.score,
    matchedBy: card.matchedBy,
    tags: card.tags,
    style: card.style,
    summary: card.summary,
    workflows: card.workflows,
    relatedAssetIds: card.relatedAssetIds,
  };
}

async function semanticScores(
  scorer: AssetRecallSemanticScorer | undefined,
  query: string,
  assets: readonly LoomPersonalAsset[],
): Promise<ReadonlyMap<string, number>> {
  if (!scorer) return new Map();
  try {
    const scored = await scorer(query, assets);
    return scored;
  } catch {
    return new Map();
  }
}

/**
 * Rank live assets for one agent turn. An empty query and no tags browse the current project,
 * favorites, then recency. A query or a tag list never pads the page with unrelated files.
 */
export async function searchPersonalAssetsWithGraph(
  assets: readonly LoomPersonalAsset[],
  input: SearchPersonalAssetsInput,
  extras?: {
    workflows?: readonly AssetWorkflowLineageInput[] | undefined;
    graphLinks?: readonly LoomPersonalAssetGraphLink[] | undefined;
    useCounts?:
      | ReadonlyMap<
          string,
          { readonly count: number; readonly lastUsedAt?: number | null | undefined }
        >
      | undefined;
    semanticScorer?: AssetRecallSemanticScorer | undefined;
  },
): Promise<PersonalAssetRecallResult> {
  const started = performance.now();
  const live = assets.filter(isLiveAsset);
  const rawQuery = input.query ?? "";
  const tokens = tokenizeRecallQuery(rawQuery);
  const signals = extractQueryVisualSignals(rawQuery, tokens);
  const explicitTags = (input.tags ?? []).map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  const browsing = rawQuery.trim().length === 0 && explicitTags.length === 0;
  const includeLineage = input.includeLineage !== false;
  const limit = clampLimit(input.limit);
  const folderId = input.folderId?.trim();
  const spaceId = input.spaceId?.trim();
  const pool = live.filter((asset) => {
    if (input.kind !== undefined && asset.kind !== input.kind) return false;
    if (folderId) {
      if (folderId === "root") {
        if (asset.parentId !== null && asset.parentId !== undefined) return false;
      } else if (asset.parentId !== folderId) {
        return false;
      }
    }
    if (spaceId && asset.spaceId !== spaceId) return false;
    if (input.onlyCurrentAgent) {
      if (!matchesLoomBotId(asset.source.projectId, input.currentAgentId)) return false;
    }
    return true;
  });
  const tokensJoined = tokens.join(" ");
  const explicitTagsNorm = explicitTags.map((tag) => normalize(tag)).filter((t) => t.length > 0);
  const tasteTokens =
    input.preferenceTerms && input.preferenceTerms.length > 0
      ? tokenizeRecallQuery(input.preferenceTerms.join(" "))
      : [];
  const avoidTokens =
    input.avoidTerms && input.avoidTerms.length > 0
      ? tokenizeRecallQuery(input.avoidTerms.join(" "))
      : [];
  const poolById = new Map(pool.map((a) => [a.id, a]));
  const semantics = await semanticScores(extras?.semanticScorer, rawQuery, pool);
  const ranked = pool.map((asset) =>
    scoreAsset(
      asset,
      tokens,
      tokensJoined,
      explicitTagsNorm,
      input.currentAgentId,
      semantics.get(asset.id) ?? 0,
      browsing,
      signals,
      extras?.useCounts?.get(asset.id)?.count ?? 0,
      tasteTokens,
      avoidTokens,
    ),
  );
  const matched = browsing ? ranked : ranked.filter((item) => item.score > 0);
  const sortRanked = (list: RankedAsset[]) => {
    list.sort((left, right) => {
      if (browsing) {
        if (left.agentMatch !== right.agentMatch) return left.agentMatch ? -1 : 1;
        if (left.asset.favorite !== right.asset.favorite) return left.asset.favorite ? -1 : 1;
        if (left.score !== right.score) return right.score - left.score;
      } else if (left.score !== right.score) {
        return right.score - left.score;
      }
      if (left.asset.updatedAt !== right.asset.updatedAt)
        return right.asset.updatedAt - left.asset.updatedAt;
      return compareIds(left.asset.id, right.asset.id);
    });
  };
  sortRanked(matched);

  const focusIds = new Set(matched.slice(0, Math.max(limit * 2, 16)).map((m) => m.asset.id));
  const index =
    includeLineage && matched.length > 0
      ? buildAssetLineageIndex(live, extras?.workflows ?? [], extras?.graphLinks ?? [], focusIds)
      : emptyIndex();

  // True 1-hop Graph Recall: propagate strong factual edges (manual > canvas > workflow) from
  // top matched seeds so linked series/downstream assets without full literal tags are recalled.
  if (!browsing && includeLineage && matched.length > 0 && index.strongEdgesByAssetId.size > 0) {
    const matchedById = new Map(matched.map((item) => [item.asset.id, item]));
    const seeds = matched.slice(0, 5).filter((item) => item.score >= 8);
    let expanded = false;
    for (const seed of seeds) {
      const edges = index.strongEdgesByAssetId.get(seed.asset.id);
      if (!edges || edges.length === 0) continue;
      for (const edge of edges) {
        const neighbor = poolById.get(edge.targetAssetId);
        if (!neighbor) continue;
        const propagated = Math.min(seed.score * edge.decay, Math.max(1, seed.score - 2));
        if (propagated < 4) continue;
        const existing = matchedById.get(neighbor.id);
        if (existing) {
          if (propagated > existing.score) {
            existing.score = propagated;
            if (!existing.matchedBy.includes("graph-1hop")) existing.matchedBy.push("graph-1hop");
            expanded = true;
          }
        } else {
          const useCnt = extras?.useCounts?.get(neighbor.id)?.count ?? 0;
          const bonus =
            (neighbor.favorite ? FAVORITE_BOOST : 0) +
            (useCnt > 0 ? Math.min(3, Math.log2(1 + useCnt)) : 0);
          const hopItem: RankedAsset = {
            asset: neighbor,
            score: Math.min(seed.score - 1.5, propagated + bonus),
            matchedBy: ["graph-1hop", `${edge.kind}-link`],
            agentMatch: matchesLoomBotId(neighbor.source.projectId, input.currentAgentId),
          };
          matched.push(hopItem);
          matchedById.set(neighbor.id, hopItem);
          expanded = true;
        }
      }
    }
    if (expanded) sortRanked(matched);
  }

  const cards = matched.slice(0, limit).map((item) => toCard(item, index, includeLineage));
  const durationMs = Math.round((performance.now() - started) * 100) / 100;
  const yaml = formatAssetRecallYaml({
    totalAssets: live.length,
    matchedCount: matched.length,
    durationMs,
    hits: cards,
  });
  return {
    totalAssets: live.length,
    matchedCount: matched.length,
    durationMs,
    yaml,
    hits: cards.map(toHit),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPromiseLike(value: unknown): value is Promise<unknown> {
  return isRecord(value) && typeof value.then === "function";
}

async function readProduced(value: unknown): Promise<unknown> {
  if (Effect.isEffect(value))
    return Effect.runPromise(value as Effect.Effect<unknown, unknown, never>);
  if (isPromiseLike(value)) return value;
  return value;
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value.trim() : "";
}

function outputIds(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const ids: string[] = [];
  for (const match of trimmed.matchAll(/\/attachments\/([^/?#\s]+)/g)) {
    if (match[1]) ids.push(match[1]);
  }
  for (const match of trimmed.matchAll(/@\d+\s*\([^)\n]*\):\s*(\S+)/g)) {
    if (match[1]) ids.push(match[1]);
  }
  if (ids.length === 0 && /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,180}$/.test(trimmed)) ids.push(trimmed);
  return uniqueStrings(ids);
}

function nodeFileIds(node: Record<string, unknown>): string[] {
  const ids = [
    ...outputIds(node.attachmentId),
    ...outputIds(node.fileId),
    ...outputIds(node.assetId),
  ];
  const fields = isRecord(node.fields) ? node.fields : null;
  if (fields) {
    ids.push(
      ...outputIds(fields.attachmentId),
      ...outputIds(fields.fileId),
      ...outputIds(fields.assetId),
    );
    if (typeof fields.items === "string") {
      try {
        const parsed = JSON.parse(fields.items) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (isRecord(item)) ids.push(...outputIds(item.id));
          }
        }
      } catch {
        // A node field that is not JSON is not a file list.
      }
    }
  }
  return uniqueStrings(ids);
}

interface LineageGraph {
  nodes: Array<Record<string, unknown>>;
  edges: Array<{ from: string; to: string; type: string }>;
}

function parseGraph(value: unknown): LineageGraph {
  const record = isRecord(value) ? value : null;
  const nodes = Array.isArray(record?.nodes) ? record.nodes.filter(isRecord) : [];
  const edges: LineageGraph["edges"] = [];
  if (Array.isArray(record?.edges)) {
    for (const edge of record.edges) {
      if (!isRecord(edge)) continue;
      const from =
        typeof edge.from === "string"
          ? edge.from
          : typeof edge.source === "string"
            ? edge.source
            : "";
      const to =
        typeof edge.to === "string" ? edge.to : typeof edge.target === "string" ? edge.target : "";
      if (!from || !to) continue;
      edges.push({ from, to, type: typeof edge.type === "string" ? edge.type : "" });
    }
  }
  return { nodes, edges };
}

function parseSummaries(value: unknown): Array<{ id: string; title: string }> {
  if (!Array.isArray(value)) return [];
  const summaries: Array<{ id: string; title: string }> = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== "string" || item.id.length === 0) continue;
    summaries.push({
      id: item.id,
      title: stringField(item, "title") || stringField(item, "name") || item.id,
    });
  }
  return summaries;
}

interface ParsedStep {
  nodeId: string;
  status: string;
  output: string | null;
  outputAssetIds?: string[];
}

function parseSteps(input: unknown): ParsedStep[] {
  const steps: ParsedStep[] = [];
  const rawList = Array.isArray(input)
    ? input
    : isRecord(input) && Array.isArray(input.steps)
      ? input.steps
      : null;
  if (rawList) {
    for (const item of rawList) {
      if (!isRecord(item) || typeof item.nodeId !== "string") continue;
      steps.push({
        nodeId: item.nodeId,
        status: typeof item.status === "string" ? item.status : "",
        output: typeof item.output === "string" ? item.output : null,
      });
    }
  }
  // Support LoomWorkflowStore's real `stepRuns: Record<nodeId, LoomWorkflowStepRun>` format.
  if (isRecord(input) && isRecord(input.stepRuns)) {
    for (const [nodeId, rawStep] of Object.entries(input.stepRuns)) {
      if (!isRecord(rawStep)) continue;
      const assetIds = Array.isArray(rawStep.outputAssetIds)
        ? rawStep.outputAssetIds.filter(
            (id): id is string => typeof id === "string" && id.trim().length > 0,
          )
        : [];
      steps.push({
        nodeId,
        status: typeof rawStep.status === "string" ? rawStep.status : "",
        output: typeof rawStep.outputText === "string" ? rawStep.outputText : null,
        ...(assetIds.length > 0 ? { outputAssetIds: assetIds } : {}),
      });
    }
  }
  return steps;
}

/**
 * Reads up to 16 workflows and 6 runs each. A direct image edge is `参考图衍生`, any other direct
 * edge is `流程下游`, and a path through non-file nodes (at most 4 hops) is `同流程衍生`.
 * One broken workflow is skipped.
 */
export async function collectWorkflowLineage(
  reader: WorkflowLineageReader,
): Promise<AssetWorkflowLineageInput[]> {
  let summaries: Array<{ id: string; title: string }> = [];
  try {
    summaries = parseSummaries(await readProduced(reader.list())).slice(0, WORKFLOW_SCAN_CAP);
  } catch {
    return [];
  }
  const workflows: AssetWorkflowLineageInput[] = [];
  for (const summary of summaries) {
    try {
      const [detail, page] = await Promise.all([
        readProduced(reader.get(summary.id)).catch(() => null),
        readProduced(reader.runs({ workflowId: summary.id, limit: WORKFLOW_RUN_CAP })),
      ]);
      const detailRecord = isRecord(detail) ? detail : null;
      const detailGraph = parseGraph(detailRecord?.graph ?? detailRecord);
      const pageRecord = isRecord(page) ? page : null;
      const fileIds = new Set<string>();
      const derivations: Array<{ fromFileId: string; toFileId: string; label: string }> = [];
      const derivKeys = new Set<string>();
      const addDeriv = (fromFileId: string, toFileId: string, label: string) => {
        if (!fromFileId || !toFileId || fromFileId === toFileId) return;
        const key = `${fromFileId}->${toFileId}`;
        if (derivKeys.has(key)) return;
        derivKeys.add(key);
        derivations.push({ fromFileId, toFileId, label });
      };
      const runs = Array.isArray(page)
        ? page
        : Array.isArray(pageRecord?.runs)
          ? pageRecord.runs
          : [];
      for (const runValue of runs) {
        if (!isRecord(runValue)) continue;
        const nodeToFile = new Map<string, string>();
        for (const step of parseSteps(runValue)) {
          if (step.status !== "done" && step.status !== "succeeded") continue;
          const ids = uniqueStrings([...(step.outputAssetIds ?? []), ...outputIds(step.output)]);
          if (ids.length === 0) continue;
          for (const id of ids) fileIds.add(id);
          const primary = ids[0];
          if (primary && !nodeToFile.has(step.nodeId)) nodeToFile.set(step.nodeId, primary);
        }
        const runRecord = isRecord(runValue.run) ? runValue.run : null;
        const graph = parseGraph(runRecord?.graph);
        const nodes = graph.nodes.length > 0 ? graph.nodes : detailGraph.nodes;
        for (const node of nodes) {
          const nodeId = stringField(node, "id");
          if (!nodeId || nodeToFile.has(nodeId)) continue;
          const ids = nodeFileIds(node);
          const primary = ids[0];
          if (!primary) continue;
          nodeToFile.set(nodeId, primary);
          for (const id of ids) fileIds.add(id);
        }
        const edges = graph.edges.length > 0 ? graph.edges : detailGraph.edges;
        const outgoing = new Map<string, Array<{ to: string; type: string }>>();
        for (const edge of edges) {
          const list = outgoing.get(edge.from);
          if (list) list.push({ to: edge.to, type: edge.type });
          else outgoing.set(edge.from, [{ to: edge.to, type: edge.type }]);
        }
        for (const [startNodeId, fromFileId] of nodeToFile) {
          const visited = new Set<string>([startNodeId]);
          const queue: Array<{ nodeId: string; depth: number }> = [
            { nodeId: startNodeId, depth: 0 },
          ];
          while (queue.length > 0) {
            const current = queue.shift();
            if (!current || current.depth >= DERIVATION_HOPS) continue;
            for (const edge of outgoing.get(current.nodeId) ?? []) {
              if (visited.has(edge.to)) continue;
              visited.add(edge.to);
              const targetFileId = nodeToFile.get(edge.to);
              if (targetFileId) {
                const label =
                  current.depth === 0 && edge.type === "image"
                    ? DIRECT_IMAGE_LABEL
                    : current.depth === 0
                      ? DIRECT_FLOW_LABEL
                      : TRANSITIVE_LABEL;
                addDeriv(fromFileId, targetFileId, label);
              } else {
                queue.push({ nodeId: edge.to, depth: current.depth + 1 });
              }
            }
          }
        }
      }
      for (const step of parseSteps(pageRecord?.soloSteps)) {
        if (step.status !== "done") continue;
        for (const id of outputIds(step.output)) fileIds.add(id);
      }
      if (fileIds.size === 0) continue;
      const title =
        (detailRecord && isRecord(detailRecord.summary)
          ? stringField(detailRecord.summary, "title")
          : "") || summary.title;
      workflows.push({
        workflowId: summary.id,
        workflowTitle: title,
        fileIds: [...fileIds],
        derivations,
      });
    } catch {
      // A workflow that cannot be read does not fail the library search.
    }
  }
  return workflows;
}
