/**
 * Zero-dependency, linear-time line-DSL parser for streaming structured diagrams.
 *
 * Parses compact line assignments of the form:
 *   g1 = Group("g1", "Stage 1", "stage", 1)
 *   n1 = Node("n1", "Gateway", g1, "Subtitle", "focus")
 *   Edge(n1, n2, "Route", "solid", "spine", "flow")
 *
 * Safe during progressive streaming: truncated trailing lines are ignored cleanly
 * without invalidating already-parsed bindings.
 */

export type DiagramDslValue =
  | string
  | number
  | boolean
  | null
  | DiagramDslRef
  | DiagramDslCall
  | readonly DiagramDslValue[];

export interface DiagramDslRef {
  readonly $type: "ref";
  readonly name: string;
}

export interface DiagramDslCall {
  readonly $type: "call";
  readonly name: string;
  readonly args: readonly DiagramDslValue[];
  readonly id?: string | undefined;
}

export interface DiagramDslParseResult {
  readonly bindings: Readonly<Record<string, DiagramDslValue>>;
  readonly streamingIncomplete: boolean;
}

const DEFAULT_MAX_LINES = 600;
const MAX_NESTING_DEPTH = 12;

interface Cursor {
  readonly text: string;
  pos: number;
}

function skipWs(c: Cursor): void {
  while (c.pos < c.text.length) {
    const ch = c.text.charCodeAt(c.pos);
    if (ch === 32 || ch === 9 || ch === 13) c.pos++;
    else break;
  }
}

function isIdentStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36;
}

function isIdentChar(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57) || code === 45;
}

function readIdent(c: Cursor): string | null {
  skipWs(c);
  if (c.pos >= c.text.length || !isIdentStart(c.text.charCodeAt(c.pos))) return null;
  const start = c.pos;
  c.pos++;
  while (c.pos < c.text.length && isIdentChar(c.text.charCodeAt(c.pos))) {
    c.pos++;
  }
  return c.text.slice(start, c.pos);
}

function readString(c: Cursor): { ok: true; value: string } | { ok: false; incomplete: boolean } {
  const quote = c.text[c.pos];
  c.pos++;
  let out = "";
  while (c.pos < c.text.length) {
    const ch = c.text[c.pos]!;
    if (ch === "\\") {
      if (c.pos + 1 >= c.text.length) return { ok: false, incomplete: true };
      const next = c.text[c.pos + 1]!;
      c.pos += 2;
      if (next === "n") out += "\n";
      else if (next === "r") out += "\r";
      else if (next === "t") out += "\t";
      else out += next;
      continue;
    }
    if (ch === quote) {
      c.pos++;
      return { ok: true, value: out };
    }
    out += ch;
    c.pos++;
  }
  return { ok: false, incomplete: true };
}

function readNumber(c: Cursor): { ok: true; value: number } | { ok: false; incomplete: boolean } {
  const start = c.pos;
  if (c.text[c.pos] === "-") c.pos++;
  let digits = 0;
  while (c.pos < c.text.length) {
    const code = c.text.charCodeAt(c.pos);
    if (code >= 48 && code <= 57) {
      digits++;
      c.pos++;
    } else break;
  }
  if (c.pos < c.text.length && c.text[c.pos] === ".") {
    c.pos++;
    while (c.pos < c.text.length) {
      const code = c.text.charCodeAt(c.pos);
      if (code >= 48 && code <= 57) {
        digits++;
        c.pos++;
      } else break;
    }
  }
  if (digits === 0) return { ok: false, incomplete: c.pos >= c.text.length };
  const num = Number(c.text.slice(start, c.pos));
  return Number.isFinite(num) ? { ok: true, value: num } : { ok: false, incomplete: false };
}

type ExprResult =
  | { readonly ok: true; readonly value: DiagramDslValue }
  | { readonly ok: false; readonly incomplete: boolean };

function readArgList(
  c: Cursor,
  depth: number,
):
  | { readonly ok: true; readonly items: readonly DiagramDslValue[] }
  | { readonly ok: false; readonly incomplete: boolean } {
  const items: DiagramDslValue[] = [];
  skipWs(c);
  if (c.pos >= c.text.length) return { ok: false, incomplete: true };
  if (c.text[c.pos] === ")") {
    c.pos++;
    return { ok: true, items };
  }
  while (c.pos < c.text.length) {
    const item = readExpr(c, depth + 1);
    if (!item.ok) return item;
    items.push(item.value);
    skipWs(c);
    if (c.pos >= c.text.length) return { ok: false, incomplete: true };
    if (c.text[c.pos] === ",") {
      c.pos++;
      skipWs(c);
      if (c.pos < c.text.length && c.text[c.pos] === ")") {
        c.pos++;
        return { ok: true, items };
      }
      continue;
    }
    if (c.text[c.pos] === ")") {
      c.pos++;
      return { ok: true, items };
    }
    return { ok: false, incomplete: false };
  }
  return { ok: false, incomplete: true };
}

