/**
 * Bilingual Design Query & Diversity Engine.
 *
 * Solves two structural flaws across ODB's 76k+ design assets/inspirations:
 * 1. Rigid whole-string `includes(q)` / strict `AND` with zero Chinese<->English expansion
 *    (which caused multi-word queries to return 0 results).
 * 2. Deterministic `candidates[0]` / static order lock-in
 *    (which caused AI to recycle the same 0.1% slice over and over).
 */

export interface ExpandedConceptGroup {
  readonly primary: string;
  readonly terms: readonly string[];
  readonly weight: number;
}

export interface ExpandedDesignQuery {
  readonly raw: string;
  readonly normalized: string;
  readonly groups: readonly ExpandedConceptGroup[];
  readonly allTerms: readonly string[];
  readonly wantsDark: boolean;
  readonly wantsLight: boolean;
}

export interface ScoredField {
  readonly text: string;
  readonly weight: number;
  /** Optimization hint: true when caller already trimmed & lowercased `text`. */
  readonly preLowered?: boolean | undefined;
}

export interface DiversitySelectionOptions<T> {
  readonly limit: number;
  readonly getId: (item: T) => string;
  readonly getScore: (item: T) => number;
  readonly getGroupKey?: ((item: T) => string) | undefined;
  readonly getStyleKey?: ((item: T) => string) | undefined;
  readonly poolKey?: string | undefined;
  readonly minScoreRatio?: number | undefined;
  readonly candidatePoolCap?: number | undefined;
  /** Optional deterministic seed for reproducible tests; omit for live rotation. */
  readonly seed?: number | undefined;
  readonly recordRecent?: boolean | undefined;
}

const STOP_WORDS = new Set([
  "帮我",
  "给我",
  "一个",
  "这个",
  "那个",
  "做个",
  "制作",
  "生成",
  "设计",
  "想要",
  "需要",
  "参考",
  "风格",
  "样式",
  "模板",
  "界面",
  "页面",
  "网页",
  "网站",
  "图片",
  "素材",
  "好看",
  "高级",
  "精致",
  "现代",
  "the",
  "a",
  "an",
  "of",
  "to",
  "for",
  "and",
  "or",
  "with",
  "in",
  "on",
  "at",
  "by",
  "from",
  "design",
  "style",
  "page",
  "website",
  "web",
  "site",
  "template",
  "ui",
  "ux",
  "make",
  "create",
  "build",
  "modern",
  "nice",
  "good",
]);

/**
 * Curated bilingual design synonym clusters covering industry domains,
 * visual aesthetics, surface moods, and layout archetypes.
 */
