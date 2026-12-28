/**
 * 3-Step Vibe-First Design System (`DESIGN.md`) Selector — directly mirroring DesignPod's
 * proven image-reference director (`poster-ideation.ts`):
 *
 * 1. **Vibe Spark (pure text, ~2s)**: Translates the user's product & audience into 3 genuinely
 *    contrasting aesthetic directions (`feelingQuery` + `toneHint` + `clicheToAvoid`) instead of
 *    dumping the raw prompt into a literal keyword bag that over-indexes on Swiss/yellow blocks.
 * 2. **Multi-Lane Diverse Recall (<20ms)**: Queries personal custom specs + full-depth v6 specs
 *    (`depth: "full"` strongly preferred) across the 3 orthogonal lanes, enforcing max-1 Swiss cap
 *    (unless explicitly requested) and style-key diversity to assemble 6 distinct candidates.
 * 3. **2×3 Visual Contact-Sheet Judge (~2–3s)**: Composites the 6 local `.webp` cover images into
 *    ONE numbered `2×3` contact sheet (`1..6`) and scores every candidate visually so the final
 *    picked `DESIGN.md` genuinely matches the product's soul.
 */

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type {
  DesignSystemAssetSummary,
  DesignSystemGranularity,
} from "@designpod/canvas-contracts/design-system";
import { getLogger } from "@designpod/logging";
import type { L2OwnershipScope } from "@designpod/studio-engine/design-system";
import {
  resolveSummaryDepth,
  searchDesignSystemCatalog,
} from "@designpod/studio-engine/design-system";
import { LIGHT_POLARITY_HOSPITALITY_DOMAIN_RE } from "@designpod/studio-engine/web-design";
import type { PosterReference } from "../loom-design/poster-references.js";
import { buildReferenceContactSheet } from "../loom-design/poster-references.js";

const VIBE_SPARK_TIMEOUT_MS = 14_000;
const VISUAL_JUDGE_TIMEOUT_MS = 22_000;

