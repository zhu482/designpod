"use client";
import { Button, Select } from "@designpod/canvas-components";
import React from "react";
import { projectFileUrl } from "../../platform/api-base";
import {
  requireCanvasMenuRenderer,
  useCanvasNodeOverlayPortalContainer,
  useCanvasUiHost,
} from "../../platform/ui-host";
import { Icon } from "../../ui/Icon";
import { CanvasFailedState } from "../CanvasFailedState";
import { CanvasPreviewImage } from "../CanvasPreviewImage";
import { CanvasSegmentedControl } from "../CanvasSegmentedControl";
import { CompositionSafeTextarea } from "../CompositionSafeField";
import { ImageReferenceResourcePicker } from "../ImageReferenceResourcePicker";
import { AssetPopover } from "../StoryboardAssetsControl";
import type { StoryboardAssetLibrary, StoryboardShotVideoState } from "../storyboard-assets";
import { resolveStoryboardAsset } from "../storyboard-assets";
import type { StoryboardPlan, StoryboardShot } from "../storyboard-card";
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
import { VideoCameraMoveControl } from "../VideoCameraMoveControl";
import { videoCameraMoveSummary } from "../video-camera-move";
import {
  clampDuration,
  patchShot,
  storyboardShotToVideoCameraMove,
  useStoryboardCopy,
  videoMoveToStoryboardMovement,
  videoShotToStoryboardShotSize,
} from "./storyboard-node-helpers";

export function StoryboardDurationStepper({
  index,
  value,
  onChange,
  compact = false,
}: {
  index: number;
  value: number;
  onChange: (nextSec: number) => void;
  compact?: boolean;
}) {
  const sb = useStoryboardCopy();
  return (
    <div
      className={`storyboard-duration-stepper nodrag nopan${compact ? " is-compact" : ""}`}
      role="group"
      aria-label={sb.shotUi.durationAria(index + 1)}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="storyboard-duration-step-btn"
        aria-label={`${sb.shotUi.durationAria(index + 1)} -1`}
        disabled={value <= 1}
        onClick={() => onChange(clampDuration(value - 1))}
      >
        −
      </button>
      <span className="storyboard-duration-step-val">{value}s</span>
      <button
        type="button"
        className="storyboard-duration-step-btn"
        aria-label={`${sb.shotUi.durationAria(index + 1)} +1`}
        disabled={value >= 30}
        onClick={() => onChange(clampDuration(value + 1))}
      >
        +
      </button>
    </div>
  );
}

export function StoryboardCameraMoveField({
  index,
  onChange,
  plan,
  shot,
  className = "",
}: {
  index: number;
  onChange: (plan: StoryboardPlan) => void;
  plan: StoryboardPlan;
  shot: StoryboardShot;
  className?: string;
}) {
  const sb = useStoryboardCopy();
  const portalContainer = useCanvasNodeOverlayPortalContainer();
  const value = storyboardShotToVideoCameraMove(shot);
  const displaySummary = value ? videoCameraMoveSummary(value) : shot.cameraMovement;

  return (
    <VideoCameraMoveControl
      value={value}
      ariaLabel={sb.shotUi.cameraSettingsAria(index + 1)}
      footerHint={sb.shotUi.applyCameraHint}
      portalContainer={portalContainer}
      renderTrigger={({ open }) => (
        <Button
          type="button"
          variant="ghost"
          className={`storyboard-camera-trigger nodrag nopan ${className}`.trim()}
          aria-label={sb.shotUi.editCameraAria(index + 1, displaySummary)}
          aria-expanded={open}
        >
          <span className="storyboard-camera-trigger__label">{displaySummary}</span>
          <Icon name="arrow-down" size={11} />
        </Button>
      )}
      onChange={(cameraMove) =>
        onChange(
          patchShot(plan, shot.id, {
            cameraMove,
            cameraMovement: videoMoveToStoryboardMovement(cameraMove.move),
            shotSize: videoShotToStoryboardShotSize(cameraMove.shot),
          }),
        )
      }
    />
  );
}

