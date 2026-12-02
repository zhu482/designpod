import { parseLoomFocusPrefix } from "./loom-focus-prefix.js";

/**
 * Display-only split for canvas tasks and structured replies.
 * The stored message body stays intact so the model and the canvas still read it.
 */

export interface CanvasTaskSendMeta {
  visiblePrompt?: string;
  title?: string;
  outputChannel?: "chat" | "runtime";
  taskKind?: "storyboard" | "text" | "artifact" | "workflow";
}

export type StructuredPayloadKind = "storyboard" | "candidates" | "structured";

export interface StructuredPayloadSummary {
  kind: StructuredPayloadKind;
  raw: string;
  streaming?: boolean;
  shotCount?: number;
  assetCount?: number;
  itemCount?: number;
  fieldCount?: number;
}

export type PayloadSegment = { type: "text"; text: string } | { type: "payload"; summary: StructuredPayloadSummary };

export type UserInstructionView =
  | { folded: false; text: string }
  | {
      folded: true;
      summary: string;
      summaryKind: "visible" | "storyboard" | "canvas-task";
      detail: string;
    };

export type ChatBubblePart =
  | { type: "prose"; text: string }
  | { type: "payload"; summary: StructuredPayloadSummary }
  | {
      type: "instruction";
      summary: string;
      summaryKind: "visible" | "storyboard" | "canvas-task";
      detail: string;
      hideSummary: boolean;
    };

export interface ChatBubblePlan {
  body: string;
  parts: ChatBubblePart[];
}

export interface CanvasTaskDisplay {
  visiblePrompt?: string | undefined;
  title?: string | undefined;
  canvasTextGeneration?: { outputKind?: string | undefined } | null | undefined;
  canvasArtifactGeneration?: unknown;
  genericWorkflow?: unknown;
}

