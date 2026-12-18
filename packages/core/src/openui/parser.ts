/**
 * Zero-dependency, streaming-first OpenUI line-DSL parser.
 *
 * Parses compact line assignments of the form:
 *   root = PreflightCard(title, options, actions)
 *   title = Heading("Coffee Brand Landing Page")
 *   btn = ActionButton("Generate", @ConfirmPreflight())
 *
 * Designed for progressive streaming: truncated trailing lines or malformed statements
 * are recorded as non-fatal diagnostics without crashing already-parsed nodes.
 */

export type OpenUiValue =
  | string
  | number
  | boolean
  | null
  | OpenUiActionExpr
  | OpenUiRefExpr
  | OpenUiComponentNode
  | readonly OpenUiValue[]
  | { readonly [key: string]: OpenUiValue };

export interface OpenUiActionExpr {
  readonly $type: "action";
  readonly name: string;
  readonly args: readonly OpenUiValue[];
}

export interface OpenUiRefExpr {
  readonly $type: "ref";
  readonly name: string;
}

export interface OpenUiComponentNode {
  readonly $type: "component";
  readonly name: string;
  readonly args: readonly OpenUiValue[];
  /** Optional assignment binding name when defined as `id = Component(...)`. */
  readonly id?: string | undefined;
}

export interface OpenUiParseDiagnostic {
  readonly line: number;
  readonly code: "incomplete_line" | "syntax_error" | "disallowed_component" | "unresolved_ref";
  readonly message: string;
}

export interface OpenUiParseOptions {
  /** Allowed component names. When provided, unlisted components are dropped with a diagnostic. */
  readonly allowedComponents?: ReadonlySet<string> | undefined;
  /** Entry binding name (defaults to `"root"`). */
  readonly rootId?: string | undefined;
  /** Maximum lines accepted to keep parsing strictly bounded. */
  readonly maxLines?: number | undefined;
}

export interface OpenUiParseResult {
  readonly root: OpenUiComponentNode | null;
  readonly bindings: Readonly<Record<string, OpenUiValue>>;
  readonly diagnostics: readonly OpenUiParseDiagnostic[];
  readonly streamingIncomplete: boolean;
}

const DEFAULT_MAX_LINES = 250;
const MAX_NESTING_DEPTH = 16;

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
  | { readonly ok: true; readonly value: OpenUiValue }
  | { readonly ok: false; readonly incomplete: boolean; readonly message: string };

function readArgList(
  c: Cursor,
  depth: number,
):
  | {
      readonly ok: true;
      readonly items: readonly OpenUiValue[];
    }
  | { readonly ok: false; readonly incomplete: boolean; readonly message: string } {
  const items: OpenUiValue[] = [];
  skipWs(c);
  if (c.pos >= c.text.length) return { ok: false, incomplete: true, message: "Unclosed '('" };
  if (c.text[c.pos] === ")") {
    c.pos++;
    return { ok: true, items };
  }
  while (c.pos < c.text.length) {
    const item = readExpr(c, depth + 1);
    if (!item.ok) return item;
    items.push(item.value);
    skipWs(c);
    if (c.pos >= c.text.length) return { ok: false, incomplete: true, message: "Unclosed '('" };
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
    return { ok: false, incomplete: false, message: `Expected ',' or ')' at col ${c.pos + 1}` };
  }
  return { ok: false, incomplete: true, message: "Unclosed '('" };
}

