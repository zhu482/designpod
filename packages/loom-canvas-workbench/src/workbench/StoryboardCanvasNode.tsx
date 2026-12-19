"use client";
import { Button } from "@designpod/canvas-components";
import React from "react";
import { useCanvasLocale } from "../platform/canvas-locale";
import { notifyCanvasToast } from "../platform/canvas-toast";
import { Icon } from "../ui/Icon";
import { CompositionSafeInput, CompositionSafeTextarea } from "./CompositionSafeField";
import { StoryboardShotAssets } from "./StoryboardAssetsControl";
import {
  StoryboardEntryBody,
  StoryboardGenerationComposer,
} from "./storyboard/StoryboardGenerationComposer";
import {
  StoryboardDurationStepper,
  StoryboardShotImage,
  StoryboardShotMoreMenu,
  StoryboardShotVideoButton,
} from "./storyboard/StoryboardShotControls";
import { StoryboardShotInspectorDrawer } from "./storyboard/StoryboardShotInspector";
import { StoryboardShotListView } from "./storyboard/StoryboardShotListView";
import type { StoryboardEntryMode, StoryboardViewMode } from "./storyboard/storyboard-node-helpers";
import {
  patchShot,
  storyboardShotToVideoCameraMove,
  useStoryboardCopy,
} from "./storyboard/storyboard-node-helpers";
import type { StoryboardAssetLibrary } from "./storyboard-assets";
import type { StoryboardPlan, StoryboardShot } from "./storyboard-card";
import {
  buildStoryboardShotPrompt,
  createStoryboardShot,
  reorderStoryboardShot,
  storyboardDuration,
} from "./storyboard-card";
import { relatedStoryboardShots } from "./storyboard-relations";
import {
  selectedStoryboardShotImage,
  storyboardFrame,
  storyboardShotImages,
} from "./storyboard-shot-images";
import { storyboardTableViewportHeight } from "./storyboard-table-layout";
import { videoCameraMoveSummary } from "./video-camera-move";

export type { StoryboardEntryMode };
export { StoryboardEntryBody, StoryboardGenerationComposer };

