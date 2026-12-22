export type VisualBriefTemplate =
  | "video-plan"
  | "video-direction"
  | "storyboard"
  | "architecture"
  | "decision"
  | "custom";

export type VisualBriefDiagramPreset = "curve" | "flow" | "layers" | "timeline" | "matrix" | "svg";

export type VisualBriefMoodTone = "daylight" | "glass" | "warm" | "dark";

export interface VisualBriefHeaderBlock {
  type: "header";
  eyebrow?: string;
  headline: string;
  subtitle?: string;
  chips?: string[];
}

export interface VisualBriefMetricItem {
  label: string;
  value: string;
  note?: string;
}

export interface VisualBriefMetricsBlock {
  type: "metrics";
  title?: string;
  items: VisualBriefMetricItem[];
}

export interface VisualBriefCurvePoint {
  label: string;
  time?: string;
  level: number;
  note?: string;
}

export interface VisualBriefFlowStep {
  title: string;
  sub?: string;
  badge?: string;
  highlight?: boolean;
}

export interface VisualBriefLayerRow {
  label: string;
  items: string[];
  note?: string;
}

export interface VisualBriefTimelineMilestone {
  tag: string;
  title: string;
  detail?: string;
}

export interface VisualBriefMatrixQuadrant {
  title: string;
  items: string[];
}

export type VisualBriefDiagramBlock =
  | {
      type: "diagram";
      preset: "curve";
      title?: string;
      points: VisualBriefCurvePoint[];
    }
  | {
      type: "diagram";
      preset: "flow";
      title?: string;
      steps: VisualBriefFlowStep[];
    }
  | {
      type: "diagram";
      preset: "layers";
      title?: string;
      layers: VisualBriefLayerRow[];
    }
  | {
      type: "diagram";
      preset: "timeline";
      title?: string;
      milestones: VisualBriefTimelineMilestone[];
    }
  | {
      type: "diagram";
      preset: "matrix";
      title?: string;
      xLabel?: string;
      yLabel?: string;
      quadrants: VisualBriefMatrixQuadrant[];
    }
  | {
      type: "diagram";
      preset: "svg";
      title?: string;
      svgMarkup: string;
    };

export interface VisualBriefSwatch {
  hex: string;
  name?: string;
}

export interface VisualBriefMoodReference {
  title: string;
  subtitle?: string;
  imagePath?: string;
  tone?: VisualBriefMoodTone;
}

export interface VisualBriefMoodboardBlock {
  type: "moodboard";
  title?: string;
  typography?: string;
  swatches?: VisualBriefSwatch[];
  references?: VisualBriefMoodReference[];
}

export interface VisualBriefBeatItem {
  id: string;
  code?: string;
  title?: string;
  line: string;
  time?: string;
  duration?: string;
  camera?: string;
  visual?: string;
  caption?: string;
  audio?: string;
  transition?: string;
  tag?: string;
  flow?: string;
  imagePath?: string;
}

export interface VisualBriefBeatsBlock {
  type: "beats";
  title?: string;
  items: VisualBriefBeatItem[];
}

export interface VisualBriefCompareBlock {
  type: "compare";
  title?: string;
  columns: string[];
  rows: string[][];
  highlightCol?: number;
}

export interface VisualBriefActionOption {
  id: string;
  label: string;
}

export interface VisualBriefActionButton {
  label: string;
  prompt?: string;
}

export interface VisualBriefActionsBlock {
  type: "actions";
  options?: VisualBriefActionOption[];
  selectedOption?: string;
  secondary?: VisualBriefActionButton;
  primary: VisualBriefActionButton;
}

export interface VisualBriefFieldItem {
  id: string;
  label: string;
  value: string;
  choices?: string[];
  editable?: boolean;
}

export interface VisualBriefFieldsBlock {
  type: "fields";
  title?: string;
  items: VisualBriefFieldItem[];
}

export type VisualBriefBlock =
  | VisualBriefHeaderBlock
  | VisualBriefFieldsBlock
  | VisualBriefMetricsBlock
  | VisualBriefDiagramBlock
  | VisualBriefMoodboardBlock
  | VisualBriefBeatsBlock
  | VisualBriefCompareBlock
  | VisualBriefActionsBlock;

export interface CanvasVisualBriefData {
  version: 1;
  template?: VisualBriefTemplate;
  blocks: VisualBriefBlock[];
  confirmedAt?: string;
  selectedOption?: string;
}

