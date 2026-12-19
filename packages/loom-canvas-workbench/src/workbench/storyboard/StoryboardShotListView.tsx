"use client";
import { Button, Select } from "@designpod/canvas-components";
import type React from "react";
import { Icon } from "../../ui/Icon";
import { CompositionSafeInput, CompositionSafeTextarea } from "../CompositionSafeField";
import { StoryboardShotAssets } from "../StoryboardAssetsControl";
import type { StoryboardAssetLibrary, StoryboardShotVideoState } from "../storyboard-assets";
import type { StoryboardPlan, StoryboardShot, StoryboardShotSize } from "../storyboard-card";
import { reorderStoryboardShot } from "../storyboard-card";
import { selectedStoryboardShotImage } from "../storyboard-shot-images";
import {
  StoryboardCameraMoveField,
  StoryboardDurationStepper,
  StoryboardShotImage,
  StoryboardShotMoreMenu,
  StoryboardShotVideoButton,
} from "./StoryboardShotControls";
import { patchShot, SHOT_SIZES, useStoryboardCopy } from "./storyboard-node-helpers";

export interface StoryboardShotListViewProps {
  tableRef: React.RefObject<HTMLElement | null>;
  listScrollable: boolean;
  selected: boolean;
  tableHeight: number | undefined;
  plan: StoryboardPlan;
  library?: StoryboardAssetLibrary;
  imgs: NonNullable<StoryboardAssetLibrary["images"]>;
  shotVideos: Record<string, StoryboardShotVideoState>;
  draggingShotId: string | null;
  setDraggingShotId: (id: string | null) => void;
  dropTarget: { shotId: string; placement: "before" | "after" } | null;
  setDropTarget: (target: { shotId: string; placement: "before" | "after" } | null) => void;
  inspectingShotId: string | null;
  setInspectingShotId: (id: string | null) => void;
  newTailId?: string;
  setNewTailId: (id: string | undefined) => void;
  isShotRelated: (shot: StoryboardShot) => boolean | undefined;
  onChange: (plan: StoryboardPlan) => void;
  onCreateImageNode: (shot: StoryboardShot) => void;
}

