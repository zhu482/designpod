import { randomUUID } from "node:crypto";

export type WhiteboardDirection = "TD" | "LR";
export type WhiteboardDiagramType = "flowchart" | "stages" | "architecture" | "matrix" | "timeline";
export type WhiteboardThemeName = "mist" | "warm" | "slate";
export type WhiteboardArrowShape = "straight" | "elbow" | "curve";
export type WhiteboardStrokeStyle = "solid" | "dashed" | "dotted";
export type WhiteboardMindLayout = "right" | "left" | "standard" | "upward" | "downward";

export interface WhiteboardFlowNodeInput {
  id?: string | undefined;
  label: string;
  kind?: string | undefined;
  note?: string | undefined;
  group?: string | undefined;
  fill?: string | undefined;
  strokeColor?: string | undefined;
  strokeStyle?: WhiteboardStrokeStyle | undefined;
  x?: number | undefined;
  y?: number | undefined;
}

export interface WhiteboardFlowEdgeInput {
  from: string;
  to: string;
  label?: string | undefined;
  shape?: WhiteboardArrowShape | undefined;
  strokeStyle?: WhiteboardStrokeStyle | undefined;
  strokeColor?: string | undefined;
  bidirectional?: boolean | undefined;
}

export interface WhiteboardFlowGroupInput {
  id: string;
  title: string;
  fill?: string | undefined;
  strokeColor?: string | undefined;
}

export interface WhiteboardMindmapInput {
  topic: string;
  layout?: WhiteboardMindLayout | undefined;
  children?: Array<string | WhiteboardMindmapInput> | undefined;
}

export interface WhiteboardExtraElementInput {
  kind: "text" | "note" | "shape" | "image" | "arrow";
  id?: string | undefined;
  text?: string | undefined;
  title?: string | undefined;
  note?: string | undefined;
  shape?: string | undefined;
  x?: number | undefined;
  y?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  fill?: string | undefined;
  strokeColor?: string | undefined;
  strokeStyle?: WhiteboardStrokeStyle | undefined;
  textColor?: string | undefined;
  bold?: boolean | undefined;
  align?: "left" | "center" | "right" | undefined;
  imageUrl?: string | undefined;
  fromId?: string | undefined;
  toId?: string | undefined;
  label?: string | undefined;
  arrowShape?: WhiteboardArrowShape | undefined;
}

export interface WhiteboardElementPatch {
  text?: string | undefined;
  title?: string | undefined;
  note?: string | undefined;
  fill?: string | undefined;
  strokeColor?: string | undefined;
  strokeStyle?: WhiteboardStrokeStyle | undefined;
  x?: number | undefined;
  y?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
}

export interface WhiteboardInspectItem {
  id: string;
  type: string;
  shape?: string | undefined;
  text: string;
  x?: number | undefined;
  y?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  sourceId?: string | undefined;
  targetId?: string | undefined;
  childrenTopics?: string[] | undefined;
}

export interface WhiteboardInspectResult {
  format: string;
  title: string;
  elementCount: number;
  stats: ReturnType<typeof computePlaitStats>;
  elements: WhiteboardInspectItem[];
  aiContextMarkdown: string;
}

export interface WhiteboardMutationResult {
  json: string;
  notesCount: number;
  nodeCount: number;
  edgeCount: number;
  elementCount: number;
  addedIds: string[];
  updatedIds: string[];
  deletedIds: string[];
  layoutUsed?: WhiteboardDiagramType | undefined;
}

export interface WhiteboardDrawFlowchartInput {
  title?: string | undefined;
  mermaid?: string | undefined;
  diagramType?: WhiteboardDiagramType | undefined;
  theme?: WhiteboardThemeName | undefined;
  direction?: WhiteboardDirection | undefined;
  nodes?: WhiteboardFlowNodeInput[] | undefined;
  edges?: WhiteboardFlowEdgeInput[] | undefined;
  groups?: WhiteboardFlowGroupInput[] | undefined;
  autoLayout?: boolean | undefined;
  replaceBoard?: boolean | undefined;
  markdown?: string | undefined;
}

export interface WhiteboardDrawMindmapInput {
  title?: string | undefined;
  mindmap?: WhiteboardMindmapInput | undefined;
  appendToTopic?: string | undefined;
  branches?: Array<string | WhiteboardMindmapInput> | undefined;
  updateTopic?: { target: string; newTopic: string } | undefined;
  deleteTopic?: string | undefined;
  addSummary?:
    | {
        parentTopic?: string | undefined;
        childTopics: string[];
        summaryText: string;
      }
    | undefined;
  layout?: WhiteboardMindLayout | undefined;
  replaceBoard?: boolean | undefined;
  markdown?: string | undefined;
}

interface PlaitTextLeaf {
  text: string;
  bold?: boolean;
  italic?: boolean;
  color?: string;
}

interface PlaitTextParagraph {
  type?: "paragraph";
  align?: "left" | "center" | "right";
  children: PlaitTextLeaf[];
}

interface PlaitMindNodeLike {
  id: string;
  type: string;
  isRoot?: boolean;
  layout?: string;
  rightNodeCount?: number;
  points?: Array<[number, number]>;
  data?: { topic?: PlaitTextParagraph };
  children?: PlaitMindNodeLike[];
  start?: number;
  end?: number;
  strokeWidth?: number;
  branchWidth?: number;
}

// Plait default text renders at 14px / 20px line-height inside @plait-board/react-text.
const PLAIT_FONT_SIZE = 14;
const PLAIT_LINE_HEIGHT = 21;

const BREAKABLE_PUNCTUATION = new Set([
  "，",
  "。",
  "、",
  "；",
  "：",
  "！",
  "？",
  "）",
  "】",
  "」",
  "》",
  ",",
  ".",
  ";",
  ":",
  "!",
  "?",
  ")",
  "]",
  "/",
  "-",
  " ",
]);

function makePlaitId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
}

function isCjkOrFullWidth(code: number): boolean {
  return (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xffef) ||
    (code >= 0x3000 && code <= 0x303f)
  );
}

/**
 * Estimates horizontal pixel width of a single line at Plait's 14px font size.
 * Slightly conservative (+4% for CJK, +6% for bold) to guarantee zero unexpected secondary wrap.
 */
export function estimateLineWidthPx(text: string, bold = false): number {
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (isCjkOrFullWidth(code)) {
      width += PLAIT_FONT_SIZE * 1.04;
    } else if (code === 32) {
      width += PLAIT_FONT_SIZE * 0.34;
    } else if ((code >= 65 && code <= 90) || (code >= 48 && code <= 57)) {
      width += PLAIT_FONT_SIZE * 0.66;
    } else {
      width += PLAIT_FONT_SIZE * 0.56;
    }
  }
  return Math.ceil(width * (bold ? 1.05 : 1));
}

/**
 * Wraps a single paragraph into visually balanced lines (no 1-2 char orphan lines)
 * preferring natural punctuation or whitespace boundaries.
 */
export function wrapBalancedLines(rawText: string, maxWidthPx: number, bold = false): string[] {
  const inputParagraphs = rawText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (inputParagraphs.length === 0) return [""];

  const allLines: string[] = [];
  for (const para of inputParagraphs) {
    const fullW = estimateLineWidthPx(para, bold);
    if (fullW <= maxWidthPx) {
      allLines.push(para);
      continue;
    }

    // Target balanced width so lines split evenly instead of leaving a 1-2 char orphan on the last line
    const lineCount = Math.max(2, Math.ceil(fullW / maxWidthPx));
    const balancedTarget = Math.min(
      maxWidthPx,
      Math.max(maxWidthPx * 0.72, fullW / lineCount + 18),
    );

    let remaining = para;
    while (remaining.length > 0) {
      if (estimateLineWidthPx(remaining, bold) <= maxWidthPx) {
        allLines.push(remaining);
        break;
      }

      // Find the furthest character that still fits within maxWidthPx
      let hardEnd = 1;
      let accW = 0;
      let bestBreak = -1;
      let bestTwoLineBreak = -1;
      for (let i = 0; i < remaining.length; i++) {
        const ch = remaining[i]!;
        const cw = estimateLineWidthPx(ch, bold);
        if (accW + cw > maxWidthPx && i > 0) {
          break;
        }
        accW += cw;
        hardEnd = i + 1;
        if (BREAKABLE_PUNCTUATION.has(ch)) {
          // If breaking right after this punctuation lets the entire remainder fit cleanly on 1 line,
          // prefer this natural semantic boundary (even at 38%+ width) so we never split a clause mid-word!
          const rest = remaining.slice(i + 1).trim();
          if (
            rest.length >= 3 &&
            accW >= maxWidthPx * 0.34 &&
            estimateLineWidthPx(rest, bold) <= maxWidthPx
          ) {
            bestTwoLineBreak = i + 1;
          }
          // Prefer breaking at natural punctuation / space once past 62% of target width
          if (accW >= balancedTarget * 0.62 && accW <= maxWidthPx) {
            bestBreak = i + 1;
          }
        }
        if (accW >= balancedTarget && bestBreak > 0) {
          break;
        }
      }

      // If we didn't find punctuation near balancedTarget, prefer clean two-line semantic break, else split evenly
      let cut = bestTwoLineBreak > 0 ? bestTwoLineBreak : bestBreak;
      if (cut <= 0) {
        let softEnd = hardEnd;
        let w = 0;
        for (let i = 0; i < hardEnd; i++) {
          w += estimateLineWidthPx(remaining[i]!, bold);
          if (w >= balancedTarget) {
            softEnd = i + 1;
            break;
          }
        }
        cut = softEnd;
        // Avoid splitting an ASCII word mid-token when possible
        if (
          cut < remaining.length &&
          /[A-Za-z0-9]/.test(remaining[cut - 1] ?? "") &&
          /[A-Za-z0-9]/.test(remaining[cut] ?? "")
        ) {
          const prevSpace = remaining.lastIndexOf(" ", cut);
          if (prevSpace > 0 && prevSpace >= Math.floor(cut * 0.55)) {
            cut = prevSpace + 1;
          }
        }
      }

      // Avoid leaving a tiny orphan tail (1-2 chars) if pulling 1-2 chars earlier keeps balance
      const tail = remaining.slice(cut).trim();
      if (tail.length > 0 && tail.length <= 2 && cut > 4) {
        const pulledCut = Math.max(3, cut - 2);
        if (estimateLineWidthPx(remaining.slice(pulledCut).trim(), bold) <= maxWidthPx) {
          cut = pulledCut;
        }
      }

      const line = remaining.slice(0, cut).trim();
      if (line) allLines.push(line);
      remaining = remaining.slice(cut).trim();
    }
  }

  return allLines.length > 0 ? allLines : [""];
}

export function extractPlaitText(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const rec = node as { text?: unknown; children?: unknown[] };
  if (typeof rec.text === "string") return rec.text;
  if (Array.isArray(rec.children)) {
    return rec.children.map((c) => extractPlaitText(c)).join("");
  }
  return "";
}

function makeSimplePlaitText(
  text: string,
  options?: { align?: "left" | "center" | "right"; bold?: boolean; color?: string },
): PlaitTextParagraph {
  const leaf: PlaitTextLeaf = {
    text,
    ...(options?.bold ? { bold: true } : {}),
    ...(options?.color ? { color: options.color } : {}),
  };
  return {
    type: "paragraph",
    ...(options?.align ? { align: options.align } : {}),
    children: [leaf],
  };
}

interface SemanticShapeStyle {
  shape: string;
  fill: string;
  strokeColor: string;
  titleColor: string;
  noteColor: string;
  strokeStyle?: WhiteboardStrokeStyle;
}

interface WhiteboardThemePalette {
  groupFill: string;
  groupStroke: string;
  groupTitleColor: string;
  arrowStroke: string;
  processFill: string;
  processStroke: string;
  processTitle: string;
  processNote: string;
  terminalFill: string;
  terminalStroke: string;
  terminalTitle: string;
  terminalNote: string;
  decisionFill: string;
  decisionStroke: string;
  decisionTitle: string;
  decisionNote: string;
}

function getWhiteboardThemePalette(theme: WhiteboardThemeName = "mist"): WhiteboardThemePalette {
  if (theme === "warm") {
    return {
      groupFill: "#faf8f5",
      groupStroke: "#e4dcd0",
      groupTitleColor: "#44403c",
      arrowStroke: "#9a9084",
      processFill: "#ffffff",
      processStroke: "#d6cec3",
      processTitle: "#1c1917",
      processNote: "#57534e",
      terminalFill: "#f1f7f3",
      terminalStroke: "#65967a",
      terminalTitle: "#1c3d2a",
      terminalNote: "#466854",
      decisionFill: "#fdf5ef",
      decisionStroke: "#d29068",
      decisionTitle: "#4a2511",
      decisionNote: "#784c35",
    };
  }
  if (theme === "slate") {
    return {
      groupFill: "#f4f7fb",
      groupStroke: "#d5e0ee",
      groupTitleColor: "#1e293b",
      arrowStroke: "#7b8ea8",
      processFill: "#ffffff",
      processStroke: "#cbd5e1",
      processTitle: "#0f172a",
      processNote: "#475569",
      terminalFill: "#eef6ff",
      terminalStroke: "#4f86c6",
      terminalTitle: "#15365e",
      terminalNote: "#3d628c",
      decisionFill: "#f3f4ff",
      decisionStroke: "#7884d6",
      decisionTitle: "#1e2356",
      decisionNote: "#4c548a",
    };
  }
  return {
    groupFill: "#f8fafc",
    groupStroke: "#e2e8f0",
    groupTitleColor: "#334155",
    arrowStroke: "#8a94a6",
    processFill: "#ffffff",
    processStroke: "#cbd5e1",
    processTitle: "#18181b",
    processNote: "#52525b",
    terminalFill: "#effaf4",
    terminalStroke: "#5da683",
    terminalTitle: "#14452f",
    terminalNote: "#3f6b56",
    decisionFill: "#f5f3ff",
    decisionStroke: "#8b7cc8",
    decisionTitle: "#2e2459",
    decisionNote: "#5b527a",
  };
}