const MAX_BRIEF_BLOCKS = 16;
const VALID_TEMPLATES = new Set<VisualBriefTemplate>([
  "video-plan",
  "video-direction",
  "storyboard",
  "architecture",
  "decision",
  "custom",
]);
const VALID_TONES = new Set<VisualBriefMoodTone>(["daylight", "glass", "warm", "dark"]);
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asOptStr(value: unknown): string | undefined {
  const s = asStr(value);
  return s || undefined;
}

function asStrList(value: unknown, max = 12): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const s = asStr(item);
    if (!s) continue;
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

function normalizeLevel(value: unknown, fallback = 0.5): number {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number.parseFloat(value)
        : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  const scaled = n > 1 && n <= 100 ? n / 100 : n;
  return Math.max(0.05, Math.min(1, scaled));
}

function normalizeHex(raw: unknown): string | null {
  const s = asStr(raw);
  if (!HEX_COLOR_RE.test(s)) return null;
  if (s.length === 4) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toUpperCase();
  }
  return s.toUpperCase();
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced?.[1]?.trim() ?? trimmed;
}

function parseHeaderBlock(raw: Record<string, unknown>): VisualBriefHeaderBlock | null {
  const headline = asStr(raw.headline) || asStr(raw.title) || asStr(raw.name);
  if (!headline) return null;
  const eyebrow = asOptStr(raw.eyebrow) ?? asOptStr(raw.kicker);
  const subtitle = asOptStr(raw.subtitle) ?? asOptStr(raw.summary) ?? asOptStr(raw.desc);
  const chips = asStrList(raw.chips ?? raw.tags, 8);
  return {
    type: "header",
    ...(eyebrow ? { eyebrow } : {}),
    headline,
    ...(subtitle ? { subtitle } : {}),
    ...(chips.length > 0 ? { chips } : {}),
  };
}

function parseMetricsBlock(raw: Record<string, unknown>): VisualBriefMetricsBlock | null {
  const source = Array.isArray(raw.items)
    ? raw.items
    : Array.isArray(raw.metrics)
      ? raw.metrics
      : [];
  const items: VisualBriefMetricItem[] = [];
  for (const entry of source) {
    if (!isRecord(entry)) continue;
    const label = asStr(entry.label) || asStr(entry.name) || asStr(entry.key);
    const value =
      typeof entry.value === "number" && Number.isFinite(entry.value)
        ? String(entry.value)
        : asStr(entry.value);
    if (!label && !value) continue;
    const note = asOptStr(entry.note) ?? asOptStr(entry.sub);
    items.push({
      label: label || value,
      value: value || label,
      ...(note ? { note } : {}),
    });
    if (items.length >= 6) break;
  }
  if (items.length === 0) return null;
  const title = asOptStr(raw.title);
  return { type: "metrics", ...(title ? { title } : {}), items };
}

function parseCurvePoints(source: unknown): VisualBriefCurvePoint[] {
  if (!Array.isArray(source)) return [];
  const points: VisualBriefCurvePoint[] = [];
  for (const entry of source) {
    if (!isRecord(entry)) continue;
    const label = asStr(entry.label) || asStr(entry.title) || asStr(entry.name);
    if (!label) continue;
    const time = asOptStr(entry.time) ?? asOptStr(entry.range) ?? asOptStr(entry.at);
    const note = asOptStr(entry.note) ?? asOptStr(entry.desc);
    points.push({
      label,
      level: normalizeLevel(entry.level ?? entry.energy ?? entry.value, 0.5),
      ...(time ? { time } : {}),
      ...(note ? { note } : {}),
    });
    if (points.length >= 8) break;
  }
  return points;
}

function parseFlowSteps(source: unknown): VisualBriefFlowStep[] {
  if (!Array.isArray(source)) return [];
  const steps: VisualBriefFlowStep[] = [];
  for (const entry of source) {
    if (typeof entry === "string") {
      const title = entry.trim();
      if (title) steps.push({ title });
    } else if (isRecord(entry)) {
      const title = asStr(entry.title) || asStr(entry.label) || asStr(entry.name);
      if (!title) continue;
      const sub = asOptStr(entry.sub) ?? asOptStr(entry.subtitle) ?? asOptStr(entry.desc);
      const badge = asOptStr(entry.badge) ?? asOptStr(entry.tag);
      steps.push({
        title,
        ...(sub ? { sub } : {}),
        ...(badge ? { badge } : {}),
        ...(entry.highlight === true ? { highlight: true } : {}),
      });
    }
    if (steps.length >= 7) break;
  }
  return steps;
}

