import type { DiagramDslValue } from "./line-dsl.js";
import { isDiagramDslCall, parseDiagramLineDsl } from "./line-dsl.js";
import { normalizeDiagramSpec, parseDiagramSpec } from "./parse.js";
import type { DiagramSpec } from "./types.js";

const DIAGRAM_DSL_CALLS: ReadonlySet<string> = new Set(["Diagram", "Group", "Node", "Edge"]);

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function asIdString(value: DiagramDslValue | undefined): string | undefined {
  const direct = asNonEmptyString(value);
  if (direct) return direct;
  if (isDiagramDslCall(value)) {
    return asNonEmptyString(value.args[0]) ?? asNonEmptyString(value.id);
  }
  return undefined;
}

function normalizeFullWidthSyntax(line: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"' || ch === "“" || ch === "”") {
      out += '"';
      inString = true;
    } else if (ch === "（") {
      out += "(";
    } else if (ch === "）") {
      out += ")";
    } else if (ch === "，") {
      out += ",";
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Parses OpenUI-style line-oriented diagram statements:
 *   Diagram("architecture", "Title", "LR")
 *   Group("g1", "Stage 1", "stage")
 *   Node("n1", "Gateway", "g1", "Subtitle", "focus")
 *   Edge("n1", "n2", "Label", "solid", "spine", "flow")
 *
 * Supports both bare calls (`Node(...)`) and symbol bindings (`n1 = Node(...)`).
 * Safe during live streaming: incomplete trailing lines are ignored cleanly.
 */
export function parseLineDiagramSpec(source: string): DiagramSpec | null {
  const rawLines = source.split(/\r?\n/);
  const normalizedLines: string[] = [];
  let seq = 0;
  for (const rawLine of rawLines) {
    const trimmed = normalizeFullWidthSyntax(rawLine.trim());
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("#")) continue;
    if (/^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(trimmed)) {
      normalizedLines.push(trimmed);
    } else if (/^(Diagram|Group|Node|Edge)\s*\(/.test(trimmed)) {
      seq += 1;
      normalizedLines.push(`__s${seq} = ${trimmed}`);
    }
  }
  if (normalizedLines.length === 0) return null;

  const parsed = parseDiagramLineDsl(normalizedLines.join("\n"), DIAGRAM_DSL_CALLS, 600);

  let type: string | undefined;
  let title: string | undefined;
  let direction: string | undefined;
  const groups: Array<Record<string, unknown>> = [];
  const nodes: Array<Record<string, unknown>> = [];
  const edges: Array<Record<string, unknown>> = [];

  for (const value of Object.values(parsed.bindings)) {
    if (!isDiagramDslCall(value)) continue;
    const args = value.args;
    if (value.name === "Diagram") {
      type = asNonEmptyString(args[0]) ?? type;
      title = asNonEmptyString(args[1]) ?? title;
      direction = asNonEmptyString(args[2]) ?? direction;
    } else if (value.name === "Group") {
      const id = asNonEmptyString(args[0]);
      const gTitle = asNonEmptyString(args[1]);
      if (!id || !gTitle) continue;
      const rowNum =
        typeof args[3] === "number" && Number.isFinite(args[3]) ? Math.round(args[3]) : undefined;
      groups.push({
        id,
        title: gTitle,
        ...(asNonEmptyString(args[2]) ? { variant: asNonEmptyString(args[2]) } : {}),
        ...(rowNum !== undefined && rowNum >= 1 ? { row: rowNum } : {}),
      });
    } else if (value.name === "Node") {
      const id = asNonEmptyString(args[0]);
      const nTitle = asNonEmptyString(args[1]);
      if (!id || !nTitle) continue;
      const groupId = asIdString(args[2]);
      nodes.push({
        id,
        title: nTitle,
        ...(groupId ? { group: groupId } : {}),
        ...(asNonEmptyString(args[3]) ? { subtitle: asNonEmptyString(args[3]) } : {}),
        ...(asNonEmptyString(args[4]) ? { kind: asNonEmptyString(args[4]) } : {}),
      });
    } else if (value.name === "Edge") {
      const from = asIdString(args[0]);
      const to = asIdString(args[1]);
      if (!from || !to) continue;
      edges.push({
        from,
        to,
        ...(asNonEmptyString(args[2]) ? { label: asNonEmptyString(args[2]) } : {}),
        ...(asNonEmptyString(args[3]) ? { style: asNonEmptyString(args[3]) } : {}),
        ...(asNonEmptyString(args[4]) ? { emphasis: asNonEmptyString(args[4]) } : {}),
        ...(asNonEmptyString(args[5]) ? { role: asNonEmptyString(args[5]) } : {}),
      });
    }
  }

  if (nodes.length === 0) return null;
  return normalizeDiagramSpec({
    ...(type ? { type } : {}),
    ...(title ? { title } : {}),
    ...(direction ? { direction } : {}),
    groups,
    nodes,
    edges,
  });
}

function stripLineCommentsOutsideStrings(raw: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && raw[i + 1] === "/") {
      while (i < raw.length && raw[i] !== "\n") i += 1;
      if (i < raw.length) out += "\n";
      continue;
    }
    out += ch;
  }
  return out;
}

const COMPLETE_JSON_NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

function isJsonDelimiter(ch: string | undefined): boolean {
  return (
    ch === undefined ||
    ch === "," ||
    ch === "}" ||
    ch === "]" ||
    ch === " " ||
    ch === "\t" ||
    ch === "\n" ||
    ch === "\r"
  );
}