function resolveSemanticShapeStyle(
  kind: string | undefined,
  overrides?: {
    fill?: string;
    strokeColor?: string;
    strokeStyle?: WhiteboardStrokeStyle;
    theme?: WhiteboardThemeName;
  },
): SemanticShapeStyle {
  const palette = getWhiteboardThemePalette(overrides?.theme);
  const lower = (kind ?? "").trim().toLowerCase();
  let base: SemanticShapeStyle;

  if (lower === "decision" || lower === "condition" || lower === "branch" || lower === "diamond") {
    base = {
      shape: "diamond",
      fill: palette.decisionFill,
      strokeColor: palette.decisionStroke,
      titleColor: palette.decisionTitle,
      noteColor: palette.decisionNote,
    };
  } else if (
    lower === "start" ||
    lower === "end" ||
    lower === "terminal" ||
    lower === "input" ||
    lower === "output" ||
    lower === "capsule"
  ) {
    base = {
      shape: "terminal",
      fill: palette.terminalFill,
      strokeColor: palette.terminalStroke,
      titleColor: palette.terminalTitle,
      noteColor: palette.terminalNote,
    };
  } else if (lower === "note" || lower === "sticky" || lower === "callout") {
    base = {
      shape: "roundRectangle",
      fill: "#fffbeb",
      strokeColor: "#e2a754",
      titleColor: "#452c07",
      noteColor: "#78572a",
    };
  } else if (lower === "actor" || lower === "user" || lower === "oval" || lower === "ellipse") {
    base = {
      shape: "ellipse",
      fill: "#f0f7ff",
      strokeColor: "#6d9bd1",
      titleColor: "#183654",
      noteColor: "#4a6582",
    };
  } else if (lower === "warning" || lower === "risk" || lower === "error") {
    base = {
      shape: "roundRectangle",
      fill: "#fff5f5",
      strokeColor: "#df7878",
      titleColor: "#5c1d1d",
      noteColor: "#804242",
    };
  } else if (lower === "rectangle" || lower === "rect" || lower === "box") {
    base = {
      shape: "rectangle",
      fill: palette.processFill,
      strokeColor: palette.processStroke,
      titleColor: palette.processTitle,
      noteColor: palette.processNote,
    };
  } else if (lower === "highlight" || lower === "primary" || lower === "accent") {
    base = {
      shape: "roundRectangle",
      fill: "#f4f4f5",
      strokeColor: "#3f3f46",
      titleColor: "#18181b",
      noteColor: "#52525b",
    };
  } else {
    base = {
      shape: "roundRectangle",
      fill: palette.processFill,
      strokeColor: palette.processStroke,
      titleColor: palette.processTitle,
      noteColor: palette.processNote,
    };
  }

  return {
    ...base,
    ...(overrides?.fill ? { fill: overrides.fill } : {}),
    ...(overrides?.strokeColor ? { strokeColor: overrides.strokeColor } : {}),
    ...(overrides?.strokeStyle ? { strokeStyle: overrides.strokeStyle } : {}),
  };
}

interface FormattedGeometryBox {
  text: PlaitTextParagraph;
  width: number;
  height: number;
  textHeight: number;
}

/**
 * Formats title + optional subtitle into centered Slate leaves with balanced line breaks
 * and computes mathematically overflow-free Plait bounding dimensions for every shape.
 */
export function measureAndFormatShapeBox(
  label: string,
  note: string | undefined,
  style: SemanticShapeStyle,
  align: "left" | "center" | "right" = "center",
): FormattedGeometryBox {
  // Split embedded newline in label into title + subtitle when note wasn't supplied separately
  let cleanTitle = label.trim();
  let cleanNote = note?.trim() ?? "";
  if (!cleanNote && cleanTitle.includes("\n")) {
    const parts = cleanTitle
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    cleanTitle = parts[0] ?? cleanTitle;
    cleanNote = parts.slice(1).join("\n");
  }

  const isDiamond = style.shape === "diamond";
  const isTerminal = style.shape === "terminal";
  const isEllipse = style.shape === "ellipse";

  // Conservative inner target wrap widths tuned for readability & shape geometry
  const maxInnerWrapW = isDiamond ? 156 : isEllipse ? 186 : isTerminal ? 228 : 232;

  const titleLines = wrapBalancedLines(cleanTitle || "节点", maxInnerWrapW, true);
  const noteLines = cleanNote ? wrapBalancedLines(cleanNote, maxInnerWrapW, false) : [];

  let maxLineW = 0;
  for (const line of titleLines) {
    maxLineW = Math.max(maxLineW, estimateLineWidthPx(line, true));
  }
  for (const line of noteLines) {
    maxLineW = Math.max(maxLineW, estimateLineWidthPx(line, false));
  }

  const totalLines = titleLines.length + noteLines.length;
  const textHeight = totalLines * PLAIT_LINE_HEIGHT;

  let width: number;
  let height: number;

  if (isDiamond) {
    // Plait's DiamondEngine constrains inner text rect to width = 0.5 * boxW - 12.
    // Inscribed rhombus guarantees |x|/(W/2) + |y|/(H/2) <= 0.86 when innerW/W <= 0.44 and textH/H <= 0.44.
    const requiredInnerW = Math.max(88, maxLineW + 18);
    width = Math.max(216, Math.ceil((requiredInnerW + 16) * 2.08));
    height = Math.max(112, Math.ceil((textHeight + 20) * 2.15));
    // Keep pleasing diamond proportion (never overly skinny or needle-tall)
    if (width < height * 1.45) {
      width = Math.ceil(height * 1.45);
    }
  } else if (isTerminal) {
    // Capsule corner radius is height / 2 — add extra horizontal width so curved caps never clip lines
    height = Math.max(50, Math.ceil(textHeight + 30));
    const capAllowance = Math.ceil(height * 0.72);
    width = Math.max(176, Math.ceil(maxLineW + 44 + capAllowance));
  } else if (isEllipse) {
    width = Math.max(172, Math.ceil((maxLineW + 34) / 0.72));
    height = Math.max(66, Math.ceil((textHeight + 24) / 0.72));
  } else {
    // RoundRectangle / Rectangle / Note: generous 28px side padding & 17px vertical padding
    width = Math.max(168, Math.ceil(maxLineW + 56));
    height = Math.max(54, Math.ceil(textHeight + 34));
  }

  // Snap dimensions to even pixels so center-aligned nodes share exact 0px axis centers
  width = Math.ceil(width / 2) * 2;
  height = Math.ceil(height / 2) * 2;

  const children: PlaitTextLeaf[] = [];
  if (noteLines.length > 0) {
    children.push({
      text: `${titleLines.join("\n")}\n`,
      bold: true,
      color: style.titleColor,
    });
    children.push({
      text: noteLines.join("\n"),
      color: style.noteColor,
    });
  } else {
    children.push({
      text: titleLines.join("\n"),
      bold: true,
      color: style.titleColor,
    });
  }

  return {
    text: {
      type: "paragraph",
      align,
      children,
    },
    width,
    height,
    textHeight,
  };
}

// ============================================================================
// Pure-TS Mermaid Flowchart Parser (zero DOM dependency)
// ============================================================================

export interface ParsedMermaidFlowchart {
  direction: WhiteboardDirection;
  nodes: WhiteboardFlowNodeInput[];
  edges: WhiteboardFlowEdgeInput[];
  groups: WhiteboardFlowGroupInput[];
}

function unquoteMermaidLabel(raw: string): string {
  let s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1);
  }
  return s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/\\n/g, "\n")
    .trim();
}

function parseMermaidNodeToken(
  token: string,
): { id: string; label?: string; kind?: string } | null {
  const trimmed = token.trim();
  if (!trimmed) return null;

  // Match patterns in decreasing delimiter specificity:
  // id(["label"]) / id([label]) -> terminal
  // id(("label")) / id((label)) -> ellipse
  // id{"label"} / id{label} -> decision
  // id("label") / id(label) -> process (roundRectangle)
  // id["label"] / id[label] -> process (roundRectangle)
  // id[["label"]] -> process
  // id[(label)] -> ellipse/database
  const patterns: Array<{ re: RegExp; kind: string }> = [
    { re: /^([A-Za-z0-9_\u4e00-\u9fa5-]+)\s*\(\[(.+)\]\)$/, kind: "terminal" },
    { re: /^([A-Za-z0-9_\u4e00-\u9fa5-]+)\s*\(\((.+)\)\)$/, kind: "ellipse" },
    { re: /^([A-Za-z0-9_\u4e00-\u9fa5-]+)\s*\[\((.+)\)\]$/, kind: "ellipse" },
    { re: /^([A-Za-z0-9_\u4e00-\u9fa5-]+)\s*\{\{(.+)\}\}$/, kind: "decision" },
    { re: /^([A-Za-z0-9_\u4e00-\u9fa5-]+)\s*\{(.+)\}$/, kind: "decision" },
    { re: /^([A-Za-z0-9_\u4e00-\u9fa5-]+)\s*\[\[(.+)\]\]$/, kind: "process" },
    { re: /^([A-Za-z0-9_\u4e00-\u9fa5-]+)\s*\((.+)\)$/, kind: "process" },
    { re: /^([A-Za-z0-9_\u4e00-\u9fa5-]+)\s*\[(.+)\]$/, kind: "process" },
  ];

  for (const { re, kind } of patterns) {
    const m = trimmed.match(re);
    if (m?.[1] && m[2] !== undefined) {
      return {
        id: m[1].trim(),
        label: unquoteMermaidLabel(m[2]),
        kind,
      };
    }
  }

  // Bare node ID reference (e.g. `A`)
  const bare = trimmed.match(/^([A-Za-z0-9_\u4e00-\u9fa5-]+)$/);
  if (bare?.[1]) {
    return { id: bare[1] };
  }
  return null;
}

function splitMermaidChain(line: string): {
  tokens: string[];
  connectors: Array<{
    label?: string;
    strokeStyle?: WhiteboardStrokeStyle;
    bidirectional?: boolean;
  }>;
} | null {
  // Matches: <--> |label|, -.-> |label|, ==> |label|, --> |label|, -- label -->, -. label .->, == label ==>
  const edgeRe =
    /\s*(?:<-->|<->|-\.-\s*([^-\n]+?)\s*\.->|-\.->|==\s*([^=\n]+?)\s*==>|==>|---\s*([^-\n]+?)\s*-->|--\s*([^-\n]+?)\s*-->|-->|---)\s*(?:\|([^|]+)\|)?\s*/g;

  const tokens: string[] = [];
  const connectors: Array<{
    label?: string;
    strokeStyle?: WhiteboardStrokeStyle;
    bidirectional?: boolean;
  }> = [];

  let lastIndex = 0;
  for (const match of line.matchAll(edgeRe)) {
    const rawOp = match[0];
    const matchIndex = match.index ?? 0;
    const left = line.slice(lastIndex, matchIndex).trim();
    if (!left) return null;
    tokens.push(left);
    const labelText = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? "").trim();
    const isDashed = rawOp.includes("-.");
    const isBidir = rawOp.includes("<-->") || rawOp.includes("<->");
    connectors.push({
      ...(labelText ? { label: unquoteMermaidLabel(labelText) } : {}),
      ...(isDashed ? { strokeStyle: "dashed" } : {}),
      ...(isBidir ? { bidirectional: true } : {}),
    });
    lastIndex = matchIndex + rawOp.length;
  }

  if (connectors.length === 0) return null;
  const tail = line.slice(lastIndex).trim();
  if (!tail) return null;
  tokens.push(tail);
  return { tokens, connectors };
}

