import "./styles";
import type { ProjectFileDragPayload, ProjectFileKind } from "@designpod/canvas-contracts";
import {
  PERSONAL_ASSET_DROP_EVENT,
  PROJECT_FILE_ADD_TO_CANVAS_EVENT,
} from "@designpod/canvas-contracts";
import type {
  TextDocumentOpenRequest,
  TextDocumentOpenResult,
  TimelineOpenRequest,
} from "@designpod/canvas-workbench";
import { CanvasWorkbenchSurface, setCanvasTransport } from "@designpod/canvas-workbench";
import React from "react";
import { registerInspirationDropListener } from "./InspirationDrawerTab";
import { createIpcCanvasTransport } from "./ipc-transport";
import { createLoomCanvasUiHost, LoomDialog, LoomTabs } from "./LoomCanvasUiHost";
import { LoomTextReferenceModal } from "./LoomUnifiedResourcePicker";
import { isWhiteboardPersonalAsset, materializeWhiteboardAssetFile } from "./PersonalAssetsTab";
import {
  ASSETS_DRAWER_DEFAULT_WIDTH,
  ASSETS_DRAWER_MAX_WIDTH,
  ASSETS_DRAWER_MIN_WIDTH,
  ProjectFilesDrawer,
} from "./ProjectFilesDrawer";
import type { LoomCanvasHostProps } from "./types";
import type { LoomTimelineManifest } from "./video/runtime";
import { timelineManifestPathForNode } from "./video/runtime";
import { markDocumentSelfWritten } from "./workspace/document-sync";

const ASSETS_DRAWER_WIDTH_STORAGE_KEY = "loom:canvas-assets-sidebar-width";

function readSavedAssetsDrawerWidth(): number {
  try {
    const raw = window.localStorage?.getItem(ASSETS_DRAWER_WIDTH_STORAGE_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
    if (Number.isFinite(parsed)) {
      return Math.max(ASSETS_DRAWER_MIN_WIDTH, Math.min(ASSETS_DRAWER_MAX_WIDTH, parsed));
    }
  } catch {
    // storage may be unavailable in restricted contexts
  }
  return ASSETS_DRAWER_DEFAULT_WIDTH;
}

const ProjectFilesDrawerSlot = React.memo(function ProjectFilesDrawerSlot({
  agentId,
  serverId,
  projectId,
  projectName,
  locale,
  backend,
  onOpenArtifact,
  onRevealFile,
  onFilesMutated,
  onOpenInspiration,
  onStageChatAttachments,
  onDrawerClose,
}: Pick<
  LoomCanvasHostProps,
  | "agentId"
  | "serverId"
  | "projectId"
  | "projectName"
  | "locale"
  | "backend"
  | "onOpenArtifact"
  | "onRevealFile"
  | "onFilesMutated"
  | "onOpenInspiration"
  | "onStageChatAttachments"
> & {
  onDrawerClose?: () => void;
}) {
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [drawerWidth, setDrawerWidth] = React.useState<number>(() => readSavedAssetsDrawerWidth());
  const wasOpenRef = React.useRef(false);

  const handleDrawerWidthChange = React.useCallback((nextWidth: number) => {
    const clamped = Math.max(
      ASSETS_DRAWER_MIN_WIDTH,
      Math.min(ASSETS_DRAWER_MAX_WIDTH, Math.round(nextWidth)),
    );
    setDrawerWidth(clamped);
    try {
      window.localStorage?.setItem(ASSETS_DRAWER_WIDTH_STORAGE_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  }, []);

  const closeDrawer = React.useCallback(() => {
    setDrawerOpen(false);
  }, []);

  React.useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("loom:project-assets-state", { detail: { open: drawerOpen } }),
    );
    if (wasOpenRef.current && !drawerOpen) {
      onDrawerClose?.();
    }
    wasOpenRef.current = drawerOpen;
  }, [drawerOpen, onDrawerClose]);

  React.useEffect(() => {
    const handleToggle = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean; focusSearch?: boolean } | undefined>)
        .detail;
      setDrawerOpen((open) => {
        if (typeof detail?.open === "boolean") {
          return detail.open;
        }
        return !open;
      });
    };
    window.addEventListener("loom:toggle-project-assets", handleToggle);
    return () => window.removeEventListener("loom:toggle-project-assets", handleToggle);
  }, []);

  return (
    <div
      className={`loom-assets-drawer-slot${drawerOpen ? " is-open" : ""}`}
      data-loom-assets-slot="true"
      style={{ ["--loom-assets-drawer-width" as string]: `${drawerWidth}px` }}
      aria-hidden={!drawerOpen || undefined}
      inert={!drawerOpen}
    >
      <ProjectFilesDrawer
        open={drawerOpen}
        agentId={agentId}
        serverId={serverId}
        projectId={projectId}
        projectName={projectName}
        locale={locale}
        backend={backend}
        width={drawerWidth}
        onWidthChange={handleDrawerWidthChange}
        onClose={closeDrawer}
        onOpenArtifact={onOpenArtifact}
        onRevealFile={onRevealFile}
        onFilesMutated={onFilesMutated}
        onOpenInspiration={onOpenInspiration}
        onStageChatAttachments={onStageChatAttachments}
      />
    </div>
  );
});

