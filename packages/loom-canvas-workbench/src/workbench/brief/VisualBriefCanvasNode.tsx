"use client";

import { Button } from "@designpod/canvas-components";
import type { CanvasVisualBriefData, VisualBriefBlock } from "@designpod/canvas-contracts";
import {
  buildFallbackVisualBrief,
  parseVisualBriefData,
  serializeVisualBriefSummary,
} from "@designpod/canvas-contracts";
import { Handle, NodeResizer, Position } from "@xyflow/react";
import { Check, LayoutPanelTop, RotateCcw } from "lucide-react";
import React from "react";
import { submitAgentTask } from "../../platform/agent-bridge";
import { projectFileUrl } from "../../platform/api-base";
import { resolveSavedCardPrompt, retryCanvasCardViaAgent } from "../../platform/canvas-card-retry";
import { useCanvasLocale } from "../../platform/canvas-locale";
import type { CanvasBasicNode } from "../BasicCanvasNode";
import { CanvasSendToChatButton } from "../BasicCanvasNode";
import { CanvasCardMoreMenu } from "../CanvasCardMoreMenu";
import { CanvasEditableTitle, handleCanvasCardKeyDown } from "../CanvasCardPrimitives";
import { CanvasFailedState } from "../CanvasFailedState";
import { CanvasGeneratingWave } from "../CanvasGeneratingWave";
import { CanvasNodeSourceHandle } from "../CanvasNodeSourceHandle";
import { CanvasSaveAssetButton } from "../CanvasSaveAssetButton";
import { excludedCanvasDownstreamKinds } from "../canvas-node-catalog";
import type { ImageConnectedNodeKind, ImageConnectedNodeOrigin } from "../ImageAssetNode";
import { VisualBriefDiagram } from "./VisualBriefDiagrams";

export function resolveDefaultSelectedOption(
  briefSelected: string | undefined,
  blockSelected: string | undefined,
  options: readonly { readonly id: string; readonly label: string }[] | undefined,
): string | undefined {
  return (
    briefSelected ??
    blockSelected ??
    options?.find((o) => /推荐|recommended/i.test(o.label))?.id ??
    options?.[0]?.id
  );
}

export function resolveBriefPrimaryPrompt(params: {
  customPrompt?: string;
  picked?: string;
  isZh: boolean;
}): string {
  const { customPrompt, picked, isZh } = params;
  if (customPrompt) {
    if (picked && !customPrompt.includes(picked)) {
      return isZh
        ? `${customPrompt}（已选定：${picked}）`
        : `${customPrompt} (Selected: ${picked})`;
    }
    return customPrompt;
  }
  return isZh
    ? `我已确认这张视觉简报卡${picked ? `（选定：${picked}）` : ""}，请按最新内容直接继续下一步。`
    : `Confirmed this Visual Brief${picked ? ` (selected: ${picked})` : ""}. Proceed to the next step based on the latest content.`;
}