export function StoryboardShotVideoButton({
  shot,
  library,
  videoState,
  compact = false,
  hideWhenUnavailable = false,
}: {
  shot: StoryboardShot;
  library?: StoryboardAssetLibrary;
  videoState?: StoryboardShotVideoState;
  compact?: boolean;
  hideWhenUnavailable?: boolean;
}) {
  const sb = useStoryboardCopy();
  if (!library?.onCreateShotVideo) return null;

  const hasFirstImage = Boolean(selectedStoryboardShotImage(shot, library.images));
  const missingTail = Boolean(
    shot.tailFrame && !selectedStoryboardShotImage(shot.tailFrame, library.images),
  );
  const disabled = !hasFirstImage || missingTail;

  if (videoState?.status === "done") {
    return (
      <Button
        type="button"
        variant="ghost"
        className={`storyboard-shot-video-btn is-done nodrag nopan${compact ? " is-compact" : ""}`}
        onClick={(event) => {
          event.stopPropagation();
          library.onFocusShotVideo?.(shot.id);
        }}
      >
        <Icon name="video" size={12} />
        <span>{sb.labels.videoReady}</span>
      </Button>
    );
  }

  if (videoState?.status === "running") {
    return (
      <Button
        type="button"
        variant="ghost"
        className={`storyboard-shot-video-btn is-running nodrag nopan${compact ? " is-compact" : ""}`}
        onClick={(event) => {
          event.stopPropagation();
          library.onFocusShotVideo?.(shot.id);
        }}
      >
        <span className="basic-output-spinner" aria-hidden="true" />
        <span>{sb.labels.videoRunning}</span>
      </Button>
    );
  }

  if (videoState?.status === "failed") {
    return (
      <Button
        type="button"
        variant="ghost"
        className={`storyboard-shot-video-btn is-failed nodrag nopan${compact ? " is-compact" : ""}`}
        title={videoState.error || sb.labels.videoRetry}
        disabled={disabled}
        onClick={(event) => {
          event.stopPropagation();
          library.onCreateShotVideo?.(shot.id);
        }}
      >
        <Icon name="refresh" size={12} />
        <span>{sb.labels.videoRetry}</span>
      </Button>
    );
  }

  if (hideWhenUnavailable && disabled) return null;

  return (
    <Button
      type="button"
      variant="primary"
      className={`storyboard-shot-video-btn is-primary nodrag nopan${compact ? " is-compact" : ""}`}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        library.onCreateShotVideo?.(shot.id);
      }}
    >
      <Icon name="video" size={13} />
      <span>
        {shot.tailFrame
          ? sb.labels.firstLastComposite
          : compact
            ? sb.labels.videoAction
            : sb.labels.imageToVideo}
      </span>
    </Button>
  );
}

export function StoryboardShotMoreMenu({
  index,
  plan,
  shot,
  onChange,
  onOpenInspector,
}: {
  index: number;
  plan: StoryboardPlan;
  shot: StoryboardShot;
  onChange: (plan: StoryboardPlan) => void;
  onOpenInspector: () => void;
}) {
  const sb = useStoryboardCopy();
  const uiHost = useCanvasUiHost();
  const renderMenu = requireCanvasMenuRenderer(uiHost);
  const [open, setOpen] = React.useState(false);

  return renderMenu({
    open,
    onOpenChange: setOpen,
    contentClassName: "storyboard-shot-menu",
    ariaLabel: sb.shotUi.shotActionsAria(index + 1),
    label: sb.shotUi.shotLabel(index + 1),
    side: "bottom",
    align: "end",
    trigger: (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="storyboard-shot-more nodrag nopan"
        aria-label={sb.shotUi.moreActionsAria(index + 1)}
        aria-expanded={open}
        title={sb.labels.moreActions}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <Icon name="more" size={14} />
      </Button>
    ),
    items: [
      {
        id: "inspect",
        content: (
          <>
            <Icon name="edit" size={14} />
            <span>{sb.labels.details}</span>
          </>
        ),
        onSelect: onOpenInspector,
      },
      {
        id: "duplicate",
        content: (
          <>
            <Icon name="copy" size={14} />
            <span>{sb.actions.duplicateShot}</span>
          </>
        ),
        onSelect: () => onChange(duplicateStoryboardShot(plan, shot.id)),
      },
      { id: "separator", kind: "separator" },
      {
        id: "delete",
        content: (
          <>
            <Icon name="trash" size={14} />
            <span>{sb.actions.deleteShot}</span>
          </>
        ),
        className: "storyboard-shot-menu-destructive",
        disabled: plan.shots.length <= 1,
        onSelect: () => onChange(removeStoryboardShot(plan, shot.id)),
      },
    ],
  });
}

