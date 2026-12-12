import { DIAGRAM_FONT_FAMILY } from "./measure.js";
import type { DiagramLayout, PositionedEdge, PositionedGroup, PositionedNode } from "./types.js";

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function renderGroup(g: PositionedGroup): string {
  const isSupply = g.variant === "supply";
  const fill = isSupply ? "#fafaf9" : "#fcfcfb";
  const fillOpacity = isSupply ? "0.7" : "0.9";
  const stroke = "#e7e5e4";
  const dashAttr = isSupply ? ' stroke-dasharray="5 4"' : "";
  return [
    `<g class="odb-diag-group" data-group-id="${escapeXml(g.id)}">`,
    `<rect x="${round1(g.x)}" y="${round1(g.y)}" width="${round1(g.w)}" height="${round1(g.h)}" rx="16" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="1"${dashAttr}/>`,
    "</g>",
  ].join("");
}

function renderGroupTitle(g: PositionedGroup): string {
  if (!g.title) return "";
  const halo = g.variant === "supply" ? "#fafaf9" : "#fcfcfb";
  return `<text x="${round1(g.titleX)}" y="${round1(g.titleY)}" font-size="12" font-weight="500" fill="#78716c" letter-spacing="0.01em" stroke="${halo}" stroke-width="5" stroke-linejoin="round" paint-order="stroke">${escapeXml(g.title)}</text>`;
}

function renderNode(n: PositionedNode): string {
  const isFocus = n.kind === "focus";
  const isDecision = n.kind === "decision";
  const isMuted = n.kind === "muted";

  let shapeEl: string;
  if (isDecision) {
    const pts = [
      `${round1(n.cx)},${round1(n.y)}`,
      `${round1(n.x + n.w)},${round1(n.cy)}`,
      `${round1(n.cx)},${round1(n.y + n.h)}`,
      `${round1(n.x)},${round1(n.cy)}`,
    ].join(" ");
    shapeEl = `<polygon points="${pts}" fill="#ffffff" stroke="#e5e5e4" stroke-width="1.15" stroke-linejoin="round" filter="url(#odb-diag-shadow)"/>`;
  } else if (isFocus) {
    shapeEl = `<rect x="${round1(n.x)}" y="${round1(n.y)}" width="${round1(n.w)}" height="${round1(n.h)}" rx="12" fill="#ffffff" stroke="#18181b" stroke-width="1.75" filter="url(#odb-diag-shadow-focus)"/>`;
  } else if (isMuted) {
    shapeEl = `<rect x="${round1(n.x)}" y="${round1(n.y)}" width="${round1(n.w)}" height="${round1(n.h)}" rx="10" fill="#ffffff" fill-opacity="0.92" stroke="#d6d3d1" stroke-width="1" stroke-dasharray="4 3"/>`;
  } else {
    shapeEl = `<rect x="${round1(n.x)}" y="${round1(n.y)}" width="${round1(n.w)}" height="${round1(n.h)}" rx="12" fill="#ffffff" stroke="#e7e5e4" stroke-width="1.1" filter="url(#odb-diag-shadow)"/>`;
  }

  const titleLineH = 17;
  const subLineH = 15;
  const titleCount = n.titleLines.length;
  const subCount = n.subtitleLines.length;
  const gapBetween = subCount > 0 ? 4 : 0;
  const blockH = titleCount * titleLineH + gapBetween + subCount * subLineH;
  const startY = n.cy - blockH / 2;

  const titleFill = isFocus ? "#111827" : isMuted ? "#57534e" : "#1c1917";
  const titleWeight = isMuted ? 500 : 600;
  const titleSize = isMuted ? 12.5 : 13;

  const textEls: string[] = [];
  n.titleLines.forEach((line, idx) => {
    const baselineY = startY + idx * titleLineH + 12.5;
    textEls.push(
      `<text x="${round1(n.cx)}" y="${round1(baselineY)}" text-anchor="middle" font-size="${titleSize}" font-weight="${titleWeight}" fill="${titleFill}">${escapeXml(line)}</text>`,
    );
  });

  n.subtitleLines.forEach((line, idx) => {
    const baselineY = startY + titleCount * titleLineH + gapBetween + idx * subLineH + 11;
    textEls.push(
      `<text x="${round1(n.cx)}" y="${round1(baselineY)}" text-anchor="middle" font-size="11" font-weight="400" fill="#78716c">${escapeXml(line)}</text>`,
    );
  });

  return `<g class="odb-diag-node" data-node-id="${escapeXml(n.id)}" data-node-kind="${n.kind}">${shapeEl}${textEls.join("")}</g>`;
}

