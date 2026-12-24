import { randomUUID } from "node:crypto";
import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { parsePresentationDeckSlides } from "@designpod/studio-engine/surgical-edits";
import type {
  DeckArchetypeId,
  DeckReadingMode,
  DeckRhythm,
  DeckRole,
  LoomImageTreatment,
  WebpageAuditIssue,
} from "@designpod/studio-engine/web-design";
import {
  archetypesForRole,
  DECK_ARCHETYPES,
  isDeckArchetypeId,
  isDeckRhythm,
  isDeckRole,
  isLoomImageTreatment,
} from "@designpod/studio-engine/web-design";
import type { ProcessArtifactRole } from "./canvas-process-artifacts.js";
import { sanitizeProcessMilestoneRoles } from "./canvas-process-artifacts.js";
import { buildSlideOutlinePrompt, SLIDE_OUTLINE_INSTRUCTIONS } from "./slide-outline.prompt.js";

export interface SlideOutlineItem {
  readonly label: string;
  readonly detail: string;
}

export const CANONICAL_DECK_AESTHETICS = [
  "国际瑞士网格",
  "当代编辑社论",
  "科技发布会",
  "先锋品牌视觉",
  "静奢画册",
  "工程蓝图",
] as const;

export type CanonicalDeckAesthetic = (typeof CANONICAL_DECK_AESTHETICS)[number];

const DECK_AESTHETIC_ALIASES: Readonly<Record<string, CanonicalDeckAesthetic>> = {
  瑞士国际网格: "国际瑞士网格",
  大胆品牌视觉: "先锋品牌视觉",
  静谧奢华: "静奢画册",
  技术蓝图工程: "工程蓝图",
};

export interface SlideOutlineVisualDirection {
  readonly aesthetic: string;
  readonly deckAesthetic?: CanonicalDeckAesthetic | undefined;
  readonly tone?: "light" | "dark" | undefined;
  readonly iconFamily: "lucide" | "ph" | "tabler" | "ri";
  readonly lightBg?: string | undefined;
  readonly darkBg?: string | undefined;
  readonly accent?: string | undefined;
}

export interface SlideOutlineSlide {
  readonly role: DeckRole;
  readonly archetype: DeckArchetypeId;
  readonly rhythm: DeckRhythm;
  readonly title: string;
  readonly coreMessage: string;
  readonly visualAnchor?: string | undefined;
  readonly items: readonly SlideOutlineItem[];
  readonly image: string;
  readonly imageTreatment?: LoomImageTreatment | undefined;
  readonly followsHeroSubject?: boolean | undefined;
}

export interface SlideOutline {
  readonly mode: DeckReadingMode;
  readonly storyline: string;
  readonly titleGrammar: "topic" | "claim";
  readonly visualDirection?: SlideOutlineVisualDirection | undefined;
  readonly canvasMilestones?: readonly ProcessArtifactRole[] | undefined;
  readonly insightSummary?: string | undefined;
  readonly slides: readonly SlideOutlineSlide[];
  /** Human readable notes on deterministic repairs applied to the model output. */
  readonly repairs: readonly string[];
}

const MAX_SLIDES = 30;
const BASE_MAX_IMAGE_SLIDES = 5;
const HARD_MAX_IMAGE_SLIDES = 10;
const NO_IMAGE_ROLES = new Set<DeckRole>(["metrics", "trend", "agenda"]);
const SVG_OWNED_ARCHETYPES = new Set<DeckArchetypeId>([
  "chart-focus",
  "kpi-band",
  "layered-stack",
  "hub-spoke",
  "timeline-rail",
  "matrix-2x2",
]);
/** Catches accidental raster prompts asking AI image-gen to draw charts/diagrams (belongs to Precision SVG). */
const IMAGE_PROMPT_SVG_LEAK_RE =
  /\b(?:bar\s*chart|line\s*chart|pie\s*chart|sankey|flowchart|org\s*chart|system\s*architecture|timeline\s*diagram|quadrant\s*matrix|data\s*visualization|infographic)\b|柱状图|折线图|饼图|桑基图|架构图|流程图|拓扑图|时间轴|四象限|象限图|矩阵图|路线图|数据图表|信息图|雷达图|热力图|瀑布图|漏斗图|气泡图|散点图|甘特图/i;
const ANCHOR_ROLES = new Set<DeckRole>(["cover", "agenda", "section", "closing"]);