export function parseMermaidFlowchart(source: string): ParsedMermaidFlowchart {
  let direction: WhiteboardDirection = "TD";
  const nodeMap = new Map<string, WhiteboardFlowNodeInput>();
  const edges: WhiteboardFlowEdgeInput[] = [];
  const groups: WhiteboardFlowGroupInput[] = [];
  const groupStack: string[] = [];

  const ensureNode = (
    parsed: { id: string; label?: string; kind?: string },
    groupId: string | undefined,
  ): string => {
    const existing = nodeMap.get(parsed.id);
    if (existing) {
      if (parsed.label && existing.label === existing.id) {
        existing.label = parsed.label;
      }
      if (parsed.kind && (!existing.kind || existing.kind === "process")) {
        existing.kind = parsed.kind;
      }
      if (groupId && !existing.group) {
        existing.group = groupId;
      }
      return parsed.id;
    }
    nodeMap.set(parsed.id, {
      id: parsed.id,
      label: parsed.label || parsed.id,
      kind: parsed.kind || "process",
      ...(groupId ? { group: groupId } : {}),
    });
    return parsed.id;
  };

  // Strip fenced ```mermaid ... ``` wrapper if present
  const cleaned = source
    .replace(/^```(?:mermaid)?\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .replace(/\r\n/g, "\n");

  const rawLines = cleaned.split("\n");
  for (const rawLine of rawLines) {
    const line = rawLine.replace(/%%.*$/, "").trim();
    if (!line) continue;

    const header = line.match(/^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)\b/i);
    if (header?.[1]) {
      const dir = header[1].toUpperCase();
      direction = dir === "LR" || dir === "RL" ? "LR" : "TD";
      continue;
    }

    if (/^direction\s+(TD|TB|BT|LR|RL)\b/i.test(line)) {
      const dir = line.split(/\s+/)[1]?.toUpperCase();
      if (dir === "LR" || dir === "RL") direction = "LR";
      else if (dir === "TD" || dir === "TB") direction = "TD";
      continue;
    }

    const sub = line.match(/^subgraph\s+(.+)$/i);
    if (sub?.[1]) {
      const rawSub = sub[1].trim();
      const bracketMatch = rawSub.match(/^([A-Za-z0-9_-]+)\s*\[(.+)\]$/);
      const gid = bracketMatch?.[1] ?? makePlaitId("grp");
      const gtitle = unquoteMermaidLabel(bracketMatch?.[2] ?? rawSub);
      groups.push({ id: gid, title: gtitle });
      groupStack.push(gid);
      continue;
    }

    if (/^end$/i.test(line)) {
      groupStack.pop();
      continue;
    }

    // Skip Mermaid styling directives
    if (/^(?:style|classDef|class|linkStyle|click)\b/i.test(line)) {
      continue;
    }

    const currentGroup = groupStack[groupStack.length - 1];
    // Support semicolon-separated statements on one line
    const statements = line
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);

    for (const stmt of statements) {
      const chain = splitMermaidChain(stmt);
      if (chain) {
        const ids: string[] = [];
        for (const tok of chain.tokens) {
          const parsed = parseMermaidNodeToken(tok);
          if (!parsed) {
            ids.length = 0;
            break;
          }
          ids.push(ensureNode(parsed, currentGroup));
        }
        for (let i = 0; i < ids.length - 1; i++) {
          const conn = chain.connectors[i]!;
          edges.push({
            from: ids[i]!,
            to: ids[i + 1]!,
            ...(conn.label ? { label: conn.label } : {}),
            ...(conn.strokeStyle ? { strokeStyle: conn.strokeStyle } : {}),
            ...(conn.bidirectional ? { bidirectional: true } : {}),
          });
        }
      } else {
        const single = parseMermaidNodeToken(stmt);
        if (single) {
          ensureNode(single, currentGroup);
        }
      }
    }
  }

  return {
    direction,
    nodes: [...nodeMap.values()],
    edges,
    groups,
  };
}

// ============================================================================
// Zero-Zigzag Layered Topological Auto-Layout Engine (TD & LR, Cycle-Aware)
// ============================================================================

interface NormalizedFlowNode {
  id: string;
  label: string;
  kind: string;
  note?: string | undefined;
  group?: string | undefined;
  style: SemanticShapeStyle;
  formatted: FormattedGeometryBox;
  width: number;
  height: number;
  rawX?: number | undefined;
  rawY?: number | undefined;
}

interface NormalizedFlowEdge {
  from: string;
  to: string;
  label?: string | undefined;
  shape?: WhiteboardArrowShape | undefined;
  strokeStyle?: WhiteboardStrokeStyle | undefined;
  strokeColor?: string | undefined;
  bidirectional?: boolean | undefined;
  isBackEdge: boolean;
}

interface PlacedRect {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  layer: number;
  isSideLoop: boolean;
}

function layoutFlowchart(
  nodes: readonly NormalizedFlowNode[],
  edges: NormalizedFlowEdge[],
  direction: WhiteboardDirection,
  startOriginY: number,
  autoLayout: boolean,
): Map<string, PlacedRect> {
  const placed = new Map<string, PlacedRect>();
  if (nodes.length === 0) return placed;

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, string[]>();
  const rev = new Map<string, string[]>();
  for (const n of nodes) {
    adj.set(n.id, []);
    rev.set(n.id, []);
  }
  for (const e of edges) {
    if (nodeById.has(e.from) && nodeById.has(e.to)) {
      adj.get(e.from)!.push(e.to);
      rev.get(e.to)!.push(e.from);
    }
  }

  // If caller explicitly disabled autoLayout AND supplied x/y for every node:
  // treat (x, y) as center-aligned, snap nearly-aligned columns/rows, and prevent overlaps.
  const allHaveManualCoords = nodes.every(
    (n) => typeof n.rawX === "number" && typeof n.rawY === "number",
  );
  if (!autoLayout && allHaveManualCoords) {
    const centers = nodes.map((n) => ({ id: n.id, cx: n.rawX!, cy: n.rawY! }));
    // Snap near-collinear X centers within 28px so vertical arrows stay razor straight
    for (let i = 0; i < centers.length; i++) {
      for (let j = i + 1; j < centers.length; j++) {
        if (Math.abs(centers[i]!.cx - centers[j]!.cx) <= 28) {
          centers[j]!.cx = centers[i]!.cx;
        }
        if (Math.abs(centers[i]!.cy - centers[j]!.cy) <= 20) {
          centers[j]!.cy = centers[i]!.cy;
        }
      }
    }
    const minY = Math.min(...centers.map((c, idx) => c.cy - nodes[idx]!.height / 2));
    const shiftY = startOriginY - minY;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      const c = centers[i]!;
      const cy = Math.round(c.cy + shiftY);
      const cx = Math.round(c.cx);
      placed.set(n.id, {
        x: Math.round(cx - n.width / 2),
        y: Math.round(cy - n.height / 2),
        w: n.width,
        h: n.height,
        cx,
        cy,
        layer: 0,
        isSideLoop: false,
      });
    }
    return placed;
  }

  // Step 1: DFS cycle / back-edge detection starting from roots (in-degree 0)
  const visited = new Set<string>();
  const inStack = new Set<string>();
  const backEdgeKeys = new Set<string>();

  const dfs = (u: string) => {
    visited.add(u);
    inStack.add(u);
    for (const v of adj.get(u) ?? []) {
      if (inStack.has(v)) {
        backEdgeKeys.add(`${u}=>${v}`);
      } else if (!visited.has(v)) {
        dfs(v);
      }
    }
    inStack.delete(u);
  };

  const roots = nodes.filter((n) => (rev.get(n.id)?.length ?? 0) === 0);
  for (const r of roots) {
    if (!visited.has(r.id)) dfs(r.id);
  }
  for (const n of nodes) {
    if (!visited.has(n.id)) dfs(n.id);
  }

  for (const e of edges) {
    e.isBackEdge = backEdgeKeys.has(`${e.from}=>${e.to}`);
  }

  // Step 2: Identify clean "side-loop" nodes (a node whose ONLY outgoing edge(s) are back-edges
  // returning to an earlier ancestor, like "不记得 -> 只改一刀 -> 用一件小事打破它")
  const sideLoopMeta = new Map<string, { fromId: string; returnToId: string }>();
  for (const n of nodes) {
    const outEdges = edges.filter((e) => e.from === n.id);
    const inEdges = edges.filter((e) => e.to === n.id && !e.isBackEdge);
    if (outEdges.length > 0 && outEdges.every((e) => e.isBackEdge) && inEdges.length === 1) {
      sideLoopMeta.set(n.id, {
        fromId: inEdges[0]!.from,
        returnToId: outEdges[0]!.to,
      });
    }
  }

  // Step 3: Longest-path topological layer assignment on forward DAG (excluding side-loop nodes)
  const layerById = new Map<string, number>();
  const dagNodes = nodes.filter((n) => !sideLoopMeta.has(n.id));
  const dagAdj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();

  for (const n of dagNodes) {
    dagAdj.set(n.id, []);
    inDeg.set(n.id, 0);
    layerById.set(n.id, 0);
  }
  for (const e of edges) {
    if (e.isBackEdge) continue;
    if (!dagAdj.has(e.from) || !dagAdj.has(e.to)) continue;
    dagAdj.get(e.from)!.push(e.to);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const n of dagNodes) {
    if ((inDeg.get(n.id) ?? 0) === 0) {
      queue.push(n.id);
    }
  }
  // Fallback if everything was in a cycle
  if (queue.length === 0 && dagNodes.length > 0) {
    queue.push(dagNodes[0]!.id);
  }

  const processed = new Set<string>();
  while (queue.length > 0) {
    const u = queue.shift()!;
    processed.add(u);
    const uLayer = layerById.get(u) ?? 0;
    for (const v of dagAdj.get(u) ?? []) {
      const nextLayer = Math.max(layerById.get(v) ?? 0, uLayer + 1);
      layerById.set(v, nextLayer);
      const rem = (inDeg.get(v) ?? 1) - 1;
      inDeg.set(v, rem);
      if (rem <= 0 && !processed.has(v)) {
        queue.push(v);
      }
    }
  }

  // Group DAG nodes by layer while preserving original author order within each layer
  const maxLayer = Math.max(0, ...[...layerById.values()]);
  const layers: NormalizedFlowNode[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const n of dagNodes) {
    const l = layerById.get(n.id) ?? 0;
    layers[l]!.push(n);
  }

  // Step 4: Place DAG nodes symmetrically around a unified spine axis (zero zigzags!)
  const GAP_CROSS = 64; // gap between sibling nodes in same layer
  const GAP_MAIN = 68; // gap between consecutive layers
  const hasLeftLoop = sideLoopMeta.size > 0;

  if (direction === "TD") {
    // Compute max total row width so spine center leaves ample room for left side-loop lane
    const rowWidths = layers.map(
      (row) => row.reduce((sum, n) => sum + n.width, 0) + Math.max(0, row.length - 1) * GAP_CROSS,
    );
    const maxRowW = Math.max(260, ...rowWidths);
    const leftLoopReserve = hasLeftLoop
      ? Math.max(...[...sideLoopMeta.keys()].map((id) => nodeById.get(id)?.width ?? 220)) + 140
      : 0;
    const spineCenterX = Math.round(160 + leftLoopReserve + maxRowW / 2);

    let cursorY = startOriginY;
    for (let l = 0; l < layers.length; l++) {
      const row = layers[l]!;
      if (row.length === 0) continue;
      const rowH = Math.max(...row.map((n) => n.height));
      const rowW = rowWidths[l]!;
      let cursorX = Math.round(spineCenterX - rowW / 2);
      const rowCenterY = Math.round(cursorY + rowH / 2);

      for (const n of row) {
        const cx = Math.round(cursorX + n.width / 2);
        const cy = rowCenterY;
        placed.set(n.id, {
          x: Math.round(cx - n.width / 2),
          y: Math.round(cy - n.height / 2),
          w: n.width,
          h: n.height,
          cx,
          cy,
          layer: l,
          isSideLoop: false,
        });
        cursorX += n.width + GAP_CROSS;
      }

      cursorY += rowH + GAP_MAIN;
    }

    // Place side-loop nodes cleanly in the dedicated left lane vertically centered between source & return target
    const mainMinX = Math.min(...[...placed.values()].map((r) => r.x));
    let sideLoopIndex = 0;
    for (const [loopId, meta] of sideLoopMeta.entries()) {
      const n = nodeById.get(loopId);
      if (!n) continue;
      const fromRect = placed.get(meta.fromId);
      const retRect = placed.get(meta.returnToId);
      const targetCy =
        fromRect && retRect
          ? Math.round((fromRect.cy + retRect.cy) / 2)
          : fromRect
            ? fromRect.cy
            : Math.round(startOriginY + 200);
      const laneGap = 110 + sideLoopIndex * (n.width + 64);
      const x = Math.round(mainMinX - laneGap - n.width);
      const y = Math.round(targetCy - n.height / 2);
      placed.set(n.id, {
        x,
        y,
        w: n.width,
        h: n.height,
        cx: Math.round(x + n.width / 2),
        cy: targetCy,
        layer: Math.round(((fromRect?.layer ?? 0) + (retRect?.layer ?? 0)) / 2),
        isSideLoop: true,
      });
      sideLoopIndex += 1;
    }
  } else {
    // Horizontal LR layout
    const colHeights = layers.map(
      (col) => col.reduce((sum, n) => sum + n.height, 0) + Math.max(0, col.length - 1) * GAP_CROSS,
    );
    const maxColH = Math.max(200, ...colHeights);
    const topLoopReserve = hasLeftLoop
      ? Math.max(...[...sideLoopMeta.keys()].map((id) => nodeById.get(id)?.height ?? 90)) + 110
      : 0;
    const spineCenterY = Math.round(startOriginY + topLoopReserve + maxColH / 2);

    let cursorX = 160;
    for (let l = 0; l < layers.length; l++) {
      const col = layers[l]!;
      if (col.length === 0) continue;
      const colW = Math.max(...col.map((n) => n.width));
      const colH = colHeights[l]!;
      let cursorY = Math.round(spineCenterY - colH / 2);
      const colCenterX = Math.round(cursorX + colW / 2);

      for (const n of col) {
        const cx = colCenterX;
        const cy = Math.round(cursorY + n.height / 2);
        placed.set(n.id, {
          x: Math.round(cx - n.width / 2),
          y: Math.round(cy - n.height / 2),
          w: n.width,
          h: n.height,
          cx,
          cy,
          layer: l,
          isSideLoop: false,
        });
        cursorY += n.height + GAP_CROSS;
      }

      cursorX += colW + 76;
    }

    const mainMinY = Math.min(...[...placed.values()].map((r) => r.y));
    let sideLoopIndex = 0;
    for (const [loopId, meta] of sideLoopMeta.entries()) {
      const n = nodeById.get(loopId);
      if (!n) continue;
      const fromRect = placed.get(meta.fromId);
      const retRect = placed.get(meta.returnToId);
      const targetCx =
        fromRect && retRect
          ? Math.round((fromRect.cx + retRect.cx) / 2)
          : fromRect
            ? fromRect.cx
            : 320;
      const laneGap = 96 + sideLoopIndex * (n.height + 56);
      const y = Math.round(mainMinY - laneGap - n.height);
      const x = Math.round(targetCx - n.width / 2);
      placed.set(n.id, {
        x,
        y,
        w: n.width,
        h: n.height,
        cx: targetCx,
        cy: Math.round(y + n.height / 2),
        layer: Math.round(((fromRect?.layer ?? 0) + (retRect?.layer ?? 0)) / 2),
        isSideLoop: true,
      });
      sideLoopIndex += 1;
    }
  }

  return placed;
}

interface PlacedGroupBox {
  id: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fill?: string | undefined;
  strokeColor?: string | undefined;
}

function formatGroupDisplayTitle(rawTitle: string, index: number, totalGroups: number): string {
  const clean = rawTitle.trim();
  if (totalGroups < 2 || !clean) return clean;
  if (/^(?:0?\d+[.\s·:：、-]|第[一二三四五六七八九十\d]+|Q[1-4]\b|P[0-9]\b)/i.test(clean)) {
    return clean;
  }
  const num = String(index + 1).padStart(2, "0");
  return `${num} · ${clean}`;
}

function markBackEdgesDfs(
  nodes: readonly NormalizedFlowNode[],
  edges: NormalizedFlowEdge[],
): Map<string, { fromId: string; returnToId: string }> {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, string[]>();
  const rev = new Map<string, string[]>();
  for (const n of nodes) {
    adj.set(n.id, []);
    rev.set(n.id, []);
  }
  for (const e of edges) {
    if (nodeById.has(e.from) && nodeById.has(e.to)) {
      adj.get(e.from)!.push(e.to);
      rev.get(e.to)!.push(e.from);
    }
  }

  const visited = new Set<string>();
  const inStack = new Set<string>();
  const backEdgeKeys = new Set<string>();

  const dfs = (u: string) => {
    visited.add(u);
    inStack.add(u);
    for (const v of adj.get(u) ?? []) {
      if (inStack.has(v)) {
        backEdgeKeys.add(`${u}=>${v}`);
      } else if (!visited.has(v)) {
        dfs(v);
      }
    }
    inStack.delete(u);
  };

  const roots = nodes.filter((n) => (rev.get(n.id)?.length ?? 0) === 0);
  for (const r of roots) {
    if (!visited.has(r.id)) dfs(r.id);
  }
  for (const n of nodes) {
    if (!visited.has(n.id)) dfs(n.id);
  }

  for (const e of edges) {
    e.isBackEdge = backEdgeKeys.has(`${e.from}=>${e.to}`);
  }

  const sideLoopMeta = new Map<string, { fromId: string; returnToId: string }>();
  for (const n of nodes) {
    const outEdges = edges.filter((e) => e.from === n.id);
    const inEdges = edges.filter((e) => e.to === n.id && !e.isBackEdge);
    if (outEdges.length > 0 && outEdges.every((e) => e.isBackEdge) && inEdges.length === 1) {
      sideLoopMeta.set(n.id, {
        fromId: inEdges[0]!.from,
        returnToId: outEdges[0]!.to,
      });
    }
  }
  return sideLoopMeta;
}

/**
 * Horizontal Stage Columns layout (`stages`):
 * Renders 2+ groups as equal-height side-by-side editorial columns (16:9 widescreen composition),
 * with centered vertical spines inside each column and a dedicated bottom lane for cross-stage loops.
 */
function layoutStageColumns(
  nodes: readonly NormalizedFlowNode[],
  edges: NormalizedFlowEdge[],
  groups: readonly WhiteboardFlowGroupInput[],
  startOriginY: number,
): {
  placed: Map<string, PlacedRect>;
  groupBoxes: PlacedGroupBox[];
  stageIndexByNodeId: Map<string, number>;
} {
  const placed = new Map<string, PlacedRect>();
  const groupBoxes: PlacedGroupBox[] = [];
  const stageIndexByNodeId = new Map<string, number>();

  const sideLoopMeta = markBackEdgesDfs(nodes, edges);
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  // Build ordered stage buckets (explicit groups + fallback bucket for ungrouped non-loop nodes)
  const stageBuckets: Array<{
    group: WhiteboardFlowGroupInput;
    members: NormalizedFlowNode[];
  }> = groups.map((g) => ({ group: g, members: [] }));

  const bucketByGroupId = new Map(stageBuckets.map((b, idx) => [b.group.id, idx]));
  const ungroupedNonLoop: NormalizedFlowNode[] = [];

  for (const n of nodes) {
    if (sideLoopMeta.has(n.id) && !n.group) {
      continue;
    }
    const bIdx = n.group ? bucketByGroupId.get(n.group) : undefined;
    if (bIdx !== undefined) {
      stageBuckets[bIdx]!.members.push(n);
    } else if (!sideLoopMeta.has(n.id)) {
      ungroupedNonLoop.push(n);
    }
  }
  if (ungroupedNonLoop.length > 0) {
    stageBuckets.push({
      group: { id: "__stage_extra__", title: "后续步骤" },
      members: ungroupedNonLoop,
    });
  }

  const activeBuckets = stageBuckets.filter((b) => b.members.length > 0);
  const PAD_X = 28;
  const PAD_TOP = 60;
  const PAD_BOTTOM = 30;
  const ROW_GAP = 48;
  const SIBLING_GAP = 32;
  const STAGE_GAP = 72;

  // Compute intra-stage layers & natural dimensions for each stage column
  const stagePlans = activeBuckets.map((bucket, stageIdx) => {
    const memberSet = new Set(bucket.members.map((m) => m.id));
    const localAdj = new Map<string, string[]>();
    const localInDeg = new Map<string, number>();
    const localLayer = new Map<string, number>();
    for (const m of bucket.members) {
      localAdj.set(m.id, []);
      localInDeg.set(m.id, 0);
      localLayer.set(m.id, 0);
      stageIndexByNodeId.set(m.id, stageIdx);
    }
    for (const e of edges) {
      if (e.isBackEdge) continue;
      if (memberSet.has(e.from) && memberSet.has(e.to)) {
        localAdj.get(e.from)!.push(e.to);
        localInDeg.set(e.to, (localInDeg.get(e.to) ?? 0) + 1);
      }
    }
    const q: string[] = [];
    for (const m of bucket.members) {
      if ((localInDeg.get(m.id) ?? 0) === 0) q.push(m.id);
    }
    if (q.length === 0 && bucket.members.length > 0) q.push(bucket.members[0]!.id);
    const seen = new Set<string>();
    while (q.length > 0) {
      const u = q.shift()!;
      seen.add(u);
      const uL = localLayer.get(u) ?? 0;
      for (const v of localAdj.get(u) ?? []) {
        localLayer.set(v, Math.max(localLayer.get(v) ?? 0, uL + 1));
        const rem = (localInDeg.get(v) ?? 1) - 1;
        localInDeg.set(v, rem);
        if (rem <= 0 && !seen.has(v)) q.push(v);
      }
    }
    const maxL = Math.max(0, ...[...localLayer.values()]);
    const rows: NormalizedFlowNode[][] = Array.from({ length: maxL + 1 }, () => []);
    for (const m of bucket.members) {
      rows[localLayer.get(m.id) ?? 0]!.push(m);
    }
    const rowWidths = rows.map(
      (r) => r.reduce((s, n) => s + n.width, 0) + Math.max(0, r.length - 1) * SIBLING_GAP,
    );
    const rowHeights = rows.map((r) => (r.length > 0 ? Math.max(...r.map((n) => n.height)) : 0));
    const innerW = Math.max(216, ...rowWidths);
    const innerH =
      rowHeights.reduce((s, h) => s + h, 0) +
      Math.max(0, rows.filter((r) => r.length > 0).length - 1) * ROW_GAP;
    const colW = Math.ceil((innerW + PAD_X * 2) / 2) * 2;
    const colH = Math.ceil((PAD_TOP + innerH + PAD_BOTTOM) / 2) * 2;
    return {
      group: bucket.group,
      rows,
      rowWidths,
      rowHeights,
      colW,
      colH,
    };
  });

  // Lock ALL stage columns to the EXACT same height for razor-sharp magazine alignment
  const uniformStageH = Math.max(220, ...stagePlans.map((p) => p.colH));
  let cursorX = 140;
  const stageTopY = startOriginY;

  for (let sIdx = 0; sIdx < stagePlans.length; sIdx++) {
    const plan = stagePlans[sIdx]!;
    const colX = cursorX;
    const colCenterX = Math.round(colX + plan.colW / 2);

    groupBoxes.push({
      id: plan.group.id,
      title: formatGroupDisplayTitle(plan.group.title, sIdx, stagePlans.length),
      x: colX,
      y: stageTopY,
      w: plan.colW,
      h: uniformStageH,
      fill: plan.group.fill,
      strokeColor: plan.group.strokeColor,
    });

    let cursorY = stageTopY + PAD_TOP;
    for (let rIdx = 0; rIdx < plan.rows.length; rIdx++) {
      const row = plan.rows[rIdx]!;
      if (row.length === 0) continue;
      const rowH = plan.rowHeights[rIdx]!;
      const rowW = plan.rowWidths[rIdx]!;
      let rowX = Math.round(colCenterX - rowW / 2);
      const rowCenterY = Math.round(cursorY + rowH / 2);
      for (const n of row) {
        const cx = Math.round(rowX + n.width / 2);
        const cy = rowCenterY;
        placed.set(n.id, {
          x: Math.round(cx - n.width / 2),
          y: Math.round(cy - n.height / 2),
          w: n.width,
          h: n.height,
          cx,
          cy,
          layer: rIdx,
          isSideLoop: false,
        });
        rowX += n.width + SIBLING_GAP;
      }
      cursorY += rowH + ROW_GAP;
    }

    cursorX += plan.colW + STAGE_GAP;
  }

  // Place ungrouped side-loop nodes cleanly in a dedicated bottom return aisle below the stage columns
  let bottomLoopIndex = 0;
  for (const [loopId, meta] of sideLoopMeta.entries()) {
    if (placed.has(loopId)) continue;
    const n = nodeById.get(loopId);
    if (!n) continue;
    const fromRect = placed.get(meta.fromId);
    const retRect = placed.get(meta.returnToId);
    const targetCx =
      fromRect && retRect
        ? Math.round((fromRect.cx + retRect.cx) / 2)
        : fromRect
          ? fromRect.cx
          : Math.round(cursorX / 2);
    const y = Math.round(stageTopY + uniformStageH + 72 + bottomLoopIndex * (n.height + 44));
    const x = Math.round(targetCx - n.width / 2);
    placed.set(n.id, {
      x,
      y,
      w: n.width,
      h: n.height,
      cx: targetCx,
      cy: Math.round(y + n.height / 2),
      layer: 99,
      isSideLoop: true,
    });
    bottomLoopIndex += 1;
  }

  return { placed, groupBoxes, stageIndexByNodeId };
}

/**
 * Horizontal Equal-Width Layered Architecture (`architecture`):
 * Groups stack top-to-bottom as equal-width architectural tiers; modules inside each tier share
 * uniform width & height and align horizontally across the full tier width.
 */
function layoutArchitectureTiers(
  nodes: readonly NormalizedFlowNode[],
  groups: readonly WhiteboardFlowGroupInput[],
  startOriginY: number,
): { placed: Map<string, PlacedRect>; groupBoxes: PlacedGroupBox[] } {
  const placed = new Map<string, PlacedRect>();
  const groupBoxes: PlacedGroupBox[] = [];

  const buckets: Array<{ group: WhiteboardFlowGroupInput; members: NormalizedFlowNode[] }> =
    groups.length > 0
      ? groups.map((g) => ({
          group: g,
          members: nodes.filter((n) => n.group === g.id),
        }))
      : [{ group: { id: "__arch_all__", title: "核心模块" }, members: [...nodes] }];

  const assignedIds = new Set(buckets.flatMap((b) => b.members.map((m) => m.id)));
  const extras = nodes.filter((n) => !assignedIds.has(n.id));
  if (extras.length > 0) {
    buckets.push({ group: { id: "__arch_extra__", title: "支撑模块" }, members: extras });
  }

  const activeBuckets = buckets.filter((b) => b.members.length > 0);
  const PAD_X = 28;
  const PAD_TOP = 54;
  const PAD_BOTTOM = 26;
  const ITEM_GAP = 24;
  const TIER_GAP = 44;

  // Compute global uniform tier width so all architectural layers align flush left & right
  const naturalWidths = activeBuckets.map((b) => {
    const maxItemW = Math.max(168, ...b.members.map((m) => m.width));
    return PAD_X * 2 + b.members.length * maxItemW + Math.max(0, b.members.length - 1) * ITEM_GAP;
  });
  const uniformTierW = Math.ceil(Math.max(540, ...naturalWidths) / 2) * 2;
  const tierX = 160;
  let cursorY = startOriginY;

  for (let tIdx = 0; tIdx < activeBuckets.length; tIdx++) {
    const bucket = activeBuckets[tIdx]!;
    const count = bucket.members.length;
    const itemH = Math.ceil(Math.max(58, ...bucket.members.map((m) => m.height)) / 2) * 2;
    const availableW = uniformTierW - PAD_X * 2 - Math.max(0, count - 1) * ITEM_GAP;
    const itemW = Math.floor(availableW / count / 2) * 2;
    const tierH = Math.ceil((PAD_TOP + itemH + PAD_BOTTOM) / 2) * 2;

    if (groups.length > 0 || activeBuckets.length > 1) {
      groupBoxes.push({
        id: bucket.group.id,
        title: formatGroupDisplayTitle(bucket.group.title, tIdx, activeBuckets.length),
        x: tierX,
        y: cursorY,
        w: uniformTierW,
        h: tierH,
        fill: bucket.group.fill,
        strokeColor: bucket.group.strokeColor,
      });
    }

    const totalItemsW = count * itemW + Math.max(0, count - 1) * ITEM_GAP;
    let itemX = Math.round(tierX + (uniformTierW - totalItemsW) / 2);
    const itemY = cursorY + PAD_TOP;
    for (const n of bucket.members) {
      placed.set(n.id, {
        x: itemX,
        y: itemY,
        w: itemW,
        h: itemH,
        cx: Math.round(itemX + itemW / 2),
        cy: Math.round(itemY + itemH / 2),
        layer: tIdx,
        isSideLoop: false,
      });
      itemX += itemW + ITEM_GAP;
    }

    cursorY += tierH + TIER_GAP;
  }

  return { placed, groupBoxes };
}

/**
 * 2x2 Quadrant / Comparison Matrix (`matrix`):
 * Places 2–4 groups into an equal-width, equal-height 2-column grid with crisp gutters.
 */
function layoutQuadrantMatrix(
  nodes: readonly NormalizedFlowNode[],
  groups: readonly WhiteboardFlowGroupInput[],
  startOriginY: number,
): { placed: Map<string, PlacedRect>; groupBoxes: PlacedGroupBox[] } {
  const placed = new Map<string, PlacedRect>();
  const groupBoxes: PlacedGroupBox[] = [];

  const PAD_X = 26;
  const PAD_TOP = 54;
  const PAD_BOTTOM = 26;
  const ITEM_GAP = 16;
  const GUTTER = 32;

  if (groups.length >= 2) {
    const buckets = groups.map((g) => ({
      group: g,
      members: nodes.filter((n) => n.group === g.id),
    }));
    const maxItemW = Math.max(220, ...nodes.map((n) => n.width));
    const quadW = Math.ceil((maxItemW + PAD_X * 2) / 2) * 2;
    const innerCardW = quadW - PAD_X * 2;
    const quadHeights = buckets.map((b) => {
      const itemsH =
        b.members.reduce((s, n) => s + n.height, 0) + Math.max(0, b.members.length - 1) * ITEM_GAP;
      return Math.ceil((PAD_TOP + Math.max(64, itemsH) + PAD_BOTTOM) / 2) * 2;
    });
    const uniformQuadH = Math.max(180, ...quadHeights);

    const cols = 2;
    const originX = 160;
    for (let idx = 0; idx < buckets.length; idx++) {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const qx = originX + col * (quadW + GUTTER);
      const qy = startOriginY + row * (uniformQuadH + GUTTER);
      const bucket = buckets[idx]!;

      groupBoxes.push({
        id: bucket.group.id,
        title: formatGroupDisplayTitle(bucket.group.title, idx, buckets.length),
        x: qx,
        y: qy,
        w: quadW,
        h: uniformQuadH,
        fill: bucket.group.fill,
        strokeColor: bucket.group.strokeColor,
      });

      let cy = qy + PAD_TOP;
      for (const n of bucket.members) {
        const x = qx + PAD_X;
        placed.set(n.id, {
          x,
          y: cy,
          w: innerCardW,
          h: n.height,
          cx: Math.round(x + innerCardW / 2),
          cy: Math.round(cy + n.height / 2),
          layer: row,
          isSideLoop: false,
        });
        cy += n.height + ITEM_GAP;
      }
    }
    return { placed, groupBoxes };
  }

  // Fallback when no groups: crisp 2-column uniform card grid
  const cols = 2;
  const cardW = Math.ceil(Math.max(240, ...nodes.map((n) => n.width)) / 2) * 2;
  const cardH = Math.ceil(Math.max(72, ...nodes.map((n) => n.height)) / 2) * 2;
  const originX = 160;
  for (let i = 0; i < nodes.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = originX + col * (cardW + GUTTER);
    const y = startOriginY + row * (cardH + GUTTER);
    const n = nodes[i]!;
    placed.set(n.id, {
      x,
      y,
      w: cardW,
      h: cardH,
      cx: Math.round(x + cardW / 2),
      cy: Math.round(y + cardH / 2),
      layer: row,
      isSideLoop: false,
    });
  }
  return { placed, groupBoxes };
}

/**
 * Horizontal Milestone Timeline (`timeline`):
 * Aligns milestones strictly along one horizontal center spine (0px zigzag) with optional equal-height phase frames.
 */
function layoutTimeline(
  nodes: readonly NormalizedFlowNode[],
  groups: readonly WhiteboardFlowGroupInput[],
  startOriginY: number,
): { placed: Map<string, PlacedRect>; groupBoxes: PlacedGroupBox[] } {
  const placed = new Map<string, PlacedRect>();
  const groupBoxes: PlacedGroupBox[] = [];
  if (nodes.length === 0) return { placed, groupBoxes };

  const GAP_X = 64;
  const PAD_X = 24;
  const PAD_TOP = 56;
  const PAD_BOTTOM = 28;
  const maxH = Math.ceil(Math.max(64, ...nodes.map((n) => n.height)) / 2) * 2;
  const spineCenterY = Math.round(startOriginY + PAD_TOP + maxH / 2);

  let cursorX = 160;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const x = cursorX;
    const y = Math.round(spineCenterY - n.height / 2);
    placed.set(n.id, {
      x,
      y,
      w: n.width,
      h: n.height,
      cx: Math.round(x + n.width / 2),
      cy: spineCenterY,
      layer: i,
      isSideLoop: false,
    });
    cursorX += n.width + GAP_X;
  }

  if (groups.length > 0) {
    const boxY = startOriginY;
    const boxH = Math.ceil((PAD_TOP + maxH + PAD_BOTTOM) / 2) * 2;
    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const grp = groups[gIdx]!;
      const rects = nodes
        .filter((n) => n.group === grp.id)
        .map((n) => placed.get(n.id))
        .filter((r): r is PlacedRect => Boolean(r));
      if (rects.length === 0) continue;
      const minX = Math.min(...rects.map((r) => r.x)) - PAD_X;
      const maxX = Math.max(...rects.map((r) => r.x + r.w)) + PAD_X;
      groupBoxes.push({
        id: grp.id,
        title: formatGroupDisplayTitle(grp.title, gIdx, groups.length),
        x: minX,
        y: boxY,
        w: maxX - minX,
        h: boxH,
        fill: grp.fill,
        strokeColor: grp.strokeColor,
      });
    }
  }

  return { placed, groupBoxes };
}

function selectSmartArrowGeometry(
  srcRect: PlacedRect,
  dstRect: PlacedRect,
  edge: NormalizedFlowEdge,
  direction: WhiteboardDirection,
  diagramType: WhiteboardDiagramType = "flowchart",
  stageIndexByNodeId?: ReadonlyMap<string, number>,
): {
  srcConn: [number, number];
  dstConn: [number, number];
  shape: WhiteboardArrowShape;
} {
  const dx = dstRect.cx - srcRect.cx;
  const dy = dstRect.cy - srcRect.cy;

  let srcConn: [number, number];
  let dstConn: [number, number];

  if (diagramType === "stages") {
    const srcStage = stageIndexByNodeId?.get(edge.from);
    const dstStage = stageIndexByNodeId?.get(edge.to);
    if (dstRect.isSideLoop) {
      // Stage node -> Bottom loop node: exit sideways into open margin (never straight down through lower cards!)
      srcConn = [1, 0.5];
      dstConn = [1, 0.5];
    } else if (srcRect.isSideLoop) {
      // Bottom loop node -> Target node in an earlier stage: route up through the inter-stage aisle
      // into the target's side port (never straight up through lower cards in the target stage!)
      srcConn = [0.5, 0];
      dstConn = dx <= 0 ? [1, 0.5] : [0, 0.5];
    } else if (srcStage !== undefined && dstStage !== undefined && srcStage !== dstStage) {
      // Cross-stage connection
      if (dstStage > srcStage) {
        srcConn = [1, 0.5];
        dstConn = [0, 0.5];
      } else {
        // Direct cross-stage back-edge without intermediate loop node: route cleanly via bottom ports
        srcConn = [0.5, 1];
        dstConn = [0.5, 1];
      }
    } else if (edge.isBackEdge || dy < -24) {
      srcConn = [1, 0.5];
      dstConn = [1, 0.5];
    } else if (Math.abs(dy) <= 12 && Math.abs(dx) > 12) {
      srcConn = dx >= 0 ? [1, 0.5] : [0, 0.5];
      dstConn = dx >= 0 ? [0, 0.5] : [1, 0.5];
    } else {
      srcConn = [0.5, 1];
      dstConn = [0.5, 0];
    }
  } else if (diagramType === "architecture") {
    if (Math.abs(dy) <= 16) {
      srcConn = dx >= 0 ? [1, 0.5] : [0, 0.5];
      dstConn = dx >= 0 ? [0, 0.5] : [1, 0.5];
    } else {
      srcConn = dy >= 0 ? [0.5, 1] : [0.5, 0];
      dstConn = dy >= 0 ? [0.5, 0] : [0.5, 1];
    }
  } else if (diagramType === "timeline") {
    srcConn = dx >= 0 ? [1, 0.5] : [0, 0.5];
    dstConn = dx >= 0 ? [0, 0.5] : [1, 0.5];
  } else if (direction === "TD") {
    if (dstRect.isSideLoop) {
      // Main node -> Left side-loop node: leave left side of source, enter bottom of loop node
      srcConn = dx <= 0 ? [0, 0.5] : [1, 0.5];
      dstConn = dy < -10 ? [0.5, 1] : dy > 10 ? [0.5, 0] : dx <= 0 ? [1, 0.5] : [0, 0.5];
    } else if (srcRect.isSideLoop) {
      // Left side-loop node -> Return target node: leave top of loop node, enter left side of target
      srcConn = dy < -10 ? [0.5, 0] : dy > 10 ? [0.5, 1] : dx >= 0 ? [1, 0.5] : [0, 0.5];
      dstConn = dx >= 0 ? [0, 0.5] : [1, 0.5];
    } else if (edge.isBackEdge || dy < -24) {
      // Direct back-edge between two main-spine nodes: route cleanly via left side ports
      srcConn = [0, 0.5];
      dstConn = [0, 0.5];
    } else if (Math.abs(dy) <= 12 && Math.abs(dx) > 12) {
      // Same-row horizontal connection
      srcConn = dx >= 0 ? [1, 0.5] : [0, 0.5];
      dstConn = dx >= 0 ? [0, 0.5] : [1, 0.5];
    } else {
      // Normal downward flow
      srcConn = [0.5, 1];
      dstConn = [0.5, 0];
    }
  } else {
    if (dstRect.isSideLoop) {
      srcConn = dy <= 0 ? [0.5, 0] : [0.5, 1];
      dstConn = dx < -10 ? [1, 0.5] : dx > 10 ? [0, 0.5] : [0.5, 1];
    } else if (srcRect.isSideLoop) {
      srcConn = dx < -10 ? [0, 0.5] : dx > 10 ? [1, 0.5] : [0.5, 1];
      dstConn = dy >= 0 ? [0.5, 0] : [0.5, 1];
    } else if (edge.isBackEdge || dx < -24) {
      srcConn = [0.5, 0];
      dstConn = [0.5, 0];
    } else if (Math.abs(dx) <= 12 && Math.abs(dy) > 12) {
      srcConn = dy >= 0 ? [0.5, 1] : [0.5, 0];
      dstConn = dy >= 0 ? [0.5, 0] : [0.5, 1];
    } else {
      srcConn = [1, 0.5];
      dstConn = [0, 0.5];
    }
  }

  const p1x = srcRect.x + srcRect.w * srcConn[0];
  const p1y = srcRect.y + srcRect.h * srcConn[1];
  const p2x = dstRect.x + dstRect.w * dstConn[0];
  const p2y = dstRect.y + dstRect.h * dstConn[1];

  const isAlignedStraight =
    !edge.isBackEdge &&
    !srcRect.isSideLoop &&
    !dstRect.isSideLoop &&
    (Math.abs(p1x - p2x) <= 2 || Math.abs(p1y - p2y) <= 2);

  const shape: WhiteboardArrowShape = edge.shape ?? (isAlignedStraight ? "straight" : "elbow");

  return { srcConn, dstConn, shape };
}

// ============================================================================
// Mindmap Tree Helpers (Create / Append / Rename / Delete / Summary)
// ============================================================================

function normalizeMindmapBranch(
  raw: string | WhiteboardMindmapInput,
): WhiteboardMindmapInput | null {
  if (typeof raw === "string") {
    const topic = raw.trim();
    return topic ? { topic } : null;
  }
  if (!raw || typeof raw !== "object") return null;
  const topic = typeof raw.topic === "string" ? raw.topic.trim() : "";
  if (!topic) return null;
  const children = Array.isArray(raw.children)
    ? raw.children
        .map((c) => normalizeMindmapBranch(c))
        .filter((c): c is WhiteboardMindmapInput => c !== null)
    : undefined;
  return {
    topic,
    ...(raw.layout ? { layout: raw.layout } : {}),
    ...(children && children.length > 0 ? { children } : {}),
  };
}

function buildPlaitMindNode(
  input: WhiteboardMindmapInput,
  isRoot: boolean,
  origin?: [number, number],
): PlaitMindNodeLike {
  const kids = (input.children ?? [])
    .map((c) => normalizeMindmapBranch(c))
    .filter((c): c is WhiteboardMindmapInput => c !== null)
    .map((c) => buildPlaitMindNode(c, false));
  return {
    id: makePlaitId(isRoot ? "mind" : "mnode"),
    type: isRoot ? "mind" : "mind_child",
    data: { topic: makeSimplePlaitText(input.topic) },
    children: kids,
    ...(isRoot
      ? {
          isRoot: true,
          layout: input.layout ?? "right",
          rightNodeCount: kids.length,
          points: [origin ?? [180, 220]],
        }
      : {}),
  };
}

function findMindNodeWithParent(
  roots: readonly PlaitMindNodeLike[],
  query: string,
): { node: PlaitMindNodeLike; parent: PlaitMindNodeLike | null; index: number } | null {
  const target = query.trim().toLowerCase();
  if (!target) return null;

  let partialHit: {
    node: PlaitMindNodeLike;
    parent: PlaitMindNodeLike | null;
    index: number;
  } | null = null;

  const walk = (
    node: PlaitMindNodeLike,
    parent: PlaitMindNodeLike | null,
    index: number,
  ): { node: PlaitMindNodeLike; parent: PlaitMindNodeLike | null; index: number } | null => {
    const text = extractPlaitText(node.data?.topic).trim().toLowerCase();
    if (text === target) return { node, parent, index };
    if (!partialHit && text && (text.includes(target) || target.includes(text))) {
      partialHit = { node, parent, index };
    }
    if (Array.isArray(node.children)) {
      for (let i = 0; i < node.children.length; i++) {
        const hit = walk(node.children[i]!, node, i);
        if (hit) return hit;
      }
    }
    return null;
  };

  for (let r = 0; r < roots.length; r++) {
    const root = roots[r];
    if (root && typeof root === "object" && (root.type === "mind" || root.type === "mindmap")) {
      const hit = walk(root, null, r);
      if (hit) return hit;
    }
  }
  return partialHit;
}

// ============================================================================
// Common Document Helpers
// ============================================================================

function parseWhiteboardDoc(rawJson: string): Record<string, unknown> {
  if (!rawJson.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ...(parsed as Record<string, unknown>) };
    }
  } catch {
    // fallback to fresh document
  }
  return {};
}

function cloneChildren(
  doc: Record<string, unknown>,
  replaceBoard?: boolean,
): Array<Record<string, unknown>> {
  if (replaceBoard || !Array.isArray(doc.children)) return [];
  return doc.children
    .filter((el): el is Record<string, unknown> => Boolean(el && typeof el === "object"))
    .map((el) => JSON.parse(JSON.stringify(el)) as Record<string, unknown>);
}

export function computeNextContentOriginY(children: readonly Record<string, unknown>[]): number {
  let maxY = 120;
  let found = false;
  for (const el of children) {
    const pts = el.points;
    if (Array.isArray(pts)) {
      for (const pt of pts) {
        if (Array.isArray(pt) && typeof pt[1] === "number" && Number.isFinite(pt[1])) {
          found = true;
          if (pt[1] > maxY) maxY = pt[1];
        }
      }
    }
  }
  return found ? Math.round(maxY + 120) : 140;
}

export function computePlaitStats(children: readonly Record<string, unknown>[]): {
  notes: number;
  mindmaps: number;
  shapes: number;
  connectors: number;
  frames: number;
  links: number;
  attachments: number;
  drawings: number;
} {
  const stats = {
    notes: 0,
    mindmaps: 0,
    shapes: 0,
    connectors: 0,
    frames: 0,
    links: 0,
    attachments: 0,
    drawings: 0,
  };
  const countMind = (node: PlaitMindNodeLike): number => {
    let total = 1;
    if (Array.isArray(node.children)) {
      for (const child of node.children) total += countMind(child);
    }
    return total;
  };
  for (const el of children) {
    if (el.type === "mind" || el.type === "mindmap") {
      stats.mindmaps += 1;
      stats.shapes += countMind(el as unknown as PlaitMindNodeLike);
    } else if (el.type === "geometry") {
      if (el.shape === "text" || el.fill === "#fffbeb" || el.fill === "#fef9eb") {
        stats.notes += 1;
      } else if (el.strokeStyle === "dashed" && el.fill === "#f8fafc") {
        stats.frames += 1;
      } else {
        stats.shapes += 1;
      }
    } else if (el.type === "arrow-line") {
      stats.connectors += 1;
    } else if (el.type === "vector-line") {
      stats.drawings += 1;
    } else if (el.type === "image") {
      stats.attachments += 1;
    }
  }
  return stats;
}

function finalizeWhiteboardDoc(
  doc: Record<string, unknown>,
  children: Array<Record<string, unknown>>,
  opts: {
    title?: string | undefined;
    markdown?: string | undefined;
    nodeCount?: number;
    edgeCount?: number;
    addedIds?: string[];
    updatedIds?: string[];
    deletedIds?: string[];
    resetViewport?: boolean;
  },
): WhiteboardMutationResult {
  doc.format = "loom-whiteboard-v3";
  if (opts.title?.trim()) {
    doc.title = opts.title.trim();
  } else if (typeof doc.title !== "string" || !doc.title.trim()) {
    doc.title = "思考白板";
  }
  doc.children = children;
  // Clear stale cached PNG/SVG snapshot so canvas & chat re-render fresh preview.
  delete doc.previewPngPath;
  delete doc.previewVersion;
  delete doc.previewSvg;
  if (opts.resetViewport) {
    // Full board redraw invalidates the previous viewport scroll/zoom; let the detail view fit cleanly.
    delete doc.viewport;
  } else if (!doc.viewport || typeof doc.viewport !== "object") {
    doc.viewport = { zoom: 1 };
  }
  if (opts.markdown !== undefined) {
    doc.aiContextMarkdown = opts.markdown;
  }
  const stats = computePlaitStats(children);
  doc.stats = stats;
  doc.updatedAt = new Date().toISOString();

  return {
    json: `${JSON.stringify(doc, null, 2)}\n`,
    notesCount: Array.isArray(doc.aiAddedNotes) ? doc.aiAddedNotes.length : stats.notes,
    nodeCount: opts.nodeCount ?? stats.shapes,
    edgeCount: opts.edgeCount ?? stats.connectors,
    elementCount: children.length,
    addedIds: opts.addedIds ?? [],
    updatedIds: opts.updatedIds ?? [],
    deletedIds: opts.deletedIds ?? [],
  };
}

// ============================================================================
// Public Whiteboard Operations (used by `loom_whiteboard` & `update_reasoning`)
// ============================================================================

export function inspectWhiteboard(rawJson: string): WhiteboardInspectResult {
  const doc = parseWhiteboardDoc(rawJson);
  const children = cloneChildren(doc, false);
  const items: WhiteboardInspectItem[] = [];

  for (const el of children) {
    const id = typeof el.id === "string" ? el.id : "";
    const type = typeof el.type === "string" ? el.type : "unknown";
    const shape = typeof el.shape === "string" ? el.shape : undefined;
    const pts = Array.isArray(el.points) ? (el.points as Array<[number, number]>) : [];
    const p0 = pts[0];
    const p1 = pts[1];
    const x = p0 && typeof p0[0] === "number" ? Math.round(p0[0]) : undefined;
    const y = p0 && typeof p0[1] === "number" ? Math.round(p0[1]) : undefined;
    const width =
      p0 && p1 && typeof p1[0] === "number" && typeof p0[0] === "number"
        ? Math.round(Math.abs(p1[0] - p0[0]))
        : undefined;
    const height =
      p0 && p1 && typeof p1[1] === "number" && typeof p0[1] === "number"
        ? Math.round(Math.abs(p1[1] - p0[1]))
        : undefined;

    if (type === "mind" || type === "mindmap") {
      const m = el as unknown as PlaitMindNodeLike;
      const collectTopics = (node: PlaitMindNodeLike): string[] => {
        const list: string[] = [];
        for (const kid of node.children ?? []) {
          const t = extractPlaitText(kid.data?.topic).trim();
          if (t) list.push(t);
          list.push(...collectTopics(kid));
        }
        return list;
      };
      items.push({
        id,
        type,
        text: extractPlaitText(m.data?.topic).trim(),
        x,
        y,
        childrenTopics: collectTopics(m),
      });
    } else if (type === "arrow-line") {
      const texts = Array.isArray(el.texts) ? el.texts : [];
      const label = texts
        .map((t) => extractPlaitText((t as { text?: unknown })?.text))
        .filter(Boolean)
        .join(" ")
        .trim();
      const src = el.source as { boundId?: unknown } | undefined;
      const dst = el.target as { boundId?: unknown } | undefined;
      items.push({
        id,
        type,
        shape,
        text: label,
        sourceId: typeof src?.boundId === "string" ? src.boundId : undefined,
        targetId: typeof dst?.boundId === "string" ? dst.boundId : undefined,
      });
    } else if (type === "image") {
      items.push({
        id,
        type,
        text: typeof el.url === "string" ? el.url.slice(0, 120) : "[image]",
        x,
        y,
        width,
        height,
      });
    } else {
      items.push({
        id,
        type,
        shape,
        text: extractPlaitText(el.text).trim(),
        x,
        y,
        width,
        height,
      });
    }
  }

  return {
    format: typeof doc.format === "string" ? doc.format : "loom-whiteboard-v3",
    title: typeof doc.title === "string" ? doc.title : "思考白板",
    elementCount: children.length,
    stats: computePlaitStats(children),
    elements: items,
    aiContextMarkdown: typeof doc.aiContextMarkdown === "string" ? doc.aiContextMarkdown : "",
  };
}

export function drawWhiteboardFlowchart(
  rawJson: string,
  input: WhiteboardDrawFlowchartInput,
): WhiteboardMutationResult {
  const doc = parseWhiteboardDoc(rawJson);
  const children = cloneChildren(doc, input.replaceBoard);
  const addedIds: string[] = [];

  const theme: WhiteboardThemeName = input.theme ?? "mist";
  const palette = getWhiteboardThemePalette(theme);

  let direction: WhiteboardDirection = input.direction === "LR" ? "LR" : "TD";
  let rawNodes = input.nodes ?? [];
  let rawEdges = input.edges ?? [];
  let rawGroups = input.groups ?? [];

  if (input.mermaid?.trim()) {
    const parsed = parseMermaidFlowchart(input.mermaid);
    if (!input.direction) direction = parsed.direction;
    if (rawNodes.length === 0) rawNodes = parsed.nodes;
    if (rawEdges.length === 0) rawEdges = parsed.edges;
    if (rawGroups.length === 0) rawGroups = parsed.groups;
  }

  // Automatically pick widescreen horizontal stage columns whenever 2+ groups are present
  // (prevents tall 1:3 vertical noodle diagrams on desktop screens unless caller explicitly asks otherwise)
  const resolvedDiagramType: WhiteboardDiagramType =
    input.diagramType ?? (rawGroups.length >= 2 ? "stages" : "flowchart");

  const normalizedNodes: NormalizedFlowNode[] = rawNodes.map((n, idx) => {
    const id = n.id?.trim() || `node-${idx + 1}`;
    const label = n.label?.trim() || `节点 ${idx + 1}`;
    const kind = n.kind?.trim() || "process";
    const style = resolveSemanticShapeStyle(kind, {
      fill: n.fill,
      strokeColor: n.strokeColor,
      strokeStyle: n.strokeStyle,
      theme,
    });
    const formatted = measureAndFormatShapeBox(label, n.note, style, "center");
    return {
      id,
      label,
      kind,
      note: n.note?.trim() || undefined,
      group: n.group?.trim() || undefined,
      style,
      formatted,
      width: formatted.width,
      height: formatted.height,
      rawX: typeof n.x === "number" && Number.isFinite(n.x) ? n.x : undefined,
      rawY: typeof n.y === "number" && Number.isFinite(n.y) ? n.y : undefined,
    };
  });

  const normalizedEdges: NormalizedFlowEdge[] = rawEdges
    .map((e) => ({
      from: e.from.trim(),
      to: e.to.trim(),
      label: e.label?.trim() || undefined,
      shape: e.shape,
      strokeStyle: e.strokeStyle,
      strokeColor: e.strokeColor,
      bidirectional: e.bidirectional,
      isBackEdge: false,
    }))
    .filter((e) => e.from.length > 0 && e.to.length > 0);

  const originY = computeNextContentOriginY(children);
  const useAutoLayout = input.autoLayout !== false;

  let placed: Map<string, PlacedRect>;
  let groupBoxes: PlacedGroupBox[] = [];
  let stageIndexByNodeId: Map<string, number> | undefined;

  if (resolvedDiagramType === "stages" && rawGroups.length > 0 && useAutoLayout) {
    const stageRes = layoutStageColumns(normalizedNodes, normalizedEdges, rawGroups, originY);
    placed = stageRes.placed;
    groupBoxes = stageRes.groupBoxes;
    stageIndexByNodeId = stageRes.stageIndexByNodeId;
  } else if (resolvedDiagramType === "architecture" && useAutoLayout) {
    const archRes = layoutArchitectureTiers(normalizedNodes, rawGroups, originY);
    placed = archRes.placed;
    groupBoxes = archRes.groupBoxes;
  } else if (resolvedDiagramType === "matrix" && useAutoLayout) {
    const matRes = layoutQuadrantMatrix(normalizedNodes, rawGroups, originY);
    placed = matRes.placed;
    groupBoxes = matRes.groupBoxes;
  } else if (resolvedDiagramType === "timeline" && useAutoLayout) {
    const timeRes = layoutTimeline(normalizedNodes, rawGroups, originY);
    placed = timeRes.placed;
    groupBoxes = timeRes.groupBoxes;
  } else {
    placed = layoutFlowchart(normalizedNodes, normalizedEdges, direction, originY, useAutoLayout);
    // Grid-lock group frames in flowchart mode so stacked groups share aligned edges (never crooked!)
    if (rawGroups.length > 0) {
      const padX = 28;
      const padTop = 52;
      const padBottom = 26;
      const rawBoxes: PlacedGroupBox[] = [];
      for (let gIdx = 0; gIdx < rawGroups.length; gIdx++) {
        const grp = rawGroups[gIdx]!;
        const memberRects = normalizedNodes
          .filter((n) => n.group === grp.id)
          .map((n) => placed.get(n.id))
          .filter((r): r is PlacedRect => Boolean(r));
        if (memberRects.length === 0) continue;
        const minX = Math.min(...memberRects.map((r) => r.x)) - padX;
        const minY = Math.min(...memberRects.map((r) => r.y)) - padTop;
        const maxX = Math.max(...memberRects.map((r) => r.x + r.w)) + padX;
        const maxY = Math.max(...memberRects.map((r) => r.y + r.h)) + padBottom;
        rawBoxes.push({
          id: grp.id,
          title: formatGroupDisplayTitle(grp.title, gIdx, rawGroups.length),
          x: minX,
          y: minY,
          w: maxX - minX,
          h: maxY - minY,
          fill: grp.fill,
          strokeColor: grp.strokeColor,
        });
      }
      if (rawBoxes.length >= 2) {
        if (direction === "TD") {
          const uniformMinX = Math.min(...rawBoxes.map((b) => b.x));
          const uniformMaxX = Math.max(...rawBoxes.map((b) => b.x + b.w));
          for (const b of rawBoxes) {
            b.x = uniformMinX;
            b.w = uniformMaxX - uniformMinX;
          }
        } else {
          const uniformMinY = Math.min(...rawBoxes.map((b) => b.y));
          const uniformMaxY = Math.max(...rawBoxes.map((b) => b.y + b.h));
          for (const b of rawBoxes) {
            b.y = uniformMinY;
            b.h = uniformMaxY - uniformMinY;
          }
        }
      }
      groupBoxes = rawBoxes;
    }
  }

  // Render aligned backdrop group / stage / tier / quadrant frames BEHIND nodes
  for (const box of groupBoxes) {
    const frameId = makePlaitId("grp");
    addedIds.push(frameId);
    children.push({
      id: frameId,
      type: "geometry",
      shape: "roundRectangle",
      points: [
        [box.x, box.y],
        [box.x + box.w, box.y + box.h],
      ],
      fill: box.fill ?? palette.groupFill,
      strokeColor: box.strokeColor ?? palette.groupStroke,
      strokeWidth: 1.5,
      ...(resolvedDiagramType === "flowchart" ? { strokeStyle: "dashed" } : {}),
      text: makeSimplePlaitText("", { align: "left" }),
      textHeight: 20,
      opacity: 1,
    });

    const titleId = makePlaitId("gtxt");
    addedIds.push(titleId);
    const titleW = Math.max(88, estimateLineWidthPx(box.title, true) + 20);
    children.push({
      id: titleId,
      type: "geometry",
      shape: "text",
      autoSize: true,
      points: [
        [box.x + 18, box.y + 15],
        [box.x + 18 + titleW, box.y + 37],
      ],
      text: makeSimplePlaitText(box.title, {
        align: "left",
        bold: true,
        color: palette.groupTitleColor,
      }),
      textHeight: 21,
      opacity: 1,
    });
  }

  // Materialize native Plait geometry nodes
  const plaitIdByNodeId = new Map<string, string>();
  for (const node of normalizedNodes) {
    const rect = placed.get(node.id);
    if (!rect) continue;
    const pid = makePlaitId("geo");
    plaitIdByNodeId.set(node.id, pid);
    addedIds.push(pid);
    children.push({
      id: pid,
      type: "geometry",
      shape: node.style.shape,
      points: [
        [rect.x, rect.y],
        [rect.x + rect.w, rect.y + rect.h],
      ],
      fill: node.style.fill,
      strokeColor: node.style.strokeColor,
      strokeWidth: 1.5,
      ...(node.style.strokeStyle && node.style.strokeStyle !== "solid"
        ? { strokeStyle: node.style.strokeStyle }
        : {}),
      text: node.formatted.text,
      textHeight: node.formatted.textHeight,
      opacity: 1,
    });
  }

  // Materialize bound smart arrows (zero zigzags on aligned spines, clean inter-stage/loop routing)
  for (const edge of normalizedEdges) {
    const srcId = plaitIdByNodeId.get(edge.from);
    const dstId = plaitIdByNodeId.get(edge.to);
    const srcRect = placed.get(edge.from);
    const dstRect = placed.get(edge.to);
    if (!srcId || !dstId || !srcRect || !dstRect) continue;

    const { srcConn, dstConn, shape } = selectSmartArrowGeometry(
      srcRect,
      dstRect,
      edge,
      direction,
      resolvedDiagramType,
      stageIndexByNodeId,
    );
    const p1: [number, number] = [
      Math.round(srcRect.x + srcRect.w * srcConn[0]),
      Math.round(srcRect.y + srcRect.h * srcConn[1]),
    ];
    const p2: [number, number] = [
      Math.round(dstRect.x + dstRect.w * dstConn[0]),
      Math.round(dstRect.y + dstRect.h * dstConn[1]),
    ];

    const aid = makePlaitId("arr");
    addedIds.push(aid);
    children.push({
      id: aid,
      type: "arrow-line",
      shape,
      points: [p1, p2],
      source: {
        boundId: srcId,
        connection: srcConn,
        marker: edge.bidirectional ? "arrow" : "none",
      },
      target: {
        boundId: dstId,
        connection: dstConn,
        marker: "arrow",
      },
      texts: edge.label
        ? [
            {
              text: makeSimplePlaitText(edge.label, { align: "center", color: "#475569" }),
              position: 0.5,
            },
          ]
        : [],
      strokeColor: edge.strokeColor ?? palette.arrowStroke,
      strokeWidth: 1.5,
      ...(edge.strokeStyle && edge.strokeStyle !== "solid"
        ? { strokeStyle: edge.strokeStyle }
        : edge.isBackEdge
          ? { strokeStyle: "dashed" }
          : {}),
      opacity: 1,
    });
  }

  // Sync structured summary for AI context recall
  doc.aiGraph = {
    direction,
    nodes: normalizedNodes.map((n) => {
      const r = placed.get(n.id);
      return {
        id: n.id,
        label: n.label,
        kind: n.kind,
        x: r?.cx ?? 0,
        y: r?.cy ?? 0,
        ...(n.note ? { note: n.note } : {}),
      };
    }),
    edges: normalizedEdges.map((e) => ({
      from: e.from,
      to: e.to,
      ...(e.label ? { label: e.label } : {}),
    })),
  };

  let markdown = input.markdown;
  if (markdown === undefined) {
    const heading = input.title?.trim() || "流程图白板";
    const lines: string[] = [`# ${heading}`];
    if (normalizedNodes.length > 0) {
      lines.push("", "## 核心节点");
      for (const node of normalizedNodes) {
        lines.push(
          `- **${node.label}** (\`${node.id}\` · ${node.kind})${node.note ? `：${node.note}` : ""}`,
        );
      }
    }
    if (normalizedEdges.length > 0) {
      lines.push("", "## 逻辑关系");
      const byId = new Map(normalizedNodes.map((n) => [n.id, n.label]));
      for (const edge of normalizedEdges) {
        const fromLabel = byId.get(edge.from) ?? edge.from;
        const toLabel = byId.get(edge.to) ?? edge.to;
        lines.push(`- ${fromLabel} → ${toLabel}${edge.label ? `（${edge.label}）` : ""}`);
      }
    }
    markdown = lines.join("\n");
  }

  return {
    ...finalizeWhiteboardDoc(doc, children, {
      title: input.title,
      markdown,
      nodeCount: normalizedNodes.length,
      edgeCount: normalizedEdges.length,
      addedIds,
      resetViewport: Boolean(input.replaceBoard),
    }),
    layoutUsed: resolvedDiagramType,
  };
}