function renderTreeNode(n: PositionedNode, isTD: boolean, hasChildren: boolean): string {
  const depth = n.depth ?? 0;

  if (depth === 0) {
    const titleLineH = 18;
    const subLineH = 15;
    const titleCount = n.titleLines.length;
    const subCount = n.subtitleLines.length;
    const gapBetween = subCount > 0 ? 4 : 0;
    const blockH = titleCount * titleLineH + gapBetween + subCount * subLineH;
    const startY = n.cy - blockH / 2;

    const textEls: string[] = [];
    n.titleLines.forEach((line, idx) => {
      const baselineY = startY + idx * titleLineH + 13;
      textEls.push(
        `<text x="${round1(n.cx)}" y="${round1(baselineY)}" text-anchor="middle" font-size="13.5" font-weight="600" fill="#ffffff" letter-spacing="0.01em">${escapeXml(line)}</text>`,
      );
    });
    n.subtitleLines.forEach((line, idx) => {
      const baselineY = startY + titleCount * titleLineH + gapBetween + idx * subLineH + 11;
      textEls.push(
        `<text x="${round1(n.cx)}" y="${round1(baselineY)}" text-anchor="middle" font-size="11" font-weight="400" fill="#a8a29e">${escapeXml(line)}</text>`,
      );
    });

    const portDot = hasChildren
      ? isTD
        ? `<circle cx="${round1(n.cx)}" cy="${round1(n.y + n.h)}" r="3" fill="#ffffff" stroke="#18181b" stroke-width="1.5"/>`
        : `<circle cx="${round1(n.x + n.w)}" cy="${round1(n.cy)}" r="3" fill="#ffffff" stroke="#18181b" stroke-width="1.5"/>`
      : "";

    return [
      `<g class="odb-diag-node" data-node-id="${escapeXml(n.id)}" data-node-kind="tree-root">`,
      `<rect x="${round1(n.x)}" y="${round1(n.y)}" width="${round1(n.w)}" height="${round1(n.h)}" rx="13" fill="#18181b" filter="url(#odb-diag-shadow-obsidian)"/>`,
      textEls.join(""),
      portDot,
      "</g>",
    ].join("");
  }

  if (depth === 1) {
    const titleLineH = 17;
    const subLineH = 14;
    const titleCount = n.titleLines.length;
    const subCount = n.subtitleLines.length;
    const gapBetween = subCount > 0 ? 4 : 0;
    const blockH = titleCount * titleLineH + gapBetween + subCount * subLineH;
    const startY = n.cy - blockH / 2;

    const textEls: string[] = [];
    n.titleLines.forEach((line, idx) => {
      const baselineY = startY + idx * titleLineH + 12.5;
      textEls.push(
        `<text x="${round1(n.cx)}" y="${round1(baselineY)}" text-anchor="middle" font-size="13" font-weight="600" fill="#18181b">${escapeXml(line)}</text>`,
      );
    });
    n.subtitleLines.forEach((line, idx) => {
      const baselineY = startY + titleCount * titleLineH + gapBetween + idx * subLineH + 10.5;
      textEls.push(
        `<text x="${round1(n.cx)}" y="${round1(baselineY)}" text-anchor="middle" font-size="11" font-weight="400" fill="#78716c">${escapeXml(line)}</text>`,
      );
    });

    const outDot = hasChildren
      ? isTD
        ? `<circle cx="${round1(n.cx)}" cy="${round1(n.y + n.h)}" r="2.6" fill="#ffffff" stroke="#a8a29e" stroke-width="1.25"/>`
        : `<circle cx="${round1(n.x + n.w)}" cy="${round1(n.cy)}" r="2.6" fill="#ffffff" stroke="#a8a29e" stroke-width="1.25"/>`
      : "";

    return [
      `<g class="odb-diag-node" data-node-id="${escapeXml(n.id)}" data-node-kind="tree-branch">`,
      `<rect x="${round1(n.x)}" y="${round1(n.y)}" width="${round1(n.w)}" height="${round1(n.h)}" rx="10" fill="#ffffff" stroke="#e7e5e4" stroke-width="1" filter="url(#odb-diag-shadow)"/>`,
      textEls.join(""),
      outDot,
      "</g>",
    ].join("");
  }

  const titleLineH = 16;
  const subLineH = 14;
  const titleCount = n.titleLines.length;
  const subCount = n.subtitleLines.length;
  const gapBetween = subCount > 0 ? 3 : 0;
  const blockH = titleCount * titleLineH + gapBetween + subCount * subLineH;
  const startY = n.cy - blockH / 2;

  const textAnchor = isTD ? "middle" : "start";
  const textX = isTD ? n.cx : n.x + 21;
  const leadingDot = isTD
    ? ""
    : `<circle cx="${round1(n.x + 12)}" cy="${round1(n.cy)}" r="2.1" fill="#a8a29e"/>`;

  const textEls: string[] = [];
  n.titleLines.forEach((line, idx) => {
    const baselineY = startY + idx * titleLineH + 12;
    textEls.push(
      `<text x="${round1(textX)}" y="${round1(baselineY)}" text-anchor="${textAnchor}" font-size="12.5" font-weight="450" fill="#44403c">${escapeXml(line)}</text>`,
    );
  });
  n.subtitleLines.forEach((line, idx) => {
    const baselineY = startY + titleCount * titleLineH + gapBetween + idx * subLineH + 10.5;
    textEls.push(
      `<text x="${round1(textX)}" y="${round1(baselineY)}" text-anchor="${textAnchor}" font-size="10.5" font-weight="400" fill="#78716c">${escapeXml(line)}</text>`,
    );
  });

  const outDot = hasChildren
    ? isTD
      ? `<circle cx="${round1(n.cx)}" cy="${round1(n.y + n.h)}" r="2.2" fill="#ffffff" stroke="#c7c3be" stroke-width="1.15"/>`
      : `<circle cx="${round1(n.x + n.w)}" cy="${round1(n.cy)}" r="2.2" fill="#ffffff" stroke="#c7c3be" stroke-width="1.15"/>`
    : "";

  return [
    `<g class="odb-diag-node" data-node-id="${escapeXml(n.id)}" data-node-kind="tree-leaf">`,
    `<rect x="${round1(n.x)}" y="${round1(n.y)}" width="${round1(n.w)}" height="${round1(n.h)}" rx="8" fill="#fafaf9" stroke="#ece9e5" stroke-width="0.9"/>`,
    leadingDot,
    textEls.join(""),
    outDot,
    "</g>",
  ].join("");
}

