import { Button } from "@designpod/canvas-components";
import { ExternalLink, Eye, Film, FolderOpen, Plus, Send } from "lucide-react";
import React from "react";
import { isZhLocale } from "../locale-utils";
import { type LoomWorkspaceFileSyncPort, publishLoomLiveFocusWith } from "../workspace/live-focus-sync";
import { CopyIconButton, createReactPanelMount, type LoomPanelMountHandle, type LoomPanelToastAdapter } from "./shared";

export interface ParsedStoryboardShotView {
  index: number;
  id: string;
  description: string;
  shotSize: string;
  cameraMovement: string;
  durationSec: number;
  dialogue: string;
  lighting: string;
  sound: string;
}

export interface ParsedStoryboardAssetView {
  id: string;
  kind: "character" | "scene";
  name: string;
  description: string;
}

export interface ParsedStoryboardDetailView {
  aspectRatio: string;
  visualStyle: string;
  assets: ParsedStoryboardAssetView[];
  shots: ParsedStoryboardShotView[];
  totalSeconds: number;
}

export function parseStoryboardDetailView(raw: string): ParsedStoryboardDetailView | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || !("shots" in parsed)) return null;
    const rec = parsed as Record<string, unknown>;
    if (!Array.isArray(rec.shots)) return null;
    const aspectRatio = typeof rec.aspectRatio === "string" && rec.aspectRatio ? rec.aspectRatio : "16:9";
    const visualStyle = typeof rec.visualStyle === "string" ? rec.visualStyle.trim() : "";
    const assets: ParsedStoryboardAssetView[] = [];
    if (Array.isArray(rec.assets)) {
      for (const item of rec.assets) {
        if (typeof item !== "object" || item === null) continue;
        const a = item as Record<string, unknown>;
        const name = typeof a.name === "string" ? a.name.trim() : "";
        if (!name) continue;
        assets.push({
          id: typeof a.id === "string" && a.id ? a.id : name,
          kind: a.kind === "scene" ? "scene" : "character",
          name,
          description: typeof a.description === "string" ? a.description.trim() : "",
        });
      }
    }
    const shots: ParsedStoryboardShotView[] = [];
    let totalSeconds = 0;
    for (let i = 0; i < rec.shots.length; i += 1) {
      const sRaw = rec.shots[i];
      if (typeof sRaw !== "object" || sRaw === null) continue;
      const s = sRaw as Record<string, unknown>;
      const durationSec = typeof s.durationSec === "number" && s.durationSec > 0 ? s.durationSec : 4;
      totalSeconds += durationSec;
      shots.push({
        index: i + 1,
        id: typeof s.id === "string" && s.id ? s.id : `shot-${i + 1}`,
        description: typeof s.description === "string" ? s.description.trim() : "",
        shotSize: typeof s.shotSize === "string" ? s.shotSize.trim() : "",
        cameraMovement: typeof s.cameraMovement === "string" ? s.cameraMovement.trim() : "",
        durationSec,
        dialogue: typeof s.dialogue === "string" ? s.dialogue.trim() : "",
        lighting: typeof s.lighting === "string" ? s.lighting.trim() : "",
        sound: typeof s.sound === "string" ? s.sound.trim() : "",
      });
    }
    return { aspectRatio, visualStyle, assets, shots, totalSeconds };
  } catch {
    return null;
  }
}