function parseLayerRows(source: unknown): VisualBriefLayerRow[] {
  if (!Array.isArray(source)) return [];
  const layers: VisualBriefLayerRow[] = [];
  for (const entry of source) {
    if (!isRecord(entry)) continue;
    const label = asStr(entry.label) || asStr(entry.title) || asStr(entry.name);
    const items = asStrList(entry.items ?? entry.nodes ?? entry.modules, 8);
    if (!label && items.length === 0) continue;
    const note = asOptStr(entry.note) ?? asOptStr(entry.sub);
    layers.push({
      label: label || `L${layers.length + 1}`,
      items,
      ...(note ? { note } : {}),
    });
    if (layers.length >= 6) break;
  }
  return layers;
}

function parseTimelineMilestones(source: unknown): VisualBriefTimelineMilestone[] {
  if (!Array.isArray(source)) return [];
  const milestones: VisualBriefTimelineMilestone[] = [];
  for (const entry of source) {
    if (!isRecord(entry)) continue;
    const title = asStr(entry.title) || asStr(entry.label) || asStr(entry.name);
    if (!title) continue;
    const tag =
      asStr(entry.tag) || asStr(entry.time) || asStr(entry.date) || `M${milestones.length + 1}`;
    const detail = asOptStr(entry.detail) ?? asOptStr(entry.note) ?? asOptStr(entry.desc);
    milestones.push({ tag, title, ...(detail ? { detail } : {}) });
    if (milestones.length >= 8) break;
  }
  return milestones;
}

function parseMatrixQuadrants(source: unknown): VisualBriefMatrixQuadrant[] {
  if (!Array.isArray(source)) return [];
  const quadrants: VisualBriefMatrixQuadrant[] = [];
  for (const entry of source) {
    if (!isRecord(entry)) continue;
    const title = asStr(entry.title) || asStr(entry.label) || asStr(entry.name);
    const items = asStrList(entry.items ?? entry.points, 6);
    if (!title && items.length === 0) continue;
    quadrants.push({ title: title || `Q${quadrants.length + 1}`, items });
    if (quadrants.length >= 4) break;
  }
  return quadrants;
}

function parseDiagramBlock(raw: Record<string, unknown>): VisualBriefDiagramBlock | null {
  const title = asOptStr(raw.title);
  const rawPreset = asStr(raw.preset || raw.variant || raw.kind).toLowerCase();

  if (rawPreset === "curve" || (!rawPreset && Array.isArray(raw.points))) {
    const points = parseCurvePoints(raw.points ?? raw.data);
    if (points.length < 2) return null;
    return { type: "diagram", preset: "curve", ...(title ? { title } : {}), points };
  }
  if (rawPreset === "flow" || (!rawPreset && Array.isArray(raw.steps))) {
    const steps = parseFlowSteps(raw.steps ?? raw.nodes);
    if (steps.length < 2) return null;
    return { type: "diagram", preset: "flow", ...(title ? { title } : {}), steps };
  }
  if (rawPreset === "layers" || (!rawPreset && Array.isArray(raw.layers))) {
    const layers = parseLayerRows(raw.layers);
    if (layers.length === 0) return null;
    return { type: "diagram", preset: "layers", ...(title ? { title } : {}), layers };
  }
  if (rawPreset === "timeline" || (!rawPreset && Array.isArray(raw.milestones))) {
    const milestones = parseTimelineMilestones(raw.milestones ?? raw.events);
    if (milestones.length === 0) return null;
    return { type: "diagram", preset: "timeline", ...(title ? { title } : {}), milestones };
  }
  if (rawPreset === "matrix" || (!rawPreset && Array.isArray(raw.quadrants))) {
    const quadrants = parseMatrixQuadrants(raw.quadrants);
    if (quadrants.length === 0) return null;
    const xLabel = asOptStr(raw.xLabel);
    const yLabel = asOptStr(raw.yLabel);
    return {
      type: "diagram",
      preset: "matrix",
      ...(title ? { title } : {}),
      ...(xLabel ? { xLabel } : {}),
      ...(yLabel ? { yLabel } : {}),
      quadrants,
    };
  }
  const svgMarkup = asStr(raw.svgMarkup ?? raw.svg);
  if ((rawPreset === "svg" || !rawPreset) && /<svg\b/i.test(svgMarkup)) {
    return { type: "diagram", preset: "svg", ...(title ? { title } : {}), svgMarkup };
  }
  return null;
}