const BILINGUAL_CLUSTERS: readonly (readonly string[])[] = [
  // Domains & Industries
  ["咖啡", "手冲", "烘焙", "饮品", "coffee", "cafe", "roaster", "espresso", "bakery"],
  ["茶", "茶饮", "新中式", "茶室", "tea", "matcha", "teahouse", "oriental", "zen"],
  ["餐饮", "美食", "餐厅", "食品", "零食", "food", "restaurant", "dining", "culinary", "beverage"],
  [
    "建筑",
    "室内",
    "空间",
    "家居",
    "家具",
    "酒店",
    "民宿",
    "architecture",
    "interior",
    "spatial",
    "furniture",
    "hotel",
    "ceramic",
  ],
  [
    "时尚",
    "服装",
    "穿搭",
    "潮流",
    "潮牌",
    "fashion",
    "apparel",
    "streetwear",
    "editorial",
    "lookbook",
  ],
  ["美妆", "护肤", "香水", "化妆品", "beauty", "skincare", "cosmetics", "fragrance", "serum"],
  ["珠宝", "奢品", "轻奢", "腕表", "高端", "luxury", "jewelry", "watch", "boutique", "prestige"],
  [
    "科技",
    "人工智能",
    "大模型",
    "智能",
    "tech",
    "ai",
    "artificial",
    "intelligence",
    "llm",
    "agent",
    "neural",
  ],
  [
    "软件",
    "云服务",
    "开发",
    "工具",
    "协作",
    "saas",
    "software",
    "cloud",
    "developer",
    "devtools",
    "workspace",
    "productivity",
  ],
  [
    "后台",
    "管理",
    "控制台",
    "仪表盘",
    "看板",
    "数据",
    "analytics",
    "dashboard",
    "admin",
    "console",
    "crm",
    "erp",
    "metrics",
    "b2b",
  ],
  [
    "金融",
    "支付",
    "银行",
    "理财",
    "投资",
    "fintech",
    "finance",
    "banking",
    "payment",
    "wealth",
    "trading",
  ],
  [
    "电商",
    "商城",
    "零售",
    "商店",
    "购物",
    "ecommerce",
    "commerce",
    "shop",
    "store",
    "retail",
    "product",
  ],
  [
    "医疗",
    "健康",
    "养生",
    "运动",
    "健身",
    "health",
    "medical",
    "wellness",
    "fitness",
    "clinic",
    "biotech",
  ],
  [
    "汽车",
    "新能源",
    "出行",
    "硬件",
    "数码",
    "电子",
    "automotive",
    "mobility",
    "hardware",
    "device",
    "industrial",
    "electronics",
  ],
  ["教育", "课程", "学习", "知识", "校园", "education", "learning", "course", "academy", "edtech"],
  [
    "艺术",
    "画廊",
    "美术馆",
    "展览",
    "文化",
    "博物馆",
    "art",
    "gallery",
    "museum",
    "exhibition",
    "culture",
    "studio",
  ],
  [
    "作品集",
    "个人",
    "创意",
    "工作室",
    "代理",
    "portfolio",
    "agency",
    "creative",
    "freelance",
    "designer",
  ],
  [
    "音乐",
    "播客",
    "音频",
    "影视",
    "娱乐",
    "游戏",
    "music",
    "audio",
    "podcast",
    "film",
    "cinema",
    "gaming",
    "game",
  ],
  [
    "旅游",
    "旅行",
    "户外",
    "自然",
    "环保",
    "travel",
    "outdoor",
    "nature",
    "eco",
    "sustainability",
    "adventure",
  ],
  [
    "品牌",
    "官网",
    "着陆页",
    "发布",
    "发布会",
    "宣传",
    "brand",
    "landing",
    "launch",
    "showcase",
    "campaign",
    "identity",
    "vi",
  ],
  [
    "海报",
    "主视觉",
    "banner",
    "广告",
    "视觉",
    "poster",
    "keyvisual",
    "kv",
    "editorial",
    "graphic",
    "typography",
  ],
  ["包装", "礼盒", "瓶身", "工业设计", "packaging", "bottle", "box", "mockup", "branding"],
  ["标志", "图标", "徽章", "logo", "mark", "wordmark", "icon", "monogram", "emblem"],
  ["路演", "演示", "汇报", "幻灯片", "ppt", "deck", "presentation", "pitch", "keynote", "slides"],
  // Visual Aesthetics & Moods
  [
    "极简",
    "简约",
    "克制",
    "留白",
    "干净",
    "minimal",
    "minimalist",
    "clean",
    "whitespace",
    "restrained",
    "simple",
  ],
  [
    "杂志",
    "画册",
    "编辑",
    "期刊",
    "排版",
    "editorial",
    "magazine",
    "typography",
    "serif",
    "publication",
  ],
  ["暗黑", "深色", "黑曜石", "夜色", "黑金", "dark", "obsidian", "noir", "midnight", "matte"],
  [
    "浅色",
    "亮色",
    "米白",
    "纸感",
    "奶油",
    "温润",
    "light",
    "ivory",
    "paper",
    "warm",
    "cream",
    "soft",
  ],
  [
    "瑞士",
    "网格",
    "栅格",
    "模块化",
    "几何",
    "swiss",
    "grid",
    "bento",
    "modular",
    "geometric",
    "bauhaus",
  ],
  [
    "赛博",
    "霓虹",
    "未来",
    "科幻",
    "炫酷",
    "cyberpunk",
    "neon",
    "futuristic",
    "scifi",
    "glow",
    "synthwave",
  ],
  ["复古", "胶片", "怀旧", "经典", "vintage", "retro", "film", "classic", "analog", "nostalgic"],
  [
    "立体",
    "三维",
    "渲染",
    "材质",
    "玻璃",
    "3d",
    "render",
    "glass",
    "glassmorphism",
    "clay",
    "metallic",
    "tactile",
  ],
  [
    "插画",
    "手绘",
    "国潮",
    "水墨",
    "动漫",
    "二次元",
    "illustration",
    "handdrawn",
    "anime",
    "ink",
    "vector",
    "cartoon",
  ],
  [
    "摄影",
    "实拍",
    "质感",
    "大片",
    "光影",
    "photography",
    "photo",
    "studio",
    "cinematic",
    "lighting",
    "realistic",
  ],
  [
    "粗野",
    "先锋",
    "实验",
    "前卫",
    "张力",
    "brutalist",
    "experimental",
    "avantgarde",
    "bold",
    "kinetic",
  ],
];