function renderEdgePath(e: PositionedEdge, isTree: boolean): string {
  if (isTree) {
    const isPrimaryStem = e.emphasis === "spine";
    const stroke = isPrimaryStem ? "#a8a29e" : "#d6d3d1";
    const strokeWidth = isPrimaryStem ? 1.35 : 1.15;
    return `<g class="odb-diag-edge" data-edge-id="${escapeXml(e.id)}"><path d="${e.path}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round"/></g>`;
  }

  const isSpine = e.emphasis === "spine" && e.style === "solid";
  const isDashed = e.style === "dashed";
  const stroke = isSpine ? "#18181b" : isDashed ? "#78716c" : "#57534e";
  const strokeWidth = isSpine ? 1.45 : isDashed ? 1.2 : 1.25;
  const dashAttr = isDashed ? ' stroke-dasharray="4.5 3.5"' : "";
  const markerAttr = isSpine
    ? ' marker-end="url(#odb-diag-arrow-dark)"'
    : ' marker-end="url(#odb-diag-arrow-muted)"';

  return `<g class="odb-diag-edge" data-edge-id="${escapeXml(e.id)}"><path d="${e.path}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}${markerAttr}/></g>`;
}

function resolveLabelKnockoutFill(
  x: number,
  y: number,
  groups: readonly PositionedGroup[],
): string {
  for (const g of groups) {
    if (x >= g.x + 2 && x <= g.x + g.w - 2 && y >= g.y + 2 && y <= g.y + g.h - 2) {
      return g.variant === "supply" ? "#fafaf9" : "#fcfcfb";
    }
  }
  return "#ffffff";
}