function parseMoodboardBlock(raw: Record<string, unknown>): VisualBriefMoodboardBlock | null {
  const swatches: VisualBriefSwatch[] = [];
  if (Array.isArray(raw.swatches ?? raw.colors)) {
    for (const entry of (raw.swatches ?? raw.colors) as unknown[]) {
      if (typeof entry === "string") {
        const hex = normalizeHex(entry);
        if (hex) swatches.push({ hex });
      } else if (isRecord(entry)) {
        const hex = normalizeHex(entry.hex ?? entry.color ?? entry.value);
        if (!hex) continue;
        const name = asOptStr(entry.name) ?? asOptStr(entry.label);
        swatches.push({ hex, ...(name ? { name } : {}) });
      }
      if (swatches.length >= 6) break;
    }
  }
  const references: VisualBriefMoodReference[] = [];
  if (Array.isArray(raw.references ?? raw.samples)) {
    for (const entry of (raw.references ?? raw.samples) as unknown[]) {
      if (!isRecord(entry)) continue;
      const title = asStr(entry.title) || asStr(entry.label) || asStr(entry.name);
      if (!title) continue;
      const subtitle = asOptStr(entry.subtitle) ?? asOptStr(entry.sub) ?? asOptStr(entry.note);
      const imagePath = asOptStr(entry.imagePath) ?? asOptStr(entry.path) ?? asOptStr(entry.src);
      const rawTone = asStr(entry.tone).toLowerCase() as VisualBriefMoodTone;
      const tone = VALID_TONES.has(rawTone) ? rawTone : undefined;
      references.push({
        title,
        ...(subtitle ? { subtitle } : {}),
        ...(imagePath ? { imagePath } : {}),
        ...(tone ? { tone } : {}),
      });
      if (references.length >= 4) break;
    }
  }
  const typography = asOptStr(raw.typography) ?? asOptStr(raw.fontNote);
  if (swatches.length === 0 && references.length === 0 && !typography) return null;
  const title = asOptStr(raw.title);
  return {
    type: "moodboard",
    ...(title ? { title } : {}),
    ...(typography ? { typography } : {}),
    ...(swatches.length > 0 ? { swatches } : {}),
    ...(references.length > 0 ? { references } : {}),
  };
}

const EMPTY_CAPTION_RE = /^(?:无|无字|无字幕|无字开场|无文字|none|n\/a|-|—)$/i;

function parseBeatsBlock(raw: Record<string, unknown>): VisualBriefBeatsBlock | null {
  const source = Array.isArray(raw.items)
    ? raw.items
    : Array.isArray(raw.shots)
      ? raw.shots
      : Array.isArray(raw.steps)
        ? raw.steps
        : [];
  const items: VisualBriefBeatItem[] = [];
  for (let i = 0; i < source.length; i += 1) {
    const entry = source[i];
    if (typeof entry === "string") {
      const line = entry.trim();
      if (!line) continue;
      items.push({
        id: `beat-${i + 1}`,
        code: String(i + 1).padStart(2, "0"),
        line,
      });
    } else if (isRecord(entry)) {
      const visual = asOptStr(
        entry.visual ?? entry.action ?? entry.visualDesc ?? entry.visual_desc,
      );
      const line =
        visual ||
        asStr(entry.line) ||
        asStr(entry.text) ||
        asStr(entry.desc) ||
        asStr(entry.description) ||
        asStr(entry.dialogue) ||
        asStr(entry.title);
      if (!line) continue;
      const id = asStr(entry.id) || `beat-${i + 1}`;
      const code = asOptStr(entry.code) ?? String(i + 1).padStart(2, "0");
      const title = asOptStr(entry.title);
      const time = asOptStr(entry.time ?? entry.timecode ?? entry.range);
      const duration =
        typeof entry.duration === "number" && Number.isFinite(entry.duration)
          ? `${entry.duration}s`
          : (asOptStr(entry.duration) ?? asOptStr(entry.durationSec));
      const camera = asOptStr(entry.camera ?? entry.shotType ?? entry.shot_type ?? entry.movement);
      const rawCaption = asOptStr(
        entry.caption ?? entry.subtitle ?? entry.supers ?? entry.onScreenText,
      );
      const caption = rawCaption && !EMPTY_CAPTION_RE.test(rawCaption) ? rawCaption : undefined;
      const audio = asOptStr(
        entry.audio ?? entry.sound ?? entry.sfx ?? entry.vo ?? entry.voiceover,
      );
      const transition = asOptStr(entry.transition ?? entry.cut);
      const tag = asOptStr(entry.tag) ?? asOptStr(entry.lane) ?? asOptStr(entry.engine);
      const flow = transition ? undefined : (asOptStr(entry.flow) ?? asOptStr(entry.nextFlow));
      const imagePath = asOptStr(entry.imagePath) ?? asOptStr(entry.path) ?? asOptStr(entry.still);
      items.push({
        id,
        code,
        ...(title && title !== line ? { title } : {}),
        line,
        ...(time ? { time } : {}),
        ...(duration ? { duration } : {}),
        ...(camera ? { camera } : {}),
        ...(visual ? { visual } : {}),
        ...(caption ? { caption } : {}),
        ...(audio ? { audio } : {}),
        ...(transition ? { transition } : {}),
        ...(tag ? { tag } : {}),
        ...(flow ? { flow } : {}),
        ...(imagePath ? { imagePath } : {}),
      });
    }
    if (items.length >= 24) break;
  }
  if (items.length === 0) return null;
  const title = asOptStr(raw.title);
  return { type: "beats", ...(title ? { title } : {}), items };
}