export interface LoomStoryboardDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  projectId: string;
  filePath: string;
  fileName: string;
  initialRawContent: string;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  fileSyncPort: Pick<LoomWorkspaceFileSyncPort, "writeFile">;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onBackToCanvas?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export function LoomStoryboardDetailWorkspace(props: LoomStoryboardDetailWorkspaceProps) {
  const isEn = !isZhLocale(props.locale);
  const [internalRawMode, setInternalRawMode] = React.useState(false);
  const [placing, setPlacing] = React.useState(false);

  const rawMode = props.rawMode ?? internalRawMode;
  const toggleRawMode = () => {
    const next = !rawMode;
    setInternalRawMode(next);
    props.onRawModeChange?.(next);
  };

  const displayTitle = React.useMemo(
    () => props.fileName.replace(/\.storyboard\.json$/i, "") || props.fileName,
    [props.fileName],
  );
  const parsed = React.useMemo(() => parseStoryboardDetailView(props.initialRawContent), [props.initialRawContent]);

  React.useEffect(() => {
    publishLoomLiveFocusWith(props.fileSyncPort, {
      agentId: props.agentId,
      serverId: props.serverId,
      readOnly: props.readOnly,
      activeView: "file",
      activeFilePath: props.filePath,
      activeFileKind: "other",
    });
  }, [props.agentId, props.filePath, props.fileSyncPort, props.readOnly, props.serverId]);

  const onRawModeChangeRef = React.useRef(props.onRawModeChange);
  onRawModeChangeRef.current = props.onRawModeChange;

  React.useEffect(() => {
    if (!parsed && !rawMode) {
      onRawModeChangeRef.current?.(true);
    }
  }, [parsed, rawMode]);

  const handleAddToCanvas = async () => {
    if (!parsed || placing) return;
    if (props.readOnly) {
      props.toast?.error?.(
        isEn ? "Read-only permission: cannot modify shared canvas" : "当前为只读权限，无法修改共享画布",
      );
      return;
    }
    setPlacing(true);
    try {
      const opId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const opsDir = props.projectId === "default" ? ".loom/ops" : `.loom/projects/${props.projectId}/ops`;
      const rawPlan: unknown = JSON.parse(props.initialRawContent);
      const op = {
        type: "add-storyboard",
        id: `basic-storyboard-${Math.random().toString(36).slice(2, 10)}`,
        title: displayTitle,
        plan: rawPlan,
      };
      await props.fileSyncPort.writeFile({
        agentId: props.agentId,
        ...(props.serverId !== undefined ? { serverId: props.serverId } : {}),
        path: `${opsDir}/${opId}.json`,
        text: `${JSON.stringify(op, null, 2)}\n`,
      });
      props.toast?.success?.(isEn ? "Storyboard added to canvas" : "分镜脚本已放到画布");
      props.onSaved?.();
      props.onBackToCanvas?.();
    } catch {
      props.toast?.error?.(isEn ? "Failed to add storyboard to canvas" : "添加到画布失败");
    } finally {
      setPlacing(false);
    }
  };

  const handleSendToAi = () => {
    window.dispatchEvent(
      new CustomEvent("loom:stage-composer-context", {
        detail: {
          id: `storyboard:${props.filePath}`,
          kind: "canvas",
          label: isEn ? `Storyboard · ${displayTitle}` : `分镜 · ${displayTitle}`,
          hiddenContext: isEn
            ? `Referenced storyboard "${displayTitle}" (${props.filePath})`
            : `引用分镜脚本「${displayTitle}」（${props.filePath}）`,
          openChat: true,
        },
      }),
    );
    props.toast?.success?.(isEn ? "Storyboard attached to chat" : "已将分镜引用加入对话框");
  };

  const showStructuredBody = !rawMode && Boolean(parsed);

  return (
    <>
      <header className="loom-detail-header">
        <div className="loom-detail-header-left">
          <span className="loom-detail-kind-icon" aria-hidden="true">
            <Film size={15} />
          </span>
          <h2 className="loom-detail-title" title={props.filePath}>
            {displayTitle}
          </h2>
          {parsed ? (
            <span className="loom-ppt-counter">
              {isEn
                ? `${parsed.aspectRatio} · ${parsed.shots.length} shots · ${parsed.totalSeconds}s`
                : `${parsed.aspectRatio} · ${parsed.shots.length} 镜 · ${parsed.totalSeconds}s`}
            </span>
          ) : null}
        </div>

        <div className="loom-detail-header-actions">
          {parsed ? (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className="loom-detail-ai-btn"
              disabled={placing}
              onClick={() => void handleAddToCanvas()}
            >
              <Plus size={13} aria-hidden="true" />
              <span>{isEn ? "Add to Canvas" : "放到画布"}</span>
            </Button>
          ) : null}

          <Button type="button" variant="secondary" size="xs" className="loom-detail-ai-btn" onClick={handleSendToAi}>
            <Send size={13} aria-hidden="true" />
            <span>{isEn ? "Send to AI" : "发给 AI"}</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title={isEn ? "Toggle Raw JSON" : "查看原始 JSON"}
            aria-label={isEn ? "Toggle Raw JSON" : "查看原始 JSON"}
            aria-pressed={rawMode}
            onClick={toggleRawMode}
          >
            <Eye size={14} aria-hidden="true" />
          </Button>

          <CopyIconButton value={props.initialRawContent} label={isEn ? "Copy" : "复制"} />

          {props.onReveal ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title={isEn ? "Reveal in Finder" : "在访达中显示"}
              aria-label={isEn ? "Reveal in Finder" : "在访达中显示"}
              onClick={props.onReveal}
            >
              <FolderOpen size={14} aria-hidden="true" />
            </Button>
          ) : null}

          {props.allowExternalOpen !== false ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title={isEn ? "Open Externally" : "外部打开"}
              aria-label={isEn ? "Open Externally" : "外部打开"}
              onClick={props.onOpenExternally}
            >
              <ExternalLink size={14} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </header>

      {showStructuredBody && parsed ? (
        <div className="loom-detail-body loom-sb-detail-body">
          {parsed.visualStyle || parsed.assets.length > 0 ? (
            <div className="loom-sb-detail-meta">
              {parsed.visualStyle ? (
                <div className="loom-sb-detail-style">
                  <span className="loom-sb-detail-meta-label">{isEn ? "Visual Style" : "视觉风格"}</span>
                  <span>{parsed.visualStyle}</span>
                </div>
              ) : null}
              {parsed.assets.length > 0 ? (
                <div className="loom-sb-detail-assets">
                  {parsed.assets.map((asset) => (
                    <div key={asset.id} className="loom-sb-detail-asset-pill" title={asset.description}>
                      <span className="loom-sb-detail-asset-kind">
                        {asset.kind === "scene" ? (isEn ? "Scene" : "场景") : isEn ? "Character" : "角色"}
                      </span>
                      <strong>{asset.name}</strong>
                      {asset.description ? <span className="loom-sb-detail-asset-desc">{asset.description}</span> : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="loom-sb-detail-shots">
            {parsed.shots.map((shot) => (
              <article key={shot.id} className="loom-sb-detail-shot">
                <div className="loom-sb-detail-shot-head">
                  <span className="loom-sb-detail-shot-num">{`#${String(shot.index).padStart(2, "0")}`}</span>
                  <div className="loom-sb-detail-shot-tags">
                    {shot.shotSize ? <span>{shot.shotSize}</span> : null}
                    {shot.cameraMovement ? <span>{shot.cameraMovement}</span> : null}
                    <span>{`${shot.durationSec}s`}</span>
                  </div>
                </div>
                <p className="loom-sb-detail-shot-desc">
                  {shot.description || (isEn ? "No shot description yet" : "暂无画面描述")}
                </p>
                {shot.dialogue || shot.lighting || shot.sound ? (
                  <div className="loom-sb-detail-shot-extras">
                    {shot.dialogue ? (
                      <div>
                        <span>{isEn ? "Dialogue" : "台词/旁白"}</span>
                        <span>{shot.dialogue}</span>
                      </div>
                    ) : null}
                    {shot.lighting ? (
                      <div>
                        <span>{isEn ? "Lighting" : "光影"}</span>
                        <span>{shot.lighting}</span>
                      </div>
                    ) : null}
                    {shot.sound ? (
                      <div>
                        <span>{isEn ? "Sound" : "音效"}</span>
                        <span>{shot.sound}</span>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}

export function mountLoomStoryboardDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomStoryboardDetailWorkspaceProps,
): LoomPanelMountHandle<LoomStoryboardDetailWorkspaceProps> {
  return createReactPanelMount(LoomStoryboardDetailWorkspace, container, initialProps);
}