/** Dynamic raster image allowance: 5 on <=11-slide decks, scaling smoothly up to 10 on long decks. */
export function resolveMaxImageSlidesForDeck(totalSlides: number): number {
  const scaled = Math.ceil(Math.max(1, totalSlides) * 0.45);
  return Math.min(HARD_MAX_IMAGE_SLIDES, Math.max(BASE_MAX_IMAGE_SLIDES, scaled));
}
const CJK_RE = /[\u3400-\u9fff]/;

export function inferDefaultSlideImageTreatment(slide: {
  readonly role: DeckRole;
  readonly title: string;
  readonly image: string;
  readonly visualAnchor?: string | undefined;
}): LoomImageTreatment {
  const cue = `${slide.title} ${slide.image} ${slide.visualAnchor ?? ""}`;
  if (
    /地图|疆域|版图|遗址|宫殿|版画|手绘|线稿|剖面|蓝图|map|territory|ruin|lithograph|engraving|illustration/i.test(
      cue,
    )
  ) {
    return "illustrated-plate";
  }
  if (
    /透明|抠图|孤品|器物|青铜|兵器|硬件|设备|雕塑|产品主体|cutout|transparent|isolated|floating/i.test(
      cue,
    )
  ) {
    return slide.role === "cover" ? "layered-depth" : "cutout";
  }
  if (slide.role === "cover" || slide.role === "statement" || slide.role === "section") {
    return "seamless-bleed";
  }
  if (slide.role === "case" || /人物|肖像|案例|画册|展品|portrait|gallery/i.test(cue)) {
    return "editorial-shape";
  }
  return "seamless-bleed";
}

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function defaultRhythm(role: DeckRole): DeckRhythm {
  if (ANCHOR_ROLES.has(role)) return "anchor";
  if (role === "statement") return "breathing";
  return "dense";
}

function sanitizeItems(raw: unknown): SlideOutlineItem[] {
  if (!Array.isArray(raw)) return [];
  const items: SlideOutlineItem[] = [];
  for (const entry of raw.slice(0, 14)) {
    if (typeof entry === "string") {
      const label = str(entry, 40);
      if (label) items.push({ label, detail: "" });
    } else if (entry && typeof entry === "object") {
      const obj = entry as Record<string, unknown>;
      const label = str(obj.label ?? obj.title, 40);
      const detail = str(obj.detail ?? obj.description, 140);
      if (label || detail) items.push({ label, detail });
    }
  }
  return items;
}