function parseCompareBlock(raw: Record<string, unknown>): VisualBriefCompareBlock | null {
  const columns = asStrList(raw.columns ?? raw.headers, 8);
  const rows: string[][] = [];
  if (Array.isArray(raw.rows)) {
    for (const row of raw.rows) {
      if (!Array.isArray(row)) continue;
      const cells = row.map((cell) =>
        cell === null || cell === undefined ? "" : String(cell).trim(),
      );
      if (cells.some(Boolean)) rows.push(cells);
      if (rows.length >= 30) break;
    }
  }
  if (columns.length === 0 || rows.length === 0) return null;
  const title = asOptStr(raw.title);
  const rawHi = raw.highlightCol;
  const highlightCol =
    typeof rawHi === "number" && Number.isInteger(rawHi) && rawHi >= 0 && rawHi < columns.length
      ? rawHi
      : undefined;
  return {
    type: "compare",
    ...(title ? { title } : {}),
    columns,
    rows,
    ...(highlightCol !== undefined ? { highlightCol } : {}),
  };
}

function parseActionButton(value: unknown): VisualBriefActionButton | null {
  if (typeof value === "string") {
    const label = value.trim();
    return label ? { label } : null;
  }
  if (!isRecord(value)) return null;
  const label = asStr(value.label) || asStr(value.title) || asStr(value.text);
  if (!label) return null;
  const prompt = asOptStr(value.prompt) ?? asOptStr(value.instruction);
  return { label, ...(prompt ? { prompt } : {}) };
}

function parseActionsBlock(raw: Record<string, unknown>): VisualBriefActionsBlock | null {
  const primary = parseActionButton(raw.primary ?? raw.confirm);
  if (!primary) return null;
  const secondary = parseActionButton(raw.secondary ?? raw.cancel);
  const options: VisualBriefActionOption[] = [];
  if (Array.isArray(raw.options)) {
    for (let i = 0; i < raw.options.length; i += 1) {
      const opt = raw.options[i];
      if (typeof opt === "string") {
        const label = opt.trim();
        if (label) options.push({ id: `opt-${i + 1}`, label });
      } else if (isRecord(opt)) {
        const label = asStr(opt.label) || asStr(opt.title);
        if (!label) continue;
        const id = asStr(opt.id) || `opt-${i + 1}`;
        options.push({ id, label });
      }
      if (options.length >= 6) break;
    }
  }
  const selectedOption = asOptStr(raw.selectedOption);
  return {
    type: "actions",
    ...(options.length > 0 ? { options } : {}),
    ...(selectedOption ? { selectedOption } : {}),
    ...(secondary ? { secondary } : {}),
    primary,
  };
}