export function StoryboardCanvasBody({
  plan,
  selected = false,
  onChange,
  onCreateImageNode,
  library,
  onHeightChange,
  isGeneratingScript = false,
  scriptPrompt = "",
  onRefineScript,
  onSendToTimeline,
}: {
  library?: StoryboardAssetLibrary;
  plan: StoryboardPlan;
  selected?: boolean;
  onChange: (plan: StoryboardPlan) => void;
  onCreateImageNode: (shot: StoryboardShot) => void;
  onHeightChange?: (height: number) => void;
  isGeneratingScript?: boolean;
  scriptPrompt?: string;
  onRefineScript?: (instruction: string) => void;
  onSendToTimeline?: () => void;
}) {
  const sb = useStoryboardCopy();
  const [viewMode, setViewMode] = React.useState<StoryboardViewMode>("board");
  const [expandedAll, setExpandedAll] = React.useState(false);
  const [inspectingShotId, setInspectingShotId] = React.useState<string | null>(null);
  const [refineOpen, setRefineOpen] = React.useState(false);
  const [refineDraft, setRefineDraft] = React.useState(scriptPrompt);
  const [draggingShotId, setDraggingShotId] = React.useState<string | null>(null);
  const [newTailId, setNewTailId] = React.useState<string>();
  const [dropTarget, setDropTarget] = React.useState<{
    shotId: string;
    placement: "before" | "after";
  } | null>(null);
  const [batchProgress, setBatchProgress] = React.useState<{
    kind: "image" | "video";
    done: number;
    total: number;
  } | null>(null);

  const duration = storyboardDuration(plan);
  const relatedShots = relatedStoryboardShots(plan.shots, library?.assets || [], library?.relation);
  const imgs = library?.images || [];
  const shotVideos = library?.shotVideos || {};

  // Progress counts for the topbar status strip
  const readyImageCount = React.useMemo(
    () =>
      plan.shots.filter((shot) => Boolean(selectedStoryboardShotImage(shot, imgs)?.path)).length,
    [imgs, plan.shots],
  );

  const generatingImageCount = React.useMemo(
    () =>
      plan.shots.filter((shot) =>
        storyboardShotImages(shot, imgs).some((item) => item.status === "generating"),
      ).length,
    [imgs, plan.shots],
  );

  const readyVideoCount = React.useMemo(
    () => plan.shots.filter((shot) => shotVideos[shot.id]?.status === "done").length,
    [plan.shots, shotVideos],
  );

  const hasAnyMedia =
    readyImageCount > 0 ||
    readyVideoCount > 0 ||
    plan.shots.some((shot) => Boolean(shot.videoNodeId || shot.selectedImagePath));

  const missingImageShots = React.useMemo(() => {
    if (!library?.onGenerateShot) return [];
    return plan.shots.filter((shot) => {
      if (!shot.description.trim() && !shot.finalPrompt?.trim()) return false;
      const ready = selectedStoryboardShotImage(shot, imgs);
      if (ready?.path) return false;
      const pending = storyboardShotImages(shot, imgs).some((item) => item.status === "generating");
      return !pending;
    });
  }, [imgs, library?.onGenerateShot, plan.shots]);

  const readyVideoShots = React.useMemo(() => {
    if (!library?.onCreateShotVideo) return [];
    return plan.shots.filter((shot) => {
      const vState = shotVideos[shot.id];
      if (vState?.status === "done" || vState?.status === "running") return false;
      if (shot.videoNodeId && !vState) return false;
      const firstReady = Boolean(selectedStoryboardShotImage(shot, imgs)?.path);
      if (!firstReady) return false;
      if (shot.tailFrame && !selectedStoryboardShotImage(shot.tailFrame, imgs)?.path) return false;
      return true;
    });
  }, [imgs, library?.onCreateShotVideo, plan.shots, shotVideos]);

  const canvasLocale = useCanvasLocale();
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleBatchGenerateImages = React.useCallback(async () => {
    if (!library?.onGenerateShot || batchProgress || missingImageShots.length === 0) return;
    const targets = [...missingImageShots];
    let failedCount = 0;
    setBatchProgress({ kind: "image", done: 0, total: targets.length });
    try {
      for (let i = 0; i < targets.length; i += 1) {
        if (!mountedRef.current) break;
        const shot = targets[i]!;
        const ratio = storyboardFrame(shot, "first").imageRatio ?? plan.aspectRatio;
        const prompt = buildStoryboardShotPrompt({ ...plan, aspectRatio: ratio }, shot);
        if (prompt.trim()) {
          try {
            await library.onGenerateShot(shot.id, prompt, 1, "first", ratio);
          } catch {
            failedCount += 1;
          }
        }
        if (!mountedRef.current) break;
        setBatchProgress({ kind: "image", done: i + 1, total: targets.length });
        if (i < targets.length - 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 220));
        }
      }
      if (mountedRef.current && failedCount > 0) {
        notifyCanvasToast(
          canvasLocale === "en"
            ? `${failedCount} of ${targets.length} shot image requests failed.`
            : `共 ${targets.length} 个镜头中有 ${failedCount} 个出图失败，可单镜重试`,
          "error",
        );
      }
    } finally {
      if (mountedRef.current) setBatchProgress(null);
    }
  }, [batchProgress, canvasLocale, library, missingImageShots, plan]);

  const handleBatchCreateVideos = React.useCallback(async () => {
    if (!library?.onCreateShotVideo || batchProgress || readyVideoShots.length === 0) return;
    const targets = [...readyVideoShots];
    let failedCount = 0;
    setBatchProgress({ kind: "video", done: 0, total: targets.length });
    try {
      for (let i = 0; i < targets.length; i += 1) {
        if (!mountedRef.current) break;
        const shot = targets[i]!;
        try {
          library.onCreateShotVideo(shot.id);
        } catch {
          failedCount += 1;
        }
        if (!mountedRef.current) break;
        setBatchProgress({ kind: "video", done: i + 1, total: targets.length });
        if (i < targets.length - 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 200));
        }
      }
      if (mountedRef.current && failedCount > 0) {
        notifyCanvasToast(
          canvasLocale === "en"
            ? `${failedCount} of ${targets.length} shot video requests failed.`
            : `共 ${targets.length} 个镜头中有 ${failedCount} 个视频生成失败`,
          "error",
        );
      }
    } finally {
      if (mountedRef.current) setBatchProgress(null);
    }
  }, [batchProgress, canvasLocale, library, readyVideoShots]);

  const inspectingIndex = inspectingShotId
    ? plan.shots.findIndex((s) => s.id === inspectingShotId)
    : -1;
  const inspectingShot = inspectingIndex >= 0 ? plan.shots[inspectingIndex] : undefined;

  React.useEffect(() => {
    if (inspectingShotId && !inspectingShot) setInspectingShotId(null);
  }, [inspectingShot, inspectingShotId]);

  React.useEffect(() => {
    if (!newTailId) return;
    if (plan.shots.some((shot) => shot.id === newTailId && Boolean(shot.tailFrame))) {
      setNewTailId(undefined);
    }
  }, [newTailId, plan.shots]);

  const bodyRef = React.useRef<HTMLDivElement>(null);
  const tableRef = React.useRef<HTMLElement>(null);
  const [tableHeight, setTableHeight] = React.useState<number>();

  React.useLayoutEffect(() => {
    const table = tableRef.current;
    if (viewMode !== "list" || expandedAll || !table || typeof ResizeObserver === "undefined") {
      setTableHeight(undefined);
      return;
    }
    const rows = [...table.querySelectorAll<HTMLElement>(".storyboard-shot-item")];
    const header = table.querySelector<HTMLElement>(".storyboard-shot-grid-head");
    const measure = () =>
      setTableHeight(
        storyboardTableViewportHeight(
          rows.map((row) => row.offsetHeight),
          header?.offsetHeight || 0,
        ),
      );
    measure();
    const observer = new ResizeObserver(measure);
    rows.slice(0, 4).forEach((row) => observer.observe(row));
    if (header) observer.observe(header);
    return () => observer.disconnect();
  }, [expandedAll, plan.shots, viewMode]);

  React.useEffect(() => {
    const body = bodyRef.current;
    if (!body || !onHeightChange || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (body.offsetHeight > 0) onHeightChange(Math.ceil(body.offsetHeight) + 2);
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, [onHeightChange]);

  const canToggleExpand = viewMode === "board" ? plan.shots.length > 6 : plan.shots.length > 4;
  const boardScrollable = viewMode === "board" && !expandedAll && plan.shots.length > 6;
  const listScrollable = viewMode === "list" && !expandedAll && plan.shots.length > 4;

  const isShotRelated = (shot: StoryboardShot) =>
    relatedShots.some((s) => s.id === shot.id) ||
    Boolean(
      library?.focusedAssetId &&
        (shot.characters?.some((r) => r.assetId === library.focusedAssetId) ||
          shot.scene?.assetId === library.focusedAssetId),
    );

  return (
    <div
      ref={bodyRef}
      className={`storyboard-node-body${inspectingShot ? " is-inspecting" : ""}`}
      data-storyboard-scope={library?.storyboardId}
      data-relation-active={Boolean(library?.relation)}
    >
      <header className="storyboard-card-toolbar node-drag-surface">
        <div className="storyboard-card-stats">
          <span className="storyboard-stat-summary">
            {plan.shots.length} {sb.labels.shotAbbrev} {duration} {sb.labels.seconds}
          </span>
          <span
            className={`storyboard-progress-chip${readyImageCount === plan.shots.length && plan.shots.length > 0 ? " is-done" : ""}${generatingImageCount > 0 ? " is-running" : ""}`}
          >
            <i className="storyboard-progress-dot" aria-hidden="true" />
            {sb.labels.progressImages(readyImageCount, plan.shots.length)}
          </span>
        </div>

        <div className="storyboard-card-actions nodrag nopan">
          <div
            className="storyboard-view-switch"
            role="group"
            aria-label={sb.labels.storyboardScript}
          >
            <button
              type="button"
              className={viewMode === "board" ? "is-active" : ""}
              onClick={() => {
                setNewTailId(undefined);
                setViewMode("board");
              }}
            >
              {sb.labels.viewBoard}
            </button>
            <button
              type="button"
              className={viewMode === "list" ? "is-active" : ""}
              onClick={() => {
                setNewTailId(undefined);
                setViewMode("list");
              }}
            >
              {sb.labels.viewList}
            </button>
          </div>

          {canToggleExpand && (
            <Button
              type="button"
              variant="ghost"
              className="storyboard-action-secondary"
              onClick={() => setExpandedAll((current) => !current)}
            >
              <Icon name={expandedAll ? "collapse" : "expand"} size={13} />
              <span>{expandedAll ? sb.labels.collapseList : sb.labels.expandAll}</span>
            </Button>
          )}

          {onRefineScript && (
            <Button
              type="button"
              variant="ghost"
              className={`storyboard-action-secondary${refineOpen ? " is-active" : ""}`}
              disabled={isGeneratingScript}
              onClick={() => setRefineOpen((current) => !current)}
            >
              <Icon name="sparkle" size={13} />
              <span>{sb.labels.aiRefine}</span>
            </Button>
          )}

          {library?.onGenerateShot &&
            (missingImageShots.length > 0 || batchProgress?.kind === "image") && (
              <Button
                type="button"
                variant="ghost"
                className="storyboard-action-secondary"
                disabled={Boolean(batchProgress)}
                onClick={() => void handleBatchGenerateImages()}
              >
                <Icon name="image" size={13} />
                <span>
                  {batchProgress?.kind === "image"
                    ? sb.labels.batchImagesProgress(batchProgress.done, batchProgress.total)
                    : sb.labels.batchImages(missingImageShots.length)}
                </span>
              </Button>
            )}

          {library?.onCreateShotVideo &&
            (readyVideoShots.length > 0 || batchProgress?.kind === "video") && (
              <Button
                type="button"
                variant="ghost"
                className="storyboard-action-secondary"
                disabled={Boolean(batchProgress)}
                onClick={() => void handleBatchCreateVideos()}
              >
                <Icon name="video" size={13} />
                <span>
                  {batchProgress?.kind === "video"
                    ? sb.labels.batchVideosProgress(batchProgress.done, batchProgress.total)
                    : sb.labels.batchVideos(readyVideoShots.length)}
                </span>
              </Button>
            )}

          {onSendToTimeline && hasAnyMedia && (
            <Button
              type="button"
              variant="ghost"
              className="storyboard-action-secondary storyboard-action-timeline"
              onClick={onSendToTimeline}
            >
              <Icon name="clip" size={13} />
              <span>{sb.labels.sendToTimeline}</span>
            </Button>
          )}

          <Button
            type="button"
            variant="primary"
            className="storyboard-action-primary"
            onClick={() => onChange({ ...plan, shots: [...plan.shots, createStoryboardShot()] })}
          >
            <Icon name="plus" size={13} />
            <span>{sb.labels.addShot}</span>
          </Button>
        </div>
      </header>

      {(isGeneratingScript || refineOpen) && onRefineScript && (
        <div
          className="storyboard-refine-bar nodrag nopan"
          onPointerDown={(event) => event.stopPropagation()}
        >
          {isGeneratingScript ? (
            <div className="storyboard-refine-running" role="status">
              <span className="basic-output-spinner" aria-hidden="true" />
              <span>{sb.labels.aiRefiningBanner}</span>
            </div>
          ) : (
            <form
              className="storyboard-refine-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!refineDraft.trim()) return;
                onRefineScript(refineDraft.trim());
                setRefineOpen(false);
              }}
            >
              <Icon name="sparkle" size={14} className="storyboard-refine-icon" />
              <CompositionSafeInput
                aria-label={sb.labels.aiRefine}
                className="storyboard-refine-input"
                value={refineDraft}
                placeholder={sb.labels.aiRefinePlaceholder}
                onValueChange={setRefineDraft}
              />
              <Button
                type="submit"
                variant="primary"
                className="storyboard-refine-submit"
                disabled={!refineDraft.trim()}
              >
                {sb.labels.aiRefineSubmit}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="storyboard-refine-close"
                onClick={() => setRefineOpen(false)}
              >
                <Icon name="close" size={13} />
              </Button>
            </form>
          )}
        </div>
      )}

      <div className="storyboard-workspace-stage">
        {viewMode === "board" ? (
          <section
            className={`storyboard-board-section nodrag nopan${boardScrollable ? " is-scrollable" : ""}${selected ? " nowheel" : ""}`}
            aria-label={sb.labels.shotList}
          >
            <div className="storyboard-board-grid">
              {plan.shots.map((shot, index) => {
                const videoState = shotVideos[shot.id];
                const hasImage = Boolean(selectedStoryboardShotImage(shot, imgs)?.path);
                const cameraMove = storyboardShotToVideoCameraMove(shot);
                const cameraTooltip = cameraMove
                  ? videoCameraMoveSummary(cameraMove)
                  : shot.cameraMovement;
                const shortCamera = shot.cameraMovement || "";
                const hasDialogue = Boolean(shot.dialogue?.trim());
                return (
                  <article
                    key={shot.id}
                    data-shot-id={shot.id}
                    data-asset-related={isShotRelated(shot)}
                    className={`storyboard-shot-card${draggingShotId === shot.id ? " is-dragging" : ""}${dropTarget?.shotId === shot.id ? ` is-drop-${dropTarget.placement}` : ""}${inspectingShotId === shot.id ? " is-inspecting" : ""}`}
                    onClick={(event) => {
                      if (
                        (event.target as Element).closest(
                          'button,input,textarea,select,[contenteditable="true"],[role="button"]',
                        )
                      )
                        return;
                      library?.onPinRelation?.({ kind: "shot", id: shot.id });
                    }}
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
                    onDragOver={(event) => {
                      if (!draggingShotId || draggingShotId === shot.id) return;
                      event.preventDefault();
                      const bounds = event.currentTarget.getBoundingClientRect();
                      setDropTarget({
                        shotId: shot.id,
                        placement:
                          event.clientX < bounds.left + bounds.width / 2 ? "before" : "after",
                      });
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const draggedId = event.dataTransfer.getData("text/plain") || draggingShotId;
                      if (draggedId && draggedId !== shot.id) {
                        const bounds = event.currentTarget.getBoundingClientRect();
                        const placement =
                          event.clientX < bounds.left + bounds.width / 2 ? "before" : "after";
                        onChange(reorderStoryboardShot(plan, draggedId, shot.id, placement));
                      }
                      setDraggingShotId(null);
                      setDropTarget(null);
                    }}
                  >
                    <div
                      className={`storyboard-shot-card__stage${hasImage ? " has-image" : ""}${shot.tailFrame ? " has-tail-frame" : ""}`}
                    >
                      {shot.tailFrame ? (
                        <div className="storyboard-shot-card__split-stage">
                          <div className="storyboard-shot-card__split-pane">
                            <StoryboardShotImage
                              shot={shot}
                              plan={plan}
                              index={index}
                              library={library}
                              surface="split"
                              onOpen={() =>
                                hasImage && library?.onFocusShotImage
                                  ? library.onFocusShotImage(shot.id)
                                  : onCreateImageNode(shot)
                              }
                            />
                          </div>
                          <span className="storyboard-shot-card__split-arrow" aria-hidden="true">
                            →
                          </span>
                          <div className="storyboard-shot-card__split-pane">
                            <StoryboardShotImage
                              shot={shot}
                              frame="last"
                              initialOpen={newTailId === shot.id}
                              plan={plan}
                              index={index}
                              library={library}
                              surface="split"
                              onOpen={() => library?.onFocusShotImage?.(shot.id, "last")}
                            />
                            <button
                              type="button"
                              className="storyboard-shot-card__tail-remove nodrag nopan"
                              aria-label={sb.shotUi.removeLastFrameAria(index + 1)}
                              onClick={(event) => {
                                event.stopPropagation();
                                onChange(patchShot(plan, shot.id, { tailFrame: undefined }));
                              }}
                            >
                              <Icon name="close" size={10} />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <StoryboardShotImage
                            shot={shot}
                            plan={plan}
                            index={index}
                            library={library}
                            surface="card"
                            onOpen={() =>
                              hasImage && library?.onFocusShotImage
                                ? library.onFocusShotImage(shot.id)
                                : onCreateImageNode(shot)
                            }
                          />
                          {library?.onGenerateShot ? (
                            <button
                              type="button"
                              className="storyboard-shot-card__add-tail nodrag nopan"
                              aria-label={sb.shotUi.addLastFrameAria(index + 1)}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={(event) => {
                                event.stopPropagation();
                                setNewTailId(shot.id);
                                onChange(patchShot(plan, shot.id, { tailFrame: {} }));
                              }}
                            >
                              <Icon name="plus" size={11} />
                              <span>{sb.labels.lastFrame}</span>
                            </button>
                          ) : null}
                        </>
                      )}

                      <div className="storyboard-shot-card__overlay-top">
                        <div className="storyboard-shot-card__top-left">
                          <button
                            type="button"
                            draggable
                            className="storyboard-shot-badge-num nodrag nopan"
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
                            {String(index + 1).padStart(2, "0")}
                          </button>
                          <StoryboardDurationStepper
                            index={index}
                            value={shot.durationSec}
                            compact
                            onChange={(durationSec) =>
                              onChange(patchShot(plan, shot.id, { durationSec }))
                            }
                          />
                        </div>

                        <button
                          type="button"
                          className="storyboard-shot-badge-camera nodrag nopan"
                          onClick={(event) => {
                            event.stopPropagation();
                            setInspectingShotId(shot.id);
                          }}
                          title={cameraTooltip || sb.labels.details}
                        >
                          <span>{shot.shotSize}</span>
                          {shortCamera ? (
                            <>
                              <i>·</i>
                              <span>{shortCamera}</span>
                            </>
                          ) : null}
                        </button>
                      </div>
                    </div>

                    <div
                      className="storyboard-shot-card__body"
                      onPointerDown={(event) => event.stopPropagation()}
                    >
                      <CompositionSafeTextarea
                        aria-label={sb.shotUi.descriptionAria(index + 1)}
                        className="storyboard-card-desc-input nodrag nopan"
                        value={shot.description}
                        rows={3}
                        placeholder={sb.hints.descriptionPlaceholder}
                        onValueChange={(description) =>
                          onChange(patchShot(plan, shot.id, { description }))
                        }
                      />
                      <div
                        className={`storyboard-card-dialogue-row${hasDialogue ? " has-value" : " is-empty"}`}
                      >
                        <span className="storyboard-card-dialogue-mark" aria-hidden="true">
                          “
                        </span>
                        <CompositionSafeInput
                          aria-label={sb.shotUi.dialogueAria(index + 1)}
                          className="storyboard-card-dialogue-input nodrag nopan"
                          value={shot.dialogue}
                          placeholder={sb.labels.dialogueShortPlaceholder}
                          onValueChange={(dialogue) =>
                            onChange(patchShot(plan, shot.id, { dialogue }))
                          }
                        />
                      </div>
                    </div>

                    <footer
                      className="storyboard-shot-card__footer"
                      onPointerDown={(event) => event.stopPropagation()}
                    >
                      <div className="storyboard-shot-card__footer-left">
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
                      </div>
                      <div className="storyboard-shot-card__footer-right">
                        {hasImage ? (
                          <StoryboardShotVideoButton
                            shot={shot}
                            library={library}
                            videoState={videoState}
                            compact
                            hideWhenUnavailable
                          />
                        ) : null}
                        <StoryboardShotMoreMenu
                          index={index}
                          plan={plan}
                          shot={shot}
                          onChange={onChange}
                          onOpenInspector={() => setInspectingShotId(shot.id)}
                        />
                      </div>
                    </footer>
                  </article>
                );
              })}
            </div>
          </section>
        ) : (
          <StoryboardShotListView
            tableRef={tableRef}
            listScrollable={listScrollable}
            selected={selected}
            tableHeight={tableHeight}
            plan={plan}
            library={library}
            imgs={imgs}
            shotVideos={shotVideos}
            draggingShotId={draggingShotId}
            setDraggingShotId={setDraggingShotId}
            dropTarget={dropTarget}
            setDropTarget={setDropTarget}
            inspectingShotId={inspectingShotId}
            setInspectingShotId={setInspectingShotId}
            newTailId={newTailId}
            setNewTailId={setNewTailId}
            isShotRelated={isShotRelated}
            onChange={onChange}
            onCreateImageNode={onCreateImageNode}
          />
        )}

        {inspectingShot && (
          <StoryboardShotInspectorDrawer
            plan={plan}
            shot={inspectingShot}
            index={inspectingIndex}
            library={library}
            videoState={shotVideos[inspectingShot.id]}
            onChange={onChange}
            onCreateImageNode={onCreateImageNode}
            onSelectShot={setInspectingShotId}
            onClose={() => setInspectingShotId(null)}
          />
        )}
      </div>
    </div>
  );
}