export function drawWhiteboardMindmap(
  rawJson: string,
  input: WhiteboardDrawMindmapInput,
): WhiteboardMutationResult {
  const doc = parseWhiteboardDoc(rawJson);
  const children = cloneChildren(doc, input.replaceBoard);
  const addedIds: string[] = [];
  const updatedIds: string[] = [];
  const deletedIds: string[] = [];

  const roots = children as unknown as PlaitMindNodeLike[];

  // 1. Update an existing topic label
  if (input.updateTopic?.target?.trim() && input.updateTopic.newTopic?.trim()) {
    const hit = findMindNodeWithParent(roots, input.updateTopic.target);
    if (hit) {
      hit.node.data = {
        ...hit.node.data,
        topic: makeSimplePlaitText(input.updateTopic.newTopic.trim()),
      };
      updatedIds.push(hit.node.id);
    }
  }

  // 2. Delete a specific topic branch
  if (input.deleteTopic?.trim()) {
    const hit = findMindNodeWithParent(roots, input.deleteTopic);
    if (hit) {
      deletedIds.push(hit.node.id);
      if (hit.parent && Array.isArray(hit.parent.children)) {
        hit.parent.children.splice(hit.index, 1);
        if (hit.parent.isRoot) {
          hit.parent.rightNodeCount = hit.parent.children.filter(
            (c) => typeof c.start !== "number",
          ).length;
        }
      } else {
        children.splice(hit.index, 1);
      }
    }
  }

  // 3. Append branches or create a new mindmap tree
  const normalizedBranches = Array.isArray(input.branches)
    ? input.branches
        .map((b) => normalizeMindmapBranch(b))
        .filter((b): b is WhiteboardMindmapInput => b !== null)
    : [];
  const normalizedMindmap = input.mindmap ? normalizeMindmapBranch(input.mindmap) : null;
  const appendTopic = input.appendToTopic?.trim() ?? "";

  if (appendTopic) {
    const fallbackMindBranches = (normalizedMindmap?.children ?? [])
      .map((c) => normalizeMindmapBranch(c))
      .filter((c): c is WhiteboardMindmapInput => c !== null);
    const branchesToAppend: WhiteboardMindmapInput[] =
      normalizedBranches.length > 0
        ? normalizedBranches
        : fallbackMindBranches.length > 0
          ? fallbackMindBranches
          : normalizedMindmap
            ? [normalizedMindmap]
            : [];
    if (branchesToAppend.length > 0) {
      const hit = findMindNodeWithParent(roots, appendTopic);
      if (hit) {
        if (!Array.isArray(hit.node.children)) hit.node.children = [];
        for (const br of branchesToAppend) {
          const built = buildPlaitMindNode(br, false);
          hit.node.children.push(built);
          addedIds.push(built.id);
        }
        if (hit.node.isRoot) {
          hit.node.rightNodeCount = hit.node.children.filter(
            (c) => typeof c.start !== "number",
          ).length;
        }
      } else {
        const originY = computeNextContentOriginY(children);
        const built = buildPlaitMindNode(
          { topic: appendTopic, layout: input.layout, children: branchesToAppend },
          true,
          [180, originY],
        );
        children.push(built as unknown as Record<string, unknown>);
        addedIds.push(built.id);
      }
    }
  } else if (normalizedMindmap) {
    const originY = computeNextContentOriginY(children);
    const built = buildPlaitMindNode(
      { ...normalizedMindmap, layout: normalizedMindmap.layout ?? input.layout },
      true,
      [180, originY],
    );
    children.push(built as unknown as Record<string, unknown>);
    addedIds.push(built.id);
  } else if (normalizedBranches.length > 0) {
    const originY = computeNextContentOriginY(children);
    const built = buildPlaitMindNode(
      {
        topic: input.title?.trim() || "中心主题",
        layout: input.layout,
        children: normalizedBranches,
      },
      true,
      [180, originY],
    );
    children.push(built as unknown as Record<string, unknown>);
    addedIds.push(built.id);
  } else if (input.layout) {
    // Update layout of first mindmap root if only layout was requested
    const firstRoot = roots.find((r) => r && (r.type === "mind" || r.type === "mindmap"));
    if (firstRoot) {
      firstRoot.layout = input.layout;
      updatedIds.push(firstRoot.id);
    }
  }

  // 4. Add a native Plait Summary (Abstract) bracket spanning target sibling nodes
  if (input.addSummary?.summaryText?.trim() && input.addSummary.childTopics.length > 0) {
    let parentNode: PlaitMindNodeLike | null = null;
    if (input.addSummary.parentTopic?.trim()) {
      parentNode = findMindNodeWithParent(roots, input.addSummary.parentTopic)?.node ?? null;
    } else {
      parentNode = findMindNodeWithParent(roots, input.addSummary.childTopics[0]!)?.parent ?? null;
    }
    if (parentNode && Array.isArray(parentNode.children)) {
      const matchedIndices: number[] = [];
      for (const query of input.addSummary.childTopics) {
        const lower = query.trim().toLowerCase();
        const idx = parentNode.children.findIndex(
          (c) =>
            typeof c.start !== "number" &&
            extractPlaitText(c.data?.topic).trim().toLowerCase().includes(lower),
        );
        if (idx >= 0) matchedIndices.push(idx);
      }
      if (matchedIndices.length > 0) {
        const start = Math.min(...matchedIndices);
        const end = Math.max(...matchedIndices);
        const summaryNode: PlaitMindNodeLike = {
          id: makePlaitId("abs"),
          type: "mind_child",
          data: { topic: makeSimplePlaitText(input.addSummary.summaryText.trim()) },
          children: [],
          start,
          end,
          strokeWidth: 2,
          branchWidth: 2,
        };
        parentNode.children.push(summaryNode);
        addedIds.push(summaryNode.id);
      }
    }
  }

  let markdown = input.markdown;
  if (markdown === undefined && !doc.aiContextMarkdown) {
    const heading = input.title?.trim() || normalizedMindmap?.topic || appendTopic || "思维导图";
    markdown = `# ${heading}`;
  }

  return finalizeWhiteboardDoc(doc, children, {
    title: input.title,
    markdown,
    addedIds,
    updatedIds,
    deletedIds,
    resetViewport: Boolean(input.replaceBoard),
  });
}