function normalizeChoiceValue(rawValue: string, choices: string[]): string {
  if (choices.length === 0) return rawValue;
  if (!rawValue) return choices[0] ?? "";
  const exact = choices.find((c) => c === rawValue);
  if (exact) return exact;
  const lower = rawValue.toLowerCase();
  const matched = choices.find((c) => {
    const cl = c.toLowerCase();
    return lower.startsWith(cl) || cl.startsWith(lower) || lower.includes(cl);
  });
  return matched ?? choices[0] ?? rawValue;
}

function parseFieldsBlock(raw: Record<string, unknown>): VisualBriefFieldsBlock | null {
  const source = Array.isArray(raw.items) ? raw.items : Array.isArray(raw.fields) ? raw.fields : [];
  const items: VisualBriefFieldItem[] = [];
  for (let i = 0; i < source.length; i += 1) {
    const entry = source[i];
    if (!isRecord(entry)) continue;
    const label = asStr(entry.label) || asStr(entry.name) || asStr(entry.key);
    const choices = asStrList(entry.choices ?? entry.options, 6);
    const rawValue = asStr(entry.value) || asStr(entry.text) || asStr(entry.defaultValue);
    const value = choices.length > 0 ? normalizeChoiceValue(rawValue, choices) : rawValue;
    if (!label || (!value && choices.length === 0)) continue;
    const id = asStr(entry.id) || `field-${i + 1}`;
    const editable = typeof entry.editable === "boolean" ? entry.editable : choices.length === 0;
    items.push({
      id,
      label,
      value,
      ...(choices.length > 0 ? { choices } : {}),
      editable,
    });
    if (items.length >= 8) break;
  }
  if (items.length === 0) return null;
  const title = asOptStr(raw.title);
  return { type: "fields", ...(title ? { title } : {}), items };
}

function parseBlock(raw: unknown): VisualBriefBlock | null {
  if (!isRecord(raw)) return null;
  const kind = asStr(raw.type || raw.kind).toLowerCase();
  if (kind === "header" || kind === "hero") return parseHeaderBlock(raw);
  if (kind === "fields" || kind === "params" || kind === "settings") return parseFieldsBlock(raw);
  if (kind === "metrics" || kind === "kpi" || kind === "stats") return parseMetricsBlock(raw);
  if (kind === "diagram" || kind === "chart" || kind === "curve") {
    return parseDiagramBlock(kind === "curve" ? { ...raw, preset: "curve" } : raw);
  }
  if (kind === "moodboard" || kind === "palette" || kind === "style") {
    return parseMoodboardBlock(raw);
  }
  if (kind === "beats" || kind === "shots" || kind === "steps" || kind === "list") {
    return parseBeatsBlock(raw);
  }
  if (kind === "compare" || kind === "table" || kind === "matrix_table") {
    return parseCompareBlock(raw);
  }
  if (kind === "actions" || kind === "confirm") return parseActionsBlock(raw);
  // Shorthand inference when LLM omits `type`.
  if (raw.headline) return parseHeaderBlock(raw);
  if (Array.isArray(raw.points)) return parseDiagramBlock({ ...raw, preset: "curve" });
  if (Array.isArray(raw.columns) && Array.isArray(raw.rows)) return parseCompareBlock(raw);
  if (Array.isArray(raw.swatches)) return parseMoodboardBlock(raw);
  return null;
}

export function buildFallbackVisualBrief(title: string, text?: string): CanvasVisualBriefData {
  const cleanTitle = title.trim() || "视觉简报";
  const cleanText = text?.trim();
  const blocks: VisualBriefBlock[] = [
    {
      type: "header",
      headline: cleanTitle,
      ...(cleanText ? { subtitle: cleanText.slice(0, 600) } : {}),
    },
  ];
  return { version: 1, template: "custom", blocks };
}