export function StoryboardShotImage({
  shot: owner,
  frame = "first",
  initialOpen = false,
  plan,
  index,
  library,
  onOpen,
  surface = "thumb",
}: {
  shot: StoryboardShot;
  frame?: "first" | "last";
  initialOpen?: boolean;
  plan: StoryboardPlan;
  index: number;
  library?: StoryboardAssetLibrary;
  onOpen: () => void;
  surface?: "card" | "split" | "thumb";
}) {
  const sb = useStoryboardCopy();
  const shot = {
    ...owner,
    imageNodeId: undefined,
    imageNodeHistoryIds: undefined,
    selectedImagePath: undefined,
    imageSources: undefined,
    imageAssetRevisions: undefined,
    ...storyboardFrame(owner, frame),
  };
  const [prompt, setPrompt] = React.useState<string>();
  const [count, setCount] = React.useState("1");
  const [ratioOverride, setImageRatio] = React.useState<StoryboardPlan["aspectRatio"]>();
  const imageRatio = ratioOverride ?? storyboardFrame(owner, frame).imageRatio ?? plan.aspectRatio;
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState("");
  const [submitted, setSubmitted] = React.useState(false);
  const [picker, setPicker] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [hoveredVersionPath, setHoveredVersionPath] = React.useState<string>();
  const uploadRef = React.useRef<HTMLInputElement>(null);

  async function uploadFrame(files: readonly File[]) {
    if (!files.length) return false;
    if (files.length !== 1) {
      setError(sb.hints.pickOneImage);
      return false;
    }
    if (!files[0]!.type.startsWith("image/")) {
      setError(sb.hints.pickImageFile);
      return false;
    }
    setUploading(true);
    setError("");
    try {
      if (!library?.onUpload || !library.onUseShotImage)
        throw new Error(sb.hints.uploadUnsupported);
      const result = await library.onUpload(files[0]!);
      library.onUseShotImage(owner.id, result.path, frame);
      setPicker(false);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : sb.hints.uploadFailed);
      return false;
    } finally {
      setUploading(false);
    }
  }

  const text =
    prompt ??
    (frame === "last" ? sb.hints.lastFramePrompt : "") +
      buildStoryboardShotPrompt({ ...plan, aspectRatio: imageRatio }, shot);
  const images = storyboardShotImages(shot, library?.images || []);
  const ready: typeof images = [];
  for (const item of images) {
    if (
      item.path &&
      item.status !== "generating" &&
      item.status !== "failed" &&
      !ready.some((existing) => existing.path === item.path)
    ) {
      ready.push(item);
    }
  }
  const image = selectedStoryboardShotImage(shot, library?.images || []);
  const activeVersionIdx = image?.path
    ? Math.max(
        0,
        ready.findIndex((item) => item.path === image.path),
      )
    : 0;
  const previewPath = hoveredVersionPath || image?.path;
  const pending = images.some((image) => image.status === "generating");
  const failed = !image && images.some((image) => image.status === "failed");
  const stepVersion = (delta: -1 | 1, event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (ready.length < 2 || !library?.onSelectShotImage) return;
    const nextIdx = (activeVersionIdx + delta + ready.length) % ready.length;
    const target = ready[nextIdx];
    if (target?.path) library.onSelectShotImage(owner.id, target.path, frame);
  };
  const used = image?.sourceInstanceId
    ? shot.imageSources?.[image.sourceInstanceId]?.references
    : undefined;
  const currentRefs = [...(shot.characters || []), ...(shot.scene ? [shot.scene] : [])];
  const changed =
    library &&
    shot.imageNodeId &&
    (used
      ? used.length !== currentRefs.length ||
        currentRefs.some((ref) => {
          const current = resolveStoryboardAsset(ref, library.assets);
          const saved = used.find((item) => item.assetId === ref.assetId);
          return (
            !saved ||
            saved.revision !== current?.asset.revision ||
            saved.path !== current?.variant?.referencePath
          );
        })
      : currentRefs.some(
          (ref) =>
            library.assets.find((a) => a.id === ref.assetId)?.revision !==
            shot.imageAssetRevisions?.[ref.assetId],
        ));

  const trigger = (
    <Button
      variant="ghost"
      className={`storyboard-shot-image storyboard-shot-image--${surface} nodrag nopan`}
      aria-label={sb.shotUi.genFrameAria(index + 1, frame === "last")}
      title={sb.shotUi.frameSettings}
      onClick={library?.onGenerateShot ? undefined : onOpen}
    >
      {image?.path ? (
        <CanvasPreviewImage
          src={projectFileUrl(image.path)}
          previewSize={surface === "thumb" ? 160 : 320}
          alt={sb.shotUi.shotFrameAria(index + 1)}
          draggable={false}
        />
      ) : (
        <div className="storyboard-shot-image-placeholder">
          <span
            className={`storyboard-shot-gen-cta${pending ? " is-pending" : ""}${failed ? " is-failed" : ""}`}
          >
            {pending ? (
              <span className="basic-output-spinner" aria-hidden="true" />
            ) : (
              <Icon name="image" size={surface === "card" ? 15 : 13} />
            )}
            <span>
              {pending
                ? sb.labels.generating
                : failed
                  ? sb.labels.retry
                  : surface === "card"
                    ? sb.labels.generateStoryboard
                    : sb.labels.generateImage}
            </span>
          </span>
        </div>
      )}
      {image?.path && pending && (
        <span className="storyboard-shot-pending-pill" role="status">
          <span className="basic-output-spinner" aria-hidden="true" />
          <span>{sb.labels.generating}</span>
        </span>
      )}
      {surface === "thumb" && ready.length > 1 && (
        <small className="storyboard-shot-version-pill">
          {ready.length} {sb.labels.versionShort}
        </small>
      )}
      {changed && (
        <span
          className="storyboard-shot-changed-badge"
          title={sb.shotUi.settingsUpdatedKept}
          aria-label={sb.shotUi.settingsUpdated}
        >
          {sb.labels.assetChangedBadge}
        </span>
      )}
    </Button>
  );

  const inlineVersionSwitcher =
    ready.length > 1 && library?.onSelectShotImage && surface === "card" ? (
      <div
        className="storyboard-card-version-pill nodrag nopan"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          aria-label={sb.actions.prevVersion}
          title={sb.actions.prevVersion}
          onClick={(event) => stepVersion(-1, event)}
        >
          ‹
        </button>
        <span>
          {activeVersionIdx + 1}/{ready.length}
        </span>
        <button
          type="button"
          aria-label={sb.actions.nextVersion}
          title={sb.actions.nextVersion}
          onClick={(event) => stepVersion(1, event)}
        >
          ›
        </button>
      </div>
    ) : null;

  const splitLabelBar =
    surface === "split" ? (
      <div
        className={`storyboard-shot-card__split-label${ready.length > 1 ? " has-versions" : ""} nodrag nopan`}
        onPointerDown={(event) => {
          if (ready.length > 1) event.stopPropagation();
        }}
        onClick={(event) => {
          if (ready.length > 1) event.stopPropagation();
        }}
      >
        <span>{frame === "last" ? sb.labels.lastFrame : sb.labels.firstFrame}</span>
        {ready.length > 1 && library?.onSelectShotImage ? (
          <span className="storyboard-split-version-ctrl">
            <button
              type="button"
              aria-label={sb.actions.prevVersion}
              title={sb.actions.prevVersion}
              onClick={(event) => stepVersion(-1, event)}
            >
              ‹
            </button>
            <em>
              {activeVersionIdx + 1}/{ready.length}
            </em>
            <button
              type="button"
              aria-label={sb.actions.nextVersion}
              title={sb.actions.nextVersion}
              onClick={(event) => stepVersion(1, event)}
            >
              ›
            </button>
          </span>
        ) : null}
      </div>
    ) : null;

  if (!library?.onGenerateShot) {
    return (
      <>
        {trigger}
        {inlineVersionSwitcher}
        {splitLabelBar}
      </>
    );
  }

  return (
    <>
      <AssetPopover
        initialOpen={initialOpen}
        label={sb.shotUi.frameTitle(
          String(index + 1).padStart(2, "0"),
          frame === "last" ? "last" : owner.tailFrame ? "first" : "storyboard",
        )}
        trigger={trigger}
      >
        <form
          className={`storyboard-shot-settings nodrag nopan${previewPath ? " has-preview" : ""}`}
          onSubmit={async (event) => {
            event.preventDefault();
            if (submitting || pending || !text.trim()) return;
            setSubmitting(true);
            setError("");
            setSubmitted(false);
            try {
              await library.onGenerateShot!(shot.id, text, Number(count), frame, imageRatio);
              setSubmitted(true);
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : sb.hints.genFailedRetry);
            } finally {
              setSubmitting(false);
            }
          }}
        >
          {previewPath && (
            <div
              className="storyboard-shot-popover-stage"
              onPointerLeave={() => setHoveredVersionPath(undefined)}
            >
              <div className="storyboard-shot-popover-preview">
                <img
                  src={projectFileUrl(previewPath)}
                  alt={sb.shotUi.shotFrameAria(index + 1)}
                  draggable={false}
                />
                {pending && (
                  <span className="storyboard-shot-pending-pill is-stage" role="status">
                    <span className="basic-output-spinner" aria-hidden="true" />
                    <span>{sb.labels.generating}</span>
                  </span>
                )}
              </div>
              {ready.length > 1 && library.onSelectShotImage && (
                <div
                  className="storyboard-shot-popover-versions"
                  role="group"
                  aria-label={sb.labels.versionShort}
                >
                  {ready.map((ver, idx) => (
                    <button
                      key={ver.path}
                      type="button"
                      className={ver.path === image?.path ? "is-active" : ""}
                      aria-pressed={ver.path === image?.path}
                      onPointerEnter={() => setHoveredVersionPath(ver.path)}
                      onFocus={() => setHoveredVersionPath(ver.path)}
                      onBlur={() => setHoveredVersionPath(undefined)}
                      onClick={() => {
                        setHoveredVersionPath(undefined);
                        if (ver.path) library.onSelectShotImage?.(owner.id, ver.path, frame);
                      }}
                    >
                      <CanvasPreviewImage
                        src={projectFileUrl(ver.path!)}
                        previewSize={96}
                        alt=""
                        draggable={false}
                      />
                      <span>{idx + 1}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {library.onUseShotImage && (
            <div className="storyboard-frame-import-actions">
              <Button
                type="button"
                variant="ghost"
                disabled={uploading || !library.onUpload}
                onClick={() => uploadRef.current?.click()}
              >
                <Icon name="image" size={14} />
                {uploading ? sb.hints.uploading : sb.actions.uploadImage}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={uploading}
                onClick={() => {
                  setError("");
                  setPicker(true);
                }}
              >
                <Icon name="folder" size={14} />
                {sb.actions.pickAsset}
              </Button>
              <input
                ref={uploadRef}
                type="file"
                accept="image/*"
                hidden
                aria-label={sb.actions.uploadCurrentFrame}
                onChange={(event) => {
                  const files = Array.from(event.target.files || []);
                  event.target.value = "";
                  void uploadFrame(files);
                }}
              />
            </div>
          )}
          <CompositionSafeTextarea
            aria-label={sb.hints.storyboardPrompt}
            value={text}
            onValueChange={setPrompt}
          />
          <div className="storyboard-shot-settings-refs">
            {currentRefs.length ? (
              currentRefs.map((ref) => {
                const resolved = resolveStoryboardAsset(ref, library.assets);
                if (!resolved) return null;
                return (
                  <span key={ref.assetId}>
                    {resolved.variant?.referencePath && (
                      <CanvasPreviewImage
                        src={projectFileUrl(resolved.variant.referencePath)}
                        previewSize={64}
                        alt=""
                      />
                    )}
                    {resolved.asset.name}
                  </span>
                );
              })
            ) : (
              <span>{sb.hints.noRefFromPrompt}</span>
            )}
          </div>
          <div className="storyboard-asset-scene-view">
            <span>{sb.hints.genAspect}</span>
            <CanvasSegmentedControl
              label={sb.hints.storyboardAspect}
              value={imageRatio}
              options={(["16:9", "9:16", "1:1", "4:3", "3:4"] as const).map((id) => ({
                id,
                label: id,
              }))}
              onChange={(ratio) => {
                setImageRatio(ratio);
                setPrompt((current) =>
                  current?.replace(
                    /(?:画幅|Aspect)[：:]\s*(?:16:9|9:16|1:1|4:3|3:4)/gi,
                    sb.shotUi.aspectAria(ratio),
                  ),
                );
              }}
            />
          </div>
          <div className="storyboard-shot-settings-actions">
            <Select
              aria-label={sb.hints.genCount}
              value={count}
              onChange={(event) => setCount(event.target.value)}
            >
              {[1, 2, 4].map((n) => (
                <option key={n} value={n}>
                  {n} {sb.hints.sheets}
                </option>
              ))}
            </Select>
            {image && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => library.onFocusShotImage?.(shot.id, frame)}
              >
                {sb.actions.editCurrent}
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              aria-label={
                submitting || pending
                  ? sb.labels.generating
                  : image
                    ? sb.labels.generateNewVersion
                    : sb.labels.generateStoryboard
              }
              aria-busy={submitting || pending}
              disabled={submitting || pending || !text.trim()}
            >
              {submitting || pending ? (
                <span className="basic-output-spinner" aria-hidden="true" />
              ) : (
                <>
                  <Icon name="image" size={14} />
                  {image ? sb.labels.generateNewVersion : sb.labels.generateStoryboard}
                </>
              )}
            </Button>
          </div>
          {error && <CanvasFailedState compact kind="storyboard" error={error} />}
          {submitted && !error && <p role="status">{sb.hints.submittedSeeCanvas}</p>}
        </form>
        {picker && (
          <ImageReferenceResourcePicker
            open
            singleSelection
            resources={(library.images || [])
              .filter((i) => i.path && i.status !== "generating" && i.status !== "failed")
              .map((i) => ({
                id: i.id,
                name: i.name || sb.labels.image,
                path: i.path,
                src: i.src,
                kind: "image",
              }))}
            onClose={() => setPicker(false)}
            onUseCanvas={(ids) => {
              if (ids.length !== 1) {
                setError(sb.hints.pickOneImage);
                return;
              }
              const selected = library.images.find((i) => i.id === ids[0]);
              if (!selected?.path) {
                setError(sb.hints.imageUnavailable);
                return;
              }
              try {
                library.onUseShotImage?.(owner.id, selected.path, frame);
                setError("");
                setPicker(false);
              } catch (cause) {
                setPicker(false);
                setError(cause instanceof Error ? cause.message : sb.hints.selectFailed);
              }
            }}
            onUseLibrary={(files) => uploadFrame(files)}
            onUpload={(files) => uploadFrame(Array.from(files || []))}
          />
        )}
      </AssetPopover>
      {inlineVersionSwitcher}
      {splitLabelBar}
    </>
  );
}
