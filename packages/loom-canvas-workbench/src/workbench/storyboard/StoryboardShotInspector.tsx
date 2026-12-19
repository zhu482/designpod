"use client";
import { Button, Select } from "@designpod/canvas-components";
import React from "react";
import { createPortal } from "react-dom";
import { Icon } from "../../ui/Icon";
import { CompositionSafeInput, CompositionSafeTextarea } from "../CompositionSafeField";
import { StoryboardShotAssets } from "../StoryboardAssetsControl";
import type { StoryboardAssetLibrary, StoryboardShotVideoState } from "../storyboard-assets";
import type { StoryboardPlan, StoryboardShot, StoryboardShotSize } from "../storyboard-card";
import {
  buildStoryboardShotPrompt,
  duplicateStoryboardShot,
  removeStoryboardShot,
} from "../storyboard-card";
import {
  selectedStoryboardShotImage,
  storyboardFrame,
  storyboardShotImages,
} from "../storyboard-shot-images";
import {
  StoryboardCameraMoveField,
  StoryboardDurationStepper,
  StoryboardShotImage,
  StoryboardShotVideoButton,
} from "./StoryboardShotControls";
import { patchShot, SHOT_SIZES, useStoryboardCopy } from "./storyboard-node-helpers";

export function StoryboardShotInspectorDrawer({
  plan,
  shot,
  index,
  library,
  videoState,
  onChange,
  onCreateImageNode,
  onSelectShot,
  onClose,
}: {
  plan: StoryboardPlan;
  shot: StoryboardShot;
  index: number;
  library?: StoryboardAssetLibrary;
  videoState?: StoryboardShotVideoState;
  onChange: (plan: StoryboardPlan) => void;
  onCreateImageNode: (shot: StoryboardShot) => void;
  onSelectShot: (shotId: string) => void;
  onClose: () => void;
}) {
  const sb = useStoryboardCopy();
  const [newTail, setNewTail] = React.useState(false);
  const [generatingQuickShotId, setGeneratingQuickShotId] = React.useState<string | null>(null);
  const [quickError, setQuickError] = React.useState("");
  const shotNum = String(index + 1).padStart(2, "0");

  React.useEffect(() => {
    setNewTail(false);
    setQuickError("");
  }, [shot.id]);

  React.useEffect(() => {
    if (newTail && shot.tailFrame) {
      setNewTail(false);
    }
  }, [newTail, shot.tailFrame]);
  const prevShot = index > 0 ? plan.shots[index - 1] : undefined;
  const nextShot = index < plan.shots.length - 1 ? plan.shots[index + 1] : undefined;
  const imgs = library?.images || [];
  const hasImage = Boolean(selectedStoryboardShotImage(shot, imgs)?.path);
  const imagePending =
    generatingQuickShotId === shot.id ||
    storyboardShotImages(shot, imgs).some((item) => item.status === "generating");

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (
        document.querySelector(
          '[data-loom-portal-layer="popover"], [data-loom-portal-layer="dialog"], [data-loom-portal-layer="menu"]',
        )
      )
        return;
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleQuickGenerate = async () => {
    if (!library?.onGenerateShot || imagePending) return;
    const targetShotId = shot.id;
    const ratio = storyboardFrame(shot, "first").imageRatio ?? plan.aspectRatio;
    const prompt = buildStoryboardShotPrompt({ ...plan, aspectRatio: ratio }, shot);
    if (!prompt.trim()) return;
    setQuickError("");
    setGeneratingQuickShotId(targetShotId);
    try {
      await library.onGenerateShot(targetShotId, prompt, 1, "first", ratio);
    } catch (error) {
      setQuickError(error instanceof Error ? error.message : String(error));
    } finally {
      setGeneratingQuickShotId((cur) => (cur === targetShotId ? null : cur));
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <aside
      className="canvas-workbench storyboard-inspector-viewport-panel nodrag nopan nowheel"
      data-loom-portal-layer="inspector"
      aria-label={sb.labels.inspectorTitle(shotNum)}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <header className="storyboard-inspector-header">
        <div className="storyboard-inspector-title-group">
          <strong>{sb.labels.inspectorTitle(shotNum)}</strong>
          <span>
            {index + 1} / {plan.shots.length}
          </span>
        </div>
        <div className="storyboard-inspector-nav">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={!prevShot}
            aria-label={sb.labels.prevShot}
            title={sb.labels.prevShot}
            onClick={() => {
              if (prevShot) onSelectShot(prevShot.id);
            }}
          >
            ‹
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={!nextShot}
            aria-label={sb.labels.nextShot}
            title={sb.labels.nextShot}
            onClick={() => {
              if (nextShot) onSelectShot(nextShot.id);
            }}
          >
            ›
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={sb.labels.collapseList}
            onClick={onClose}
          >
            <Icon name="close" size={14} />
          </Button>
        </div>
      </header>

      <div className="storyboard-inspector-body nowheel">
        <section className="storyboard-inspector-section">
          <span className="storyboard-inspector-label">{sb.labels.framesSection}</span>
          <div className="storyboard-frame-pair storyboard-inspector-frames">
            <div>
              <small>{shot.tailFrame ? sb.labels.firstFrame : sb.labels.storyboardImage}</small>
              <StoryboardShotImage
                key={`${shot.id}:first`}
                shot={shot}
                plan={plan}
                index={index}
                library={library}
                surface="thumb"
                onOpen={() =>
                  hasImage && library?.onFocusShotImage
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
                    onClick={() => {
                      setNewTail(false);
                      onChange(patchShot(plan, shot.id, { tailFrame: undefined }));
                    }}
                  >
                    <Icon name="close" size={10} />
                  </Button>
                </small>
                <StoryboardShotImage
                  key={`${shot.id}:last`}
                  shot={shot}
                  frame="last"
                  initialOpen={newTail}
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
                onClick={() => {
                  setNewTail(true);
                  onChange(patchShot(plan, shot.id, { tailFrame: {} }));
                }}
              >
                <Icon name="plus" size={12} />
                <span>{sb.labels.addLastFrame}</span>
              </Button>
            ) : null}
          </div>
        </section>

        {library ? (
          <section className="storyboard-inspector-section">
            <span className="storyboard-inspector-label">{sb.labels.refsSection}</span>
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
          </section>
        ) : null}

        <section className="storyboard-inspector-section">
          <span className="storyboard-inspector-label">{sb.labels.description}</span>
          <CompositionSafeTextarea
            aria-label={sb.shotUi.descriptionAria(index + 1)}
            className="storyboard-inspector-textarea"
            value={shot.description}
            rows={4}
            placeholder={sb.hints.descriptionPlaceholder}
            onValueChange={(description) => onChange(patchShot(plan, shot.id, { description }))}
          />
        </section>

        <section className="storyboard-inspector-section">
          <span className="storyboard-inspector-label">{sb.hints.dialogueLabel}</span>
          <CompositionSafeTextarea
            aria-label={sb.shotUi.dialogueAria(index + 1)}
            className="storyboard-inspector-textarea"
            value={shot.dialogue}
            rows={2}
            placeholder={sb.hints.dialoguePlaceholder}
            onValueChange={(dialogue) => onChange(patchShot(plan, shot.id, { dialogue }))}
          />
        </section>

        <section className="storyboard-inspector-row">
          <div className="storyboard-inspector-section">
            <span className="storyboard-inspector-label">{sb.labels.duration}</span>
            <StoryboardDurationStepper
              index={index}
              value={shot.durationSec}
              onChange={(durationSec) => onChange(patchShot(plan, shot.id, { durationSec }))}
            />
          </div>
          <div className="storyboard-inspector-section">
            <span className="storyboard-inspector-label">{sb.labels.shotSize}</span>
            <Select
              aria-label={sb.shotUi.shotSizeOptionsAria(index + 1)}
              className="storyboard-inline-select"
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
        </section>

        <section className="storyboard-inspector-section">
          <span className="storyboard-inspector-label">{sb.labels.cameraMove}</span>
          <StoryboardCameraMoveField
            index={index}
            plan={plan}
            shot={shot}
            onChange={onChange}
            className="is-full-width"
          />
        </section>

        <section className="storyboard-inspector-row">
          <div className="storyboard-inspector-section">
            <span className="storyboard-inspector-label">{sb.labels.lighting}</span>
            <CompositionSafeInput
              aria-label={sb.shotUi.lightingAria(index + 1)}
              className="storyboard-inspector-input"
              value={shot.lighting || ""}
              placeholder={sb.hints.lightingPlaceholder}
              onValueChange={(lighting) => onChange(patchShot(plan, shot.id, { lighting }))}
            />
          </div>
          <div className="storyboard-inspector-section">
            <span className="storyboard-inspector-label">{sb.labels.sfx}</span>
            <CompositionSafeInput
              aria-label={sb.shotUi.sfxAria(index + 1)}
              className="storyboard-inspector-input"
              value={shot.sound || ""}
              placeholder={sb.hints.sfxPlaceholder}
              onValueChange={(sound) => onChange(patchShot(plan, shot.id, { sound }))}
            />
          </div>
        </section>

        <section className="storyboard-inspector-section">
          <span className="storyboard-inspector-label">{sb.labels.finalPrompt}</span>
          <CompositionSafeTextarea
            aria-label={sb.shotUi.finalPromptAria(index + 1)}
            className="storyboard-inspector-textarea"
            value={shot.finalPrompt || ""}
            rows={4}
            placeholder={sb.hints.finalPromptAuto}
            onValueChange={(finalPrompt) => onChange(patchShot(plan, shot.id, { finalPrompt }))}
          />
          {quickError ? (
            <p className="storyboard-inline-error" role="alert">
              {quickError}
            </p>
          ) : null}
        </section>
      </div>

      <footer className="storyboard-inspector-footer">
        <div className="storyboard-inspector-footer-left">
          {library?.onGenerateShot && (
            <Button
              type="button"
              variant="primary"
              className="storyboard-inspector-gen-btn"
              disabled={imagePending || (!shot.description.trim() && !shot.finalPrompt?.trim())}
              onClick={() => void handleQuickGenerate()}
            >
              {imagePending ? (
                <span className="basic-output-spinner" aria-hidden="true" />
              ) : (
                <Icon name="image" size={13} />
              )}
              <span>
                {imagePending
                  ? sb.labels.generating
                  : hasImage
                    ? sb.labels.generateNewVersion
                    : sb.labels.generateStoryboard}
              </span>
            </Button>
          )}
          <StoryboardShotVideoButton
            shot={shot}
            library={library}
            videoState={videoState}
            hideWhenUnavailable
          />
        </div>
        <div className="storyboard-inspector-footer-right">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            title={sb.actions.duplicateShot}
            aria-label={sb.actions.duplicateShot}
            onClick={() => onChange(duplicateStoryboardShot(plan, shot.id))}
          >
            <Icon name="copy" size={14} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="is-destructive"
            title={sb.actions.deleteShot}
            aria-label={sb.actions.deleteShot}
            disabled={plan.shots.length <= 1}
            onClick={() => {
              onChange(removeStoryboardShot(plan, shot.id));
              onClose();
            }}
          >
            <Icon name="trash" size={14} />
          </Button>
        </div>
      </footer>
    </aside>,
    document.body,
  );
}