export function StoryboardShotListView({
  tableRef,
  listScrollable,
  selected,
  tableHeight,
  plan,
  library,
  imgs,
  shotVideos,
  draggingShotId,
  setDraggingShotId,
  dropTarget,
  setDropTarget,
  inspectingShotId,
  setInspectingShotId,
  newTailId,
  setNewTailId,
  isShotRelated,
  onChange,
  onCreateImageNode,
}: StoryboardShotListViewProps) {
  const sb = useStoryboardCopy();
  return (
    <section
      ref={tableRef}
      className={`storyboard-shot-section nodrag nopan${listScrollable ? " is-scrollable" : ""}${selected ? " nowheel" : ""}`}
      style={{ maxHeight: listScrollable ? tableHeight : undefined }}
      aria-label={sb.labels.shotList}
      role="table"
    >
      <div
        className="storyboard-shot-grid storyboard-shot-grid--compact storyboard-shot-grid-head"
        role="row"
      >
        {[
          sb.labels.shotNumber,
          sb.labels.colMedia,
          sb.labels.colScript,
          sb.labels.colParams,
          sb.labels.actions,
        ].map((label) => (
          <span key={label} role="columnheader">
            {label}
          </span>
        ))}
      </div>
      <div className="storyboard-shot-list" role="rowgroup">
        {plan.shots.map((shot, index) => {
          const videoState = shotVideos[shot.id];
          return (
            <div
              className={`storyboard-shot-item storyboard-shot-editor storyboard-shot-grid storyboard-shot-grid--compact${draggingShotId === shot.id ? " is-dragging" : ""}${dropTarget?.shotId === shot.id ? ` is-drop-${dropTarget.placement}` : ""}${inspectingShotId === shot.id ? " is-inspecting" : ""}`}
              key={shot.id}
              data-shot-id={shot.id}
              onClick={(event) => {
                if (
                  (event.target as Element).closest(
                    'button,input,textarea,select,[contenteditable="true"],[role="button"]',
                  )
                )
                  return;
                library?.onPinRelation?.({ kind: "shot", id: shot.id });
              }}
              data-asset-related={isShotRelated(shot)}
              onPointerEnter={(event) => {
                if (!draggingShotId && event.pointerType !== "touch")
                  library?.onHoverRelation?.({ kind: "shot", id: shot.id });
              }}
              onPointerLeave={() => library?.onHoverRelation?.()}
              onFocusCapture={() => library?.onHoverRelation?.({ kind: "shot", id: shot.id })}
              onBlurCapture={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  library?.onHoverRelation?.();
              }}
              role="row"
              onDragOver={(event) => {
                if (!draggingShotId || draggingShotId === shot.id) return;
                event.preventDefault();
                const bounds = event.currentTarget.getBoundingClientRect();
                setDropTarget({
                  shotId: shot.id,
                  placement: event.clientY < bounds.top + bounds.height / 2 ? "before" : "after",
                });
              }}
              onDrop={(event) => {
                event.preventDefault();
                const draggedId = event.dataTransfer.getData("text/plain") || draggingShotId;
                if (draggedId && draggedId !== shot.id) {
                  const bounds = event.currentTarget.getBoundingClientRect();
                  const placement =
                    event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
                  onChange(reorderStoryboardShot(plan, draggedId, shot.id, placement));
                }
                setDraggingShotId(null);
                setDropTarget(null);
              }}
            >
              <span className="storyboard-shot-cell storyboard-shot-number" role="cell">
                <Button
                  variant="ghost"
                  draggable
                  className="storyboard-shot-drag-handle nodrag nopan"
                  aria-label={sb.shotUi.dragSortAria(index + 1)}
                  title={sb.hints.dragToPinSort}
                  aria-pressed={
                    library?.pinnedRelation?.kind === "shot" &&
                    library.pinnedRelation.id === shot.id
                  }
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    library?.onPinRelation?.({ kind: "shot", id: shot.id });
                  }}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", shot.id);
                    setDraggingShotId(shot.id);
                    library?.onHoverRelation?.();
                  }}
                  onDragEnd={() => {
                    setDraggingShotId(null);
                    setDropTarget(null);
                  }}
                >
                  <span>{String(index + 1).padStart(2, "0")}</span>
                </Button>
              </span>

              <span className="storyboard-shot-cell storyboard-shot-image-cell" role="cell">
                <div className="storyboard-frame-pair">
                  <div>
                    <small>
                      {shot.tailFrame ? sb.labels.firstFrame : sb.labels.storyboardImage}
                    </small>
                    <StoryboardShotImage
                      shot={shot}
                      plan={plan}
                      index={index}
                      library={library}
                      surface="thumb"
                      onOpen={() =>
                        selectedStoryboardShotImage(shot, imgs) && library?.onFocusShotImage
                          ? library.onFocusShotImage(shot.id)
                          : onCreateImageNode(shot)
                      }
                    />
                  </div>
                  {shot.tailFrame ? (
                    <div>
                      <small>
                        {sb.labels.lastFrame}
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={sb.shotUi.removeLastFrameAria(index + 1)}
                          onClick={() =>
                            onChange(patchShot(plan, shot.id, { tailFrame: undefined }))
                          }
                        >
                          <Icon name="close" size={10} />
                        </Button>
                      </small>
                      <StoryboardShotImage
                        shot={shot}
                        frame="last"
                        initialOpen={newTailId === shot.id}
                        plan={plan}
                        index={index}
                        library={library}
                        surface="thumb"
                        onOpen={() => library?.onFocusShotImage?.(shot.id, "last")}
                      />
                    </div>
                  ) : library?.onGenerateShot ? (
                    <Button
                      variant="ghost"
                      className="storyboard-add-tail nodrag nopan"
                      aria-label={sb.shotUi.addLastFrameAria(index + 1)}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        setNewTailId(shot.id);
                        onChange(patchShot(plan, shot.id, { tailFrame: {} }));
                      }}
                    >
                      <Icon name="plus" size={12} />
                      <span>{sb.labels.addLastFrame}</span>
                    </Button>
                  ) : null}
                </div>
                <div className="storyboard-list-media-bar">
                  {library ? (
                    <StoryboardShotAssets
                      shot={shot}
                      library={library}
                      onChange={(next) =>
                        onChange(
                          patchShot(plan, shot.id, {
                            ...next,
                            imageAssetRevisions: shot.imageNodeId ? {} : undefined,
                          }),
                        )
                      }
                    />
                  ) : null}
                  <StoryboardShotVideoButton
                    shot={shot}
                    library={library}
                    videoState={videoState}
                    compact
                  />
                </div>
              </span>

              <span
                className="storyboard-shot-cell storyboard-list-script-cell"
                role="cell"
                onPointerDown={(event) => event.stopPropagation()}
              >
                <CompositionSafeTextarea
                  aria-label={sb.shotUi.descriptionAria(index + 1)}
                  className="storyboard-list-desc-input nodrag nopan"
                  value={shot.description}
                  rows={2}
                  placeholder={sb.hints.descriptionPlaceholder}
                  onValueChange={(description) =>
                    onChange(patchShot(plan, shot.id, { description }))
                  }
                />
                <div className="storyboard-card-dialogue-row">
                  <span className="storyboard-card-dialogue-mark" aria-hidden="true">
                    “
                  </span>
                  <CompositionSafeInput
                    aria-label={sb.shotUi.dialogueAria(index + 1)}
                    className="storyboard-card-dialogue-input nodrag nopan"
                    value={shot.dialogue}
                    placeholder={sb.labels.dialogueShortPlaceholder}
                    onValueChange={(dialogue) => onChange(patchShot(plan, shot.id, { dialogue }))}
                  />
                </div>
              </span>

              <span
                className="storyboard-shot-cell storyboard-list-params-cell"
                role="cell"
                onPointerDown={(event) => event.stopPropagation()}
              >
                <div className="storyboard-list-params-row">
                  <StoryboardDurationStepper
                    index={index}
                    value={shot.durationSec}
                    compact
                    onChange={(durationSec) => onChange(patchShot(plan, shot.id, { durationSec }))}
                  />
                  <Select
                    aria-label={sb.shotUi.shotSizeOptionsAria(index + 1)}
                    className="storyboard-inline-select is-compact"
                    value={shot.shotSize}
                    onChange={(event) => {
                      const nextSize = event.target.value as StoryboardShotSize;
                      const mappedCameraShot =
                        nextSize === "远景" || nextSize === "全景"
                          ? "wide"
                          : nextSize === "近景" || nextSize === "特写"
                            ? "close"
                            : "medium";
                      onChange(
                        patchShot(plan, shot.id, {
                          shotSize: nextSize,
                          ...(shot.cameraMove
                            ? { cameraMove: { ...shot.cameraMove, shot: mappedCameraShot } }
                            : {}),
                        }),
                      );
                    }}
                  >
                    {SHOT_SIZES.map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </Select>
                </div>
                <StoryboardCameraMoveField
                  index={index}
                  plan={plan}
                  shot={shot}
                  onChange={onChange}
                  className="is-compact"
                />
                {(shot.lighting?.trim() || shot.sound?.trim()) && (
                  <button
                    type="button"
                    className="storyboard-list-extra-hint nodrag nopan"
                    onClick={() => setInspectingShotId(shot.id)}
                  >
                    {[shot.lighting?.trim(), shot.sound?.trim()].filter(Boolean).join(" · ")}
                  </button>
                )}
              </span>

              <span className="storyboard-shot-cell storyboard-shot-actions" role="cell">
                <StoryboardShotMoreMenu
                  index={index}
                  plan={plan}
                  shot={shot}
                  onChange={onChange}
                  onOpenInspector={() => setInspectingShotId(shot.id)}
                />
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