function readExpr(c: Cursor, depth: number): ExprResult {
  if (depth > MAX_NESTING_DEPTH) return { ok: false, incomplete: false };
  skipWs(c);
  if (c.pos >= c.text.length) return { ok: false, incomplete: true };
  const ch = c.text[c.pos]!;

  if (ch === '"' || ch === "'") {
    const res = readString(c);
    return res.ok ? { ok: true, value: res.value } : { ok: false, incomplete: res.incomplete };
  }
  if ((ch >= "0" && ch <= "9") || ch === "-") {
    const res = readNumber(c);
    return res.ok ? { ok: true, value: res.value } : { ok: false, incomplete: res.incomplete };
  }
  if (ch === "[") {
    c.pos++;
    const items: DiagramDslValue[] = [];
    skipWs(c);
    if (c.pos >= c.text.length) return { ok: false, incomplete: true };
    if (c.text[c.pos] === "]") {
      c.pos++;
      return { ok: true, value: items };
    }
    while (c.pos < c.text.length) {
      const item = readExpr(c, depth + 1);
      if (!item.ok) return item;
      items.push(item.value);
      skipWs(c);
      if (c.pos >= c.text.length) return { ok: false, incomplete: true };
      if (c.text[c.pos] === ",") {
        c.pos++;
        skipWs(c);
        if (c.pos < c.text.length && c.text[c.pos] === "]") {
          c.pos++;
          return { ok: true, value: items };
        }
        continue;
      }
      if (c.text[c.pos] === "]") {
        c.pos++;
        return { ok: true, value: items };
      }
      return { ok: false, incomplete: false };
    }
    return { ok: false, incomplete: true };
  }

  const ident = readIdent(c);
  if (!ident) return { ok: false, incomplete: false };
  if (ident === "true") return { ok: true, value: true };
  if (ident === "false") return { ok: true, value: false };
  if (ident === "null") return { ok: true, value: null };

  skipWs(c);
  if (c.pos < c.text.length && c.text[c.pos] === "(") {
    c.pos++;
    const argsRes = readArgList(c, depth + 1);
    if (!argsRes.ok) return argsRes;
    return { ok: true, value: { $type: "call", name: ident, args: argsRes.items } };
  }
  return { ok: true, value: { $type: "ref", name: ident } };
}

export function isDiagramDslCall(val: DiagramDslValue | undefined): val is DiagramDslCall {
  return Boolean(
    val && typeof val === "object" && !Array.isArray(val) && "$type" in val && val.$type === "call",
  );
}

function isDiagramDslRef(val: DiagramDslValue | undefined): val is DiagramDslRef {
  return Boolean(
    val && typeof val === "object" && !Array.isArray(val) && "$type" in val && val.$type === "ref",
  );
}

function resolveValue(
  val: DiagramDslValue,
  rawBindings: Readonly<Record<string, DiagramDslValue>>,
  allowed: ReadonlySet<string>,
  visiting: Set<string>,
  depth: number,
): DiagramDslValue | null {
  if (depth > MAX_NESTING_DEPTH) return null;
  if (val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) {
    const out: DiagramDslValue[] = [];
    for (const item of val) {
      const resolved = resolveValue(item, rawBindings, allowed, visiting, depth + 1);
      if (resolved !== null) out.push(resolved);
    }
    return out;
  }
  if (isDiagramDslRef(val)) {
    if (visiting.has(val.name)) return null;
    const target = rawBindings[val.name];
    if (target === undefined) return null;
    visiting.add(val.name);
    const resolved = resolveValue(target, rawBindings, allowed, visiting, depth + 1);
    visiting.delete(val.name);
    if (resolved && isDiagramDslCall(resolved) && !resolved.id) {
      return { ...resolved, id: val.name };
    }
    return resolved;
  }
  if (isDiagramDslCall(val)) {
    if (!allowed.has(val.name)) return null;
    const args: DiagramDslValue[] = [];
    for (const arg of val.args) {
      // Preserve positional null / unresolved args so subsequent parameters never shift left.
      const resolved = resolveValue(arg, rawBindings, allowed, visiting, depth + 1);
      args.push(resolved ?? null);
    }
    return {
      $type: "call",
      name: val.name,
      args,
      ...(val.id ? { id: val.id } : {}),
    };
  }
  return null;
}

export function parseDiagramLineDsl(
  source: string,
  allowedCalls: ReadonlySet<string>,
  maxLines = DEFAULT_MAX_LINES,
): DiagramDslParseResult {
  const lines = source.split("\n").slice(0, maxLines);
  const rawBindings: Record<string, DiagramDslValue> = {};
  let streamingIncomplete = false;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (
      !trimmed ||
      trimmed.startsWith("//") ||
      trimmed.startsWith("#") ||
      trimmed.startsWith("```")
    ) {
      continue;
    }
    const isLastLine = i === lines.length - 1;
    const cursor: Cursor = { text: trimmed, pos: 0 };
    const lhs = readIdent(cursor);
    if (!lhs) continue;
    skipWs(cursor);
    if (cursor.pos >= cursor.text.length) {
      if (isLastLine) streamingIncomplete = true;
      continue;
    }
    if (cursor.text[cursor.pos] !== "=") continue;
    cursor.pos++;
    const expr = readExpr(cursor, 0);
    if (!expr.ok) {
      if (isLastLine && expr.incomplete) streamingIncomplete = true;
      continue;
    }
    skipWs(cursor);
    if (cursor.pos < cursor.text.length && cursor.text[cursor.pos] === ";") {
      cursor.pos++;
      skipWs(cursor);
    }
    if (cursor.pos < cursor.text.length) continue;
    rawBindings[lhs] = isDiagramDslCall(expr.value) ? { ...expr.value, id: lhs } : expr.value;
  }

  const resolvedBindings: Record<string, DiagramDslValue> = {};
  for (const [name, value] of Object.entries(rawBindings)) {
    const resolved = resolveValue(value, rawBindings, allowedCalls, new Set([name]), 0);
    if (resolved !== null) {
      resolvedBindings[name] = resolved;
    }
  }

  return { bindings: resolvedBindings, streamingIncomplete };
}
