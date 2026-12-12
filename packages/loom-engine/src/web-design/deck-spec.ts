/**
 * Single source of truth for the 1280×720 presentation stage: canvas geometry, density
 * budgets per reading mode, page roles and layout archetypes. The Markdown handbooks in
 * `skills/loom-slides-design` describe the same numbers for the model; the rendered audit,
 * outline validator and prompt builders read them from here.
 */

export const DECK_STAGE = {
  width: 1280,
  height: 720,
  marginX: 64,
  marginTop: 56,
  marginBottom: 56,
  footerBandHeight: 28,
} as const;

/** Anything below this is unreadable once exported (PowerPoint floors text at 8pt, 12px = 9pt). */
export const DECK_TEXT_ERROR_PX = 12;
/** Body copy outside the footer lane should never go below this. */
export const DECK_TEXT_WARN_PX = 14;
export const DECK_BODY_MIN_PX = 16;
/** Title to body font-size ratio below which the slide has no visible hierarchy. */
export const DECK_MIN_HIERARCHY_RATIO = 1.4;
/** Contrast below this is unreadable (error); below WCAG targets is a warning. */
export const DECK_CONTRAST_ERROR = 2.2;
export const DECK_CONTRAST_TEXT = 4.5;
export const DECK_CONTRAST_LARGE_TEXT = 3;

export type DeckReadingMode = "speaker" | "balanced" | "reading";

export interface DeckModeSpec {
  readonly id: DeckReadingMode;
  readonly label: string;
  readonly labelEn: string;
  /** Visible characters per slide, footer excluded (CJK counts 1, other letters 0.5). */
  readonly maxChars: number;
  readonly coverMaxChars: number;
  readonly maxBlocks: number;
  readonly defaultSlides: { readonly min: number; readonly max: number };
  readonly px: {
    readonly coverTitle: readonly [number, number];
    readonly sectionTitle: readonly [number, number];
    readonly pageTitle: readonly [number, number];
    readonly lead: readonly [number, number];
    readonly body: readonly [number, number];
    readonly small: readonly [number, number];
    readonly footer: readonly [number, number];
    readonly bigNumber: readonly [number, number];
  };
}

export const DECK_MODES: Readonly<Record<DeckReadingMode, DeckModeSpec>> = {
  speaker: {
    id: "speaker",
    label: "演讲型",
    labelEn: "Speaker-led",
    maxChars: 90,
    coverMaxChars: 40,
    maxBlocks: 3,
    defaultSlides: { min: 8, max: 12 },
    px: {
      coverTitle: [72, 96],
      sectionTitle: [64, 80],
      pageTitle: [44, 56],
      lead: [28, 32],
      body: [26, 30],
      small: [20, 22],
      footer: [14, 16],
      bigNumber: [120, 200],
    },
  },
  balanced: {
    id: "balanced",
    label: "均衡型",
    labelEn: "Balanced",
    maxChars: 170,
    coverMaxChars: 60,
    maxBlocks: 4,
    defaultSlides: { min: 8, max: 10 },
    px: {
      coverTitle: [64, 80],
      sectionTitle: [52, 64],
      pageTitle: [36, 44],
      lead: [22, 26],
      body: [20, 24],
      small: [16, 18],
      footer: [13, 15],
      bigNumber: [88, 140],
    },
  },
  reading: {
    id: "reading",
    label: "传阅型",
    labelEn: "Reading-first",
    maxChars: 320,
    coverMaxChars: 80,
    maxBlocks: 6,
    defaultSlides: { min: 8, max: 12 },
    px: {
      coverTitle: [52, 64],
      sectionTitle: [40, 52],
      pageTitle: [30, 36],
      lead: [18, 22],
      body: [16, 19],
      small: [14, 16],
      footer: [12, 14],
      bigNumber: [60, 96],
    },
  },
};

const SPEAKER_RE =
  /演讲|讲稿|发布会|路演|口播|分享会|主题演讲|开场|keynote|pitch|roadshow|talk|TED/i;
const READING_RE =
  /汇报|述职|报告|复盘|方案|白皮书|周报|月报|季报|年报|课件|培训|传阅|评审|答辩|proposal|report|review|handout|training/i;

/** Infers density from the brief; an explicit `reading|speaker` hint in the text wins. */
export function inferDeckReadingMode(text: string): DeckReadingMode {
  const speaker = SPEAKER_RE.test(text);
  const reading = READING_RE.test(text);
  if (speaker && !reading) return "speaker";
  if (reading && !speaker) return "reading";
  return "balanced";
}

export type DeckRhythm = "anchor" | "dense" | "breathing";

export const DECK_ROLES = [
  "cover",
  "agenda",
  "section",
  "statement",
  "breakdown",
  "metrics",
  "comparison",
  "process",
  "trend",
  "case",
  "image",
  "closing",
] as const;
export type DeckRole = (typeof DECK_ROLES)[number];

