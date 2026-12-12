export interface ChildGeometryInput {
  readonly rect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly isAbsolute: boolean;
  readonly flexGrow: number;
  readonly alignSelf?: string;
}

export interface AutoLayoutChildSpec {
  readonly positioning: "AUTO" | "ABSOLUTE";
  readonly stackChildPrimaryGrow?: number;
  readonly stackChildAlignSelf?: "AUTO" | "STRETCH" | "CENTER" | "MIN" | "MAX";
}

export interface InferredContainerLayout {
  readonly stackMode: "NONE" | "HORIZONTAL" | "VERTICAL";
  readonly stackSpacing?: number;
  readonly stackHorizontalPadding?: number;
  readonly stackVerticalPadding?: number;
  readonly stackPaddingRight?: number;
  readonly stackPaddingBottom?: number;
  readonly stackPrimarySizing?: "FIXED";
  readonly stackCounterSizing?: "FIXED";
  readonly stackPrimaryAlignItems?: "MIN" | "CENTER" | "MAX" | "SPACE_BETWEEN";
  readonly stackCounterAlignItems?: "MIN" | "CENTER" | "MAX";
  readonly childSpecs: readonly AutoLayoutChildSpec[];
}

const GEOMETRY_TOLERANCE_PX = 3;

function noAutoLayout(children: readonly ChildGeometryInput[]): InferredContainerLayout {
  return {
    stackMode: "NONE",
    childSpecs: children.map(() => ({ positioning: "ABSOLUTE" })),
  };
}

function mapJustify(raw: string): "MIN" | "CENTER" | "MAX" | "SPACE_BETWEEN" {
  switch (raw.trim().toLowerCase()) {
    case "center":
      return "CENTER";
    case "flex-end":
    case "end":
    case "right":
      return "MAX";
    case "space-between":
      return "SPACE_BETWEEN";
    default:
      return "MIN";
  }
}

function mapAlign(raw: string): "MIN" | "CENTER" | "MAX" {
  switch (raw.trim().toLowerCase()) {
    case "center":
      return "CENTER";
    case "flex-end":
    case "end":
      return "MAX";
    default:
      return "MIN";
  }
}

/**
 * Infers Figma Auto Layout for a DOM container and accepts it ONLY if
 * simulating Figma's box model reproduces every in-flow child's browser
 * `(x, y)` coordinates within `<= 3px`.
 */