export function parseVisualBriefData(
  input: unknown,
  fallbackTitle?: string,
): CanvasVisualBriefData | null {
  let obj: unknown = input;
  if (typeof input === "string") {
    const cleaned = stripJsonFences(input);
    if (!cleaned.startsWith("{") && !cleaned.startsWith("[")) {
      return fallbackTitle || cleaned
        ? buildFallbackVisualBrief(fallbackTitle || "视觉简报", cleaned)
        : null;
    }
    try {
      obj = JSON.parse(cleaned) as unknown;
    } catch {
      return null;
    }
  }

  let rawBlocks: unknown[] = [];
  let template: VisualBriefTemplate | undefined;
  let confirmedAt: string | undefined;
  let selectedOption: string | undefined;

  if (Array.isArray(obj)) {
    rawBlocks = obj;
  } else if (isRecord(obj)) {
    if (Array.isArray(obj.blocks)) {
      rawBlocks = obj.blocks;
    } else {
      // Allow compact single-object shorthand payloads.
      const shorthand: unknown[] = [];
      if (obj.headline || obj.title) {
        shorthand.push({
          type: "header",
          eyebrow: obj.eyebrow,
          headline: obj.headline ?? obj.title,
          subtitle: obj.subtitle ?? obj.summary,
          chips: obj.chips ?? obj.tags,
        });
      }
      if (Array.isArray(obj.fields)) {
        shorthand.push({ type: "fields", items: obj.fields });
      }
      if (Array.isArray(obj.metrics ?? obj.kpi)) {
        shorthand.push({ type: "metrics", items: obj.metrics ?? obj.kpi });
      }
      if (isRecord(obj.diagram)) shorthand.push({ type: "diagram", ...obj.diagram });
      if (Array.isArray(obj.curve)) {
        shorthand.push({ type: "diagram", preset: "curve", points: obj.curve });
      }
      if (isRecord(obj.moodboard)) shorthand.push({ type: "moodboard", ...obj.moodboard });
      if (Array.isArray(obj.beats ?? obj.shots ?? obj.steps)) {
        shorthand.push({ type: "beats", items: obj.beats ?? obj.shots ?? obj.steps });
      }
      if (isRecord(obj.compare ?? obj.table)) {
        shorthand.push({
          type: "compare",
          ...(obj.compare ?? (obj.table as Record<string, unknown>)),
        });
      }
      if (isRecord(obj.actions)) shorthand.push({ type: "actions", ...obj.actions });
      rawBlocks = shorthand;
    }
    const rawTpl = asStr(obj.template).toLowerCase() as VisualBriefTemplate;
    if (VALID_TEMPLATES.has(rawTpl)) template = rawTpl;
    confirmedAt = asOptStr(obj.confirmedAt);
    selectedOption = asOptStr(obj.selectedOption);
  } else {
    return null;
  }

  const blocks: VisualBriefBlock[] = [];
  for (const rawBlock of rawBlocks) {
    const parsed = parseBlock(rawBlock);
    if (!parsed) continue;
    blocks.push(parsed);
    if (blocks.length >= MAX_BRIEF_BLOCKS) break;
  }

  // Structural contract guard: keep video-plan cards strictly focused on the 4 actionable sections.
  const hasFieldsBlock = blocks.some((block) => block.type === "fields");
  const finalBlocks: VisualBriefBlock[] =
    template === "video-plan"
      ? blocks.flatMap((block): VisualBriefBlock[] => {
          if (block.type === "diagram" || block.type === "metrics" || block.type === "compare") {
            return [];
          }
          if (block.type === "header" && hasFieldsBlock && block.chips?.length) {
            const { chips: _droppedChips, ...rest } = block;
            return [rest];
          }
          if (block.type === "moodboard") {
            const realRefs = (block.references ?? []).filter((ref) => Boolean(ref.imagePath));
            if (realRefs.length === 0) return [];
            return [
              {
                type: "moodboard",
                ...(block.title ? { title: block.title } : {}),
                references: realRefs,
              },
            ];
          }
          if (block.type === "actions" && block.secondary) {
            const { secondary: _dropped, ...rest } = block;
            return [rest];
          }
          return [block];
        })
      : blocks;

  if (finalBlocks.length === 0) return null;
  return {
    version: 1,
    ...(template ? { template } : {}),
    blocks: finalBlocks,
    ...(confirmedAt ? { confirmedAt } : {}),
    ...(selectedOption ? { selectedOption } : {}),
  };
}

/**
 * Concise Markdown/plain-text projection of a Visual Brief card for agent context,
 * downstream linked attachments, and chat handoff prompts.
 */
