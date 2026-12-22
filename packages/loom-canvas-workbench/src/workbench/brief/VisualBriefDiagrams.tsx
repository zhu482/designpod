"use client";

import type { VisualBriefDiagramBlock } from "@designpod/canvas-contracts";
import React from "react";

function sanitizeSvgToDataUrl(rawSvg: string | undefined): string | null {
  if (!rawSvg) return null;
  const match = /<svg\b[^>]*>[\s\S]*<\/svg>/i.exec(rawSvg);
  if (!match) return null;
  let svg = match[0]
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<script\b[^>]*\/>/gi, "")
    .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject\s*>|<foreignObject\b[^>]*\/>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  const open = /<svg\b([^>]*)>/i.exec(svg);
  if (open && !/\bxmlns\s*=/i.test(open[1] ?? "")) {
    svg = svg.replace(/<svg\b([^>]*)>/i, '<svg xmlns="http://www.w3.org/2000/svg"$1>');
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function CurveDiagram({
  block,
  isZh,
}: {
  block: Extract<VisualBriefDiagramBlock, { preset: "curve" }>;
  isZh: boolean;
}) {
  const [activeIndex, setActiveIndex] = React.useState(() =>
    Math.min(Math.max(0, block.points.length - 1), block.points.length > 2 ? 2 : 0),
  );
  const clampedIndex = Math.min(Math.max(0, activeIndex), block.points.length - 1);
  const width = 580;
  const padX = 56;
  const spanX = width - padX * 2;
  const denom = Math.max(1, block.points.length - 1);
  const coords = block.points.map((pt, i) => ({
    ...pt,
    x: padX + (i * spanX) / denom,
    y: 108 - pt.level * 74,
  }));

  let pathD = `M ${coords[0]!.x} ${coords[0]!.y}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = coords[i]!;
    const b = coords[i + 1]!;
    const cx1 = a.x + (b.x - a.x) * 0.45;
    const cx2 = b.x - (b.x - a.x) * 0.45;
    pathD += ` C ${cx1} ${a.y}, ${cx2} ${b.y}, ${b.x} ${b.y}`;
  }
  const areaD = `${pathD} L ${coords[coords.length - 1]!.x} 122 L ${coords[0]!.x} 122 Z`;
  const active = coords[clampedIndex]!;

  return (
    <div className="vb-panel nodrag nopan">
      <div className="vb-section-head">
        <span className="vb-section-title">
          {block.title || (isZh ? "情绪与节奏起伏曲线" : "Emotion & pacing curve")}
        </span>
        <span className="vb-section-hint">
          {isZh ? "点击节点查看意图" : "Select node for detail"}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} 148`}
        className="block h-auto w-full"
        role="img"
        aria-label={block.title || (isZh ? "情绪起伏曲线" : "Emotion curve")}
      >
        <defs>
          <linearGradient id="vb-curve-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--text-primary)" stopOpacity="0.11" />
            <stop offset="100%" stopColor="var(--text-primary)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line
          x1="24"
          y1="122"
          x2={width - 24}
          y2="122"
          stroke="var(--border-subtle)"
          strokeWidth="1"
        />
        <path d={areaD} fill="url(#vb-curve-fill)" />
        <path
          d={pathD}
          fill="none"
          stroke="var(--text-primary)"
          strokeWidth="2"
          strokeLinecap="round"
        />
        {coords.map((pt, idx) => {
          const isActive = idx === clampedIndex;
          return (
            // biome-ignore lint/a11y/useSemanticElements: SVG <g> cannot be a native HTML <button>
            <g
              key={`${pt.label}-${idx}`}
              role="button"
              tabIndex={0}
              aria-label={`${pt.time ? `${pt.time} ` : ""}${pt.label}`}
              style={{ cursor: "pointer", outline: "none" }}
              onClick={() => setActiveIndex(idx)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setActiveIndex(idx);
                }
              }}
            >
              <line
                x1={pt.x}
                y1={pt.y + 7}
                x2={pt.x}
                y2="122"
                stroke="var(--border-subtle)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              {isActive ? <circle cx={pt.x} cy={pt.y} r="11" fill="var(--accent-soft)" /> : null}
              <circle
                cx={pt.x}
                cy={pt.y}
                r={isActive ? 6 : 4.5}
                fill={isActive ? "var(--text-primary)" : "var(--bg-surface)"}
                stroke="var(--text-primary)"
                strokeWidth="1.8"
              />
              <text
                x={pt.x}
                y={Math.max(16, pt.y - 12)}
                textAnchor="middle"
                fontSize="11.5"
                fontWeight={isActive ? 700 : 500}
                fill={isActive ? "var(--text-primary)" : "var(--text-secondary)"}
              >
                {pt.label}
              </text>
              {pt.time ? (
                <text x={pt.x} y="140" textAnchor="middle" fontSize="11" fill="var(--text-muted)">
                  {pt.time}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <div className="vb-curve-detail">
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {active.time ? <span className="vb-beat-dur">{active.time}</span> : null}
          <strong style={{ color: "var(--text-primary)" }}>{active.label}</strong>
          {active.note ? (
            <span style={{ color: "var(--text-secondary)" }}>{active.note}</span>
          ) : null}
        </div>
        <span className="vb-section-hint">{Math.round(active.level * 100)}%</span>
      </div>
    </div>
  );
}

function FlowDiagram({
  block,
  isZh,
}: {
  block: Extract<VisualBriefDiagramBlock, { preset: "flow" }>;
  isZh: boolean;
}) {
  const count = block.steps.length;
  const nodeW = 112;
  const gap = 22;
  const totalW = Math.max(420, count * nodeW + Math.max(0, count - 1) * gap + 24);
  const startX = (totalW - (count * nodeW + Math.max(0, count - 1) * gap)) / 2;

  return (
    <div className="vb-panel">
      {block.title ? (
        <div className="vb-section-head">
          <span className="vb-section-title">{block.title}</span>
        </div>
      ) : null}
      <svg
        viewBox={`0 0 ${totalW} 92`}
        className="block h-auto w-full"
        role="img"
        aria-label={block.title || (isZh ? "流程图" : "Flow diagram")}
      >
        <defs>
          <marker
            id="vb-flow-arrow"
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path
              d="M 1 1.5 L 8.5 5 L 1 8.5"
              fill="none"
              stroke="var(--text-muted)"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </marker>
        </defs>
        {block.steps.map((step, idx) => {
          const x = startX + idx * (nodeW + gap);
          const isLast = idx === count - 1;
          const stroke = step.highlight || isLast ? "var(--text-primary)" : "var(--border-strong)";
          return (
            <g key={`${step.title}-${idx}`}>
              <rect
                x={x}
                y="16"
                width={nodeW}
                height="60"
                rx="10"
                fill="var(--bg-surface)"
                stroke={stroke}
                strokeWidth={step.highlight || isLast ? 1.6 : 1.1}
              />
              <text
                x={x + nodeW / 2}
                y={step.sub ? "42" : "50"}
                textAnchor="middle"
                fontSize="12"
                fontWeight="600"
                fill="var(--text-primary)"
              >
                {step.title.length > 9 ? `${step.title.slice(0, 8)}…` : step.title}
              </text>
              {step.sub ? (
                <text
                  x={x + nodeW / 2}
                  y="60"
                  textAnchor="middle"
                  fontSize="11"
                  fill="var(--text-muted)"
                >
                  {step.sub.length > 10 ? `${step.sub.slice(0, 9)}…` : step.sub}
                </text>
              ) : null}
              {!isLast ? (
                <line
                  x1={x + nodeW + 3}
                  y1="46"
                  x2={x + nodeW + gap - 4}
                  y2="46"
                  stroke="var(--text-muted)"
                  strokeWidth="1.5"
                  markerEnd="url(#vb-flow-arrow)"
                />
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export const VisualBriefDiagram = React.memo(function VisualBriefDiagram({
  block,
  isZh,
}: {
  block: VisualBriefDiagramBlock;
  isZh: boolean;
}) {
  if (block.preset === "curve") {
    return <CurveDiagram block={block} isZh={isZh} />;
  }
  if (block.preset === "flow") {
    return <FlowDiagram block={block} isZh={isZh} />;
  }
  if (block.preset === "layers") {
    return (
      <div className="vb-panel">
        {block.title ? (
          <div className="vb-section-head">
            <span className="vb-section-title">{block.title}</span>
          </div>
        ) : null}
        <div className="vb-layers">
          {block.layers.map((layer, idx) => (
            <div key={`${layer.label}-${idx}`} className="vb-layer-row">
              <div className="vb-layer-label">{layer.label}</div>
              <div className="vb-layer-pills">
                {layer.items.map((item, j) => (
                  <span key={`${item}-${j}`} className="vb-layer-pill">
                    {item}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (block.preset === "timeline") {
    return (
      <div className="vb-panel">
        {block.title ? (
          <div className="vb-section-head">
            <span className="vb-section-title">{block.title}</span>
          </div>
        ) : null}
        <div className="vb-timeline">
          {block.milestones.map((ms, idx) => (
            <div key={`${ms.tag}-${idx}`} className="vb-milestone">
              <span className="vb-milestone-tag">{ms.tag}</span>
              <div className="vb-milestone-title">{ms.title}</div>
              {ms.detail ? <div className="vb-milestone-detail">{ms.detail}</div> : null}
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (block.preset === "matrix") {
    return (
      <div className="vb-panel">
        {block.title ? (
          <div className="vb-section-head">
            <span className="vb-section-title">{block.title}</span>
            {block.xLabel || block.yLabel ? (
              <span className="vb-section-hint">
                {[block.xLabel, block.yLabel].filter(Boolean).join(" / ")}
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="vb-matrix">
          {block.quadrants.map((q, idx) => (
            <div key={`${q.title}-${idx}`} className="vb-quadrant">
              <div className="vb-quadrant-title">{q.title}</div>
              {q.items.map((it, j) => (
                <div key={`${it}-${j}`} className="vb-quadrant-item">
                  · {it}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    );
  }
  const svgUrl = sanitizeSvgToDataUrl(block.svgMarkup);
  return (
    <div className="vb-panel">
      {block.title ? (
        <div className="vb-section-head">
          <span className="vb-section-title">{block.title}</span>
        </div>
      ) : null}
      {svgUrl ? (
        <img
          src={svgUrl}
          alt={block.title || (isZh ? "图示" : "Diagram")}
          className="block max-h-[260px] w-full object-contain"
          draggable={false}
        />
      ) : (
        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
          {isZh ? "暂无图示预览" : "No diagram preview"}
        </div>
      )}
    </div>
  );
});
