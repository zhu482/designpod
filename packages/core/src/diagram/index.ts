import { layoutDiagram } from "./layout.js";
import { parseDiagramSpec } from "./parse.js";
import { renderDiagramSvg } from "./render-svg.js";
import { parseStreamingDiagramSpec } from "./stream-parse.js";
import { compileDiagramToWhiteboardJson, mergeDiagramIntoWhiteboardJson } from "./to-whiteboard.js";
import type { DiagramLayout, DiagramSpec, DiagramTreeNodeSpec } from "./types.js";

export { layoutDiagram } from "./layout.js";
export { isDiagramFence, normalizeDiagramSpec, parseDiagramSpec } from "./parse.js";
export { renderDiagramSvg } from "./render-svg.js";
export {
  closeIncompleteJsonObject,
  isStructuredDiagramSource,
  parseLineDiagramSpec,
  parseStreamingDiagramSpec,
} from "./stream-parse.js";
export type { MergeDiagramWhiteboardResult } from "./to-whiteboard.js";
export {
  compileDiagramToWhiteboardJson,
  mergeDiagramIntoWhiteboardJson,
} from "./to-whiteboard.js";
export type {
  DiagramDirection,
  DiagramEdgeEmphasis,
  DiagramEdgeRole,
  DiagramEdgeSpec,
  DiagramEdgeStyle,
  DiagramGroupSpec,
  DiagramGroupVariant,
  DiagramKind,
  DiagramLayout,
  DiagramNodeKind,
  DiagramNodeSpec,
  DiagramSpec,
  DiagramTreeNodeSpec,
  PositionedEdge,
  PositionedGroup,
  PositionedNode,
} from "./types.js";

export interface RenderedDiagramBundle {
  spec: DiagramSpec;
  layout: DiagramLayout;
  svg: string;
  title?: string | undefined;
  buildWhiteboardJson: () => string;
}

function compileDiagramBundle(spec: DiagramSpec): RenderedDiagramBundle {
  const layout = layoutDiagram(spec);
  const svg = renderDiagramSvg(layout);
  return {
    spec,
    layout,
    svg,
    ...(spec.title ? { title: spec.title } : {}),
    buildWhiteboardJson: () => compileDiagramToWhiteboardJson(spec, layout),
  };
}

/**
 * End-to-end synchronous compiler from a structured ```diagram block (JSON or OpenUI line-DSL) to
 * deterministic layout + high-craft Ethereal Mist SVG + lazy native editable whiteboard JSON.
 */
export function renderStructuredDiagram(source: string): RenderedDiagramBundle | null {
  const spec = parseDiagramSpec(source) ?? parseStreamingDiagramSpec(source);
  if (!spec) return null;
  return compileDiagramBundle(spec);
}

/**
 * Streaming-safe compiler for live diagram rendering while tokens are still arriving.
 * Accepts partial JSON or OpenUI line-DSL, returning null only before the first node completes.
 */
export function renderStreamingStructuredDiagram(source: string): RenderedDiagramBundle | null {
  const spec = parseStreamingDiagramSpec(source);
  if (!spec) return null;
  return compileDiagramBundle(spec);
}

function buildOutlineTreeFromMarkdown(title: string, rawMarkdown: string): DiagramTreeNodeSpec {
  let seq = 0;
  const nextId = () => `wf-tree-${++seq}`;
  const root: DiagramTreeNodeSpec = {
    id: nextId(),
    title: title.trim() || "Whiteboard",
    children: [],
  };
  const lines = rawMarkdown
    .split(/\r?\n/)
    .map((line) => line.replace(/\t/g, "  "))
    .filter((line) => line.trim().length > 0 && !/^\s*```/.test(line));

  let currentSection: DiagramTreeNodeSpec | null = null;
  const listStack: Array<{ indent: number; node: DiagramTreeNodeSpec }> = [];

  for (const rawLine of lines) {
    const headingMatch = rawLine.match(/^\s*(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]?.length ?? 1;
      const text = (headingMatch[2] ?? "").replace(/\*\*/g, "").trim();
      if (!text) continue;
      if (level === 1 && root.children.length === 0) {
        root.title = text;
        continue;
      }
      const section: DiagramTreeNodeSpec = { id: nextId(), title: text.slice(0, 48), children: [] };
      root.children.push(section);
      currentSection = section;
      listStack.length = 0;
      continue;
    }
    const bulletMatch = rawLine.match(/^(\s*)(?:[-*+]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      const indent = bulletMatch[1]?.length ?? 0;
      const text = (bulletMatch[2] ?? "").replace(/\*\*/g, "").trim();
      if (!text) continue;
      const node: DiagramTreeNodeSpec = { id: nextId(), title: text.slice(0, 48), children: [] };
      while (listStack.length > 0 && listStack[listStack.length - 1]!.indent >= indent) {
        listStack.pop();
      }
      const parent =
        listStack.length > 0 ? listStack[listStack.length - 1]!.node : (currentSection ?? root);
      parent.children.push(node);
      listStack.push({ indent, node });
    }
  }

  if (root.children.length === 0) {
    const fallbackLines = lines
      .map((l) => l.replace(/^[#>*\-\d.\s]+/, "").trim())
      .filter(Boolean)
      .slice(0, 8);
    for (const item of fallbackLines) {
      root.children.push({ id: nextId(), title: item.slice(0, 48), children: [] });
    }
  }
  return root;
}

/**
 * Compiles either a structured diagram block or a plain Markdown outline into a native
 * `.reasoning.json` whiteboard document.
 */
export function compileMarkdownToWhiteboardJson(title: string, rawContent: string): string {
  const trimmed = rawContent.trim();
  const fenced = trimmed.match(/```(?:diagram|json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? trimmed;
  const parsedSpec = parseDiagramSpec(fenced);
  const spec: DiagramSpec = parsedSpec ?? {
    type: "tree",
    direction: "LR",
    title: title.trim() || "Whiteboard",
    groups: [],
    nodes: [],
    edges: [],
    root: buildOutlineTreeFromMarkdown(title, rawContent),
  };
  const layout = layoutDiagram(spec);
  return mergeDiagramIntoWhiteboardJson("", spec, layout, {
    replaceBoard: true,
    title: title.trim() || spec.title,
    markdown: rawContent,
  }).json;
}