export function addWhiteboardElements(
  rawJson: string,
  elements: readonly WhiteboardExtraElementInput[],
  options?: { title?: string | undefined; replaceBoard?: boolean | undefined },
): WhiteboardMutationResult {
  const doc = parseWhiteboardDoc(rawJson);
  const children = cloneChildren(doc, options?.replaceBoard);
  const addedIds: string[] = [];

  let cursorY = computeNextContentOriginY(children);
  const rectById = new Map<string, { x: number; y: number; w: number; h: number }>();

  // Index existing geometry/image boxes so new arrows can bind to existing elements by ID
  for (const el of children) {
    const id = typeof el.id === "string" ? el.id : "";
    const pts = Array.isArray(el.points) ? (el.points as Array<[number, number]>) : [];
    if (id && pts[0] && pts[1]) {
      const x = Math.min(pts[0][0], pts[1][0]);
      const y = Math.min(pts[0][1], pts[1][1]);
      const w = Math.abs(pts[1][0] - pts[0][0]);
      const h = Math.abs(pts[1][1] - pts[0][1]);
      rectById.set(id, { x, y, w, h });
    }
  }

  for (const item of elements) {
    if (item.kind === "text") {
      const textBody = (item.text ?? item.title ?? "").trim();
      if (!textBody) continue;
      const lines = wrapBalancedLines(textBody, item.width ?? 360, Boolean(item.bold));
      const maxW = Math.max(...lines.map((l) => estimateLineWidthPx(l, Boolean(item.bold))), 60);
      const w = item.width ?? maxW + 16;
      const h = item.height ?? lines.length * PLAIT_LINE_HEIGHT + 8;
      const x = item.x ?? 180;
      const y = item.y ?? cursorY;
      const id = item.id?.trim() || makePlaitId("txt");
      addedIds.push(id);
      rectById.set(id, { x, y, w, h });
      children.push({
        id,
        type: "geometry",
        shape: "text",
        autoSize: true,
        points: [
          [x, y],
          [x + w, y + h],
        ],
        text: makeSimplePlaitText(lines.join("\n"), {
          align: item.align ?? "left",
          bold: item.bold,
          color: item.textColor ?? "#18181b",
        }),
        textHeight: lines.length * PLAIT_LINE_HEIGHT,
        opacity: 1,
      });
      if (item.y === undefined) cursorY = y + h + 28;
      continue;
    }

    if (item.kind === "image") {
      const url = item.imageUrl?.trim();
      if (!url) continue;
      const w = item.width ?? 360;
      const h = item.height ?? 240;
      const x = item.x ?? 180;
      const y = item.y ?? cursorY;
      const id = item.id?.trim() || makePlaitId("img");
      addedIds.push(id);
      rectById.set(id, { x, y, w, h });
      children.push({
        id,
        type: "image",
        points: [
          [x, y],
          [x + w, y + h],
        ],
        url,
      });
      if (item.y === undefined) cursorY = y + h + 40;
      continue;
    }

    if (item.kind === "arrow") {
      const fromId = item.fromId?.trim();
      const toId = item.toId?.trim();
      if (!fromId || !toId) continue;
      const src = rectById.get(fromId);
      const dst = rectById.get(toId);
      if (!src || !dst) continue;
      const dx = dst.x + dst.w / 2 - (src.x + src.w / 2);
      const dy = dst.y + dst.h / 2 - (src.y + src.h / 2);
      const horizontal = Math.abs(dx) >= Math.abs(dy);
      const srcConn: [number, number] = horizontal
        ? dx >= 0
          ? [1, 0.5]
          : [0, 0.5]
        : dy >= 0
          ? [0.5, 1]
          : [0.5, 0];
      const dstConn: [number, number] = horizontal
        ? dx >= 0
          ? [0, 0.5]
          : [1, 0.5]
        : dy >= 0
          ? [0.5, 0]
          : [0.5, 1];
      const p1: [number, number] = [src.x + src.w * srcConn[0], src.y + src.h * srcConn[1]];
      const p2: [number, number] = [dst.x + dst.w * dstConn[0], dst.y + dst.h * dstConn[1]];
      const id = item.id?.trim() || makePlaitId("arr");
      addedIds.push(id);
      children.push({
        id,
        type: "arrow-line",
        shape: item.arrowShape ?? "elbow",
        points: [p1, p2],
        source: { boundId: fromId, connection: srcConn, marker: "none" },
        target: { boundId: toId, connection: dstConn, marker: "arrow" },
        texts: item.label
          ? [
              {
                text: makeSimplePlaitText(item.label, { align: "center", color: "#475569" }),
                position: 0.5,
              },
            ]
          : [],
        strokeColor: item.strokeColor ?? "#8a94a6",
        strokeWidth: 1.5,
        ...(item.strokeStyle && item.strokeStyle !== "solid"
          ? { strokeStyle: item.strokeStyle }
          : {}),
        opacity: 1,
      });
      continue;
    }

    // "note" or "shape"
    const style = resolveSemanticShapeStyle(
      item.kind === "note" ? "note" : (item.shape ?? "process"),
      {
        fill: item.fill,
        strokeColor: item.strokeColor,
        strokeStyle: item.strokeStyle,
      },
    );
    const label = (item.title ?? item.text ?? "").trim() || "节点";
    const formatted = measureAndFormatShapeBox(label, item.note, style, item.align ?? "center");
    const w = item.width ?? formatted.width;
    const h = item.height ?? formatted.height;
    const x = item.x ?? 180;
    const y = item.y ?? cursorY;
    const id = item.id?.trim() || makePlaitId(item.kind === "note" ? "note" : "geo");
    addedIds.push(id);
    rectById.set(id, { x, y, w, h });
    children.push({
      id,
      type: "geometry",
      shape: style.shape,
      points: [
        [x, y],
        [x + w, y + h],
      ],
      fill: style.fill,
      strokeColor: style.strokeColor,
      strokeWidth: 1.5,
      ...(style.strokeStyle && style.strokeStyle !== "solid"
        ? { strokeStyle: style.strokeStyle }
        : {}),
      text: formatted.text,
      textHeight: formatted.textHeight,
      opacity: 1,
    });
    if (item.y === undefined) cursorY = y + h + 36;
  }

  return finalizeWhiteboardDoc(doc, children, {
    title: options?.title,
    addedIds,
    resetViewport: Boolean(options?.replaceBoard),
  });
}