export function serializeVisualBriefSummary(
  data: CanvasVisualBriefData,
  fallbackTitle?: string,
): string {
  const lines: string[] = [];
  for (const block of data.blocks) {
    switch (block.type) {
      case "header": {
        if (block.eyebrow) lines.push(`> ${block.eyebrow}`);
        lines.push(`# ${block.headline}`);
        if (block.subtitle) lines.push(block.subtitle);
        if (block.chips?.length) lines.push(`标签：${block.chips.join(" · ")}`);
        break;
      }
      case "fields": {
        if (block.title) lines.push(`## ${block.title}`);
        for (const field of block.items) {
          lines.push(`- ${field.label}：${field.value}`);
        }
        break;
      }
      case "metrics": {
        if (block.title) lines.push(`## ${block.title}`);
        lines.push(
          block.items
            .map((m) => `${m.label}: ${m.value}${m.note ? ` (${m.note})` : ""}`)
            .join(" | "),
        );
        break;
      }
      case "diagram": {
        if (block.title) lines.push(`## ${block.title}`);
        if (block.preset === "curve") {
          lines.push(
            block.points
              .map(
                (p) =>
                  `${p.time ? `${p.time} ` : ""}${p.label}(${Math.round(p.level * 100)}%)${p.note ? `: ${p.note}` : ""}`,
              )
              .join(" → "),
          );
        } else if (block.preset === "flow") {
          lines.push(block.steps.map((s) => `${s.title}${s.sub ? `(${s.sub})` : ""}`).join(" → "));
        } else if (block.preset === "layers") {
          for (const layer of block.layers) {
            lines.push(
              `- ${layer.label}: ${layer.items.join(" / ")}${layer.note ? ` (${layer.note})` : ""}`,
            );
          }
        } else if (block.preset === "timeline") {
          for (const ms of block.milestones) {
            lines.push(`- [${ms.tag}] ${ms.title}${ms.detail ? `: ${ms.detail}` : ""}`);
          }
        } else if (block.preset === "matrix") {
          for (const q of block.quadrants) {
            lines.push(`- ${q.title}: ${q.items.join(" / ")}`);
          }
        } else {
          lines.push("[自定义图示]");
        }
        break;
      }
      case "moodboard": {
        lines.push(`## ${block.title || "主视觉基调"}`);
        if (block.typography) lines.push(`字体：${block.typography}`);
        if (block.swatches?.length) {
          lines.push(
            `色板：${block.swatches.map((s) => (s.name ? `${s.name} ${s.hex}` : s.hex)).join(" · ")}`,
          );
        }
        if (block.references?.length) {
          lines.push(
            `参考：${block.references.map((r) => `${r.title}${r.subtitle ? `(${r.subtitle})` : ""}`).join(" · ")}`,
          );
        }
        break;
      }
      case "beats": {
        if (block.title) lines.push(`## ${block.title}`);
        for (const it of block.items) {
          const isAvBeat = Boolean(
            it.visual || it.camera || it.caption || it.audio || it.transition,
          );
          if (isAvBeat) {
            const meta = [it.time, it.duration, it.camera, it.tag].filter(Boolean).join(" · ");
            const head = `${it.code ?? ""}${meta ? ` [${meta}]` : ""}`.trim();
            const trans = it.transition ?? it.flow;
            const parts = [`画面：${it.visual ?? it.line}`];
            if (it.caption) parts.push(`字幕：${it.caption}`);
            if (it.audio) parts.push(`声音：${it.audio}`);
            lines.push(
              `- ${head ? `${head} ` : ""}${parts.join(" | ")}${trans ? ` → ${trans}` : ""}`,
            );
          } else {
            const meta = [it.duration, it.tag].filter(Boolean).join(" · ");
            const head = `${it.code ?? ""}${meta ? ` [${meta}]` : ""}`.trim();
            const tail = it.flow ? ` → ${it.flow}` : "";
            lines.push(
              `- ${head ? `${head} ` : ""}${it.title ? `${it.title}：` : ""}${it.line}${tail}`,
            );
          }
        }
        break;
      }
      case "compare": {
        if (block.title) lines.push(`## ${block.title}`);
        const esc = (v: string) => v.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
        lines.push(`| ${block.columns.map(esc).join(" | ")} |`);
        lines.push(`| ${block.columns.map(() => "---").join(" | ")} |`);
        for (const row of block.rows) {
          lines.push(`| ${block.columns.map((_, idx) => esc(row[idx] ?? "")).join(" | ")} |`);
        }
        break;
      }
      case "actions": {
        const picked = data.selectedOption || block.selectedOption;
        if (picked && block.options?.length) {
          const opt = block.options.find((o) => o.id === picked);
          if (opt) lines.push(`已选方案：${opt.label}`);
        }
        break;
      }
    }
  }
  const summary = lines.join("\n").trim();
  return summary || fallbackTitle?.trim() || "视觉简报";
}