function readExpr(c: Cursor, depth: number): ExprResult {
  if (depth > MAX_NESTING_DEPTH) {
    return { ok: false, incomplete: false, message: "Maximum nesting depth exceeded" };
  }
  skipWs(c);
  if (c.pos >= c.text.length) {
    return { ok: false, incomplete: true, message: "Unexpected end of line" };
  }
  const ch = c.text[c.pos]!;

  // String
  if (ch === '"' || ch === "'") {
    const res = readString(c);
    return res.ok
      ? { ok: true, value: res.value }
      : { ok: false, incomplete: res.incomplete, message: "Unterminated string" };
  }

  // Number
  if ((ch >= "0" && ch <= "9") || ch === "-") {
    const res = readNumber(c);
    return res.ok
      ? { ok: true, value: res.value }
      : { ok: false, incomplete: res.incomplete, message: "Invalid number" };
  }

  // Array
  if (ch === "[") {
    c.pos++;
    const items: OpenUiValue[] = [];
    skipWs(c);
    if (c.pos >= c.text.length) return { ok: false, incomplete: true, message: "Unclosed '['" };
    if (c.text[c.pos] === "]") {
      c.pos++;
      return { ok: true, value: items };
    }
    while (c.pos < c.text.length) {
      const item = readExpr(c, depth + 1);
      if (!item.ok) return item;
      items.push(item.value);
      skipWs(c);
      if (c.pos >= c.text.length) return { ok: false, incomplete: true, message: "Unclosed '['" };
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
      return { ok: false, incomplete: false, message: `Expected ',' or ']' at col ${c.pos + 1}` };
    }
    return { ok: false, incomplete: true, message: "Unclosed '['" };
  }

  // Object
  if (ch === "{") {
    c.pos++;
    const obj: Record<string, OpenUiValue> = {};
    skipWs(c);
    if (c.pos >= c.text.length) return { ok: false, incomplete: true, message: "Unclosed '{'" };
    if (c.text[c.pos] === "}") {
      c.pos++;
      return { ok: true, value: obj };
    }
    while (c.pos < c.text.length) {
      skipWs(c);
      let key: string | null = null;
      if (c.text[c.pos] === '"' || c.text[c.pos] === "'") {
        const keyStr = readString(c);
        if (!keyStr.ok) {
          return { ok: false, incomplete: keyStr.incomplete, message: "Unterminated key" };
        }
        key = keyStr.value;
      } else {
        key = readIdent(c);
      }
      if (!key) {
        return { ok: false, incomplete: c.pos >= c.text.length, message: "Expected object key" };
      }
      skipWs(c);
      if (c.pos >= c.text.length) return { ok: false, incomplete: true, message: "Expected ':'" };
      if (c.text[c.pos] !== ":") {
        return { ok: false, incomplete: false, message: `Expected ':' after '${key}'` };
      }
      c.pos++;
      const val = readExpr(c, depth + 1);
      if (!val.ok) return val;
      if (key !== "__proto__" && key !== "constructor" && key !== "prototype") {
        obj[key] = val.value;
      }
      skipWs(c);
      if (c.pos >= c.text.length) return { ok: false, incomplete: true, message: "Unclosed '{'" };
      if (c.text[c.pos] === ",") {
        c.pos++;
        skipWs(c);
        if (c.pos < c.text.length && c.text[c.pos] === "}") {
          c.pos++;
          return { ok: true, value: obj };
        }
        continue;
      }
      if (c.text[c.pos] === "}") {
        c.pos++;
        return { ok: true, value: obj };
      }
      return { ok: false, incomplete: false, message: `Expected ',' or '}' at col ${c.pos + 1}` };
    }
    return { ok: false, incomplete: true, message: "Unclosed '{'" };
  }

  // @Action(...)
  if (ch === "@") {
    c.pos++;
    const name = readIdent(c);
    if (!name) {
      return { ok: false, incomplete: c.pos >= c.text.length, message: "Expected action name" };
    }
    skipWs(c);
    if (c.pos < c.text.length && c.text[c.pos] === "(") {
      c.pos++;
      const argsRes = readArgList(c, depth + 1);
      if (!argsRes.ok) return argsRes;
      return { ok: true, value: { $type: "action", name, args: argsRes.items } };
    }
    return { ok: true, value: { $type: "action", name, args: [] } };
  }

  // Identifier: keyword, Component(...), or binding reference
  const ident = readIdent(c);
  if (!ident) {
    return { ok: false, incomplete: false, message: `Unexpected token '${ch}'` };
  }
  if (ident === "true") return { ok: true, value: true };
  if (ident === "false") return { ok: true, value: false };
  if (ident === "null") return { ok: true, value: null };

  skipWs(c);
  if (c.pos < c.text.length && c.text[c.pos] === "(") {
    c.pos++;
    const argsRes = readArgList(c, depth + 1);
    if (!argsRes.ok) return argsRes;
    return { ok: true, value: { $type: "component", name: ident, args: argsRes.items } };
  }
  return { ok: true, value: { $type: "ref", name: ident } };
}

export function isOpenUiComponent(val: OpenUiValue | undefined): val is OpenUiComponentNode {
  return Boolean(
    val &&
      typeof val === "object" &&
      !Array.isArray(val) &&
      "$type" in val &&
      val.$type === "component",
  );
}

export function isOpenUiAction(val: OpenUiValue | undefined): val is OpenUiActionExpr {
  return Boolean(
    val &&
      typeof val === "object" &&
      !Array.isArray(val) &&
      "$type" in val &&
      val.$type === "action",
  );
}

export function isOpenUiRef(val: OpenUiValue | undefined): val is OpenUiRefExpr {
  return Boolean(
    val && typeof val === "object" && !Array.isArray(val) && "$type" in val && val.$type === "ref",
  );
}