export const LoomCanvasHost = React.memo(function LoomCanvasHost(props: LoomCanvasHostProps) {
  const [referenceTargetId, setReferenceTargetId] = React.useState<string | null>(null);
  const referenceSeqRef = React.useRef(0);
  const activeReferenceSeqRef = React.useRef(0);

  const clearReferenceSelection = React.useCallback(() => {
    if (activeReferenceSeqRef.current === 0) return;
    activeReferenceSeqRef.current = 0;
    setReferenceTargetId(null);
  }, []);

  const effectiveProjectId = props.projectId || "default";
  const effectiveServerId = props.serverId || "local";
  const surfaceKey = `${effectiveServerId}::${props.agentId}::${effectiveProjectId}`;
  const prevSurfaceKeyRef = React.useRef(surfaceKey);
  React.useEffect(() => {
    if (prevSurfaceKeyRef.current === surfaceKey) return;
    prevSurfaceKeyRef.current = surfaceKey;
    clearReferenceSelection();
  }, [clearReferenceSelection, surfaceKey]);

  React.useEffect(() => {
    const handlePersonalAssetDrop = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; projectId?: string }>).detail;
      if (
        !detail?.id ||
        detail.projectId !== props.agentId ||
        !props.backend.usePersonalAssetInWorkspace
      ) {
        return;
      }
      void props.backend
        .usePersonalAssetInWorkspace({ assetId: detail.id, agentId: props.agentId })
        .then(async ({ asset, file: rawFile }) => {
          const whiteboard = isWhiteboardPersonalAsset(asset);
          const file = whiteboard
            ? await materializeWhiteboardAssetFile(props.backend, props.agentId, asset, rawFile)
            : rawFile;
          props.onFilesMutated?.();
          const kind: ProjectFileKind = whiteboard
            ? "sketch"
            : asset.kind === "image" ||
                asset.kind === "video" ||
                asset.kind === "audio" ||
                asset.kind === "text"
              ? asset.kind
              : asset.kind === "webpage"
                ? "html"
                : asset.kind === "slides"
                  ? "presentation"
                  : "document";
          const payload: ProjectFileDragPayload = {
            projectId: props.agentId,
            name: file.path,
            size: file.size,
            mtime: file.mtimeMs,
            kind,
            mime: file.mimeType,
          };
          window.dispatchEvent(
            new CustomEvent(PROJECT_FILE_ADD_TO_CANVAS_EVENT, { detail: payload }),
          );
        })
        .catch(() => undefined);
    };
    window.addEventListener(PERSONAL_ASSET_DROP_EVENT, handlePersonalAssetDrop);
    return () => window.removeEventListener(PERSONAL_ASSET_DROP_EVENT, handlePersonalAssetDrop);
  }, [props.agentId, props.backend, props.onFilesMutated]);

  React.useEffect(() => {
    return registerInspirationDropListener({
      agentId: props.agentId,
      projectId: props.projectId,
      locale: props.locale,
      backend: props.backend,
      onFilesMutated: props.onFilesMutated,
    });
  }, [props.agentId, props.backend, props.locale, props.onFilesMutated, props.projectId]);

  const selectTextReference = React.useCallback((nodeId: string) => {
    const seq = ++referenceSeqRef.current;
    activeReferenceSeqRef.current = seq;
    setReferenceTargetId(nodeId);
    return () => {
      if (activeReferenceSeqRef.current !== seq) return;
      activeReferenceSeqRef.current = 0;
      setReferenceTargetId(null);
    };
  }, []);

  const pickerContext = React.useMemo(
    () => ({
      agentId: props.agentId,
      serverId: props.serverId,
      locale: props.locale,
      backend: props.backend,
      renderDialog: (dialogProps: Parameters<typeof LoomDialog>[0]) => (
        <LoomDialog {...dialogProps} />
      ),
      renderTabs: (tabsProps: Parameters<typeof LoomTabs>[0]) => <LoomTabs {...tabsProps} />,
      onFilesMutated: props.onFilesMutated,
    }),
    [props.agentId, props.backend, props.locale, props.onFilesMutated, props.serverId],
  );

  const uiHost = React.useMemo(
    () =>
      createLoomCanvasUiHost(props.backend, {
        agentId: props.agentId,
        serverId: props.serverId,
        locale: props.locale,
        selectTextReference,
        ...(props.renderModelIcon ? { renderModelIcon: props.renderModelIcon } : {}),
        onFilesMutated: props.onFilesMutated,
        ...(props.onOpenArtifact ? { onOpenArtifact: props.onOpenArtifact } : {}),
      }),
    [
      props.agentId,
      props.backend,
      props.locale,
      props.onFilesMutated,
      props.onOpenArtifact,
      props.renderModelIcon,
      props.serverId,
      selectTextReference,
    ],
  );

  React.useMemo(() => {
    setCanvasTransport(
      createIpcCanvasTransport(props.backend, effectiveProjectId, props.serverId, props.locale),
    );
  }, [effectiveProjectId, props.backend, props.locale, props.serverId]);

  const handleOpenTextDocument = React.useCallback(
    async (request: TextDocumentOpenRequest): Promise<TextDocumentOpenResult> => {
      let resolvedContent = request.content;
      if (!request.preferContent) {
        const stat = await props.backend.statFile(props.agentId, request.path);
        if (stat.exists) {
          const existing = await props.backend.readTextFile(props.agentId, request.path);
          resolvedContent = existing.content;
        }
      }
      markDocumentSelfWritten(props.agentId, request.path);
      await props.backend.writeFile({
        agentId: props.agentId,
        path: request.path,
        text: resolvedContent,
      });
      await props.onOpenArtifact?.({
        kind: "project-file",
        path: request.path,
        mimeType: "text/markdown",
      });
      return { content: resolvedContent };
    },
    [props.agentId, props.backend, props.onOpenArtifact],
  );

  const handleOpenTimeline = React.useCallback(
    async (request: TimelineOpenRequest): Promise<void> => {
      const manifestPath = timelineManifestPathForNode(request.nodeId);
      // Preserve any previously saved v2 storyline embedded in the manifest so re-opening
      // detail mode from the canvas card never drops story text, subtitles, gaps, or music BPM.
      let existingStoryline: LoomTimelineManifest["storyline"];
      try {
        const stat = await props.backend.statFile(props.agentId, manifestPath);
        if (stat.exists) {
          const existing = await props.backend.readTextFile(props.agentId, manifestPath);
          const parsed: unknown = JSON.parse(existing.content);
          if (
            typeof parsed === "object" &&
            parsed !== null &&
            "storyline" in parsed &&
            typeof (parsed as { storyline?: unknown }).storyline === "object" &&
            (parsed as { storyline?: unknown }).storyline !== null
          ) {
            existingStoryline = (parsed as { storyline: LoomTimelineManifest["storyline"] })
              .storyline;
          }
        }
      } catch {
        // Ignore unreadable/corrupt prior manifest and rebuild from canvas clips.
      }
      const manifest: LoomTimelineManifest = {
        kind: "loom-timeline-manifest",
        version: 1,
        nodeId: request.nodeId,
        title: request.title,
        width: request.timeline.width || 1280,
        height: request.timeline.height || 720,
        clips: request.timeline.clips.map((clip) => ({
          id: clip.id,
          kind: clip.kind,
          name: clip.name,
          path: clip.path,
          mimeType: clip.mimeType,
          ...(clip.sourceNodeId ? { sourceNodeId: clip.sourceNodeId } : {}),
          ...(clip.sourceMemberId ? { sourceMemberId: clip.sourceMemberId } : {}),
          ...(clip.sourceHtmlPath ? { sourceHtmlPath: clip.sourceHtmlPath } : {}),
          ...(clip.derivedFromNodeIds?.length
            ? { derivedFromNodeIds: [...clip.derivedFromNodeIds] }
            : {}),
          ...(clip.story?.trim() ? { story: clip.story } : {}),
          ...(clip.subtitle?.trim() ? { subtitle: clip.subtitle } : {}),
          ...(clip.nextFlow?.trim() ? { nextFlow: clip.nextFlow } : {}),
          start: clip.start,
          sourceIn: clip.sourceIn,
          duration: clip.duration,
          ...(clip.sourceDuration !== undefined ? { sourceDuration: clip.sourceDuration } : {}),
          ...(clip.volume !== undefined ? { volume: clip.volume } : {}),
          ...(clip.muted !== undefined ? { muted: clip.muted } : {}),
          ...(clip.fit !== undefined ? { fit: clip.fit } : {}),
          ...(clip.track !== undefined ? { track: clip.track } : {}),
          ...(clip.playbackRate !== undefined ? { playbackRate: clip.playbackRate } : {}),
          ...(clip.loop !== undefined ? { loop: clip.loop } : {}),
          ...(clip.fadeIn !== undefined ? { fadeIn: clip.fadeIn } : {}),
          ...(clip.fadeOut !== undefined ? { fadeOut: clip.fadeOut } : {}),
        })),
        ...(request.timeline.trackStates ? { trackStates: request.timeline.trackStates } : {}),
        ...(request.timeline.scriptNodeId ? { scriptNodeId: request.timeline.scriptNodeId } : {}),
        ...(request.autoAction ? { autoAction: request.autoAction } : {}),
        ...(existingStoryline ? { storyline: existingStoryline } : {}),
      };
      await props.backend.writeFile({
        agentId: props.agentId,
        path: manifestPath,
        text: JSON.stringify(manifest, null, 2),
      });
      await props.onOpenArtifact?.({
        kind: "project-file",
        path: manifestPath,
        mimeType: "application/json",
      });
    },
    [props.agentId, props.backend, props.onOpenArtifact],
  );

  const shouldApplyReference = React.useCallback(() => activeReferenceSeqRef.current !== 0, []);

  const clipEditor = React.useMemo(
    () => ({ onOpenTimeline: handleOpenTimeline }),
    [handleOpenTimeline],
  );

  return (
    <div className="loom-canvas-shell">
      <ProjectFilesDrawerSlot
        agentId={props.agentId}
        serverId={props.serverId}
        projectId={props.projectId}
        projectName={props.projectName}
        locale={props.locale}
        backend={props.backend}
        onOpenArtifact={props.onOpenArtifact}
        onRevealFile={props.onRevealFile}
        onFilesMutated={props.onFilesMutated}
        onOpenInspiration={props.onOpenInspiration}
        onStageChatAttachments={props.onStageChatAttachments}
        onDrawerClose={clearReferenceSelection}
      />
      <div className="loom-canvas-stage">
        <CanvasWorkbenchSurface
          key={surfaceKey}
          projectId={props.agentId}
          canvasProjectId={props.projectId ?? "default"}
          activeAgentId={props.agentId}
          locale={props.locale ?? "zh-CN"}
          uiHost={uiHost}
          workflowBridge={props.workflowBridge}
          clipEditor={clipEditor}
          onInteractionActiveChange={props.onInteractionActiveChange}
          onSubmitAgentTask={props.onSubmitAgentTask}
          onStageChatAttachments={props.onStageChatAttachments}
          onStageCanvasObject={props.onStageCanvasObject}
          readHostConversation={props.readHostConversation}
          onOpenArtifact={props.onOpenArtifact}
          onOpenTextDocument={handleOpenTextDocument}
          textGenerationResults={props.textGenerationResults}
          artifactGenerationResults={props.artifactGenerationResults}
          artifactGenerationProgress={props.artifactGenerationProgress}
        />
      </div>
      <LoomTextReferenceModal
        open={Boolean(referenceTargetId)}
        targetNodeId={referenceTargetId}
        shouldApply={shouldApplyReference}
        onClose={clearReferenceSelection}
        ctx={pickerContext}
      />
    </div>
  );
});
