export type SourceEmblemPrimitive =
  | {
      readonly kind: "rect";
      readonly x?: number;
      readonly y?: number;
      readonly width: number;
      readonly height: number;
      readonly rx?: number;
      readonly fill: string;
    }
  | {
      readonly kind: "circle";
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly fill?: string;
      readonly stroke?: string;
      readonly strokeWidth?: number;
      readonly strokeOpacity?: number;
    }
  | {
      readonly kind: "ellipse";
      readonly cx: number;
      readonly cy: number;
      readonly rx: number;
      readonly ry: number;
      readonly fill: string;
    }
  | {
      readonly kind: "path";
      readonly d: string;
      readonly fill?: string;
      readonly stroke?: string;
      readonly strokeWidth?: number;
      readonly strokeLinecap?: "round" | "butt" | "square";
      readonly strokeLinejoin?: "round" | "miter" | "bevel";
    };

/**
 * Curated third-party media brand emblems (32x32 viewBox) for design & AI daily sources.
 */
export const NEWS_SOURCE_EMBLEMS: Record<string, readonly SourceEmblemPrimitive[]> = {
  sidebar: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#18191C" },
    { kind: "rect", x: 8, y: 9, width: 16, height: 2, rx: 1, fill: "#FFFFFF" },
    { kind: "rect", x: 8, y: 13, width: 12, height: 2, rx: 1, fill: "#A5B4FC" },
    { kind: "rect", x: 8, y: 17, width: 16, height: 2, rx: 1, fill: "#FFFFFF" },
    { kind: "rect", x: 8, y: 21, width: 10, height: 2, rx: 1, fill: "#F0B699" },
  ],
  designobserver: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#F3F2EE" },
    { kind: "circle", cx: 16, cy: 16, r: 7.5, stroke: "#1F2328", strokeWidth: 2.2 },
    { kind: "circle", cx: 16, cy: 16, r: 2.5, fill: "#E05A47" },
  ],
  itsnicethat: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#FFF0EB" },
    { kind: "circle", cx: 12, cy: 13, r: 1.5, fill: "#141518" },
    { kind: "circle", cx: 20, cy: 13, r: 1.5, fill: "#141518" },
    {
      kind: "path",
      d: "M11 18.5C12.3 21 14 22 16 22C18 22 19.7 21 21 18.5",
      stroke: "#E85D3F",
      strokeWidth: 2,
      strokeLinecap: "round",
    },
  ],
  nng: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#C41E3A" },
    {
      kind: "path",
      d: "M8.5 21V11H10.8L15.2 17.6V11H17.3V21H15.1L10.6 14.3V21H8.5Z",
      fill: "#FFFFFF",
    },
    { kind: "path", d: "M19.5 21L22.8 11H24.6L21.3 21H19.5Z", fill: "#FFD6DC" },
  ],
  smashing: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#D33A2C" },
    {
      kind: "path",
      d: "M19.8 12.2C19.8 10.9 18.4 10 16.2 10C13.9 10 12.4 11 12.4 12.6C12.4 14.1 13.7 14.7 16.5 15.2C19.8 15.8 21.5 16.9 21.5 19.3C21.5 21.8 19.2 23 16 23C12.8 23 10.7 21.7 10.5 19.3H13C13.2 20.5 14.4 21.1 16.1 21.1C17.9 21.1 19 20.4 19 19.3C19 18.1 18 17.5 15.3 17C12 16.4 10 15.3 10 12.7C10 10.1 12.5 8.2 16.2 8.2C19.7 8.2 22 9.8 22.2 12.2H19.8Z",
      fill: "#FFFFFF",
    },
  ],
  heydesigner: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#2563EB" },
    {
      kind: "path",
      d: "M9.5 10V22M9.5 16H16.5M16.5 10V22",
      stroke: "#FFFFFF",
      strokeWidth: 2.2,
      strokeLinecap: "round",
    },
    { kind: "circle", cx: 22, cy: 19.5, r: 2.5, fill: "#93C5FD" },
  ],
  uxc: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#141518" },
    {
      kind: "path",
      d: "M9.5 11V17.5C9.5 19.7 11.1 21 13.2 21C15.3 21 16.9 19.7 16.9 17.5V11",
      stroke: "#FFFFFF",
      strokeWidth: 2,
      strokeLinecap: "round",
    },
    {
      kind: "path",
      d: "M20 11L24 21M24 11L20 21",
      stroke: "#C7BEDB",
      strokeWidth: 2,
      strokeLinecap: "round",
    },
  ],
  muzli: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#4F46E5" },
    {
      kind: "path",
      d: "M8.5 21.5V10.5L13.5 17.5L18.5 10.5V21.5",
      stroke: "#FFFFFF",
      strokeWidth: 2.2,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
    { kind: "circle", cx: 23, cy: 19.5, r: 2, fill: "#F0B699" },
  ],
  creativereview: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#F4F2F7" },
    {
      kind: "path",
      d: "M18.5 11.5C17.2 10.5 15.2 10.5 13.6 11.6C11.7 12.9 11.2 15.6 12.1 17.9C13 20.2 15.6 21.3 18.2 20.5",
      stroke: "#141518",
      strokeWidth: 2.2,
      strokeLinecap: "round",
    },
    { kind: "circle", cx: 21.5, cy: 16, r: 2, fill: "#141518" },
  ],
  printmag: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#1F2937" },
    {
      kind: "path",
      d: "M12 22V10H17.2C19.5 10 21 11.3 21 13.4C21 15.5 19.5 16.8 17.2 16.8H12",
      stroke: "#FFFFFF",
      strokeWidth: 2.2,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
  ],
  designweek: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#0F766E" },
    {
      kind: "path",
      d: "M8.5 12L11.2 20L14 13.5L16.8 20L19.5 12",
      stroke: "#FFFFFF",
      strokeWidth: 2,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
    { kind: "circle", cx: 23, cy: 19.5, r: 1.5, fill: "#99F6E4" },
  ],
  fastco: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#111827" },
    {
      kind: "path",
      d: "M10.5 21V11H17.5M10.5 16H16",
      stroke: "#FFFFFF",
      strokeWidth: 2.2,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
    {
      kind: "path",
      d: "M22.5 12.5C21.5 11.5 19.8 11.5 18.8 12.6C17.8 13.7 17.8 18.3 18.8 19.4C19.8 20.5 21.5 20.5 22.5 19.5",
      stroke: "#9CA3AF",
      strokeWidth: 2,
      strokeLinecap: "round",
    },
  ],
  designlobster: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#FFF1F2" },
    {
      kind: "path",
      d: "M11 19C11 14.5 13.5 11.5 16 11.5C18.5 11.5 21 14.5 21 19",
      stroke: "#E11D48",
      strokeWidth: 2,
      strokeLinecap: "round",
    },
    { kind: "circle", cx: 16, cy: 18.5, r: 2.5, fill: "#E11D48" },
  ],
  "medium-uxdesign": [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#F5F5F7" },
    { kind: "circle", cx: 11, cy: 16, r: 4, fill: "#141518" },
    { kind: "ellipse", cx: 18, cy: 16, rx: 2.2, ry: 3.8, fill: "#141518" },
    { kind: "ellipse", cx: 22.5, cy: 16, rx: 1, ry: 3.5, fill: "#141518" },
  ],
  "medium-proddesign": [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#18191C" },
    { kind: "circle", cx: 11, cy: 16, r: 4, fill: "#FFFFFF" },
    { kind: "ellipse", cx: 18, cy: 16, rx: 2.2, ry: 3.8, fill: "#C7BEDB" },
    { kind: "ellipse", cx: 22.5, cy: 16, rx: 1, ry: 3.5, fill: "#F0B699" },
  ],
  woshipm: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#EFF6FF" },
    { kind: "circle", cx: 16, cy: 13, r: 3, fill: "#2563EB" },
    {
      kind: "path",
      d: "M10.5 22C10.5 19.2 13 17.5 16 17.5C19 17.5 21.5 19.2 21.5 22",
      stroke: "#2563EB",
      strokeWidth: 2.2,
      strokeLinecap: "round",
    },
  ],
  uisdc: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#FF6A3D" },
    {
      kind: "path",
      d: "M11 11V17.2C11 19.8 13.1 21.5 16 21.5C18.9 21.5 21 19.8 21 17.2V11",
      stroke: "#FFFFFF",
      strokeWidth: 2.4,
      strokeLinecap: "round",
    },
  ],
  zcool: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#FFE033" },
    {
      kind: "path",
      d: "M10.5 11.5H21.5L10.5 20.5H21.5",
      stroke: "#141518",
      strokeWidth: 2.4,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
  ],
  learnprompt: [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#141518" },
    { kind: "circle", cx: 16, cy: 16, r: 6, stroke: "#C7BEDB", strokeWidth: 1.6 },
    { kind: "circle", cx: 16, cy: 16, r: 2.2, fill: "#F0B699" },
    {
      kind: "path",
      d: "M16 10V13.5",
      stroke: "#FFFFFF",
      strokeWidth: 1.6,
      strokeLinecap: "round",
    },
  ],
  "agents-radar": [
    { kind: "rect", width: 32, height: 32, rx: 8, fill: "#0F172A" },
    {
      kind: "circle",
      cx: 16,
      cy: 16,
      r: 7.5,
      stroke: "#38BDF8",
      strokeWidth: 1.4,
      strokeOpacity: 0.45,
    },
    { kind: "circle", cx: 16, cy: 16, r: 4.2, stroke: "#F0B699", strokeWidth: 1.5 },
    {
      kind: "path",
      d: "M16 16L21.5 11.5",
      stroke: "#38BDF8",
      strokeWidth: 1.8,
      strokeLinecap: "round",
    },
    { kind: "circle", cx: 16, cy: 16, r: 1.8, fill: "#FFFFFF" },
  ],
};
