import { layoutDiagram } from "./layout.js";
import { parseDiagramSpec } from "./parse.js";
import { renderDiagramSvg } from "./render-svg.js";
import { compileDiagramToWhiteboardJson } from "./to-whiteboard.js";
import type { DiagramLayout, DiagramSpec } from "./types.js";

export { isDiagramFence, normalizeDiagramSpec, parseDiagramSpec } from "./parse.js";
export { layoutDiagram } from "./layout.js";
export { renderDiagramSvg } from "./render-svg.js";
export {
  compileDiagramToWhiteboardJson,
  mergeDiagramIntoWhiteboardJson,
} from "./to-whiteboard.js";
export type { MergeDiagramWhiteboardResult } from "./to-whiteboard.js";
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

/**
 * End-to-end synchronous compiler from a structured ```diagram JSON block to
 * deterministic layout + high-craft Ethereal Mist SVG + lazy native editable whiteboard JSON.
 */
export function renderStructuredDiagram(source: string): RenderedDiagramBundle | null {
  const spec = parseDiagramSpec(source);
  if (!spec) return null;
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