const MACHINE_JSON_ONLY = /只输出 JSON，不要 Markdown 代码块|只输出 JSON|output json only/i;
const FORMAT_MUST = /格式必须是：|format must be:/i;
const HIGH_SIGNAL = /^\s*\{\s*"(?:aspectRatio|shots|assets)"|^\s*\{\s*"(?:items|candidates)"\s*:\s*\[/;
const JSON_PAIR = /"\s*:/;
const FENCE_OPEN = /```(?:json)?[ \t]*\r?\n/gi;
const FENCE_BLOCK = /```(?:json)?[ \t]*\r?\n([\s\S]*?)```/gi;
const SHORT_JSON = 240;
const LARGE_JSON = 360;
const STREAMING_JSON = 180;

const INFERRED_SUMMARY = {
  storyboard: "生成分镜脚本",
  "canvas-task": "执行画布结构化任务",
} as const;

const CANVAS_TASK_MARKER =
  /^\[\[canvas-task v=([^\s\]]*)(?: c=(chat|runtime))?(?: k=(storyboard|text|artifact|workflow))?\]\](?:\r?\n)?/;

interface CanvasTaskMarker {
  visible: string;
  channel?: "chat" | "runtime";
  kind?: NonNullable<CanvasTaskSendMeta["taskKind"]>;
  rest: string;
}

type Scan =
  | { status: "value"; end: number; value: unknown; raw: string }
  | { status: "unclosed" }
  | { status: "invalid" };

interface PayloadSpan {
  start: number;
  end: number;
  summary: StructuredPayloadSummary;
}

/** One line in front of the execution prompt. The stored body stays the text the model reads. */
function encodeCanvasTaskMarker(input: {
  visible: string;
  channel?: "chat" | "runtime";
  kind?: NonNullable<CanvasTaskSendMeta["taskKind"]>;
}): string {
  const channel = input.channel ? ` c=${input.channel}` : "";
  const kind = input.kind ? ` k=${input.kind}` : "";
  return `[[canvas-task v=${encodeURIComponent(input.visible)}${channel}${kind}]]`;
}

function parseCanvasTaskMarker(text: string): CanvasTaskMarker | null {
  const match = CANVAS_TASK_MARKER.exec(text);
  if (!match) return null;
  let visible = match[1] ?? "";
  try {
    visible = decodeURIComponent(visible);
  } catch {
    // A broken escape still leaves a label the bubble can show.
  }
  const channel = match[2] === "chat" || match[2] === "runtime" ? match[2] : undefined;
  const kind = match[3];
  const taskKind =
    kind === "storyboard" || kind === "text" || kind === "artifact" || kind === "workflow" ? kind : undefined;
  return {
    visible,
    ...(channel ? { channel } : {}),
    ...(taskKind ? { kind: taskKind } : {}),
    rest: text.slice(match[0].length),
  };
}

function reattachLoomFocus(original: string, replacement: string): string {
  const parsed = parseLoomFocusPrefix(original);
  if (!parsed.focus) return replacement;
  return `${original.slice(0, original.length - parsed.body.length)}${replacement}`;
}

export function canvasTaskMetaFromDisplay(display?: CanvasTaskDisplay | null): CanvasTaskSendMeta | undefined {
  if (!display) return undefined;
  const visible = display.visiblePrompt?.trim() || display.title?.trim();
  const title = display.title?.trim();
  const runtime = Boolean(display.canvasTextGeneration || display.canvasArtifactGeneration || display.genericWorkflow);
  let taskKind: CanvasTaskSendMeta["taskKind"];
  if (display.canvasTextGeneration?.outputKind === "storyboard") taskKind = "storyboard";
  else if (display.canvasArtifactGeneration) taskKind = "artifact";
  else if (display.genericWorkflow) taskKind = "workflow";
  else if (display.canvasTextGeneration) taskKind = "text";
  if (!visible && !title && !runtime && !taskKind) return undefined;
  return {
    ...(visible ? { visiblePrompt: visible } : {}),
    ...(title ? { title } : {}),
    ...(runtime ? { outputChannel: "runtime" as const } : {}),
    ...(taskKind ? { taskKind } : {}),
  };
}

/** The text the host stores. A one-line marker carries the human label; the rest is the model prompt. */
export function composeCanvasTaskBody(body: string, meta?: CanvasTaskSendMeta): string {
  const visible = (meta?.visiblePrompt ?? meta?.title ?? "").trim().replace(/\s+/g, " ");
  if (!visible || visible === body.trim()) return body;
  const marker = encodeCanvasTaskMarker({
    visible,
    ...(meta?.outputChannel ? { channel: meta.outputChannel } : {}),
    ...(meta?.taskKind ? { kind: meta.taskKind } : {}),
  });
  return `${marker}\n${body}`;
}

export function composeCanvasOutgoing(input: {
  body: string;
  focusPrefix?: string | null;
  meta?: CanvasTaskSendMeta;
}): string {
  const marked = composeCanvasTaskBody(input.body, input.meta);
  const focus = input.focusPrefix?.trim();
  if (focus && !input.body.includes("projectId:")) return `${focus}\n${marked}`;
  return marked;
}

export function presentUserInstruction(text: string): UserInstructionView {
  const stripped = parseLoomFocusPrefix(text).body;
  const marker = parseCanvasTaskMarker(stripped);
  const body = marker ? marker.rest : stripped;
  if (marker?.visible && marker.visible !== body.trim()) {
    return { folded: true, summary: marker.visible, summaryKind: "visible", detail: body };
  }
  const plain = marker?.visible || body;
  if (!isMachineInstruction(plain)) return { folded: false, text: plain };
  const summaryKind = inferInstructionKind(plain);
  return { folded: true, summary: INFERRED_SUMMARY[summaryKind], summaryKind, detail: plain };
}

/**
 * What the chat bubble draws. `body` is the short text. `parts` are the fold under it.
 * The caller keeps the original message for copy and for canvas write-back.
 */
export function planChatBubble(input: {
  author: "you" | "agent";
  text: string;
  streaming?: boolean;
  userLabel: (kind: "storyboard" | "canvas-task") => string;
}): ChatBubblePlan | undefined {
  if (input.author === "you") {
    const view = presentUserInstruction(input.text);
    if (!view.folded) return undefined;
    const label = view.summaryKind === "visible" ? view.summary : input.userLabel(view.summaryKind);
    return {
      body: reattachLoomFocus(input.text, label),
      parts: [
        {
          type: "instruction",
          summary: view.summary,
          summaryKind: view.summaryKind,
          detail: view.detail,
          hideSummary: true,
        },
      ],
    };
  }
  const segments = splitStructuredPayloads(input.text, input.streaming !== undefined ? { streaming: input.streaming } : undefined);
  if (!segments.some((segment) => segment.type === "payload")) return undefined;
  let index = 0;
  const leading: string[] = [];
  while (index < segments.length && segments[index]?.type === "text") {
    const segment = segments[index];
    if (segment?.type === "text") leading.push(segment.text);
    index += 1;
  }
  const parts: ChatBubblePart[] = [];
  for (const segment of segments.slice(index)) {
    if (segment.type === "text") parts.push({ type: "prose", text: segment.text });
    else parts.push({ type: "payload", summary: segment.summary });
  }
  return { body: leading.join("\n\n"), parts };
}

export function isMachineInstruction(text: string): boolean {
  if (text.length < SHORT_JSON) return false;
  if (MACHINE_JSON_ONLY.test(text)) return true;
  return FORMAT_MUST.test(text) && /\{\s*"/.test(text);
}

export function splitStructuredPayloads(text: string, options?: { streaming?: boolean }): PayloadSegment[] {
  if (!text) return [{ type: "text", text }];
  const closed = closedSpans(text);
  const spans = [...closed];
  if (options?.streaming) {
    const from = closed.at(-1)?.end ?? 0;
    const tail = streamingTail(text, from);
    if (tail) {
      spans.push({
        start: tail.index,
        end: text.length,
        summary: { kind: tail.kind, raw: "", streaming: true },
      });
    }
  }
  return segmentsFromSpans(text, spans);
}

/** The newest finished agent reply the canvas writes back. Display folding must not change `body`. */
export function latestCanvasAgentReply<T extends { id: string; author: string; body: string; streaming?: boolean }>(
  messages: readonly T[],
  baselineIds: ReadonlySet<string>,
): T | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.author !== "agent" || message?.streaming) continue;
    if (baselineIds.has(message.id) || message.body.trim().length === 0) continue;
    return message;
  }
  return undefined;
}

function inferInstructionKind(text: string): "storyboard" | "canvas-task" {
  if (/分镜|镜头脚本|storyboard/i.test(text) || (text.includes("aspectRatio") && /shots|"assets"/.test(text))) {
    return "storyboard";
  }
  return "canvas-task";
}

function closedSpans(text: string): PayloadSpan[] {
  const spans: PayloadSpan[] = [];
  FENCE_BLOCK.lastIndex = 0;
  for (let match = FENCE_BLOCK.exec(text); match; match = FENCE_BLOCK.exec(text)) {
    const inner = (match[1] ?? "").trim();
    const parsed = parseJsonValue(inner);
    const kind = parsed ? payloadKind(parsed, inner.length) : null;
    if (!parsed || !kind) continue;
    spans.push({
      start: match.index,
      end: match.index + match[0].length,
      summary: summarize(parsed, inner, kind),
    });
  }
  for (let index = 0; index < text.length; index += 1) {
    if (spans.some((span) => index >= span.start && index < span.end)) continue;
    const char = text[index];
    if ((char !== "{" && char !== "[") || !isValueBoundary(text, index) || !looksLikeJsonStart(text, index)) continue;
    const scanned = scanJson(text, index);
    if (scanned.status !== "value") continue;
    const kind = payloadKind(scanned.value, scanned.raw.length);
    if (kind) {
      spans.push({ start: index, end: scanned.end, summary: summarize(scanned.value, scanned.raw, kind) });
    }
    index = scanned.end - 1;
  }
  spans.sort((left, right) => left.start - right.start);
  return spans;
}

function streamingTail(text: string, from: number): { index: number; kind: StructuredPayloadKind } | null {
  let best: { index: number; kind: StructuredPayloadKind } | null = null;
  const take = (index: number, sample: string) => {
    if (index < from || (best && index >= best.index)) return;
    if (!HIGH_SIGNAL.test(sample) && !(sample.length >= STREAMING_JSON && JSON_PAIR.test(sample))) return;
    best = { index, kind: streamingKind(sample) };
  };
  FENCE_OPEN.lastIndex = 0;
  for (let match = FENCE_OPEN.exec(text); match; match = FENCE_OPEN.exec(text)) {
    if (match.index < from) continue;
    const after = match.index + match[0].length;
    if (text.indexOf("```", after) !== -1) continue;
    take(match.index, text.slice(after));
  }
  for (let index = from; index < text.length; index += 1) {
    const char = text[index];
    if ((char !== "{" && char !== "[") || !isValueBoundary(text, index) || !looksLikeJsonStart(text, index)) continue;
    const scanned = scanJson(text, index);
    if (scanned.status === "value") {
      index = scanned.end - 1;
      continue;
    }
    if (scanned.status === "invalid") continue;
    take(index, text.slice(index));
    break;
  }
  return best;
}

function segmentsFromSpans(text: string, spans: readonly PayloadSpan[]): PayloadSegment[] {
  const ordered = [...spans].sort((left, right) => left.start - right.start);
  const used: PayloadSpan[] = [];
  let cursor = 0;
  for (const span of ordered) {
    if (span.start < cursor) continue;
    used.push(span);
    cursor = span.end;
  }
  if (used.length === 0) return [{ type: "text", text }];
  const segments: PayloadSegment[] = [];
  let position = 0;
  for (const span of used) {
    const prose = text.slice(position, span.start).trim();
    if (prose) segments.push({ type: "text", text: prose });
    segments.push({ type: "payload", summary: span.summary });
    position = span.end;
  }
  const tail = text.slice(position).trim();
  if (tail) segments.push({ type: "text", text: tail });
  return segments;
}

function arrayLength(value: unknown, key: string): number | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  for (const [entryKey, entryValue] of Object.entries(value)) {
    if (entryKey !== key) continue;
    return Array.isArray(entryValue) ? entryValue.length : null;
  }
  return null;
}