function renderEdgeLabel(e: PositionedEdge, groups: readonly PositionedGroup[]): string {
  if (!e.label || e.labelX === undefined || e.labelY === undefined || e.labelW === undefined) {
    return "";
  }
  const lw = round1(e.labelW + 4);
  const lh = (e.labelH ?? 18) + 2;
  const lx = round1(e.labelX - lw / 2);
  const ly = round1(e.labelY - lh / 2);
  const knockoutFill = resolveLabelKnockoutFill(e.labelX, e.labelY, groups);
  return [
    `<g class="odb-diag-edge-label" data-edge-id="${escapeXml(e.id)}">`,
    `<rect x="${lx}" y="${ly}" width="${lw}" height="${lh}" rx="5" fill="${knockoutFill}" fill-opacity="1"/>`,
    `<text x="${round1(e.labelX)}" y="${round1(e.labelY + 3.6)}" text-anchor="middle" font-size="11" font-weight="400" fill="#78716c">${escapeXml(e.label)}</text>`,
    "</g>",
  ].join("");
}

/**
 * Renders a pre-computed DiagramLayout into a clean, self-contained Ethereal Mist & Obsidian SVG.
 */
export function renderDiagramSvg(layout: DiagramLayout): string {
  const isTree = layout.type === "tree";
  const titleTag = layout.title ? `<title>${escapeXml(layout.title)}</title>` : "";

  const defs = [
    "<defs>",
    '<filter id="odb-diag-shadow" x="-8%" y="-12%" width="116%" height="132%">',
    '<feDropShadow dx="0" dy="1" stdDeviation="2" flood-color="#18181b" flood-opacity="0.04"/>',
    "</filter>",
    '<filter id="odb-diag-shadow-focus" x="-10%" y="-14%" width="120%" height="138%">',
    '<feDropShadow dx="0" dy="2" stdDeviation="4" flood-color="#18181b" flood-opacity="0.08"/>',
    "</filter>",
    '<filter id="odb-diag-shadow-obsidian" x="-12%" y="-16%" width="124%" height="148%">',
    '<feDropShadow dx="0" dy="3" stdDeviation="6" flood-color="#18181b" flood-opacity="0.16"/>',
    "</filter>",
    '<marker id="odb-diag-arrow-dark" viewBox="0 0 8 8" refX="6.8" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">',
    '<path d="M 1 1.4 L 7 4 L 1 6.6 L 2.2 4 Z" fill="#18181b"/>',
    "</marker>",
    '<marker id="odb-diag-arrow-muted" viewBox="0 0 8 8" refX="6.8" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">',
    '<path d="M 1 1.5 L 7 4 L 1 6.5 L 2.1 4 Z" fill="#78716c"/>',
    "</marker>",
    "</defs>",
  ].join("");

  const groupsSvg = layout.groups.map(renderGroup).join("");
  const edgePathsSvg = layout.edges.map((e) => renderEdgePath(e, isTree)).join("");
  const edgeLabelsSvg = isTree
    ? ""
    : layout.edges.map((e) => renderEdgeLabel(e, layout.groups)).join("");
  const groupTitlesSvg = layout.groups.map(renderGroupTitle).join("");
  const parentIds = isTree ? new Set(layout.edges.map((e) => e.from)) : undefined;
  const nodesSvg = isTree
    ? layout.nodes
        .map((n) => renderTreeNode(n, layout.direction === "TD", parentIds!.has(n.id)))
        .join("")
    : layout.nodes.map(renderNode).join("");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" data-diagram="${layout.type}" viewBox="0 0 ${layout.width} ${layout.height}" width="${layout.width}" height="${layout.height}" style="font-family: ${escapeXml(DIAGRAM_FONT_FAMILY)};">`,
    titleTag,
    defs,
    '<g class="odb-diag-groups">',
    groupsSvg,
    "</g>",
    '<g class="odb-diag-edges">',
    edgePathsSvg,
    "</g>",
    '<g class="odb-diag-edge-labels">',
    edgeLabelsSvg,
    "</g>",
    '<g class="odb-diag-group-titles">',
    groupTitlesSvg,
    "</g>",
    '<g class="odb-diag-nodes">',
    nodesSvg,
    "</g>",
    "</svg>",
  ].join("");
}