/** Best archetype for `role` that can carry `itemCount`, avoiding repeats of `prev` and overuse. */
export function chooseSlideArchetype(
  role: DeckRole,
  itemCount: number,
  context: {
    readonly preferred?: DeckArchetypeId | undefined;
    readonly prev?: DeckArchetypeId | undefined;
    readonly uses?: ReadonlyMap<DeckArchetypeId, number> | undefined;
  } = {},
): DeckArchetypeId {
  const allowed = archetypesForRole(role);
  const fits = allowed.filter((a) => itemCount >= a.minItems && itemCount <= a.maxItems);
  const usable = (a: (typeof allowed)[number]): boolean =>
    a.id !== context.prev && (context.uses?.get(a.id) ?? 0) < a.maxUses;
  const preferred = context.preferred ? DECK_ARCHETYPES[context.preferred] : undefined;
  if (preferred && fits.some((a) => a.id === preferred.id) && usable(preferred))
    return preferred.id;
  const pick =
    fits.find(usable) ??
    fits.find((a) => a.id !== context.prev) ??
    fits[0] ??
    allowed.find(usable) ??
    allowed[0];
  return (pick ?? DECK_ARCHETYPES["split-asymmetric"]).id;
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const fence = /```(?:json)?\s*\r?\n([\s\S]*?)```/i.exec(trimmed);
  const candidate = (fence?.[1] ?? trimmed).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

export function parseSlideOutlineJson(
  raw: string,
  hints: { readonly mode: DeckReadingMode; readonly slides?: number | undefined },
): SlideOutline | undefined {
  return normalizeSlideOutline(extractJsonObject(raw), hints);
}

/** Sanitises model output and applies deterministic fixes so the outline is always generation-ready. */
export function normalizeSlideOutline(
  input: unknown,
  hints: { readonly mode: DeckReadingMode; readonly slides?: number | undefined },
): SlideOutline | undefined {
  if (!input || typeof input !== "object") return undefined;
  const obj = input as Record<string, unknown>;
  if (!Array.isArray(obj.slides)) return undefined;
  const repairs: string[] = [];

  type Draft = {
    role: DeckRole;
    archetype?: DeckArchetypeId | undefined;
    rhythm?: DeckRhythm | undefined;
    title: string;
    coreMessage: string;
    visualAnchor?: string | undefined;
    items: SlideOutlineItem[];
    image: string;
    imageTreatment?: LoomImageTreatment | undefined;
    followsHeroSubject?: boolean | undefined;
  };

  let drafts: Draft[] = [];
  obj.slides.slice(0, MAX_SLIDES + 6).forEach((entry, idx, all) => {
    if (!entry || typeof entry !== "object") return;
    const s = entry as Record<string, unknown>;
    const role: DeckRole = isDeckRole(s.role)
      ? s.role
      : idx === 0
        ? "cover"
        : idx === all.length - 1
          ? "closing"
          : "breakdown";
    const coreMessage = str(s.coreMessage ?? s.message, 160);
    const title = str(s.title, 60) || coreMessage.slice(0, 24) || `第 ${idx + 1} 页`;
    const visualAnchor = str(s.visualAnchor, 120) || undefined;
    drafts.push({
      role,
      archetype: isDeckArchetypeId(s.archetype) ? s.archetype : undefined,
      rhythm: isDeckRhythm(s.rhythm) ? s.rhythm : undefined,
      title,
      coreMessage,
      ...(visualAnchor ? { visualAnchor } : {}),
      items: sanitizeItems(s.items),
      image: str(s.image, 160),
      ...(isLoomImageTreatment(s.imageTreatment) ? { imageTreatment: s.imageTreatment } : {}),
      ...(idx > 0 && s.followsHeroSubject === true ? { followsHeroSubject: true } : {}),
    });
  });
  if (drafts.length < 2) return undefined;

  const first = drafts[0];
  if (first && first.role !== "cover") {
    first.role = "cover";
    repairs.push("第 1 页改为封面");
  }
  const last = drafts[drafts.length - 1];
  if (drafts.length >= 3 && last && last.role !== "closing") {
    last.role = "closing";
    repairs.push("最后一页改为结尾");
  }
  drafts.forEach((d, i) => {
    if (i > 0 && d.role === "cover") {
      d.role = "section";
      repairs.push(`第 ${i + 1} 页多余的封面改为章节页`);
    }
  });

  const requested =
    typeof hints.slides === "number" && hints.slides >= 3 && hints.slides <= MAX_SLIDES
      ? Math.round(hints.slides)
      : undefined;

  // Split slides whose item count no archetype of the role can carry.
  const split: Draft[] = [];
  for (const d of drafts) {
    const capacity = Math.max(...archetypesForRole(d.role).map((a) => a.maxItems), 0);
    if (d.role === "cover" && capacity > 0 && d.items.length > capacity) {
      split.push({ ...d, items: d.items.slice(0, capacity) });
      repairs.push("封面要点过多，已收敛");
    } else if (capacity > 0 && d.items.length > capacity && split.length + 1 < MAX_SLIDES) {
      const chunks = Math.ceil(d.items.length / capacity);
      const size = Math.ceil(d.items.length / chunks);
      const suffix = CJK_RE.test(d.title) ? "（续）" : " (cont.)";
      for (let c = 0; c < chunks; c += 1) {
        split.push({
          ...d,
          title: c === 0 ? d.title : `${d.title}${suffix}`,
          items: d.items.slice(c * size, (c + 1) * size),
          archetype: c === 0 ? d.archetype : undefined,
          image: c === 0 ? d.image : "",
          rhythm: c === 0 ? d.rhythm : "dense",
        });
      }
      repairs.push(`「${d.title.slice(0, 12)}」要点过多，拆成 ${chunks} 页`);
    } else {
      split.push(d);
    }
  }
  drafts = split.slice(0, MAX_SLIDES);

  if (requested && drafts.length > requested) {
    while (drafts.length > requested) {
      const removeAt = drafts.length - 2;
      if (removeAt <= 0) break;
      drafts.splice(removeAt, 1);
    }
    repairs.push(`页数收敛到要求的 ${requested} 页`);
  }

  const uses = new Map<DeckArchetypeId, number>();
  let prev: DeckArchetypeId | undefined;
  let imageCount = 0;
  const maxImageSlidesForDeck = resolveMaxImageSlidesForDeck(drafts.length);
  const slides: SlideOutlineSlide[] = drafts.map((d) => {
    const allowedPreferred =
      d.archetype && DECK_ARCHETYPES[d.archetype].roles.includes(d.role) ? d.archetype : undefined;
    if (d.archetype && !allowedPreferred) {
      repairs.push(`「${d.title.slice(0, 12)}」的版式与角色不匹配，已重选`);
    }
    const archetype = chooseSlideArchetype(d.role, d.items.length, {
      preferred: allowedPreferred,
      prev,
      uses,
    });
    if (allowedPreferred && archetype !== allowedPreferred) {
      repairs.push(
        `「${d.title.slice(0, 12)}」换用「${DECK_ARCHETYPES[archetype].name}」避免相邻重复或超容量`,
      );
    }
    uses.set(archetype, (uses.get(archetype) ?? 0) + 1);
    prev = archetype;
    const rhythm: DeckRhythm = ANCHOR_ROLES.has(d.role)
      ? "anchor"
      : (d.rhythm ?? defaultRhythm(d.role));
    const isSvgLeakImage =
      Boolean(d.image) &&
      d.imageTreatment !== "illustrated-plate" &&
      IMAGE_PROMPT_SVG_LEAK_RE.test(d.image);
    const disallowImage =
      NO_IMAGE_ROLES.has(d.role) ||
      SVG_OWNED_ARCHETYPES.has(archetype) ||
      (d.role === "process" && d.imageTreatment !== "illustrated-plate") ||
      isSvgLeakImage;
    if (isSvgLeakImage) {
      repairs.push(
        `「${d.title.slice(0, 12)}」的图表/架构类配图已转交高精 SVG 通道，避免生图出乱码`,
      );
    }
    let image = disallowImage ? "" : d.image;
    if (image) {
      imageCount += 1;
      if (imageCount > maxImageSlidesForDeck) image = "";
    }
    const imageTreatment = image
      ? (d.imageTreatment ??
        inferDefaultSlideImageTreatment({
          role: d.role,
          title: d.title,
          image,
          visualAnchor: d.visualAnchor,
        }))
      : undefined;
    return {
      role: d.role,
      archetype,
      rhythm,
      title: d.title,
      coreMessage: d.coreMessage,
      ...(d.visualAnchor ? { visualAnchor: d.visualAnchor } : {}),
      items: d.items,
      image,
      ...(imageTreatment ? { imageTreatment } : {}),
      ...(image && d.followsHeroSubject === true ? { followsHeroSubject: true } : {}),
    };
  });

  const rawDir =
    obj.visualDirection && typeof obj.visualDirection === "object"
      ? (obj.visualDirection as Record<string, unknown>)
      : undefined;
  const HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
  const cleanHex = (v: unknown): string | undefined => {
    const s = str(v, 16);
    return HEX_RE.test(s) ? s : undefined;
  };
  const iconRaw = str(rawDir?.iconFamily, 16).toLowerCase();
  const iconFamily: SlideOutlineVisualDirection["iconFamily"] =
    iconRaw === "ph" || iconRaw === "tabler" || iconRaw === "ri" ? iconRaw : "lucide";
  const aesthetic = str(rawDir?.aesthetic, 120);
  const rawDeckAesthetic = str(rawDir?.deckAesthetic, 32);
  const deckAesthetic =
    CANONICAL_DECK_AESTHETICS.find((item) => item === rawDeckAesthetic) ??
    DECK_AESTHETIC_ALIASES[rawDeckAesthetic];
  const rawTone = str(rawDir?.tone, 12).toLowerCase();
  const tone: "light" | "dark" | undefined =
    rawTone === "dark" || rawTone === "light" ? rawTone : undefined;
  const visualDirection: SlideOutlineVisualDirection | undefined = rawDir
    ? {
        aesthetic: aesthetic || "精密科技编辑风（深色定调页 + 清透冷白数据页）",
        ...(deckAesthetic ? { deckAesthetic } : {}),
        ...(tone ? { tone } : {}),
        iconFamily,
        ...(cleanHex(rawDir.lightBg) ? { lightBg: cleanHex(rawDir.lightBg) } : {}),
        ...(cleanHex(rawDir.darkBg) ? { darkBg: cleanHex(rawDir.darkBg) } : {}),
        ...(cleanHex(rawDir.accent) ? { accent: cleanHex(rawDir.accent) } : {}),
      }
    : undefined;

  const mode: DeckReadingMode =
    obj.mode === "speaker" || obj.mode === "balanced" || obj.mode === "reading"
      ? obj.mode
      : hints.mode;
  const rawMilestones = Array.isArray(obj.canvasMilestones)
    ? sanitizeProcessMilestoneRoles(obj.canvasMilestones)
    : slides.length >= 4
      ? (["moodboard", "design-spec", "blueprint"] as ProcessArtifactRole[])
      : [];
  const insightSummary =
    typeof obj.insightSummary === "string" && obj.insightSummary.trim()
      ? obj.insightSummary.trim().slice(0, 2400)
      : undefined;
  return {
    mode,
    storyline: str(obj.storyline, 200),
    titleGrammar: obj.titleGrammar === "topic" ? "topic" : "claim",
    ...(visualDirection ? { visualDirection } : {}),
    canvasMilestones: rawMilestones,
    ...(insightSummary && rawMilestones.includes("insight") ? { insightSummary } : {}),
    slides,
    repairs,
  };
}

/**
 * Renders a human-editable Markdown blueprint card for a SlideOutline so users can inspect
 * AI slide pacing, titles, key points, visual anchors, and per-slide structural plans
 * while the deck generates, and edit them directly to steer regeneration.
 */
export function formatDeckBlueprintMarkdown(input: {
  readonly title: string;
  readonly aesthetic: string;
  readonly tone: "light" | "dark";
  readonly outline: SlideOutline;
  readonly structureBlueprints?: ReadonlyMap<number, string> | undefined;
  readonly structureRefs?: ReadonlyArray<{
    readonly slideNumber: number;
    readonly title: string;
    readonly sourceKind: "dataviz" | "slides";
    readonly refTitle: string;
  }>;
}): string {
  const refBySlide = new Map<number, { sourceKind: "dataviz" | "slides"; refTitle: string }>();
  for (const r of input.structureRefs ?? []) {
    refBySlide.set(r.slideNumber, { sourceKind: r.sourceKind, refTitle: r.refTitle });
  }

  const lines: string[] = [
    `# 演示架构蓝图 · ${input.title}`,
    "",
    input.outline.storyline ? `- **叙事主线**：${input.outline.storyline}` : "",
    `- **视觉基调**：${input.aesthetic}（${input.tone === "dark" ? "深色" : "浅色"} · ${input.outline.mode}）`,
    `- **共 ${input.outline.slides.length} 页**（直接编辑本卡内容或增删页面，点击成品「重新生成」即按新蓝图重排）`,
  ].filter(Boolean);

  input.outline.slides.forEach((s, idx) => {
    const slideNum = idx + 1;
    const blueprint = input.structureBlueprints?.get(slideNum)?.trim();
    const structRef = refBySlide.get(slideNum);
    const itemsText = s.items
      .map((it) => (it.detail ? `${it.label}：${it.detail}` : it.label))
      .filter(Boolean)
      .join("；");
    lines.push(
      "",
      `## 第 ${slideNum} 页｜${s.title}`,
      `- **页型**：\`${s.role}\` · \`${s.archetype}\``,
      s.coreMessage ? `- **核心论点**：${s.coreMessage}` : "",
      itemsText ? `- **要点**：${itemsText}` : "",
      s.image
        ? `- **配图构想**：${s.imageTreatment ? `[${s.imageTreatment}] ` : ""}${s.image}`
        : "",
      blueprint
        ? `- **版式与结构**：${blueprint}`
        : s.visualAnchor
          ? `- **版式与结构**：${s.visualAnchor}`
          : "",
      structRef ? `- **参考骨架**：借鉴「${structRef.refTitle}」（仅借结构，100% 剥色重绘）` : "",
    );
  });

  return lines.filter((l, i, arr) => l !== "" || arr[i - 1] !== "").join("\n");
}

/**
 * Parses a user-edited `# 演示架构蓝图` Markdown card back into a normalized `SlideOutline`
 * and optional per-slide `structureBlueprints`, preserving edits, added slides, or deletions.
 */
export function parseDeckBlueprintMarkdown(
  markdown: string,
  hints: { readonly mode: DeckReadingMode; readonly slides?: number | undefined },
):
  | { readonly outline: SlideOutline; readonly structureBlueprints: Map<number, string> }
  | undefined {
  const trimmed = markdown.trim();
  if (!trimmed) return undefined;

  const headingRe =
    /^#{2,3}\s+(?:第\s*\d+\s*页\s*[｜|：:-]\s*|(?:P|Slide\s*)\d+\s*[｜|：:-]?\s*|\d+\.\s+)(.+)$/i;
  const lines = trimmed.split(/\r?\n/);

  let storyline = "";
  let tone: "light" | "dark" | undefined;
  let aestheticName: CanonicalDeckAesthetic | undefined;

  const sections: Array<{ title: string; bodyLines: string[] }> = [];
  let current: { title: string; bodyLines: string[] } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const hMatch = headingRe.exec(line);
    if (hMatch?.[1]) {
      if (current) sections.push(current);
      current = { title: hMatch[1].trim(), bodyLines: [] };
      continue;
    }
    if (!current) {
      const storyMatch = /^-\s*\*?\*?叙事主线\*?\*?[：:]\s*(.+)$/i.exec(line);
      if (storyMatch?.[1]) storyline = storyMatch[1].trim();
      const toneMatch = /^-\s*\*?\*?视觉基调\*?\*?[：:]\s*(.+)$/i.exec(line);
      if (toneMatch?.[1]) {
        const val = toneMatch[1];
        if (/深色|dark/i.test(val)) tone = "dark";
        else if (/浅色|light/i.test(val)) tone = "light";
        aestheticName =
          CANONICAL_DECK_AESTHETICS.find((item) => val.includes(item)) ??
          Object.entries(DECK_AESTHETIC_ALIASES).find(([alias]) => val.includes(alias))?.[1];
      }
      continue;
    }
    if (line) current.bodyLines.push(line);
  }
  if (current) sections.push(current);
  if (sections.length < 2) return undefined;

  const structureBlueprints = new Map<number, string>();
  const rawSlides = sections.map((sec, idx) => {
    let role: string | undefined;
    let archetype: string | undefined;
    let coreMessage = "";
    let image = "";
    let imageTreatment: LoomImageTreatment | undefined;
    let structure = "";
    const items: Array<{ label: string; detail: string }> = [];

    for (const line of sec.bodyLines) {
      const roleMatch = /^-\s*\*?\*?页型\*?\*?[：:]\s*(.+)$/i.exec(line);
      if (roleMatch?.[1]) {
        const tokens = roleMatch[1]
          .replace(/`/g, "")
          .split(/[·,/|]+/)
          .map((t) => t.trim())
          .filter(Boolean);
        for (const tok of tokens) {
          if (isDeckRole(tok)) role = tok;
          else if (isDeckArchetypeId(tok)) archetype = tok;
        }
        continue;
      }
      const msgMatch = /^-\s*\*?\*?核心论点\*?\*?[：:]\s*(.+)$/i.exec(line);
      if (msgMatch?.[1]) {
        coreMessage = msgMatch[1].trim();
        continue;
      }
      const itemsMatch = /^-\s*\*?\*?要点\*?\*?[：:]\s*(.+)$/i.exec(line);
      if (itemsMatch?.[1]) {
        for (const chunk of itemsMatch[1].split(/[；;]+/)) {
          const part = chunk.trim();
          if (!part) continue;
          const sep = /^([^：:]{1,36})[：:]\s*(.+)$/.exec(part);
          if (sep?.[1] && sep[2]) {
            items.push({ label: sep[1].trim(), detail: sep[2].trim() });
          } else {
            items.push({ label: part.slice(0, 36), detail: "" });
          }
        }
        continue;
      }
      const imgMatch = /^-\s*\*?\*?配图构想\*?\*?[：:]\s*(.+)$/i.exec(line);
      if (imgMatch?.[1]) {
        const rawImg = imgMatch[1].trim();
        const treatMatch = /^\[([a-z-]+)\]\s*(.+)$/i.exec(rawImg);
        if (treatMatch?.[1] && isLoomImageTreatment(treatMatch[1])) {
          imageTreatment = treatMatch[1];
          image = treatMatch[2]!.trim();
        } else {
          image = rawImg;
        }
        continue;
      }
      const structMatch = /^-\s*\*?\*?版式与结构\*?\*?[：:]\s*(.+)$/i.exec(line);
      if (structMatch?.[1]) {
        structure = structMatch[1].trim();
        structureBlueprints.set(idx + 1, structure);
        continue;
      }
      if (!/^-\s*\*?\*?参考骨架/i.test(line) && !coreMessage) {
        coreMessage = line.replace(/^-\s+/, "").trim();
      }
    }

    return {
      ...(role ? { role } : {}),
      ...(archetype ? { archetype } : {}),
      title: sec.title,
      coreMessage,
      ...(structure ? { visualAnchor: structure.slice(0, 120) } : {}),
      items,
      image,
      ...(imageTreatment ? { imageTreatment } : {}),
    };
  });

  const outline = normalizeSlideOutline(
    {
      mode: hints.mode,
      storyline,
      titleGrammar: "claim",
      ...(aestheticName || tone
        ? {
            visualDirection: {
              ...(aestheticName ? { deckAesthetic: aestheticName, aesthetic: aestheticName } : {}),
              ...(tone ? { tone } : {}),
              iconFamily: "lucide",
            },
          }
        : {}),
      slides: rawSlides,
    },
    { mode: hints.mode, slides: sections.length },
  );
  if (!outline) return undefined;
  return { outline, structureBlueprints };
}

/** Prompt block that freezes page count, order, role, archetype and title for the generator. */
export function formatSlideOutlineBlock(
  outline: SlideOutline,
  options?: {
    /** Optional per-slide (1-based index) concrete structure/layout blueprint (color-stripped). */
    readonly structureBlueprints?: ReadonlyMap<number, string> | undefined;
    /** Optional pre-launched image slot names keyed by 1-based slide index. */
    readonly imageSlotBySlide?: ReadonlyMap<number, string> | undefined;
    /** When false, omit raw `配图：` hints on slides without pre-launched slots so authors never invent stock URLs. */
    readonly allowImageGeneration?: boolean | undefined;
  },
): string {
  const dir = outline.visualDirection;
  const dirLine = dir
    ? `视觉方向：${dir.deckAesthetic ? `[${dir.deckAesthetic}${dir.tone === "dark" ? "·暗底" : dir.tone === "light" ? "·浅底" : ""}] ` : ""}${dir.aesthetic} | 图标族：${dir.iconFamily}（用 <i data-loom-icon="${dir.iconFamily}:...">）${
        dir.lightBg || dir.darkBg || dir.accent
          ? ` | 参考色提示：${[dir.lightBg ? `浅底 ${dir.lightBg}` : "", dir.darkBg ? `深底 ${dir.darkBg}` : "", dir.accent ? `强调色 ${dir.accent}` : ""].filter(Boolean).join(" / ")}（以 Deck DESIGN.md 为唯一准绳）`
          : ""
      }`
    : "";
  const lines = outline.slides.map((s, i) => {
    const slideNum = i + 1;
    const n = String(slideNum).padStart(2, "0");
    const items = s.items
      .map((it) => (it.detail ? `${it.label}：${it.detail}` : it.label))
      .filter(Boolean)
      .join("；");
    const blueprint = options?.structureBlueprints?.get(slideNum)?.trim();
    const preSlot = options?.imageSlotBySlide?.get(slideNum)?.trim();
    const preFit =
      s.imageTreatment === "cutout" || s.imageTreatment === "layered-depth" ? "contain" : "cover";
    return [
      `P${n} role=${s.role} archetype=${s.archetype} rhythm=${s.rhythm}`,
      `标题：${s.title}`,
      s.coreMessage ? `结论：${s.coreMessage}` : "",
      s.visualAnchor ? `视觉锚点：${s.visualAnchor}` : "",
      blueprint ? `具体结构蓝图（仅结构，颜色服从 Deck DESIGN.md）：${blueprint}` : "",
      items ? `要点：${items}` : "",
      preSlot
        ? `配图槽位：请直接放置 <img data-loom-img-slot="${preSlot}"${s.imageTreatment ? ` data-loom-treatment="${s.imageTreatment}"` : ""} alt="${(s.image || s.title).slice(0, 60)}" style="width:100%;height:100%;object-fit:${preFit};display:block;" />（形态：${s.imageTreatment ?? "seamless-bleed"}；画面：${s.image || "已按整套规范并行生成"}；严禁在本页重复使用同一槽位两次）`
        : s.image && options?.allowImageGeneration !== false
          ? `配图（形态：${s.imageTreatment ?? "seamless-bleed"}）：${s.image}`
          : "",
    ]
      .filter(Boolean)
      .join(" | ");
  });
  return [
    `<deck-outline mode="${outline.mode}" slides="${outline.slides.length}" titleGrammar="${outline.titleGrammar}">`,
    outline.storyline ? `故事线：${outline.storyline}` : "",
    dirLine,
    ...lines,
    options?.allowImageGeneration === false
      ? "冻结规则：页数、顺序、角色、版式原型与标题以此为准；只能润色文字，不得增删页、不得跨页挪内容。每页 section 的 data-slide-role / data-slide-archetype / data-slide-rhythm / data-slide-title 照抄这里；务必落地每页指定的「视觉锚点」与「具体结构蓝图」（真 SVG 数据图 / 架构流图 / 图标面板），绝不退化成灰白纯文字线框页。本轮未开启外置生图，严禁插入任何外部 URL 的 `<img>`（尤其禁止 unsplash / placehold / picsum 外链图），请用精致版式排版、SVG 图表与图标承载视觉主体。"
      : "冻结规则：页数、顺序、角色、版式原型与标题以此为准；只能润色文字，不得增删页、不得跨页挪内容。每页 section 的 data-slide-role / data-slide-archetype / data-slide-rhythm / data-slide-title 照抄这里；务必落地每页指定的「视觉锚点」与「具体结构蓝图」（真 SVG 数据图 / 架构流图 / 图标面板），绝不退化成灰白纯文字线框页。有「配图槽位」的页直接挂载指定 `data-loom-img-slot`；有「配图」且开启生图时声明 1 个图片槽位，其余页不加图；严禁编造任何 unsplash / placehold / picsum 外链图。",
    "</deck-outline>",
  ]
    .filter(Boolean)
    .join("\n");
}

function attr(attrs: string, name: string): string {
  return attrs.match(new RegExp(`${name}=["']([^"']*)["']`, "i"))?.[1]?.trim() ?? "";
}

/** Compares the generated deck with the frozen outline (page count, role, archetype). */
export function checkDeckAgainstOutline(html: string, outline: SlideOutline): WebpageAuditIssue[] {
  const slides = parsePresentationDeckSlides(html);
  const issues: WebpageAuditIssue[] = [];
  const mismatch = (message: string, slideIndex?: number): WebpageAuditIssue => ({
    severity: "warning",
    code: "deck-outline-mismatch",
    message: slideIndex ? `第 ${slideIndex} 页：${message}` : message,
    viewport: "desktop",
    ...(slideIndex ? { slideIndex } : {}),
  });
  if (slides.length !== outline.slides.length) {
    issues.push(mismatch(`页数为 ${slides.length}，大纲要求 ${outline.slides.length} 页。`));
  }
  const count = Math.min(slides.length, outline.slides.length);
  for (let i = 0; i < count; i += 1) {
    const planned = outline.slides[i];
    const slide = slides[i];
    if (!planned || !slide) continue;
    const role = attr(slide.attrs, "data-slide-role");
    const archetype = attr(slide.attrs, "data-slide-archetype");
    if (role && role !== planned.role) {
      issues.push(mismatch(`角色为 ${role}，大纲要求 ${planned.role}。`, i + 1));
    }
    if (archetype && archetype !== planned.archetype) {
      issues.push(mismatch(`版式原型为 ${archetype}，大纲要求 ${planned.archetype}。`, i + 1));
    }
  }
  return issues;
}

export interface PlanSlideOutlineInput {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly title: string;
  readonly prompt: string;
  readonly mode: DeckReadingMode;
  readonly slides?: number | undefined;
  readonly designBrief?: string | undefined;
  readonly insightMarkdown?: string | undefined;
  readonly designSystemName?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  /** Optional explicit timeout (ms). Default 0 = no artificial generation timeout; only `signal` aborts. */
  readonly timeoutMs?: number | undefined;
  /** Outline planning is an extra model call; unit tests opt in explicitly. */
  readonly enableInTests?: boolean | undefined;
}

/**
 * Fast, tool-less planning call that turns the brief into a titles-first outline. Returns
 * undefined on any failure so generation proceeds cleanly without artificial timeout cutoffs.
 */
export async function planSlideOutline(
  input: PlanSlideOutlineInput,
): Promise<SlideOutline | undefined> {
  if (process.env.VITEST && !input.enableInTests) return undefined;
  const runId = `loom-slide-outline-${randomUUID()}`;
  const controller = new AbortController();
  const onParentAbort = (): void => controller.abort();
  input.signal?.addEventListener("abort", onParentAbort, { once: true });
  const timeout =
    typeof input.timeoutMs === "number" && input.timeoutMs > 0
      ? setTimeout(() => controller.abort(), input.timeoutMs)
      : undefined;
  try {
    const chunks: string[] = [];
    let doneText: string | undefined;
    const outlineModel: AgentRunModel =
      input.runModel.provider === "grok-cli" && !input.runModel.thinkingLevel
        ? { ...input.runModel, thinkingLevel: "low" }
        : input.runModel;
    for await (const event of input.runtime.run(
      {
        botId: input.botId,
        threadId: runId,
        runId,
        model: outlineModel,
        instructions: SLIDE_OUTLINE_INSTRUCTIONS,
        prompt: buildSlideOutlinePrompt(input),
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
    return parseSlideOutlineJson((doneText ?? chunks.join("")).trim(), input);
  } catch {
    return undefined;
  } finally {
    if (timeout) clearTimeout(timeout);
    input.signal?.removeEventListener("abort", onParentAbort);
  }
}