export function inferVerifiedAutoLayout(
  containerStyle: CSSStyleDeclaration,
  containerRect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  children: readonly ChildGeometryInput[],
): InferredContainerLayout {
  if (children.length === 0) {
    return noAutoLayout(children);
  }

  const inFlowIndices: number[] = [];
  for (let i = 0; i < children.length; i += 1) {
    if (!children[i]!.isAbsolute) inFlowIndices.push(i);
  }
  if (inFlowIndices.length === 0) {
    return noAutoLayout(children);
  }

  const display = containerStyle.display.trim().toLowerCase();
  const isFlex = display === "flex" || display === "inline-flex";
  const isBlock = display === "block" || display === "flow-root" || display === "inline-block";
  if (!isFlex && !isBlock) {
    return noAutoLayout(children);
  }

  const flexDir = (containerStyle.flexDirection || "row").trim().toLowerCase();
  if (isFlex && (flexDir === "row-reverse" || flexDir === "column-reverse")) {
    return noAutoLayout(children);
  }

  const mode: "HORIZONTAL" | "VERTICAL" = isFlex
    ? flexDir === "column"
      ? "VERTICAL"
      : "HORIZONTAL"
    : "VERTICAL";

  const borderLeft =
    containerStyle.borderLeftStyle !== "none"
      ? Math.max(0, Number.parseFloat(containerStyle.borderLeftWidth) || 0)
      : 0;
  const borderRight =
    containerStyle.borderRightStyle !== "none"
      ? Math.max(0, Number.parseFloat(containerStyle.borderRightWidth) || 0)
      : 0;
  const borderTop =
    containerStyle.borderTopStyle !== "none"
      ? Math.max(0, Number.parseFloat(containerStyle.borderTopWidth) || 0)
      : 0;
  const borderBottom =
    containerStyle.borderBottomStyle !== "none"
      ? Math.max(0, Number.parseFloat(containerStyle.borderBottomWidth) || 0)
      : 0;

  const padLeft = Math.max(0, Number.parseFloat(containerStyle.paddingLeft) || 0) + borderLeft;
  const padRight = Math.max(0, Number.parseFloat(containerStyle.paddingRight) || 0) + borderRight;
  const padTop = Math.max(0, Number.parseFloat(containerStyle.paddingTop) || 0) + borderTop;
  const padBottom =
    Math.max(0, Number.parseFloat(containerStyle.paddingBottom) || 0) + borderBottom;

  const inFlowChildren = inFlowIndices.map((idx) => children[idx]!);

  // Check strict non-overlapping monotone progression along the primary axis.
  const gaps: number[] = [];
  for (let i = 0; i < inFlowChildren.length; i += 1) {
    const cur = inFlowChildren[i]!;
    if (i > 0) {
      const prev = inFlowChildren[i - 1]!;
      const prevEnd =
        mode === "HORIZONTAL" ? prev.rect.x + prev.rect.width : prev.rect.y + prev.rect.height;
      const curStart = mode === "HORIZONTAL" ? cur.rect.x : cur.rect.y;
      const gap = curStart - prevEnd;
      if (gap < -1.5) {
        return noAutoLayout(children);
      }
      gaps.push(Math.max(0, gap));
    }
  }

  // Single-child padded wrapper (buttons, badges, pills, inputs) uses measured insets.
  if (inFlowChildren.length === 1) {
    const only = inFlowChildren[0]!;
    const relLeft = only.rect.x - containerRect.x;
    const relTop = only.rect.y - containerRect.y;
    const relRight = containerRect.x + containerRect.width - (only.rect.x + only.rect.width);
    const relBottom = containerRect.y + containerRect.height - (only.rect.y + only.rect.height);

    if (relLeft < -1 || relTop < -1 || relRight < -1 || relBottom < -1) {
      return noAutoLayout(children);
    }

    const effLeft = Math.max(0, Math.round(relLeft));
    const effTop = Math.max(0, Math.round(relTop));
    const effRight = Math.max(0, Math.round(relRight));
    const effBottom = Math.max(0, Math.round(relBottom));

    const justify = isFlex ? mapJustify(containerStyle.justifyContent) : "MIN";
    const align = isFlex ? mapAlign(containerStyle.alignItems) : "MIN";

    // Simulate single child position inside Figma frame.
    const innerW = Math.max(0, containerRect.width - effLeft - effRight);
    const innerH = Math.max(0, containerRect.height - effTop - effBottom);
    let simX = effLeft;
    let simY = effTop;
    if (mode === "HORIZONTAL") {
      if (justify === "CENTER") simX = effLeft + (innerW - only.rect.width) / 2;
      else if (justify === "MAX") simX = containerRect.width - effRight - only.rect.width;
      if (align === "CENTER") simY = effTop + (innerH - only.rect.height) / 2;
      else if (align === "MAX") simY = containerRect.height - effBottom - only.rect.height;
    } else {
      if (justify === "CENTER") simY = effTop + (innerH - only.rect.height) / 2;
      else if (justify === "MAX") simY = containerRect.height - effBottom - only.rect.height;
      if (align === "CENTER") simX = effLeft + (innerW - only.rect.width) / 2;
      else if (align === "MAX") simX = containerRect.width - effRight - only.rect.width;
    }

    if (
      Math.abs(simX - relLeft) > GEOMETRY_TOLERANCE_PX ||
      Math.abs(simY - relTop) > GEOMETRY_TOLERANCE_PX
    ) {
      // Fall back to explicit MIN insets which reproduce relLeft/relTop within 1px.
      return {
        stackMode: mode,
        stackSpacing: 0,
        stackHorizontalPadding: effLeft,
        stackVerticalPadding: effTop,
        stackPaddingRight: effRight,
        stackPaddingBottom: effBottom,
        stackPrimarySizing: "FIXED",
        stackCounterSizing: "FIXED",
        stackPrimaryAlignItems: "MIN",
        stackCounterAlignItems: "MIN",
        childSpecs: children.map((child) => ({
          positioning: child.isAbsolute ? "ABSOLUTE" : "AUTO",
        })),
      };
    }

    return {
      stackMode: mode,
      stackSpacing: 0,
      stackHorizontalPadding: effLeft,
      stackVerticalPadding: effTop,
      stackPaddingRight: effRight,
      stackPaddingBottom: effBottom,
      stackPrimarySizing: "FIXED",
      stackCounterSizing: "FIXED",
      stackPrimaryAlignItems: justify,
      stackCounterAlignItems: align,
      childSpecs: children.map((child) => ({
        positioning: child.isAbsolute ? "ABSOLUTE" : "AUTO",
        ...(child.flexGrow > 0 ? { stackChildPrimaryGrow: child.flexGrow } : {}),
      })),
    };
  }

  // Multi-child container: verify uniform gap (or CSS gap / space-between) and simulate coordinates.
  const firstGap = gaps[0] ?? 0;
  const maxGapDiff = gaps.reduce((acc, g) => Math.max(acc, Math.abs(g - firstGap)), 0);
  if (maxGapDiff > GEOMETRY_TOLERANCE_PX) {
    return noAutoLayout(children);
  }

  const justify = isFlex ? mapJustify(containerStyle.justifyContent) : "MIN";
  const align = isFlex ? mapAlign(containerStyle.alignItems) : "MIN";
  const cssGap = isFlex
    ? Number.parseFloat(
        mode === "HORIZONTAL"
          ? containerStyle.columnGap || containerStyle.gap
          : containerStyle.rowGap || containerStyle.gap,
      ) || 0
    : 0;
  const stackSpacing = justify === "SPACE_BETWEEN" ? Math.round(cssGap) : Math.round(firstGap);

  const innerW = Math.max(0, containerRect.width - padLeft - padRight);
  const innerH = Math.max(0, containerRect.height - padTop - padBottom);
  const totalPrimaryChildren = inFlowChildren.reduce(
    (sum, ch) => sum + (mode === "HORIZONTAL" ? ch.rect.width : ch.rect.height),
    0,
  );
  const totalWithGaps =
    totalPrimaryChildren + Math.max(0, inFlowChildren.length - 1) * stackSpacing;
  const innerPrimary = mode === "HORIZONTAL" ? innerW : innerH;

  let cursorPrimary = mode === "HORIZONTAL" ? padLeft : padTop;
  let effectiveStepGap = stackSpacing;
  if (justify === "CENTER") {
    cursorPrimary += (innerPrimary - totalWithGaps) / 2;
  } else if (justify === "MAX") {
    cursorPrimary += innerPrimary - totalWithGaps;
  } else if (justify === "SPACE_BETWEEN" && inFlowChildren.length > 1) {
    effectiveStepGap = Math.max(
      stackSpacing,
      (innerPrimary - totalPrimaryChildren) / (inFlowChildren.length - 1),
    );
  }

  const childSpecs: AutoLayoutChildSpec[] = children.map((child) => ({
    positioning: child.isAbsolute ? "ABSOLUTE" : "AUTO",
  }));

  for (let i = 0; i < inFlowChildren.length; i += 1) {
    const child = inFlowChildren[i]!;
    const actualRelX = child.rect.x - containerRect.x;
    const actualRelY = child.rect.y - containerRect.y;

    const childPrimarySize = mode === "HORIZONTAL" ? child.rect.width : child.rect.height;
    const childCounterSize = mode === "HORIZONTAL" ? child.rect.height : child.rect.width;
    const innerCounter = mode === "HORIZONTAL" ? innerH : innerW;
    const padCounterStart = mode === "HORIZONTAL" ? padTop : padLeft;

    let simCounter = padCounterStart;
    if (align === "CENTER") {
      simCounter = padCounterStart + (innerCounter - childCounterSize) / 2;
    } else if (align === "MAX") {
      simCounter = padCounterStart + (innerCounter - childCounterSize);
    }

    const simX = mode === "HORIZONTAL" ? cursorPrimary : simCounter;
    const simY = mode === "HORIZONTAL" ? simCounter : cursorPrimary;

    if (
      Math.abs(simX - actualRelX) > GEOMETRY_TOLERANCE_PX ||
      Math.abs(simY - actualRelY) > GEOMETRY_TOLERANCE_PX
    ) {
      return noAutoLayout(children);
    }

    const origIdx = inFlowIndices[i]!;
    childSpecs[origIdx] = {
      positioning: "AUTO",
      ...(child.flexGrow > 0 ? { stackChildPrimaryGrow: child.flexGrow } : {}),
    };

    cursorPrimary += childPrimarySize + effectiveStepGap;
  }

  return {
    stackMode: mode,
    stackSpacing,
    stackHorizontalPadding: padLeft,
    stackVerticalPadding: padTop,
    stackPaddingRight: padRight,
    stackPaddingBottom: padBottom,
    stackPrimarySizing: "FIXED",
    stackCounterSizing: "FIXED",
    stackPrimaryAlignItems: justify,
    stackCounterAlignItems: align,
    childSpecs,
  };
}