export function updateWhiteboardElement(
  rawJson: string,
  elementId: string,
  patch: WhiteboardElementPatch,
): WhiteboardMutationResult {
  const doc = parseWhiteboardDoc(rawJson);
  const children = cloneChildren(doc, false);
  const updatedIds: string[] = [];

  const target = children.find((el) => el.id === elementId);
  if (target) {
    updatedIds.push(elementId);
    if (patch.fill) target.fill = patch.fill;
    if (patch.strokeColor) target.strokeColor = patch.strokeColor;
    if (patch.strokeStyle) target.strokeStyle = patch.strokeStyle;

    if (target.type === "geometry") {
      const pts = Array.isArray(target.points) ? (target.points as Array<[number, number]>) : [];
      let x = pts[0]?.[0] ?? 180;
      let y = pts[0]?.[1] ?? 180;
      let w = pts[0] && pts[1] ? Math.abs(pts[1][0] - pts[0][0]) : 180;
      let h = pts[0] && pts[1] ? Math.abs(pts[1][1] - pts[0][1]) : 60;

      if (patch.title !== undefined || patch.text !== undefined || patch.note !== undefined) {
        const label = (patch.title ?? patch.text ?? extractPlaitText(target.text)).trim();
        const style = resolveSemanticShapeStyle(
          typeof target.shape === "string" ? target.shape : "process",
          {
            fill: typeof target.fill === "string" ? target.fill : undefined,
            strokeColor: typeof target.strokeColor === "string" ? target.strokeColor : undefined,
          },
        );
        const formatted = measureAndFormatShapeBox(label, patch.note, style, "center");
        target.text = formatted.text;
        target.textHeight = formatted.textHeight;
        // Re-center width/height expansion around original center so bound arrows stay aligned!
        const oldCx = x + w / 2;
        const oldCy = y + h / 2;
        w = patch.width ?? Math.max(w, formatted.width);
        h = patch.height ?? Math.max(h, formatted.height);
        x = Math.round(oldCx - w / 2);
        y = Math.round(oldCy - h / 2);
      }

      if (typeof patch.x === "number") x = patch.x;
      if (typeof patch.y === "number") y = patch.y;
      if (typeof patch.width === "number") w = patch.width;
      if (typeof patch.height === "number") h = patch.height;

      target.points = [
        [x, y],
        [x + w, y + h],
      ];
    } else if (target.type === "arrow-line" && patch.text !== undefined) {
      target.texts = patch.text.trim()
        ? [
            {
              text: makeSimplePlaitText(patch.text.trim(), { align: "center", color: "#475569" }),
              position: 0.5,
            },
          ]
        : [];
    }
  }

  return finalizeWhiteboardDoc(doc, children, { updatedIds });
}

export function deleteWhiteboardElements(
  rawJson: string,
  elementIds: readonly string[],
): WhiteboardMutationResult {
  const doc = parseWhiteboardDoc(rawJson);
  const children = cloneChildren(doc, false);
  const idSet = new Set(elementIds.map((id) => id.trim()).filter(Boolean));
  const deletedIds: string[] = [];

  const remaining = children.filter((el) => {
    const id = typeof el.id === "string" ? el.id : "";
    if (idSet.has(id)) {
      deletedIds.push(id);
      return false;
    }
    // Also clean up dangling arrows whose source or target was deleted
    if (el.type === "arrow-line") {
      const src = (el.source as { boundId?: unknown } | undefined)?.boundId;
      const dst = (el.target as { boundId?: unknown } | undefined)?.boundId;
      if (
        (typeof src === "string" && idSet.has(src)) ||
        (typeof dst === "string" && idSet.has(dst))
      ) {
        if (id) deletedIds.push(id);
        return false;
      }
    }
    return true;
  });

  return finalizeWhiteboardDoc(doc, remaining, { deletedIds });
}