const CLUSTER_INDEX = new Map<string, readonly (readonly string[])[]>();
for (const cluster of BILINGUAL_CLUSTERS) {
  for (const term of cluster) {
    const key = term.toLowerCase();
    const list = CLUSTER_INDEX.get(key);
    if (list) {
      CLUSTER_INDEX.set(key, [...list, cluster]);
    } else {
      CLUSTER_INDEX.set(key, [cluster]);
    }
  }
}

function expandTokenToSynonyms(token: string): string[] {
  const lower = token.toLowerCase();
  const terms = new Set<string>([lower]);

  const directClusters = CLUSTER_INDEX.get(lower);
  if (directClusters) {
    for (const cluster of directClusters) {
      for (const synonym of cluster) {
        terms.add(synonym.toLowerCase());
      }
    }
    return [...terms];
  }

  // For compound CJK words (e.g. "精品手冲咖啡", "极简茶室"), check contained cluster terms
  if (/[\u4e00-\u9fff]/.test(lower) && lower.length >= 2) {
    for (const [key, clusters] of CLUSTER_INDEX.entries()) {
      if (key.length >= 1 && /[\u4e00-\u9fff]/.test(key) && lower.includes(key)) {
        for (const cluster of clusters) {
          for (const synonym of cluster) {
            terms.add(synonym.toLowerCase());
          }
        }
      }
    }
  }

  return [...terms];
}

/**
 * Tokenizes a Chinese/English/mixed design query into weighted concept groups
 * with automatic bilingual synonym expansion.
 */
