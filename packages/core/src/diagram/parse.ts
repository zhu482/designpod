import type {
  DiagramDirection,
  DiagramEdgeEmphasis,
  DiagramEdgeRole,
  DiagramEdgeSpec,
  DiagramEdgeStyle,
  DiagramGroupSpec,
  DiagramGroupVariant,
  DiagramKind,
  DiagramNodeKind,
  DiagramNodeSpec,
  DiagramSpec,
  DiagramTreeNodeSpec,
} from "./types.js";

const DIAGRAM_FENCE_LANGS = new Set(["diagram", "odb-diagram", "architecture", "arch-diagram"]);

/** True for a fenced block that carries a structured ODB diagram spec (```diagram). */
export function isDiagramFence(info: string | undefined | null): boolean {
  const lang = (info ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return DIAGRAM_FENCE_LANGS.has(lang);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(obj: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return undefined;
}

function stripJsonRelaxations(raw: string): string {
  // Remove // line comments outside double-quoted strings, and strip trailing commas before } or ].
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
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
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && raw[i + 1] === "/") {
      while (i < raw.length && raw[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, "$1");
}

function tryParseJson(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      return JSON.parse(stripJsonRelaxations(trimmed));
    } catch {
      return null;
    }
  }
}

function normalizeNodeKind(raw: string | undefined): DiagramNodeKind {
  const key = (raw ?? "").toLowerCase();
  if (
    key === "focus" ||
    key === "primary" ||
    key === "key" ||
    key === "milestone" ||
    key === "core"
  ) {
    return "focus";
  }
  if (
    key === "decision" ||
    key === "diamond" ||
    key === "branch" ||
    key === "condition" ||
    key === "gate"
  ) {
    return "decision";
  }
  if (
    key === "muted" ||
    key === "secondary" ||
    key === "auxiliary" ||
    key === "dashed" ||
    key === "loop" ||
    key === "supply" ||
    key === "fallback"
  ) {
    return "muted";
  }
  return "default";
}

function normalizeGroupVariant(raw: string | undefined): DiagramGroupVariant {
  const key = (raw ?? "").toLowerCase();
  if (
    key === "supply" ||
    key === "auxiliary" ||
    key === "dashed" ||
    key === "top" ||
    key === "support" ||
    key === "infra"
  ) {
    return "supply";
  }
  return "stage";
}

function normalizeEdgeStyle(raw: string | undefined, role: DiagramEdgeRole): DiagramEdgeStyle {
  const key = (raw ?? "").toLowerCase();
  if (key === "dashed" || key === "dotted" || key === "aux") return "dashed";
  if (key === "solid") return "solid";
  if (role === "supply" || role === "loop") return "dashed";
  return "solid";
}

function normalizeEdgeRole(raw: string | undefined): DiagramEdgeRole {
  const key = (raw ?? "").toLowerCase();
  if (key === "supply" || key === "feed" || key === "input") return "supply";
  if (key === "loop" || key === "feedback" || key === "retry" || key === "back") return "loop";
  return "flow";
}

function normalizeEdgeEmphasis(raw: string | undefined): DiagramEdgeEmphasis {
  const key = (raw ?? "").toLowerCase();
  if (
    key === "spine" ||
    key === "primary" ||
    key === "strong" ||
    key === "focus" ||
    key === "main"
  ) {
    return "spine";
  }
  return "normal";
}

function normalizeTreeNode(
  raw: unknown,
  counter: { next: number },
  seenIds: Set<string>,
): DiagramTreeNodeSpec | null {
  if (typeof raw === "string") {
    const title = raw.trim();
    if (!title) return null;
    let id = `t${++counter.next}`;
    while (seenIds.has(id)) id = `t${++counter.next}`;
    seenIds.add(id);
    return { id, title, children: [] };
  }
  const obj = asRecord(raw);
  if (!obj) return null;
  const title = readString(obj, "title", "label", "topic", "name");
  if (!title) return null;
  const subtitle = readString(obj, "subtitle", "desc", "note", "detail");
  const rawId = readString(obj, "id");
  let id = rawId && !seenIds.has(rawId) ? rawId : `t${++counter.next}`;
  while (seenIds.has(id)) id = `t${++counter.next}`;
  seenIds.add(id);
  const kindRaw = readString(obj, "kind", "variant", "type");
  const rawChildren = Array.isArray(obj.children)
    ? obj.children
    : Array.isArray(obj.items)
      ? obj.items
      : [];
  const children: DiagramTreeNodeSpec[] = [];
  for (const child of rawChildren) {
    const normalized = normalizeTreeNode(child, counter, seenIds);
    if (normalized) children.push(normalized);
  }
  return {
    id,
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(kindRaw ? { kind: normalizeNodeKind(kindRaw) } : {}),
    children,
  };
}

/**
 * Normalizes an already-parsed object (e.g. tool call arguments) into a DiagramSpec.
 */
export function normalizeDiagramSpec(parsed: unknown): DiagramSpec | null {
  const rootObj = asRecord(parsed);
  if (!rootObj) return null;

  const rawType = (
    readString(rootObj, "type", "diagramType", "diagram_type", "kind") ?? ""
  ).toLowerCase();
  const rawDir = (readString(rootObj, "direction", "dir") ?? "LR").toUpperCase();
  const direction: DiagramDirection = rawDir === "TD" || rawDir === "TB" ? "TD" : "LR";
  const title = readString(rootObj, "title", "name");

  // Tree / mindmap branch
  const rawTreeRoot = rootObj.root ?? rootObj.mindmap ?? rootObj.tree;
  if (rawTreeRoot || rawType === "tree" || rawType === "mindmap" || rawType === "mind") {
    const rootSource =
      rawTreeRoot ??
      (Array.isArray(rootObj.children) || Array.isArray(rootObj.items) ? rootObj : null);
    if (!rootSource) return null;
    const counter = { next: 0 };
    const seenIds = new Set<string>();
    const treeRoot = normalizeTreeNode(rootSource, counter, seenIds);
    if (!treeRoot) return null;
    return {
      type: "tree",
      ...(title ? { title } : {}),
      direction,
      groups: [],
      nodes: [],
      edges: [],
      root: treeRoot,
    };
  }

  // Flow / architecture branch
  const rawGroups = Array.isArray(rootObj.groups) ? rootObj.groups : [];
  const groups: DiagramGroupSpec[] = [];
  const groupIds = new Set<string>();
  for (let i = 0; i < rawGroups.length; i += 1) {
    const g = asRecord(rawGroups[i]);
    if (!g) continue;
    const id = readString(g, "id") ?? `g${i + 1}`;
    const gTitle = readString(g, "title", "label", "name") ?? id;
    if (groupIds.has(id)) continue;
    groupIds.add(id);
    const variant = normalizeGroupVariant(readString(g, "variant", "kind", "type", "lane"));
    const row = typeof g.row === "number" && Number.isFinite(g.row) ? Math.trunc(g.row) : undefined;
    groups.push({ id, title: gTitle, variant, ...(row !== undefined ? { row } : {}) });
  }

  const rawNodes = Array.isArray(rootObj.nodes) ? rootObj.nodes : [];
  const nodes: DiagramNodeSpec[] = [];
  const nodeIds = new Set<string>();
  for (let i = 0; i < rawNodes.length; i += 1) {
    const n = asRecord(rawNodes[i]);
    if (!n) continue;
    const id = readString(n, "id") ?? `n${i + 1}`;
    const nTitle = readString(n, "title", "label", "name");
    if (!nTitle || nodeIds.has(id)) continue;
    nodeIds.add(id);
    const subtitle = readString(n, "subtitle", "desc", "note", "detail");
    const group = readString(n, "group", "stage", "cluster");
    const kind = normalizeNodeKind(readString(n, "kind", "variant", "shape", "type"));
    const laneRaw = readString(n, "lane");
    const lane =
      laneRaw === "sub" || laneRaw === "secondary" || laneRaw === "bottom" ? "sub" : undefined;
    nodes.push({
      id,
      title: nTitle,
      ...(subtitle ? { subtitle } : {}),
      ...(group && groupIds.has(group) ? { group } : {}),
      kind,
      ...(lane ? { lane } : {}),
    });
  }

  if (nodes.length === 0) return null;

  const rawEdges = Array.isArray(rootObj.edges)
    ? rootObj.edges
    : Array.isArray(rootObj.links)
      ? rootObj.links
      : [];
  const edges: DiagramEdgeSpec[] = [];
  for (const item of rawEdges) {
    const e = asRecord(item);
    if (!e) continue;
    const from = readString(e, "from", "source", "src");
    const to = readString(e, "to", "target", "dst");
    if (!from || !to || from === to || !nodeIds.has(from) || !nodeIds.has(to)) continue;
    const label = readString(e, "label", "text");
    const role = normalizeEdgeRole(readString(e, "role", "kind"));
    const style = normalizeEdgeStyle(
      readString(e, "style", "line", "stroke", "stroke_style", "strokeStyle"),
      role,
    );
    const emphasis = normalizeEdgeEmphasis(readString(e, "emphasis", "weight"));
    edges.push({
      from,
      to,
      ...(label ? { label } : {}),
      style,
      emphasis,
      role,
    });
  }

  const type: DiagramKind =
    rawType === "architecture" || rawType === "arch" || rawType === "system" || groups.length > 0
      ? "architecture"
      : "flow";

  return {
    type,
    ...(title ? { title } : {}),
    direction,
    groups,
    nodes,
    edges,
  };
}

/**
 * Parses a structured JSON diagram specification into a clean normalized DiagramSpec.
 * Returns null when the source is incomplete or invalid (e.g. mid-stream or not valid JSON).
 */
export function parseDiagramSpec(source: string): DiagramSpec | null {
  return normalizeDiagramSpec(tryParseJson(source));
}