export const DECK_ARCHETYPE_IDS = [
  "poster-bleed",
  "mono-statement",
  "big-number",
  "kpi-band",
  "ledger",
  "split-asymmetric",
  "compare-columns",
  "timeline-rail",
  "hub-spoke",
  "matrix-2x2",
  "layered-stack",
  "chart-focus",
  "quote-case",
  "gallery",
  "agenda-index",
  "closing-action",
] as const;
export type DeckArchetypeId = (typeof DECK_ARCHETYPE_IDS)[number];

export interface DeckArchetypeSpec {
  readonly id: DeckArchetypeId;
  readonly name: string;
  readonly minItems: number;
  readonly maxItems: number;
  readonly roles: readonly DeckRole[];
  /** How many times one archetype may appear in a single deck. */
  readonly maxUses: number;
}

export const DECK_ARCHETYPES: Readonly<Record<DeckArchetypeId, DeckArchetypeSpec>> = {
  "poster-bleed": {
    id: "poster-bleed",
    name: "满版海报",
    minItems: 0,
    maxItems: 2,
    roles: ["cover", "section", "image", "statement"],
    maxUses: 3,
  },
  "mono-statement": {
    id: "mono-statement",
    name: "巨字独白",
    minItems: 0,
    maxItems: 1,
    roles: ["cover", "section", "statement", "closing"],
    maxUses: 3,
  },
  "big-number": {
    id: "big-number",
    name: "巨数据",
    minItems: 1,
    maxItems: 1,
    roles: ["metrics", "trend"],
    maxUses: 3,
  },
  "kpi-band": {
    id: "kpi-band",
    name: "指标条",
    minItems: 2,
    maxItems: 4,
    roles: ["metrics"],
    maxUses: 3,
  },
  ledger: {
    id: "ledger",
    name: "细线账本",
    minItems: 3,
    maxItems: 7,
    roles: ["breakdown", "comparison", "agenda"],
    maxUses: 4,
  },
  "split-asymmetric": {
    id: "split-asymmetric",
    name: "非对称左右",
    minItems: 1,
    maxItems: 5,
    roles: ["breakdown", "case", "image", "trend"],
    maxUses: 4,
  },
  "compare-columns": {
    id: "compare-columns",
    name: "对比栏",
    minItems: 2,
    maxItems: 6,
    roles: ["comparison"],
    maxUses: 3,
  },
  "timeline-rail": {
    id: "timeline-rail",
    name: "时间轨",
    minItems: 3,
    maxItems: 6,
    roles: ["process"],
    maxUses: 3,
  },
  "hub-spoke": {
    id: "hub-spoke",
    name: "中心辐射",
    minItems: 4,
    maxItems: 7,
    roles: ["breakdown", "comparison"],
    maxUses: 2,
  },
  "matrix-2x2": {
    id: "matrix-2x2",
    name: "四象限",
    minItems: 4,
    maxItems: 4,
    roles: ["comparison", "breakdown"],
    maxUses: 2,
  },
  "layered-stack": {
    id: "layered-stack",
    name: "分层架构",
    minItems: 3,
    maxItems: 5,
    roles: ["breakdown", "process"],
    maxUses: 2,
  },
  "chart-focus": {
    id: "chart-focus",
    name: "图表为主",
    minItems: 1,
    maxItems: 4,
    roles: ["trend", "metrics"],
    maxUses: 3,
  },
  "quote-case": {
    id: "quote-case",
    name: "引言案例",
    minItems: 1,
    maxItems: 3,
    roles: ["case"],
    maxUses: 3,
  },
  gallery: {
    id: "gallery",
    name: "画廊图墙",
    minItems: 2,
    maxItems: 4,
    roles: ["image", "case"],
    maxUses: 2,
  },
  "agenda-index": {
    id: "agenda-index",
    name: "目录索引",
    minItems: 3,
    maxItems: 6,
    roles: ["agenda"],
    maxUses: 1,
  },
  "closing-action": {
    id: "closing-action",
    name: "结束行动",
    minItems: 1,
    maxItems: 4,
    roles: ["closing"],
    maxUses: 1,
  },
};

export function isDeckRole(value: unknown): value is DeckRole {
  return typeof value === "string" && (DECK_ROLES as readonly string[]).includes(value);
}

export function isDeckArchetypeId(value: unknown): value is DeckArchetypeId {
  return typeof value === "string" && (DECK_ARCHETYPE_IDS as readonly string[]).includes(value);
}

export function isDeckRhythm(value: unknown): value is DeckRhythm {
  return value === "anchor" || value === "dense" || value === "breathing";
}

/** Archetypes that can carry `role`, best fit first (declaration order). */
export function archetypesForRole(role: DeckRole): readonly DeckArchetypeSpec[] {
  return DECK_ARCHETYPE_IDS.map((id) => DECK_ARCHETYPES[id]).filter((spec) =>
    spec.roles.includes(role),
  );
}

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/;

/** Visible-text weight: CJK characters count 1, any other non-space character counts 0.5. */
export function countDeckChars(text: string): number {
  let total = 0;
  for (const ch of text.replace(/\s+/g, "")) {
    total += CJK_RE.test(ch) ? 1 : 0.5;
  }
  return total;
}