export function tokenizeAndExpandDesignQuery(raw: string): ExpandedDesignQuery {
  const normalized = raw.normalize("NFKC").trim();
  const lower = normalized.toLowerCase();
  const wantsDark = /(?:暗黑|深色|黑金|暗调|夜色|黑曜石|obsidian|midnight|noir|\bdark\b)/i.test(
    normalized,
  );
  const wantsLight =
    /(?:浅色|亮色|明亮|米白|纸感|奶油|温润|ivory|alabaster|daylight|\blight\b)/i.test(normalized);

  if (!normalized) {
    return {
      raw,
      normalized: "",
      groups: [],
      allTerms: [],
      wantsDark,
      wantsLight,
    };
  }

  // Split into Latin words & contiguous CJK runs
  const rawSegments = normalized
    .split(/[\s,，。、;；:：/\\|()（）【】[\]!?！？"“”'‘’·—–-]+/u)
    .map((s) => s.trim())
    .filter(Boolean);

  const conceptCandidates: Array<{ primary: string; weight: number }> = [];
  const seenPrimaries = new Set<string>();

  const pushCandidate = (token: string, weight: number) => {
    const clean = token.trim().toLowerCase();
    if (!clean || STOP_WORDS.has(clean) || seenPrimaries.has(clean)) return;
    if (/^[a-z0-9]+$/i.test(clean) && clean.length < 2) return;
    seenPrimaries.add(clean);
    conceptCandidates.push({ primary: clean, weight });
  };

  for (const seg of rawSegments) {
    const hasCjk = /[\u4e00-\u9fff]/.test(seg);
    const hasLatin = /[a-z0-9]/i.test(seg);

    if (hasLatin && hasCjk) {
      for (const m of seg.matchAll(/[a-z0-9]{2,}/gi)) {
        pushCandidate(m[0], 1.2);
      }
      for (const m of seg.matchAll(/[\u4e00-\u9fff]+/g)) {
        pushCandidate(m[0], 1.2);
      }
    } else if (hasCjk) {
      // Extract known domain/style sub-terms from long CJK sentences first
      let matchedKnown = false;
      for (const key of CLUSTER_INDEX.keys()) {
        if (/[\u4e00-\u9fff]/.test(key) && seg.includes(key)) {
          pushCandidate(key, key.length >= 2 ? 1.25 : 0.9);
          matchedKnown = true;
        }
      }
      if (!matchedKnown && seg.length <= 6) {
        pushCandidate(seg, 1.1);
      } else if (!matchedKnown && seg.length > 6) {
        // Sliding 2-char CJK bigrams for unknown Chinese phrases
        for (let i = 0; i <= seg.length - 2; i += 2) {
          pushCandidate(seg.slice(i, i + 2), 0.9);
        }
      }
    } else {
      pushCandidate(seg, 1.15);
    }
  }

  // Fallback if every single token was a stop word
  if (conceptCandidates.length === 0 && rawSegments.length > 0) {
    for (const seg of rawSegments.slice(0, 4)) {
      const clean = seg.toLowerCase();
      if (!seenPrimaries.has(clean)) {
        seenPrimaries.add(clean);
        conceptCandidates.push({ primary: clean, weight: 0.8 });
      }
    }
  }

  const groups: ExpandedConceptGroup[] = [];
  const allTerms = new Set<string>();
  const seenClusterSignatures = new Set<string>();

  for (const candidate of conceptCandidates.slice(0, 10)) {
    const expanded = expandTokenToSynonyms(candidate.primary);
    const signature = expanded.slice().sort().join("|");
    if (seenClusterSignatures.has(signature)) continue;
    seenClusterSignatures.add(signature);
    groups.push({
      primary: candidate.primary,
      terms: expanded,
      weight: candidate.weight,
    });
    for (const t of expanded) {
      allTerms.add(t);
    }
  }

  return {
    raw,
    normalized: lower,
    groups,
    allTerms: [...allTerms],
    wantsDark,
    wantsLight,
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const CJK_TERM_RE = /[\u4e00-\u9fff]/;
const shortTermRegexCache = new Map<string, RegExp>();

function fieldContainsTerm(hayLower: string, term: string): boolean {
  if (!hayLower || !term) return false;
  if (CJK_TERM_RE.test(term)) {
    return hayLower.includes(term);
  }
  if (term.length <= 2) {
    let re = shortTermRegexCache.get(term);
    if (!re) {
      re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(term)}(?:$|[^a-z0-9])`, "i");
      shortTermRegexCache.set(term, re);
    }
    return re.test(hayLower);
  }
  return hayLower.includes(term);
}

/**
 * Scores a candidate across weighted text fields using Soft-AND concept coverage:
 * matching MORE distinct user concepts scores far higher than repeating one word.
 */
export function scoreDesignCandidate(
  query: ExpandedDesignQuery,
  fields: readonly ScoredField[],
): { readonly score: number; readonly matchedGroups: number; readonly exactPrimaryHits: number } {
  if (query.groups.length === 0) {
    return { score: 0, matchedGroups: 0, exactPrimaryHits: 0 };
  }

  const loweredFields: Array<{ readonly text: string; readonly weight: number }> = [];
  for (const f of fields) {
    if (f.preLowered) {
      if (f.text.length > 0) loweredFields.push(f);
    } else if (f.text.trim().length > 0) {
      loweredFields.push({ text: f.text.toLowerCase(), weight: f.weight });
    }
  }

  let score = 0;
  let matchedGroups = 0;
  let exactPrimaryHits = 0;

  // Bonus for exact full normalized query match in primary title/description
  if (query.normalized.length >= 2) {
    for (const f of loweredFields) {
      if (f.text.includes(query.normalized)) {
        score += f.weight * 2.2;
        break;
      }
    }
  }

  for (const group of query.groups) {
    let bestGroupFieldScore = 0;
    let hitPrimary = false;

    for (const f of loweredFields) {
      if (fieldContainsTerm(f.text, group.primary)) {
        bestGroupFieldScore = Math.max(bestGroupFieldScore, f.weight * 1.45 * group.weight);
        hitPrimary = true;
        continue;
      }
      for (const term of group.terms) {
        if (term === group.primary) continue;
        if (fieldContainsTerm(f.text, term)) {
          bestGroupFieldScore = Math.max(bestGroupFieldScore, f.weight * 0.95 * group.weight);
          break;
        }
      }
    }

    if (bestGroupFieldScore > 0) {
      matchedGroups += 1;
      score += bestGroupFieldScore;
      if (hitPrimary) exactPrimaryHits += 1;
    }
  }

  // Strong multi-concept coverage bonus so matching 3/3 concepts decisively beats 1/3
  if (matchedGroups >= 2) {
    score += matchedGroups * 4.5;
  }
  if (matchedGroups === query.groups.length && query.groups.length >= 2) {
    score += 6;
  }

  return { score, matchedGroups, exactPrimaryHits };
}

/**
 * Process-local anti-repeat ring buffer per pool so repeated searches / auto-matches
 * naturally explore across thousands of items instead of locking onto the exact same #1.
 */
const RECENT_POOL_LIMIT = 120;
const recentPicksByPool = new Map<string, string[]>();

export function recordRecentPoolPicks(poolKey: string, ids: readonly string[]): void {
  if (!poolKey || ids.length === 0) return;
  const prev = recentPicksByPool.get(poolKey) ?? [];
  const filtered = prev.filter((id) => !ids.includes(id));
  const next = [...filtered, ...ids].slice(-RECENT_POOL_LIMIT);
  recentPicksByPool.set(poolKey, next);
}

export function getRecentPoolPicks(poolKey: string): ReadonlySet<string> {
  return new Set(recentPicksByPool.get(poolKey) ?? []);
}

export function clearRecentPoolPicks(poolKey?: string): void {
  if (poolKey) {
    recentPicksByPool.delete(poolKey);
  } else {
    recentPicksByPool.clear();
  }
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Top-K Pool Diversified Selection (MMR-inspired + Anti-Repeat Rotation):
 *
 * Keeps selection strictly inside the high-relevance top band while spreading picks
 * across distinct brands/groups, styles, and avoiding recently surfaced IDs.
 */
export function diversifyRankedCandidates<T>(
  ranked: readonly T[],
  options: DiversitySelectionOptions<T>,
): T[] {
  const limit = Math.max(0, Math.floor(options.limit));
  if (limit === 0 || ranked.length === 0) return [];

  const poolCap = Math.max(limit * 4, options.candidatePoolCap ?? 48);
  const topScore = options.getScore(ranked[0]!);
  const minRatio = options.minScoreRatio ?? 0.5;
  const scoreFloor = topScore > 0 ? topScore * minRatio : Number.NEGATIVE_INFINITY;

  const eligible = ranked.slice(0, poolCap).filter((item) => options.getScore(item) >= scoreFloor);
  const workingPool =
    eligible.length >= limit ? eligible : ranked.slice(0, Math.max(limit, poolCap));

  const recentSet = options.poolKey ? getRecentPoolPicks(options.poolKey) : new Set<string>();
  const rng =
    typeof options.seed === "number" && Number.isFinite(options.seed)
      ? createMulberry32(Math.trunc(options.seed))
      : () => Math.random();

  // Mild exploration jitter (~14% of top score) inside the already-relevant pool
  // so high-scoring equals rotate naturally instead of freezing on index 0 forever.
  const jitterScale = topScore > 0 ? Math.max(1.5, topScore * 0.14) : 1;

  const remaining = workingPool.map((item) => ({
    item,
    id: options.getId(item),
    baseScore: options.getScore(item),
    groupKey: options.getGroupKey?.(item)?.trim().toLowerCase() ?? "",
    styleKey: options.getStyleKey?.(item)?.trim().toLowerCase() ?? "",
    jitter: rng() * jitterScale,
  }));

  const selected: T[] = [];
  const usedGroups = new Map<string, number>();
  const usedStyles = new Map<string, number>();

  while (selected.length < limit && remaining.length > 0) {
    let bestIdx = 0;
    let bestEffective = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < remaining.length; i += 1) {
      const entry = remaining[i]!;
      let effective = entry.baseScore + entry.jitter;

      // Penalize recently surfaced IDs so fresh items from the pool bubble up first
      if (recentSet.has(entry.id)) {
        effective -= Math.max(6, topScore * 0.38);
      }

      // Strong diversity spread across brands/sources and visual styles
      if (entry.groupKey) {
        const gCount = usedGroups.get(entry.groupKey) ?? 0;
        if (gCount > 0) {
          effective -= gCount * Math.max(8, topScore * 0.45);
        }
      }
      if (entry.styleKey) {
        const sCount = usedStyles.get(entry.styleKey) ?? 0;
        if (sCount > 0) {
          effective -= sCount * Math.max(3, topScore * 0.18);
        }
      }

      if (effective > bestEffective) {
        bestEffective = effective;
        bestIdx = i;
      }
    }

    const picked = remaining.splice(bestIdx, 1)[0]!;
    selected.push(picked.item);
    if (picked.groupKey) {
      usedGroups.set(picked.groupKey, (usedGroups.get(picked.groupKey) ?? 0) + 1);
    }
    if (picked.styleKey) {
      usedStyles.set(picked.styleKey, (usedStyles.get(picked.styleKey) ?? 0) + 1);
    }
  }

  if (options.poolKey && options.recordRecent !== false && selected.length > 0) {
    recordRecentPoolPicks(
      options.poolKey,
      selected.map((item) => options.getId(item)),
    );
  }

  return selected;
}