function resolveValue(
  val: OpenUiValue,
  rawBindings: Readonly<Record<string, OpenUiValue>>,
  allowed: ReadonlySet<string> | undefined,
  diagnostics: OpenUiParseDiagnostic[],
  visiting: Set<string>,
  depth: number,
): OpenUiValue | null {
  if (depth > MAX_NESTING_DEPTH) return null;
  if (val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) {
    const out: OpenUiValue[] = [];
    for (const item of val) {
      const resolved = resolveValue(item, rawBindings, allowed, diagnostics, visiting, depth + 1);
      if (resolved !== null) out.push(resolved);
    }
    return out;
  }
  if (isOpenUiRef(val)) {
    if (visiting.has(val.name)) return null;
    const target = rawBindings[val.name];
    if (target === undefined) {
      diagnostics.push({
        line: 0,
        code: "unresolved_ref",
        message: `Unresolved reference '${val.name}'`,
      });
      return null;
    }
    visiting.add(val.name);
    const resolved = resolveValue(target, rawBindings, allowed, diagnostics, visiting, depth + 1);
    visiting.delete(val.name);
    if (resolved && isOpenUiComponent(resolved) && !resolved.id) {
      return { ...resolved, id: val.name };
    }
    return resolved;
  }
  if (isOpenUiAction(val)) {
    const args: OpenUiValue[] = [];
    for (const arg of val.args) {
      const r = resolveValue(arg, rawBindings, allowed, diagnostics, visiting, depth + 1);
      args.push(r ?? null);
    }
    return { $type: "action", name: val.name, args };
  }
  if (isOpenUiComponent(val)) {
    if (allowed && !allowed.has(val.name)) {
      diagnostics.push({
        line: 0,
        code: "disallowed_component",
        message: `Component '${val.name}' is not in the allowed whitelist`,
      });
      return null;
    }
    const args: OpenUiValue[] = [];
    for (const arg of val.args) {
      const r = resolveValue(arg, rawBindings, allowed, diagnostics, visiting, depth + 1);
      if (r !== null) args.push(r);
    }
    return {
      $type: "component",
      name: val.name,
      args,
      ...(val.id ? { id: val.id } : {}),
    };
  }
  const objOut: Record<string, OpenUiValue> = {};
  for (const [k, v] of Object.entries(val)) {
    const r = resolveValue(v, rawBindings, allowed, diagnostics, visiting, depth + 1);
    if (r !== null) objOut[k] = r;
  }
  return objOut;
}

/**
 * Parses OpenUI line-DSL source progressively. Safe for mid-stream partial strings.
 */
export function parseOpenUiStream(
  source: string,
  options: OpenUiParseOptions = {},
): OpenUiParseResult {
  const rootId = options.rootId ?? "root";
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const rawLines = source.split("\n");
  const lines = rawLines.slice(0, maxLines);
  const rawBindings: Record<string, OpenUiValue> = {};
  const diagnostics: OpenUiParseDiagnostic[] = [];
  let streamingIncomplete = false;

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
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
    if (!lhs) {
      diagnostics.push({ line: lineNo, code: "syntax_error", message: "Expected binding name" });
      continue;
    }
    skipWs(cursor);
    if (cursor.pos >= cursor.text.length) {
      if (isLastLine) streamingIncomplete = true;
      diagnostics.push({ line: lineNo, code: "incomplete_line", message: "Incomplete assignment" });
      continue;
    }
    if (cursor.text[cursor.pos] !== "=") {
      diagnostics.push({ line: lineNo, code: "syntax_error", message: "Expected '=' after name" });
      continue;
    }
    cursor.pos++;
    const expr = readExpr(cursor, 0);
    if (!expr.ok) {
      if (isLastLine && expr.incomplete) streamingIncomplete = true;
      diagnostics.push({
        line: lineNo,
        code: expr.incomplete ? "incomplete_line" : "syntax_error",
        message: expr.message,
      });
      continue;
    }
    skipWs(cursor);
    if (cursor.pos < cursor.text.length && cursor.text[cursor.pos] !== ";") {
      diagnostics.push({
        line: lineNo,
        code: "syntax_error",
        message: "Unexpected trailing characters",
      });
      continue;
    }
    rawBindings[lhs] = isOpenUiComponent(expr.value) ? { ...expr.value, id: lhs } : expr.value;
  }

  const resolvedBindings: Record<string, OpenUiValue> = {};
  for (const [k, v] of Object.entries(rawBindings)) {
    const resolved = resolveValue(
      v,
      rawBindings,
      options.allowedComponents,
      diagnostics,
      new Set([k]),
      0,
    );
    if (resolved !== null) resolvedBindings[k] = resolved;
  }

  const rootCandidate = resolvedBindings[rootId];
  const root = isOpenUiComponent(rootCandidate) ? rootCandidate : null;

  return {
    root,
    bindings: resolvedBindings,
    diagnostics,
    streamingIncomplete,
  };
}