const EXPLICIT_SWISS_REQUEST_RE = /(?:瑞士|swiss|braun|博朗|dieter\s*rams|包豪斯|bauhaus)/i;
const SWISS_CANDIDATE_RE = /(?:瑞士|swiss|crosshair|十字准线|braun|bauhaus|网格图录)/i;
const YELLOW_BLOCK_RE =
  /(?:黄底|明黄|柠檬黄|荧光黄|acid\s*yellow|yellow\s*block|#f[ef][c-f][0-5])/i;

const HEALTH_MEDICAL_RE =
  /(?:医疗|体检|诊所|保健|健康扫描|临床|clinic|health\s*scan|medical|pharma|wellness|meditation|呼吸冥想)/i;
const BEAUTY_FASHION_RE =
  /(?:护肤|美妆|香氛|时装|内衣|成衣|珠宝|skincare|cosmetic|lingerie|fashion|apparel|fragrance|perfume)/i;
const DEV_SOFTWARE_RE =
  /(?:开发者|代码|编程|智能体|工作台|终端|云原生|基础设施|developer|coding|code|api|sdk|cli|agent|devops|saas|cloud)/i;
const HARDWARE_INDUSTRIAL_RE =
  /(?:音箱|耳机|相机|硬件|声学|监听|航空铝|数控|工业设计|机械|手表|hardware|speaker|audio|camera|industrial|cnc|acoustic|headphone)/i;
const ARCH_SPATIAL_RE =
  /(?:建筑|空间设计|室内|混凝土|美术馆|画廊|展陈|事务所|architecture|architect|spatial|interior|concrete|museum|gallery)/i;

export type DesignSystemVibeDomainHint =
  | "creative-studio"
  | "dev-tech"
  | "brand-commerce"
  | "editorial-media"
  | "enterprise-finance";

export type DesignSystemHeroMediumHint = "photography" | "motion-3d" | "product-ui" | "typography";

export interface DesignSystemVibeDirection {
  readonly label: string;
  readonly feelingQuery: string;
  readonly toneHint: "light" | "dark";
  readonly layoutMood: string;
  readonly domainHint?: DesignSystemVibeDomainHint | undefined;
  readonly heroMediumHint?: DesignSystemHeroMediumHint | undefined;
  readonly clicheToAvoid?: string | undefined;
}

export interface DesignSystemVibeSpark {
  readonly productEssence: string;
  readonly domainAnchorQuery?: string | undefined;
  readonly directions: readonly DesignSystemVibeDirection[];
  readonly allowSwiss: boolean;
}

export interface RecalledDesignSystemCandidate {
  readonly index: number;
  readonly laneLabel: string;
  readonly laneFeeling: string;
  readonly item: DesignSystemAssetSummary;
  readonly coverFilePath?: string | undefined;
}

export interface ScoredDesignSystemCandidate {
  readonly index: number;
  readonly id: string;
  readonly name: string;
  readonly score: number;
  readonly pros: string;
  readonly cons: string;
}

export interface SelectDesignSystemByVibeInput {
  readonly title?: string | undefined;
  readonly prompt: string;
  readonly allAssets: readonly DesignSystemAssetSummary[];
  readonly scope?: L2OwnershipScope | undefined;
  readonly granularity?: DesignSystemGranularity | undefined;
  readonly mediaDirs?: readonly string[] | undefined;
  readonly resolveCoverFilePath?:
    | ((coverImageUrl: string | undefined) => string | null | undefined)
    | undefined;
  readonly runtime?: AgentRuntime | undefined;
  readonly runModel?: AgentRunModel | undefined;
  readonly botId?: string | undefined;
  readonly spaceId?: string | undefined;
  readonly userId?: string | undefined;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly limit?: number | undefined;
  /** Skip Step 3 visual judging (useful when returning all 6 diverse candidates for user picking). */
  readonly skipVisualJudge?: boolean | undefined;
  /** Optional explicit vibe directions (useful for deterministic benchmarks & tests). */
  readonly overrideDirections?: readonly DesignSystemVibeDirection[] | undefined;
  readonly overrideDomainAnchorQuery?: string | undefined;
  readonly enableLlmInTests?: boolean | undefined;
}

export interface SelectDesignSystemByVibeResult {
  readonly spark: DesignSystemVibeSpark;
  readonly candidates: readonly RecalledDesignSystemCandidate[];
  readonly contactSheet?: AgentInputImage | undefined;
  readonly ranked: readonly ScoredDesignSystemCandidate[];
  readonly selected?: RecalledDesignSystemCandidate | undefined;
  readonly selectedReason: string;
  readonly usedVisualJudge: boolean;
  readonly elapsedMs: number;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*\r?\n/i, "")
    .replace(/\r?\n```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function runCompactLlmTurn(input: {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly roleTag: string;
  readonly instructions: string;
  readonly prompt: string;
  readonly image?: AgentInputImage | undefined;
  readonly timeoutMs: number;
}): Promise<string | null> {
  if (input.signal?.aborted) return null;
  const runId = `loom-ds-vibe-${input.roleTag}-${randomUUID()}`;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  input.signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);

  const effectiveModel: AgentRunModel =
    input.runModel.thinkingLevel &&
    input.runModel.thinkingLevel !== "off" &&
    input.runModel.thinkingLevel !== "minimal" &&
    input.runModel.thinkingLevel !== "low"
      ? { ...input.runModel, thinkingLevel: "low" }
      : input.runModel;

  try {
    const chunks: string[] = [];
    let doneText: string | undefined;
    for await (const event of input.runtime.run(
      {
        botId: input.botId,
        threadId: runId,
        runId,
        model: effectiveModel,
        instructions: input.instructions,
        prompt: input.prompt,
        ...(input.image ? { currentTurnImages: [input.image] } : {}),
        history: [],
        tools: [],
        allowSilentEmpty: false,
        usageOperationKind: "answer",
      },
      {
        operationId: runId,
        traceId: input.traceId ?? runId,
        spaceId: input.spaceId,
        userId: input.userId,
        botId: input.botId,
        runId,
        signal: controller.signal,
      },
    )) {
      if (event.type === "text" && event.text) chunks.push(event.text);
      else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        doneText = event.text;
      }
    }
    return (doneText ?? chunks.join("")).trim() || null;
  } catch (error) {
    getLogger().warn("loom_ds_vibe.turn_failed", {
      roleTag: input.roleTag,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onAbort);
  }
}

const VIBE_SPARK_INSTRUCTIONS = [
  "You are a World-Class Creative Director brainstorming 3 GENUINELY DIFFERENT visual website aesthetic directions for a product/brand.",
  "Output ONLY one valid JSON object (no prose):",
  '{"productEssence":string,"domainAnchorQuery":string,"directions":[{"label":string,"feelingQuery":string,"toneHint":"light"|"dark","layoutMood":string,"domainHint":"creative-studio"|"dev-tech"|"brand-commerce"|"editorial-media"|"enterprise-finance","heroMediumHint":"photography"|"motion-3d"|"product-ui"|"typography","clicheToAvoid":string}]}',
  "Strict diversity rules:",
  "1. `domainAnchorQuery`: 4–6 broad industry/medium keywords matching the product category (e.g. `硬件 工业产品 声学 器物 hardware industrial` or `咖啡 烘焙 器物 自然 生活方式 botanical craft` or `开发者 代码 终端 软件 dev-tech developer` or `建筑 空间 美术馆 混凝土 architecture spatial`), preventing off-brand drift into medical/fashion/unrelated domains.",
  "2. Propose EXACTLY 3 contrasting directions that explore DIFFERENT visual worlds (never 3 variations of Swiss grid or yellow-block minimalism!).",
  "3. Mix tones & visual archetypes cleanly (e.g. one obsidian/cinematic dark stage, one warm editorial monograph/serif lookbook, one crisp gallery/architectural showcase — UNLESS the brand is a cafe/bakery/hospitality/clinic/bookstore where all 3 stay light/warm).",
  "4. Write `feelingQuery` as pure visual/aesthetic search phrases (Chinese + English vibe keywords) paired with `heroMediumHint` (`product-ui` for developer/software tools, `photography`/`motion-3d` for physical products, `photography`/`typography` for studios/architecture).",
].join("\n");

/**
 * Builds 3 orthogonal default vibe directions when LLM is unavailable or skipped in unit tests.
 */
export function buildDefaultVibeDirections(
  title: string | undefined,
  prompt: string,
): DesignSystemVibeSpark {
  const combined = `${title ?? ""}\n${prompt}`;
  const isHospitalityLight = LIGHT_POLARITY_HOSPITALITY_DOMAIN_RE.test(combined);
  const allowSwiss = EXPLICIT_SWISS_REQUEST_RE.test(combined);

  const domainAnchorQuery = isHospitalityLight
    ? "生活方式 器物 自然 手工 品牌 botanical craft lifestyle"
    : HARDWARE_INDUSTRIAL_RE.test(combined)
      ? "硬件 旗舰 工业设计 声学 精工 hardware industrial flagship"
      : DEV_SOFTWARE_RE.test(combined)
        ? "开发者 科技 代码 终端 精密仪表 dev-tech developer software"
        : ARCH_SPATIAL_RE.test(combined)
          ? "建筑 空间 作品集 美术馆 画册 architecture spatial gallery monograph"
          : undefined;

  if (isHospitalityLight) {
    return {
      productEssence: (title || prompt).slice(0, 60),
      ...(domainAnchorQuery ? { domainAnchorQuery } : {}),
      allowSwiss,
      directions: [
        {
          label: "暖纸社论画册",
          feelingQuery: "暖纸白 衬线大留白 杂志社论 warm alabaster editorial serif monograph",
          toneHint: "light",
          layoutMood: "杂志跨页社论与克制衬线",
          heroMediumHint: "photography",
          clicheToAvoid: "暗黑科技感与花哨弹窗",
        },
        {
          label: "自然器物陶土风",
          feelingQuery: "陶土 温润自然 留白画廊 生活方式 terracotta organic gallery craft",
          toneHint: "light",
          layoutMood: "大图留白与温润自然材质",
          heroMediumHint: "photography",
          clicheToAvoid: "冷冰冰的企业卡片墙",
        },
        {
          label: "北欧极简展陈",
          feelingQuery: "北欧极简 浅灰留白 影棚摄影 nordic minimalism quiet luxury studio",
          toneHint: "light",
          layoutMood: "非对称摄影画廊与呼吸感",
          heroMediumHint: "photography",
          clicheToAvoid: "密集边框表格",
        },
      ],
    };
  }

  const isDevTool = DEV_SOFTWARE_RE.test(combined);
  const isHardware = HARDWARE_INDUSTRIAL_RE.test(combined);
  return {
    productEssence: (title || prompt).slice(0, 60),
    ...(domainAnchorQuery ? { domainAnchorQuery } : {}),
    allowSwiss,
    directions: [
      {
        label: isHardware ? "暗黑雕塑硬件舞台" : "暗黑雕塑电影舞台",
        feelingQuery: isHardware
          ? "暗黑硬件旗舰 黑曜石 工业质感 雕塑光影 obsidian dark hardware flagship"
          : isDevTool
            ? "暗黑科技 黑曜石 精密仪表 纵向叙事 obsidian dark precision instrument"
            : "暗黑极简 黑曜石 电影感 雕塑光影 obsidian dark cinematic noir monolith",
        toneHint: "dark",
        layoutMood: "深邃暗场大图与强戏剧反差",
        ...(isDevTool
          ? { heroMediumHint: "product-ui" as const }
          : isHardware
            ? { heroMediumHint: "motion-3d" as const }
            : {}),
        clicheToAvoid: "廉价蓝紫霓虹渐变",
      },
      {
        label: "美术馆图录画册",
        feelingQuery: "暖纸白 美术馆图录 高奢克制 杂志社论 warm alabaster museum monograph luxury",
        toneHint: "light",
        layoutMood: "大留白图录分栏与克制排字",
        heroMediumHint: "photography",
        clicheToAvoid: "普通 SaaS 三列小卡片",
      },
      {
        label: "当代先锋展厅",
        feelingQuery: "极简影棚 建筑感 非对称展陈 精致交互 gallery showroom architectural kinetic",
        toneHint: "light",
        layoutMood: "跨栏出血大图与破格非对称构图",
        clicheToAvoid: "单调黄底黑框模板",
      },
    ],
  };
}

function resolveLocalCoverPath(
  coverImageUrl: string | undefined,
  mediaDirs: readonly string[],
): string | undefined {
  if (!coverImageUrl?.trim()) return undefined;
  const match = /\/media\/([a-zA-Z0-9._-]+)$/.exec(coverImageUrl.trim());
  const filename = match?.[1];
  if (!filename) return undefined;
  for (const dir of mediaDirs) {
    const abs = join(dir, filename);
    if (existsSync(abs)) return abs;
  }
  return undefined;
}

function isSwissOrYellowBlock(item: DesignSystemAssetSummary): boolean {
  const blob = `${item.name} ${item.description} ${item.tags.join(" ")} ${item.aestheticSummary ?? ""}`;
  return SWISS_CANDIDATE_RE.test(blob) || YELLOW_BLOCK_RE.test(blob);
}

function isOffDomainNoise(item: DesignSystemAssetSummary, promptText: string | undefined): boolean {
  if (!promptText?.trim()) return false;
  const itemBlob = `${item.name} ${item.description} ${item.tags.join(" ")} ${item.aestheticSummary ?? ""} ${item.taxonomy?.visualSummary ?? ""}`;
  // Never drag medical/wellness/clinic/meditation templates into non-health brands.
  if (HEALTH_MEDICAL_RE.test(itemBlob) && !HEALTH_MEDICAL_RE.test(promptText)) {
    return true;
  }
  // Never drag lingerie/cosmetics/fashion templates into hardware, dev-tech, or architecture.
  if (
    BEAUTY_FASHION_RE.test(itemBlob) &&
    !BEAUTY_FASHION_RE.test(promptText) &&
    (DEV_SOFTWARE_RE.test(promptText) ||
      HARDWARE_INDUSTRIAL_RE.test(promptText) ||
      ARCH_SPATIAL_RE.test(promptText))
  ) {
    return true;
  }
  // Never drag pure software/app UI (`product-ui`) templates into physical hospitality/architecture brands.
  if (
    item.taxonomy?.heroMedium === "product-ui" &&
    !DEV_SOFTWARE_RE.test(promptText) &&
    (LIGHT_POLARITY_HOSPITALITY_DOMAIN_RE.test(promptText) || ARCH_SPATIAL_RE.test(promptText))
  ) {
    return true;
  }
  return false;
}

/**
 * Multi-lane diverse candidate recall across 3 orthogonal vibe directions.
 * Strictly prioritizes `depth: "full"` v6 complete site specs + personal custom specs,
 * aligns with domain/medium context while filtering cross-domain noise, caps Swiss/yellow-block
 * templates to at most 1 (unless explicitly requested), and ensures every slot represents a
 * genuinely distinct visual style key.
 */
export function recallDiverseDesignSystemCandidates(input: {
  readonly allAssets: readonly DesignSystemAssetSummary[];
  readonly spark: DesignSystemVibeSpark;
  readonly promptText?: string | undefined;
  readonly scope?: L2OwnershipScope | undefined;
  readonly granularity?: DesignSystemGranularity | undefined;
  readonly mediaDirs?: readonly string[] | undefined;
  readonly resolveCoverFilePath?:
    | ((coverImageUrl: string | undefined) => string | null | undefined)
    | undefined;
  readonly limit?: number | undefined;
  readonly preferLightOnly?: boolean | undefined;
}): RecalledDesignSystemCandidate[] {
  const limit = Math.max(2, Math.min(6, input.limit ?? 6));
  const scope = input.scope ?? "all";
  const granularity = input.granularity ?? "site";
  const mediaDirs = input.mediaDirs ?? [];

  // Prefer `depth: "full"` complete specs (and all personal non-preset custom specs) first!
  const fullOrPersonalPool = input.allAssets.filter(
    (item) => !item.isPreset || resolveSummaryDepth(item) === "full",
  );
  const primaryPool = fullOrPersonalPool.length >= limit ? fullOrPersonalPool : input.allAssets;

  const picked: RecalledDesignSystemCandidate[] = [];
  const seenIds = new Set<string>();
  const seenGroups = new Set<string>();
  const seenStyleKeys = new Set<string>();
  let swissCount = 0;
  const maxSwiss = input.spark.allowSwiss ? 2 : 1;

  const tryTakeFromLane = (
    lane: DesignSystemVibeDirection,
    pool: readonly DesignSystemAssetSummary[],
    targetForLane: number,
    relaxedDiversity: boolean,
  ): number => {
    const toneFilter = input.preferLightOnly ? "light" : lane.toneHint;
    const laneQuery = input.spark.domainAnchorQuery
      ? `${lane.feelingQuery} ${input.spark.domainAnchorQuery}`.trim()
      : lane.feelingQuery;
    const res = searchDesignSystemCatalog(pool, {
      query: laneQuery,
      scope,
      granularity,
      tone: toneFilter,
      ...(lane.domainHint && !relaxedDiversity ? { domain: lane.domainHint } : {}),
      ...(lane.heroMediumHint && !relaxedDiversity ? { heroMedium: lane.heroMediumHint } : {}),
      limit: 24,
      recordRecent: false,
    });
    let added = 0;
    for (const item of res.items) {
      if (added >= targetForLane || picked.length >= limit) break;
      if (seenIds.has(item.id)) continue;

      const groupKey =
        item.name
          .split(/[·—–-]/)[0]
          ?.trim()
          .toLowerCase() || item.id;
      const styleKey = item.taxonomy
        ? `${item.taxonomy.tone}:${item.taxonomy.layout}:${item.taxonomy.surfaceCraft}`
        : `${item.previewTheme?.isDark ? "dark" : "light"}:${item.tags.slice(0, 2).join("|")}`;

      if (!relaxedDiversity) {
        if (isOffDomainNoise(item, input.promptText)) continue;
        if (seenGroups.has(groupKey)) continue;
        if (seenStyleKeys.has(styleKey)) continue;
        if (isSwissOrYellowBlock(item) && swissCount >= maxSwiss) continue;
      }

      seenIds.add(item.id);
      seenGroups.add(groupKey);
      seenStyleKeys.add(styleKey);
      if (isSwissOrYellowBlock(item)) swissCount += 1;

      const resolvedCover =
        input.resolveCoverFilePath?.(item.coverImageUrl) ??
        resolveLocalCoverPath(item.coverImageUrl, mediaDirs);
      picked.push({
        index: picked.length + 1,
        laneLabel: lane.label,
        laneFeeling: lane.feelingQuery,
        item,
        coverFilePath: resolvedCover || undefined,
      });
      added += 1;
    }
    return added;
  };

  const perLaneTarget = Math.max(1, Math.ceil(limit / Math.max(1, input.spark.directions.length)));

  // Pass 1: Strict diversity across the 3 orthogonal vibe lanes on the full-depth + personal pool.
  for (const lane of input.spark.directions) {
    tryTakeFromLane(lane, primaryPool, perLaneTarget, false);
  }
  // Pass 2: Fill remaining slots cleanly if any lane was sparse.
  if (picked.length < limit) {
    for (const lane of input.spark.directions) {
      if (picked.length >= limit) break;
      tryTakeFromLane(lane, primaryPool, limit - picked.length, true);
    }
  }
  // Pass 3: Fallback to full catalog only if local full pool had fewer than `limit` items.
  if (picked.length < limit && primaryPool !== input.allAssets) {
    for (const lane of input.spark.directions) {
      if (picked.length >= limit) break;
      tryTakeFromLane(lane, input.allAssets, limit - picked.length, true);
    }
  }

  return picked.slice(0, limit).map((entry, idx) => ({ ...entry, index: idx + 1 }));
}

const VISUAL_JUDGE_INSTRUCTIONS = [
  "You are an Elite Web Art Director evaluating 6 candidate website DESIGN.md templates shown in a numbered 2×3 contact sheet (1..6).",
  "Output ONLY one valid JSON object (no markdown prose):",
  '{"selectedIndex":number,"selectedReason":string,"ranked":[{"index":number,"score":number,"pros":string,"cons":string}]}',
  "Scoring criteria (0–100):",
  "1. Does this template's REAL visual composition, polarity, typography tension, and breathing room genuinely elevate THIS specific brand/product (not generic SaaS, not wrong industry)?",
  "2. Penalize repetitive generic templates, off-brand domains (e.g. sports-nutrition energy gel for audio hardware), or noisy boxed grids.",
  "3. Sort `ranked` descending by score and set `selectedIndex` to the single strongest winner (1..6).",
].join("\n");

/**
 * Executes the full 3-step Vibe-First `DESIGN.md` selector:
 * Vibe Spark (3 contrasting feelings) → Multi-lane diverse recall (6 full specs) → 2×3 Visual Judge.
 */
export async function selectDesignSystemByVibe(
  input: SelectDesignSystemByVibeInput,
): Promise<SelectDesignSystemByVibeResult> {
  const startedAt = Date.now();
  const combinedPromptText = `${input.title ?? ""}\n${input.prompt}`;
  const preferLightOnly = LIGHT_POLARITY_HOSPITALITY_DOMAIN_RE.test(combinedPromptText);
  const allowSwiss = EXPLICIT_SWISS_REQUEST_RE.test(combinedPromptText);
  const canUseLlm =
    Boolean(input.runtime && input.runModel) && (!process.env.VITEST || input.enableLlmInTests);

  // Step 1: Creative Vibe Spark (3 contrasting aesthetic directions)
  let spark = buildDefaultVibeDirections(input.title, input.prompt);
  if (input.overrideDirections && input.overrideDirections.length > 0) {
    spark = {
      productEssence: (input.title || input.prompt).slice(0, 60),
      ...(input.overrideDomainAnchorQuery
        ? { domainAnchorQuery: input.overrideDomainAnchorQuery }
        : {}),
      allowSwiss,
      directions: input.overrideDirections.slice(0, 3),
    };
  } else if (canUseLlm && input.runtime && input.runModel) {
    const sparkPrompt = [
      input.title ? `项目标题：${input.title}` : "",
      `用户需求：${input.prompt.slice(0, 600)}`,
      preferLightOnly
        ? "极性护栏：该行业属于温暖日光/生活美学类，3 个方向全部保持浅色或自然暖调，禁止暗黑赛博。"
        : "鼓励 3 个方向拉开明显反差（例如至少包含 1 个暗调雕塑感 + 2 个不同流派的浅色/画册/展厅感），绝不要给出 3 个一样的瑞士网格方向。",
    ]
      .filter(Boolean)
      .join("\n");

    const rawSpark = await runCompactLlmTurn({
      runtime: input.runtime,
      runModel: input.runModel,
      botId: input.botId ?? "ds-vibe-spark",
      spaceId: input.spaceId ?? "default",
      userId: input.userId ?? "system",
      traceId: input.traceId,
      signal: input.signal,
      roleTag: "spark",
      instructions: VIBE_SPARK_INSTRUCTIONS,
      prompt: sparkPrompt,
      timeoutMs: VIBE_SPARK_TIMEOUT_MS,
    });
    const parsed = rawSpark ? extractJsonObject(rawSpark) : null;
    const rawDirs = Array.isArray(parsed?.directions) ? parsed.directions : [];
    const validDomains = new Set<DesignSystemVibeDomainHint>([
      "creative-studio",
      "dev-tech",
      "brand-commerce",
      "editorial-media",
      "enterprise-finance",
    ]);
    const validMediums = new Set<DesignSystemHeroMediumHint>([
      "photography",
      "motion-3d",
      "product-ui",
      "typography",
    ]);
    const validDirs: DesignSystemVibeDirection[] = [];
    for (const entry of rawDirs) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const label = typeof rec.label === "string" ? rec.label.trim() : "";
      const feelingQuery = typeof rec.feelingQuery === "string" ? rec.feelingQuery.trim() : "";
      if (!label || !feelingQuery) continue;
      const toneHint: "light" | "dark" =
        preferLightOnly || rec.toneHint !== "dark" ? "light" : "dark";
      const domainHint =
        typeof rec.domainHint === "string" &&
        validDomains.has(rec.domainHint as DesignSystemVibeDomainHint)
          ? (rec.domainHint as DesignSystemVibeDomainHint)
          : undefined;
      const heroMediumHint =
        typeof rec.heroMediumHint === "string" &&
        validMediums.has(rec.heroMediumHint as DesignSystemHeroMediumHint)
          ? (rec.heroMediumHint as DesignSystemHeroMediumHint)
          : undefined;
      validDirs.push({
        label,
        feelingQuery,
        toneHint,
        layoutMood: typeof rec.layoutMood === "string" ? rec.layoutMood.trim() : "",
        ...(domainHint ? { domainHint } : {}),
        ...(heroMediumHint ? { heroMediumHint } : {}),
        clicheToAvoid: typeof rec.clicheToAvoid === "string" ? rec.clicheToAvoid.trim() : undefined,
      });
    }
    if (validDirs.length >= 2) {
      const domainAnchorQuery =
        typeof parsed?.domainAnchorQuery === "string" && parsed.domainAnchorQuery.trim()
          ? parsed.domainAnchorQuery.trim()
          : undefined;
      spark = {
        productEssence:
          typeof parsed?.productEssence === "string" && parsed.productEssence.trim()
            ? parsed.productEssence.trim()
            : spark.productEssence,
        ...(domainAnchorQuery ? { domainAnchorQuery } : {}),
        allowSwiss,
        directions: validDirs.slice(0, 3),
      };
    }
  }

  // Step 2: Multi-lane diverse recall (6 full-depth diverse candidates)
  const candidates = recallDiverseDesignSystemCandidates({
    allAssets: input.allAssets,
    spark,
    promptText: combinedPromptText,
    scope: input.scope,
    granularity: input.granularity,
    mediaDirs: input.mediaDirs,
    resolveCoverFilePath: input.resolveCoverFilePath,
    limit: input.limit ?? 6,
    preferLightOnly,
  });

  if (candidates.length === 0) {
    return {
      spark,
      candidates: [],
      ranked: [],
      selectedReason: "未命中可用设计规范",
      usedVisualJudge: false,
      elapsedMs: Date.now() - startedAt,
    };
  }

  if (input.skipVisualJudge) {
    const defaultRanked: ScoredDesignSystemCandidate[] = candidates.map((c, idx) => ({
      index: c.index,
      id: c.item.id,
      name: c.item.name,
      score: 80 - idx * 3,
      pros: c.item.aestheticSummary ?? c.item.description.slice(0, 80),
      cons: "",
    }));
    const first = candidates[0];
    return {
      spark,
      candidates,
      ranked: defaultRanked,
      selected: first,
      selectedReason: `按「${first?.laneLabel ?? ""}」方向优先召回完整版规范 ${first?.item.name ?? ""}`,
      usedVisualJudge: false,
      elapsedMs: Date.now() - startedAt,
    };
  }

  // Step 3: Build 2×3 visual contact sheet from local covers (if available) and judge Top-1
  const sheetRefs: PosterReference[] = [];
  for (const cand of candidates) {
    if (!cand.coverFilePath) continue;
    try {
      const bytes = readFileSync(cand.coverFilePath);
      if (bytes.byteLength === 0) continue;
      const ext = extname(cand.coverFilePath).toLowerCase();
      const mimeType = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
      sheetRefs.push({
        id: cand.item.id,
        title: `${cand.index}. ${cand.item.name}`,
        source: "design-system",
        image: {
          name: `ds-${cand.index}${ext || ".webp"}`,
          mimeType,
          data: new Uint8Array(bytes),
        },
      });
    } catch {
      // Skip unreadable cover cleanly
    }
  }

  const contactSheet =
    sheetRefs.length === candidates.length
      ? ((await buildReferenceContactSheet(sheetRefs)) ?? undefined)
      : undefined;

  let ranked: ScoredDesignSystemCandidate[] = candidates.map((c, idx) => ({
    index: c.index,
    id: c.item.id,
    name: c.item.name,
    score: 80 - idx * 3,
    pros: c.item.aestheticSummary ?? c.item.description.slice(0, 80),
    cons: "",
  }));
  let selected = candidates[0];
  let selectedReason = `按「${selected?.laneLabel ?? ""}」方向优先选定完整版规范 ${selected?.item.name ?? ""}`;
  let usedVisualJudge = false;

  if (canUseLlm && input.runtime && input.runModel && candidates.length >= 2) {
    const manifestLines = candidates.map((c) => {
      const tone = c.item.previewTheme?.isDark ? "dark" : "light";
      const depth = resolveSummaryDepth(c.item);
      const summary = (c.item.aestheticSummary || c.item.description || "").slice(0, 110);
      return `${c.index}. [${c.item.id}] ${c.item.name} (${depth} · ${tone} · 方向=${c.laneLabel}) — ${summary}`;
    });
    const judgePrompt = [
      input.title ? `目标项目：${input.title}` : "",
      `用户需求：${input.prompt.slice(0, 450)}`,
      `产品本质：${spark.productEssence}`,
      contactSheet
        ? "已附带 1–6 号候选规范的 2×3 真实封面拼图，请结合真实视觉封面与下方摘要逐一打分，挑出最能托举该品牌气质的 1 套："
        : "请基于以下 6 套差异化完整规范的摘要逐一打分，挑出最契合该品牌气质的 1 套：",
      manifestLines.join("\n"),
    ]
      .filter(Boolean)
      .join("\n\n");

    const rawJudge = await runCompactLlmTurn({
      runtime: input.runtime,
      runModel: input.runModel,
      botId: input.botId ?? "ds-vibe-judge",
      spaceId: input.spaceId ?? "default",
      userId: input.userId ?? "system",
      traceId: input.traceId,
      signal: input.signal,
      roleTag: "judge",
      instructions: VISUAL_JUDGE_INSTRUCTIONS,
      prompt: judgePrompt,
      image: contactSheet,
      timeoutMs: VISUAL_JUDGE_TIMEOUT_MS,
    });

    const parsed = rawJudge ? extractJsonObject(rawJudge) : null;
    if (parsed) {
      const rawRanked = Array.isArray(parsed.ranked) ? parsed.ranked : [];
      const mapped: ScoredDesignSystemCandidate[] = [];
      for (const r of rawRanked) {
        if (!r || typeof r !== "object") continue;
        const rec = r as Record<string, unknown>;
        const idx = typeof rec.index === "number" ? Math.round(rec.index) : 0;
        const cand = candidates.find((c) => c.index === idx);
        if (!cand) continue;
        mapped.push({
          index: cand.index,
          id: cand.item.id,
          name: cand.item.name,
          score: typeof rec.score === "number" ? Math.round(rec.score) : 70,
          pros: typeof rec.pros === "string" ? rec.pros.trim() : "",
          cons: typeof rec.cons === "string" ? rec.cons.trim() : "",
        });
      }
      if (mapped.length > 0) {
        mapped.sort((a, b) => b.score - a.score);
        ranked = mapped;
      }
      const pickedIdx =
        typeof parsed.selectedIndex === "number"
          ? Math.round(parsed.selectedIndex)
          : (ranked[0]?.index ?? 1);
      const chosen = candidates.find((c) => c.index === pickedIdx) ?? candidates[0];
      if (chosen) {
        selected = chosen;
        selectedReason =
          typeof parsed.selectedReason === "string" && parsed.selectedReason.trim()
            ? parsed.selectedReason.trim()
            : selectedReason;
        usedVisualJudge = true;
      }
    }
  }

  return {
    spark,
    candidates,
    contactSheet,
    ranked,
    selected,
    selectedReason,
    usedVisualJudge,
    elapsedMs: Date.now() - startedAt,
  };
}