function hasKey(value: unknown, key: string): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.hasOwn(value, key);
}

function keyCount(value: unknown): number | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return Object.keys(value).length;
}

function hasNestedValue(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value).some((child) => child !== null && typeof child === "object");
}

function payloadKind(value: unknown, length: number): StructuredPayloadKind | null {
  if (keyCount(value) === null && !Array.isArray(value)) return null;
  if (isStoryboard(value)) return "storyboard";
  if (candidateCount(value) !== null && length >= SHORT_JSON) return "candidates";
  if (length >= LARGE_JSON && isLargeStructure(value)) return "structured";
  return null;
}

function summarize(value: unknown, raw: string, kind: StructuredPayloadKind): StructuredPayloadSummary {
  if (kind === "storyboard") {
    return {
      kind,
      raw,
      shotCount: arrayLength(value, "shots") ?? 0,
      assetCount: arrayLength(value, "assets") ?? 0,
    };
  }
  if (kind === "candidates") return { kind, raw, itemCount: candidateCount(value) ?? 0 };
  if (Array.isArray(value)) return { kind, raw, itemCount: value.length };
  return { kind, raw, fieldCount: keyCount(value) ?? 0 };
}

function isStoryboard(value: unknown): boolean {
  if (arrayLength(value, "shots") !== null) return true;
  return hasKey(value, "aspectRatio") && arrayLength(value, "assets") !== null;
}

