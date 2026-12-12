export type DiagramKind = "architecture" | "flow" | "tree";

export type DiagramDirection = "LR" | "TD";

export type DiagramGroupVariant = "stage" | "supply";

export type DiagramNodeKind = "default" | "focus" | "decision" | "muted";

export type DiagramEdgeStyle = "solid" | "dashed";

export type DiagramEdgeEmphasis = "spine" | "normal";

export type DiagramEdgeRole = "flow" | "supply" | "loop";

export interface DiagramGroupSpec {
  id: string;
  title: string;
  variant: DiagramGroupVariant;
  row?: number | undefined;
}

export interface DiagramNodeSpec {
  id: string;
  title: string;
  subtitle?: string | undefined;
  group?: string | undefined;
  kind: DiagramNodeKind;
  lane?: "main" | "sub" | undefined;
}

export interface DiagramEdgeSpec {
  from: string;
  to: string;
  label?: string | undefined;
  style: DiagramEdgeStyle;
  emphasis: DiagramEdgeEmphasis;
  role: DiagramEdgeRole;
}

export interface DiagramTreeNodeSpec {
  id: string;
  title: string;
  subtitle?: string | undefined;
  kind?: DiagramNodeKind | undefined;
  children: DiagramTreeNodeSpec[];
}

export interface DiagramSpec {
  type: DiagramKind;
  title?: string | undefined;
  direction: DiagramDirection;
  groups: DiagramGroupSpec[];
  nodes: DiagramNodeSpec[];
  edges: DiagramEdgeSpec[];
  root?: DiagramTreeNodeSpec | undefined;
}

export interface PositionedGroup {
  id: string;
  title: string;
  variant: DiagramGroupVariant;
  x: number;
  y: number;
  w: number;
  h: number;
  titleX: number;
  titleY: number;
}

export interface PositionedNode {
  id: string;
  title: string;
  subtitle?: string | undefined;
  titleLines: string[];
  subtitleLines: string[];
  group?: string | undefined;
  kind: DiagramNodeKind;
  depth?: number | undefined;
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

export interface PositionedEdge {
  id: string;
  from: string;
  to: string;
  label?: string | undefined;
  style: DiagramEdgeStyle;
  emphasis: DiagramEdgeEmphasis;
  role: DiagramEdgeRole;
  path: string;
  points: Array<[number, number]>;
  labelX?: number | undefined;
  labelY?: number | undefined;
  labelW?: number | undefined;
  labelH?: number | undefined;
  routeKind: "straight" | "curve" | "elbow";
  srcConn: [number, number];
  dstConn: [number, number];
}

export interface DiagramLayout {
  type: DiagramKind;
  title?: string | undefined;
  direction: DiagramDirection;
  width: number;
  height: number;
  groups: PositionedGroup[];
  nodes: PositionedNode[];
  edges: PositionedEdge[];
  root?: DiagramTreeNodeSpec | undefined;
}
