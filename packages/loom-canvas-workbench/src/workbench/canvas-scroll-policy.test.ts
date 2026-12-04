// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { canInnerCanvasElementScroll } from "./canvas-scroll-policy";

function setScrollMetrics(
  el: HTMLElement,
  metrics: {
    clientHeight?: number;
    scrollHeight?: number;
    clientWidth?: number;
    scrollWidth?: number;
  },
) {
  if (metrics.clientHeight !== undefined) {
    Object.defineProperty(el, "clientHeight", { value: metrics.clientHeight, configurable: true });
  }
  if (metrics.scrollHeight !== undefined) {
    Object.defineProperty(el, "scrollHeight", { value: metrics.scrollHeight, configurable: true });
  }
  if (metrics.clientWidth !== undefined) {
    Object.defineProperty(el, "clientWidth", { value: metrics.clientWidth, configurable: true });
  }
  if (metrics.scrollWidth !== undefined) {
    Object.defineProperty(el, "scrollWidth", { value: metrics.scrollWidth, configurable: true });
  }
}

function buildCanvasCard(options: {
  selected?: boolean;
  overflowY?: string;
  overflowX?: string;
  clientHeight?: number;
  scrollHeight?: number;
  clientWidth?: number;
  scrollWidth?: number;
  wheelCapture?: "selected" | "always";
  tag?: "div" | "textarea";
}) {
  const root = document.createElement("div");
  root.className = "xy-flow-host";
  const node = document.createElement("div");
  node.className = options.selected ? "react-flow__node selected" : "react-flow__node";
  const scroller = document.createElement(options.tag ?? "div");
  if (options.overflowY) scroller.style.overflowY = options.overflowY;
  if (options.overflowX) scroller.style.overflowX = options.overflowX;
  if (options.wheelCapture)
    scroller.setAttribute("data-canvas-wheel-capture", options.wheelCapture);
  setScrollMetrics(scroller, {
    clientHeight: options.clientHeight ?? 300,
    scrollHeight: options.scrollHeight ?? 300,
    clientWidth: options.clientWidth ?? 400,
    scrollWidth: options.scrollWidth ?? 400,
  });
  const leaf = document.createElement("span");
  scroller.append(leaf);
  node.append(scroller);
  root.append(node);
  document.body.append(root);
  return { root, node, scroller, target: options.tag === "textarea" ? scroller : leaf };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("unified canvas scroll policy", () => {
  it("never steals wheel scroll on unselected cards even when content overflows", () => {
    const { root, target } = buildCanvasCard({
      selected: false,
      overflowY: "auto",
      clientHeight: 300,
      scrollHeight: 1200,
    });
    expect(canInnerCanvasElementScroll(root, target, 0, 40)).toBe(false);
    expect(canInnerCanvasElementScroll(root, target, 0, -40)).toBe(false);
  });

  it("allows vertical scroll inside any selected overflowing card (text, design system, storyboard, table, etc.)", () => {
    const { root, target } = buildCanvasCard({
      selected: true,
      overflowY: "auto",
      clientHeight: 300,
      scrollHeight: 1200,
    });
    expect(canInnerCanvasElementScroll(root, target, 0, 40)).toBe(true);
    expect(canInnerCanvasElementScroll(root, target, 0, -40)).toBe(true);
    // Horizontal pan still flows to the canvas when the card only overflows vertically.
    expect(canInnerCanvasElementScroll(root, target, 60, 5)).toBe(false);
  });

  it("allows horizontal scroll inside selected wide cards (table, clip timeline, history stack)", () => {
    const { root, target } = buildCanvasCard({
      selected: true,
      overflowX: "auto",
      clientWidth: 400,
      scrollWidth: 1100,
    });
    expect(canInnerCanvasElementScroll(root, target, 35, 0)).toBe(true);
    expect(canInnerCanvasElementScroll(root, target, -35, 0)).toBe(true);
    expect(canInnerCanvasElementScroll(root, target, 0, 35)).toBe(false);
  });

  it("falls through to canvas panning on selected short cards without overflow", () => {
    const { root, target } = buildCanvasCard({
      selected: true,
      overflowY: "auto",
      clientHeight: 300,
      scrollHeight: 280,
    });
    expect(canInnerCanvasElementScroll(root, target, 0, 40)).toBe(false);
  });

  it("supports explicit selected wheel capture surfaces like live browser stage only when selected", () => {
    const unselected = buildCanvasCard({ selected: false, wheelCapture: "selected" });
    expect(canInnerCanvasElementScroll(unselected.root, unselected.target, 0, 30)).toBe(false);

    const selected = buildCanvasCard({ selected: true, wheelCapture: "selected" });
    expect(canInnerCanvasElementScroll(selected.root, selected.target, 0, 30)).toBe(true);
  });

  it("allows scrolling an actively focused textarea inside a card and yields to space-panning", () => {
    const { root, scroller } = buildCanvasCard({
      selected: false,
      tag: "textarea",
      overflowY: "auto",
      clientHeight: 160,
      scrollHeight: 600,
    });
    expect(canInnerCanvasElementScroll(root, scroller, 0, 25)).toBe(false);
    scroller.focus();
    expect(canInnerCanvasElementScroll(root, scroller, 0, 25)).toBe(true);

    root.classList.add("is-space-panning");
    expect(canInnerCanvasElementScroll(root, scroller, 0, 25)).toBe(false);
  });
});