export const VisualBriefCanvasNode = React.memo(function VisualBriefCanvasNode({
  node,
  selected,
  onPatch,
  onDuplicate,
  onRemove,
  onAddConnectedNode,
}: {
  node: CanvasBasicNode;
  selected: boolean;
  onPatch: (id: string, patch: Partial<CanvasBasicNode>) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
  onAddConnectedNode?: (
    sourceId: string,
    kind: ImageConnectedNodeKind,
    origin: ImageConnectedNodeOrigin,
  ) => void;
}) {
  const isZh = useCanvasLocale() === "zh-CN";
  const running = node.generation?.status === "running";
  const failed = !running && node.generation?.status === "failed";
  const displayTitle = node.title || (isZh ? "视觉简报" : "Visual Brief");

  const brief = React.useMemo<CanvasVisualBriefData>(() => {
    const parsed =
      parseVisualBriefData(node.briefData, displayTitle) ??
      parseVisualBriefData(node.text, displayTitle);
    return parsed ?? buildFallbackVisualBrief(displayTitle, node.text);
  }, [displayTitle, node.briefData, node.text]);

  const commitBrief = React.useCallback(
    (next: CanvasVisualBriefData) => {
      onPatch(node.id, {
        briefData: next,
        text: serializeVisualBriefSummary(next, displayTitle),
      });
    },
    [displayTitle, node.id, onPatch],
  );

  const updateBlock = React.useCallback(
    (blockIndex: number, updater: (prev: VisualBriefBlock) => VisualBriefBlock) => {
      const nextBlocks = brief.blocks.map((blk, i) => (i === blockIndex ? updater(blk) : blk));
      commitBrief({ ...brief, blocks: nextBlocks });
    },
    [brief, commitBrief],
  );

  const dispatchAction = React.useCallback(
    (promptText: string, actionLabel: string, markConfirmed: boolean) => {
      const nextBrief: CanvasVisualBriefData = markConfirmed
        ? { ...brief, confirmedAt: new Date().toISOString() }
        : brief;
      if (markConfirmed) commitBrief(nextBrief);
      const summary = serializeVisualBriefSummary(nextBrief, displayTitle);
      const fullPrompt = `${promptText}\n\n[来源卡片 ID: ${node.id} · ${displayTitle}]\n${summary}`;
      void submitAgentTask(fullPrompt, {
        kind: "instruction-card",
        title: displayTitle,
        visiblePrompt: actionLabel,
      }).catch(() => undefined);
    },
    [brief, commitBrief, displayTitle, node.id],
  );

  const bodyBlocks = React.useMemo(
    () => brief.blocks.filter((b) => b.type !== "actions"),
    [brief.blocks],
  );
  const actionsBlock = React.useMemo(
    () =>
      brief.blocks.find(
        (b): b is Extract<VisualBriefBlock, { type: "actions" }> => b.type === "actions",
      ),
    [brief.blocks],
  );

  return (
    <article
      data-canvas-node-surface
      data-testid="canvas-brief-node"
      data-generating={running ? "true" : undefined}
      className={`basic-brief-artifact-node${selected ? " is-selected" : ""}`}
      onKeyDown={(e) => handleCanvasCardKeyDown(e, { onRemove: () => onRemove(node.id) })}
    >
      <NodeResizer
        isVisible={selected}
        minWidth={420}
        minHeight={260}
        lineClassName="basic-node-resizer-line"
        handleClassName="basic-node-resizer-handle"
        onResizeEnd={(_, params) =>
          onPatch(node.id, { width: params.width, height: params.height })
        }
      />

      <div className="basic-canvas-label node-drag-surface">
        <span className="basic-node-kind-icon" aria-hidden="true">
          <LayoutPanelTop size={14} strokeWidth={1.75} />
        </span>
        <CanvasEditableTitle
          title={displayTitle}
          onRename={(title) => onPatch(node.id, { title })}
        />
      </div>

      {selected ? (
        <div
          className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
          role="toolbar"
          aria-label={isZh ? "视觉简报操作" : "Visual brief actions"}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <CanvasSendToChatButton node={node} />
          <CanvasSaveAssetButton nodeId={node.id} />
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasCardMoreMenu
            onDuplicate={() => onDuplicate(node.id)}
            onRemove={() => onRemove(node.id)}
          />
        </div>
      ) : null}

      <div className="basic-brief-surface">
        <div className="vb-scroll nowheel">
          {bodyBlocks.map((block, blockIdx) => {
            if (block.type === "header") {
              return (
                <div key={`header-${blockIdx}`} className="vb-header">
                  {block.eyebrow ? <div className="vb-eyebrow">{block.eyebrow}</div> : null}
                  <h3
                    className="vb-headline nodrag nopan"
                    contentEditable
                    suppressContentEditableWarning
                    onBlur={(e) => {
                      const next = e.currentTarget.textContent?.trim() || block.headline;
                      if (next !== block.headline) {
                        updateBlock(blockIdx, (prev) =>
                          prev.type === "header" ? { ...prev, headline: next } : prev,
                        );
                      }
                    }}
                  >
                    {block.headline}
                  </h3>
                  {block.subtitle ? (
                    <p
                      className="vb-subtitle nodrag nopan"
                      contentEditable
                      suppressContentEditableWarning
                      onBlur={(e) => {
                        const next = e.currentTarget.textContent?.trim() ?? "";
                        if (next !== (block.subtitle ?? "")) {
                          updateBlock(blockIdx, (prev) =>
                            prev.type === "header"
                              ? { ...prev, subtitle: next || undefined }
                              : prev,
                          );
                        }
                      }}
                    >
                      {block.subtitle}
                    </p>
                  ) : null}
                  {block.chips?.length ? (
                    <div className="vb-chips">
                      {block.chips.map((chip, i) => (
                        <span key={`${chip}-${i}`} className="vb-chip">
                          {chip}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            }

            if (block.type === "fields") {
              return (
                <div key={`fields-${blockIdx}`} className="vb-fields nodrag nopan">
                  {block.title ? (
                    <div className="vb-section-head" style={{ marginBottom: 2 }}>
                      <span className="vb-section-title">{block.title}</span>
                    </div>
                  ) : null}
                  {block.items.map((item) => (
                    <div key={item.id} className="vb-field-row">
                      <span className="vb-field-label">{item.label}</span>
                      {item.choices?.length ? (
                        <div className="vb-field-choices">
                          {item.choices.map((choice) => {
                            const active = item.value === choice;
                            return (
                              <button
                                key={choice}
                                type="button"
                                aria-pressed={active}
                                className={`vb-choice-pill${active ? " is-active" : ""}`}
                                onClick={() =>
                                  updateBlock(blockIdx, (prev) => {
                                    if (prev.type !== "fields") return prev;
                                    return {
                                      ...prev,
                                      items: prev.items.map((it) =>
                                        it.id === item.id ? { ...it, value: choice } : it,
                                      ),
                                    };
                                  })
                                }
                              >
                                {choice}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <input
                          type="text"
                          className="vb-field-input"
                          aria-label={item.label}
                          defaultValue={item.value}
                          key={`${item.id}-${item.value}`}
                          onBlur={(e) => {
                            const nextVal = e.currentTarget.value.trim() || item.value;
                            if (nextVal !== item.value) {
                              updateBlock(blockIdx, (prev) => {
                                if (prev.type !== "fields") return prev;
                                return {
                                  ...prev,
                                  items: prev.items.map((it) =>
                                    it.id === item.id ? { ...it, value: nextVal } : it,
                                  ),
                                };
                              });
                            }
                          }}
                        />
                      )}
                    </div>
                  ))}
                </div>
              );
            }

            if (block.type === "metrics") {
              return (
                <div key={`metrics-${blockIdx}`}>
                  {block.title ? (
                    <div className="vb-section-head">
                      <span className="vb-section-title">{block.title}</span>
                    </div>
                  ) : null}
                  <div className="vb-metrics-grid">
                    {block.items.map((item, i) => (
                      <div key={`${item.label}-${i}`} className="vb-metric-item">
                        <div className="vb-metric-label">{item.label}</div>
                        <div className="vb-metric-value">{item.value}</div>
                        {item.note ? <div className="vb-metric-note">{item.note}</div> : null}
                      </div>
                    ))}
                  </div>
                </div>
              );
            }

            if (block.type === "diagram") {
              return <VisualBriefDiagram key={`diagram-${blockIdx}`} block={block} isZh={isZh} />;
            }

            if (block.type === "moodboard") {
              const realRefs = (block.references ?? []).filter((ref) => Boolean(ref.imagePath));
              if (!block.swatches?.length && !realRefs.length && !block.typography) {
                return null;
              }
              return (
                <div key={`mood-${blockIdx}`} className="vb-panel">
                  <div className="vb-section-head">
                    <span className="vb-section-title">
                      {block.title || (isZh ? "视觉风格参考" : "Visual style references")}
                    </span>
                    {block.typography ? (
                      <span className="vb-section-hint">{block.typography}</span>
                    ) : null}
                  </div>
                  {block.swatches?.length ? (
                    <div className="vb-swatches">
                      {block.swatches.map((sw, i) => (
                        <div key={`${sw.hex}-${i}`} className="vb-swatch">
                          <span className="vb-swatch-dot" style={{ backgroundColor: sw.hex }} />
                          <div style={{ minWidth: 0 }}>
                            {sw.name ? (
                              <div
                                style={{
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  color: "var(--text-primary)",
                                }}
                              >
                                {sw.name}
                              </div>
                            ) : null}
                            <div
                              style={{
                                fontSize: 10.5,
                                color: "var(--text-muted)",
                                fontVariantNumeric: "tabular-nums",
                              }}
                            >
                              {sw.hex}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {realRefs.length ? (
                    <div className="vb-refs">
                      {realRefs.map((ref, i) => (
                        <div key={`${ref.title}-${i}`} className="vb-ref-card">
                          <img
                            src={projectFileUrl(ref.imagePath!)}
                            alt={ref.title}
                            className="block h-[132px] w-full object-cover"
                            draggable={false}
                          />
                          <div className="vb-ref-meta">
                            <strong style={{ color: "var(--text-primary)" }}>{ref.title}</strong>
                            {ref.subtitle ? (
                              <span style={{ color: "var(--text-muted)" }}>{ref.subtitle}</span>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            }

            if (block.type === "beats") {
              return (
                <div key={`beats-${blockIdx}`} className="vb-beats">
                  <div className="vb-section-head" style={{ marginBottom: 2 }}>
                    <span className="vb-section-title">
                      {block.title ||
                        (isZh
                          ? `分镜大纲（${block.items.length} 镜）`
                          : `Storyboard (${block.items.length} shots)`)}
                    </span>
                  </div>
                  {block.items.map((item, idx) => {
                    const shotCode = item.code ?? String(idx + 1).padStart(2, "0");
                    const timeLabel = [item.time, item.duration].filter(Boolean).join(" · ");
                    const transLabel = item.transition ?? item.flow;
                    const visualText = item.visual ?? item.line;
                    return (
                      <div key={item.id} className="vb-beat">
                        <div className="vb-beat-head">
                          <div className="vb-beat-head-left">
                            <span className="vb-beat-num">{shotCode}</span>
                            {timeLabel ? <span className="vb-beat-dur">{timeLabel}</span> : null}
                            {item.camera ? (
                              <span className="vb-beat-camera">{item.camera}</span>
                            ) : null}
                            {item.tag ? <span className="vb-beat-tag">{item.tag}</span> : null}
                          </div>
                          <div className="vb-beat-head-right">
                            {transLabel ? (
                              <span className="vb-beat-trans">→ {transLabel}</span>
                            ) : null}
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="nodrag nopan h-6 w-6 shrink-0"
                              title={isZh ? "单独重做此镜" : "Regenerate this beat"}
                              aria-label={isZh ? "单独重做此镜" : "Regenerate this beat"}
                              onClick={() => {
                                const label = isZh ? `重做 ${shotCode}` : `Redo ${shotCode}`;
                                dispatchAction(
                                  isZh
                                    ? `只重做视觉简报卡中的第 ${shotCode} 镜（"${visualText}"），保持其余内容不变，并通过 loom_canvas(action: "upsert_card", card_id: "${node.id}", kind: "brief") 更新原卡片。`
                                    : `Regenerate only shot ${shotCode} ("${visualText}") of this Visual Brief card and update card_id="${node.id}" in place.`,
                                  label,
                                  false,
                                );
                              }}
                            >
                              <RotateCcw size={12.5} strokeWidth={1.8} />
                            </Button>
                          </div>
                        </div>

                        <div className="vb-beat-visual">
                          {item.imagePath ? (
                            <img
                              src={projectFileUrl(item.imagePath)}
                              alt={item.title || visualText}
                              className="vb-beat-thumb"
                              draggable={false}
                            />
                          ) : null}
                          <textarea
                            className="vb-beat-line nodrag nopan"
                            rows={2}
                            aria-label={
                              item.title ||
                              (isZh ? `第 ${shotCode} 镜画面` : `Shot ${shotCode} visual`)
                            }
                            defaultValue={visualText}
                            key={`${item.id}-v-${visualText}`}
                            onBlur={(e) => {
                              const nextVisual = e.currentTarget.value.trim() || visualText;
                              if (nextVisual !== visualText) {
                                updateBlock(blockIdx, (prev) => {
                                  if (prev.type !== "beats") return prev;
                                  return {
                                    ...prev,
                                    items: prev.items.map((it) =>
                                      it.id === item.id
                                        ? { ...it, visual: nextVisual, line: nextVisual }
                                        : it,
                                    ),
                                  };
                                });
                              }
                            }}
                          />
                        </div>

                        {item.caption || item.audio ? (
                          <div className="vb-beat-av">
                            {item.caption ? (
                              <div className="vb-beat-av-row">
                                <span className="vb-beat-av-badge">{isZh ? "字" : "Text"}</span>
                                <input
                                  type="text"
                                  className="vb-beat-av-input nodrag nopan"
                                  aria-label={isZh ? "屏幕字幕" : "On-screen caption"}
                                  defaultValue={item.caption}
                                  key={`${item.id}-c-${item.caption}`}
                                  onBlur={(e) => {
                                    const nextCap = e.currentTarget.value.trim();
                                    if (nextCap !== (item.caption ?? "")) {
                                      updateBlock(blockIdx, (prev) => {
                                        if (prev.type !== "beats") return prev;
                                        return {
                                          ...prev,
                                          items: prev.items.map((it) =>
                                            it.id === item.id
                                              ? { ...it, caption: nextCap || undefined }
                                              : it,
                                          ),
                                        };
                                      });
                                    }
                                  }}
                                />
                              </div>
                            ) : null}
                            {item.audio ? (
                              <div className="vb-beat-av-row">
                                <span className="vb-beat-av-badge">{isZh ? "声" : "Audio"}</span>
                                <input
                                  type="text"
                                  className="vb-beat-av-input nodrag nopan"
                                  aria-label={isZh ? "声音与音效" : "Audio & SFX"}
                                  defaultValue={item.audio}
                                  key={`${item.id}-a-${item.audio}`}
                                  onBlur={(e) => {
                                    const nextAudio = e.currentTarget.value.trim();
                                    if (nextAudio !== (item.audio ?? "")) {
                                      updateBlock(blockIdx, (prev) => {
                                        if (prev.type !== "beats") return prev;
                                        return {
                                          ...prev,
                                          items: prev.items.map((it) =>
                                            it.id === item.id
                                              ? { ...it, audio: nextAudio || undefined }
                                              : it,
                                          ),
                                        };
                                      });
                                    }
                                  }}
                                />
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              );
            }

            if (block.type === "compare") {
              return (
                <div key={`compare-${blockIdx}`} className="vb-table-wrap nodrag nopan">
                  <table className="vb-table">
                    <thead>
                      <tr>
                        {block.columns.map((col, cIdx) => (
                          <th
                            key={`${col}-${cIdx}`}
                            className={cIdx === block.highlightCol ? "is-hi" : undefined}
                          >
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {block.rows.map((row, rIdx) => (
                        <tr key={`r-${rIdx}`}>
                          {block.columns.map((_, cIdx) => (
                            <td
                              key={`c-${cIdx}`}
                              className={cIdx === block.highlightCol ? "is-hi" : undefined}
                              style={
                                cIdx === 0
                                  ? { fontWeight: 600, color: "var(--text-primary)" }
                                  : undefined
                              }
                            >
                              {row[cIdx] ?? ""}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            }

            return null;
          })}
        </div>

        {actionsBlock
          ? (() => {
              const resolvedSelectedOpt = resolveDefaultSelectedOption(
                brief.selectedOption,
                actionsBlock.selectedOption,
                actionsBlock.options,
              );
              return (
                <div className="vb-footer nodrag nopan">
                  <div className="vb-footer-left">
                    {actionsBlock.options?.length ? (
                      actionsBlock.options.map((opt) => {
                        const active = resolvedSelectedOpt === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={active}
                            className={`vb-option-pill${active ? " is-active" : ""}`}
                            onClick={() => commitBrief({ ...brief, selectedOption: opt.id })}
                          >
                            {active ? <Check size={12} strokeWidth={2.4} /> : null}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })
                    ) : actionsBlock.secondary ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="subtle"
                        shape="pill"
                        onClick={() =>
                          dispatchAction(
                            actionsBlock.secondary!.prompt ||
                              (isZh
                                ? `基于当前卡片内容，${actionsBlock.secondary!.label}，并原地更新 card_id="${node.id}"。`
                                : `Revise card_id="${node.id}": ${actionsBlock.secondary!.label}.`),
                            actionsBlock.secondary!.label,
                            false,
                          )
                        }
                      >
                        {actionsBlock.secondary.label}
                      </Button>
                    ) : null}
                  </div>
                  <div className="vb-footer-right">
                    {brief.confirmedAt ? (
                      <span className="vb-confirmed">
                        <Check size={12} strokeWidth={2.2} />
                        {isZh ? "已确认" : "Confirmed"}
                      </span>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      shape="pill"
                      className="vb-primary-cta"
                      onClick={() => {
                        const picked = resolvedSelectedOpt
                          ? actionsBlock.options?.find((o) => o.id === resolvedSelectedOpt)?.label
                          : undefined;
                        const basePrompt = resolveBriefPrimaryPrompt({
                          customPrompt: actionsBlock.primary.prompt,
                          picked,
                          isZh,
                        });
                        dispatchAction(basePrompt, actionsBlock.primary.label, true);
                      }}
                    >
                      {actionsBlock.primary.label}
                    </Button>
                  </div>
                </div>
              );
            })()
          : null}

        {running ? (
          <CanvasGeneratingWave
            variant={brief.blocks.length > 0 ? "revise" : "create"}
            label={
              (node.generation as { detail?: string } | undefined)?.detail ||
              (isZh ? "正在生成视觉简报…" : "Generating brief…")
            }
          />
        ) : failed ? (
          <CanvasFailedState
            compact={brief.blocks.length > 0}
            kind="generic"
            error={(node.generation as { error?: string } | undefined)?.error}
            onRetry={() => {
              void retryCanvasCardViaAgent({
                nodeId: node.id,
                kindLabel: isZh ? "视觉简报" : "visual brief",
                title: displayTitle,
                savedPrompt: resolveSavedCardPrompt({
                  textInstruction: node.textInstruction,
                  generationPrompt: node.generation?.prompt,
                  text: node.text,
                  title: displayTitle,
                }),
                isZh,
                onPatch: (patch) => onPatch(node.id, patch),
              });
            }}
          />
        ) : null}
      </div>

      <Handle type="target" position={Position.Left} className="basic-node-handle" />
      {onAddConnectedNode ? (
        <CanvasNodeSourceHandle
          excludedKinds={excludedCanvasDownstreamKinds("brief")}
          onAddNode={(kind) =>
            onAddConnectedNode(node.id, kind, {
              x: node.x,
              y: node.y,
              width: node.width || 640,
              height: node.height || 520,
            })
          }
        />
      ) : null}
    </article>
  );
});