/**
 * Single-pass linear-time repair for an incomplete JSON object while streaming.
 * Trims any unfinished string, key, literal, or trailing separator and closes open `{` / `[` frames.
 */
export function closeIncompleteJsonObject(raw: string): string | null {
  const cleaned = stripLineCommentsOutsideStrings(raw);
  const start = cleaned.indexOf("{");
  if (start < 0) return null;
  const input = cleaned.slice(start);
  const stack: Array<"{" | "["> = [];
  let inString = false;
  let escaped = false;
  let lastSafeEnd = -1;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
        lastSafeEnd = i + 1;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{" || ch === "[") {
      stack.push(ch);
      lastSafeEnd = i + 1;
      continue;
    }
    if (ch === "}" || ch === "]") {
      const expected = ch === "}" ? "{" : "[";
      if (stack.length === 0 || stack[stack.length - 1] !== expected) {
        return null;
      }
      stack.pop();
      lastSafeEnd = i + 1;
      if (stack.length === 0) {
        return input.slice(0, i + 1);
      }
      continue;
    }
    if (ch === "t" && input.startsWith("true", i) && isJsonDelimiter(input[i + 4])) {
      i += 3;
      lastSafeEnd = i + 1;
      continue;
    }
    if (ch === "f" && input.startsWith("false", i) && isJsonDelimiter(input[i + 5])) {
      i += 4;
      lastSafeEnd = i + 1;
      continue;
    }
    if (ch === "n" && input.startsWith("null", i) && isJsonDelimiter(input[i + 4])) {
      i += 3;
      lastSafeEnd = i + 1;
      continue;
    }
    if (ch === "-" || (ch >= "0" && ch <= "9")) {
      let end = i + 1;
      while (end < input.length && !isJsonDelimiter(input[end])) end += 1;
      const token = input.slice(i, end);
      if (COMPLETE_JSON_NUMBER_RE.test(token)) {
        lastSafeEnd = end;
      }
      i = end - 1;
    }
  }

  if (lastSafeEnd <= 0) return null;
  // Walk backward from the end of the safe slice to drop any dangling `,`, `:`, or half-written `"key":`
  let prefix = input.slice(0, lastSafeEnd).trimEnd();
  // Strip incomplete property key without value (e.g. `{"a": 1, "b"` or `{"a": 1, "b":`)
  for (let guard = 0; guard < 8; guard += 1) {
    const trimmed = prefix.trimEnd();
    if (trimmed.endsWith(",") || trimmed.endsWith(":")) {
      prefix = trimmed.slice(0, -1).trimEnd();
      continue;
    }
    // Check if inside an object and the trailing token is a dangling string key (no `:` after it)
    const openStack = computeOpenStack(prefix);
    if (!openStack) return null;
    if (openStack[openStack.length - 1] === "{" && trimmed.endsWith('"')) {
      const keyStart = findStringStart(trimmed, trimmed.length - 1);
      if (keyStart > 0) {
        const beforeKey = trimmed.slice(0, keyStart).trimEnd();
        if (beforeKey.endsWith("{") || beforeKey.endsWith(",")) {
          prefix = beforeKey;
          continue;
        }
      }
    }
    break;
  }

  const finalStack = computeOpenStack(prefix);
  if (!finalStack) return null;
  let closed = prefix;
  for (let i = finalStack.length - 1; i >= 0; i -= 1) {
    closed += finalStack[i] === "{" ? "}" : "]";
  }
  return closed;
}

function computeOpenStack(text: string): Array<"{" | "["> | null {
  const stack: Array<"{" | "["> = [];
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{" || ch === "[") {
      stack.push(ch);
    } else if (ch === "}" || ch === "]") {
      const expected = ch === "}" ? "{" : "[";
      if (stack.length === 0 || stack[stack.length - 1] !== expected) return null;
      stack.pop();
    }
  }
  return inString ? null : stack;
}

function findStringStart(text: string, closeQuoteIdx: number): number {
  for (let i = closeQuoteIdx - 1; i >= 0; i -= 1) {
    if (text[i] === '"') {
      let backslashes = 0;
      for (let j = i - 1; j >= 0 && text[j] === "\\"; j -= 1) backslashes += 1;
      if (backslashes % 2 === 0) return i;
    }
  }
  return -1;
}

/**
 * True if raw source looks like a structured diagram (JSON object or OpenUI line-DSL).
 */
export function isStructuredDiagramSource(source: string): boolean {
  const trimmed = source.trimStart();
  if (!trimmed) return false;
  if (trimmed.startsWith("{")) return true;
  return /^(?:[A-Za-z_][A-Za-z0-9_]*\s*=\s*)?(Diagram|Group|Node|Edge)\s*\(/m.test(trimmed);
}

/**
 * Incremental streaming parser for structured diagrams.
 * Accepts complete or partial JSON (`{...}`) as well as OpenUI line-DSL (`Diagram/Group/Node/Edge`).
 * Never throws; returns null only when fewer than 1 complete node has arrived yet.
 */
export function parseStreamingDiagramSpec(source: string): DiagramSpec | null {
  const trimmed = source.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("{")) {
    const complete = parseDiagramSpec(trimmed);
    if (complete) return complete;
    const repaired = closeIncompleteJsonObject(trimmed);
    if (!repaired) return null;
    try {
      return normalizeDiagramSpec(JSON.parse(repaired));
    } catch {
      return null;
    }
  }

  return parseLineDiagramSpec(trimmed);
}