function candidateCount(value: unknown): number | null {
  for (const key of ["items", "candidates", "results"]) {
    const count = arrayLength(value, key);
    if (count !== null) return count;
  }
  return null;
}

function isLargeStructure(value: unknown): boolean {
  if (Array.isArray(value)) return value.some((item) => item !== null && typeof item === "object");
  const count = keyCount(value);
  if (count === null) return false;
  if (count >= 3) return true;
  return hasNestedValue(value);
}

function streamingKind(sample: string): StructuredPayloadKind {
  if (/\{\s*"(?:aspectRatio|shots|assets)"/.test(sample)) return "storyboard";
  if (/\{\s*"(?:items|candidates|results)"/.test(sample)) return "candidates";
  return "structured";
}

function isValueBoundary(text: string, index: number): boolean {
  if (index === 0) return true;
  const previous = text[index - 1] ?? "";
  return /\s/u.test(previous) || previous === ":" || previous === "：";
}

function looksLikeJsonStart(text: string, index: number): boolean {
  if (text[index] === "[") return true;
  let cursor = index + 1;
  while (cursor < text.length && /\s/u.test(text[cursor] ?? "")) cursor += 1;
  const next = text[cursor];
  return next === '"' || next === "}" || next === undefined;
}

function parseJsonValue(text: string): unknown | null {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function scanJson(text: string, start: number): Scan {
  const opener = text[start];
  if (opener !== "{" && opener !== "[") return { status: "invalid" };
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{" || char === "[") {
      depth += 1;
      continue;
    }
    if (char === "}" || char === "]") {
      depth -= 1;
      if (depth === 0) {
        const raw = text.slice(start, index + 1);
        try {
          return { status: "value", end: index + 1, value: JSON.parse(raw), raw };
        } catch {
          return { status: "invalid" };
        }
      }
      if (depth < 0) return { status: "invalid" };
      continue;
    }
    if (char === "'" || char === "(" || char === ")" || char === ";" || char === "`") return { status: "invalid" };
  }
  return depth > 0 ? { status: "unclosed" } : { status: "invalid" };
}
