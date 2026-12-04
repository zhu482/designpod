import { i18n } from "@lingui/core";
import { t as translate } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import { buildSvgImageDataUrl, svgToPngBlob } from "@rakazo/chat-ui/svg-preview";
import { artifactPreviewKind, isAttachmentAudioMimeType } from "@rakazo/contracts";
import { fileSizeParts } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import {
  Button,
  CopyTextFallback,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  Spinner,
  toast,
} from "@rakazo/ui-web";
import {
  BookmarkPlus,
  Check,
  Code2,
  Copy,
  Download,
  FileText,
  Loader2,
  LocateFixed,
  Play,
  X,
} from "lucide-react";
import type { RefObject } from "react";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { useCopyText } from "../../lib/copy-text";
import {
  chatFileCardId,
  classifyChatFileSyncKind,
} from "../../lib/loom/chat-canvas-sync-layout";
import { loomPersonalAssetsApi } from "../../lib/loom/loom-api-client";
import { useLocateChatArtifact } from "../../lib/loom/loom-canvas-navigation";
import type { ArtifactTarget } from "../../lib/pages/artifact-open";
import {
  downloadArtifact,
  downloadArtifactBytes,
  downloadArtifactUrl,
  fetchArtifactBytes,
} from "../../lib/pages/artifact-open";
import { AttachmentPlaybackPausedContext } from "../../lib/pages/attachment-playback-context";
import { selectFilePreviewContents } from "../../lib/pages/file-preview-selection";
import { errorText } from "../../lib/query/user-error";
import { useNearViewport } from "../../lib/use-near-viewport";
import { BuiCard } from "../ai/primitives";
import { IconTooltip } from "../IconTooltip";
import { Notice } from "../Notice";
import { PdfViewer } from "./PdfViewer";
import { SandboxedHtmlViewer } from "./SandboxedHtmlViewer";

type ArtifactFileCardProps = {
  target: ArtifactTarget;
  artifactId: string;
  name: string;
  mimeType: string;
  size: number;
  zone?: "moodboard" | "creation";
};

function isTextPreview(mimeType: string) {
  const kind = artifactPreviewKind(mimeType);
  return kind === "markdown" || kind === "html" || kind === "text" || kind === "svg";
}

function isPreviewable(mimeType: string) {
  return isTextPreview(mimeType) || artifactPreviewKind(mimeType) === "pdf";
}

export function ArtifactFileCard(props: ArtifactFileCardProps) {
  const { t } = useLingui();
  const locateChatArtifact = useLocateChatArtifact();
  const syncKind = classifyChatFileSyncKind(props.mimeType, props.name);
  const canLocateOnCanvas = Boolean(locateChatArtifact && syncKind);
  const handleLocate = () => {
    if (!locateChatArtifact || !syncKind) return;
    void locateChatArtifact({
      cardId: chatFileCardId(props.artifactId, syncKind),
      artifactId: props.artifactId,
      kind: syncKind,
      name: props.name,
      mimeType: props.mimeType,
      zone: props.zone ?? "creation",
      artifactTarget: props.target,
    });
  };
  const previewable = isPreviewable(props.mimeType);
  const previewButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  async function startDownload(src?: string) {
    setDownloadError(null);
    try {
      if (src) downloadArtifactUrl(props.name, src);
      else await downloadArtifact(props.target, props.artifactId, props.name, props.mimeType);
    } catch {
      setDownloadError(t`Could not download ${props.name}. Try again.`);
    }
  }

  if (isAttachmentAudioMimeType(props.mimeType)) {
    return (
      <BuiCard className="min-w-[280px] p-4 text-foreground">
        <AudioArtifactPreview
          key={JSON.stringify([props.target, props.artifactId, props.mimeType])}
          {...props}
          onDownload={startDownload}
          onLocate={canLocateOnCanvas ? handleLocate : undefined}
        />
        {downloadError ? <DownloadError message={downloadError} /> : null}
      </BuiCard>
    );
  }

  if (artifactPreviewKind(props.mimeType) === "video") {
    return (
      <div className="w-md max-w-full">
        <VideoArtifactPreview
          key={JSON.stringify([props.target, props.artifactId, props.mimeType])}
          {...props}
          onDownload={startDownload}
          onLocate={canLocateOnCanvas ? handleLocate : undefined}
        />
        {downloadError ? <DownloadError message={downloadError} /> : null}
      </div>
    );
  }

  if (artifactPreviewKind(props.mimeType) === "svg") {
    return (
      <>
        <div className="w-[340px] max-w-full">
          <SvgArtifactPreview
            key={JSON.stringify([props.target, props.artifactId, props.mimeType])}
            {...props}
            previewButtonRef={previewButton}
            onOpenPreview={() => setPreviewOpen(true)}
            onDownload={startDownload}
            onLocate={canLocateOnCanvas ? handleLocate : undefined}
          />
          {downloadError ? <DownloadError message={downloadError} /> : null}
        </div>
        <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
          <DialogContent
            onKeyDown={(event) =>
              selectFilePreviewContents(
                event,
                event.currentTarget.querySelector("[data-file-preview-body]"),
              )
            }
            showCloseButton={false}
            initialFocus={closeButton}
            finalFocus={previewButton}
            className="flex h-[min(88vh,900px)] w-[min(960px,94vw)] flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
          >
            <FilePreview {...props} closeButtonRef={closeButton} />
          </DialogContent>
        </Dialog>
      </>
    );
  }

  if (!previewable) {
    if (canLocateOnCanvas) {
      return (
        <div>
          <BuiCard className="flex min-w-[280px] overflow-hidden text-start text-foreground">
            <button
              type="button"
              onClick={() => void startDownload()}
              className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-start hover:bg-accent"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-muted text-foreground">
                <FileText size={21} strokeWidth={1.8} />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-body font-medium">{props.name}</span>
                <span className="mt-0.5 block text-body-sm text-muted-foreground">
                  {formatSize(props.size)}
                </span>
              </span>
            </button>
            <IconTooltip label="在画布中定位">
              <button
                type="button"
                aria-label="在画布中定位"
                onClick={handleLocate}
                className="grid w-12 shrink-0 place-items-center border-s border-border text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <LocateFixed size={18} strokeWidth={1.85} />
              </button>
            </IconTooltip>
            <IconTooltip label={t`Download ${props.name}`}>
              <button
                type="button"
                aria-label={t`Download ${props.name}`}
                onClick={() => void startDownload()}
                className="grid w-14 shrink-0 place-items-center border-s border-border text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <Download size={19} strokeWidth={1.8} />
              </button>
            </IconTooltip>
          </BuiCard>
          {downloadError ? <DownloadError message={downloadError} /> : null}
        </div>
      );
    }
    return (
      <div>
        <button
          type="button"
          onClick={() => void startDownload()}
          className="rounded-2xl bg-card px-4 py-3 text-start text-body text-foreground hover:bg-accent"
        >
          <div className="font-medium">{props.name}</div>
          <div className="mt-1 flex gap-2 text-muted-foreground">
            <span>{props.mimeType}</span>
            <span>{formatSize(props.size)}</span>
          </div>
        </button>
        {downloadError ? <DownloadError message={downloadError} /> : null}
      </div>
    );
  }

  return (
    <>
      <div>
        <BuiCard className="flex min-w-[280px] overflow-hidden text-start text-foreground">
          <button
            ref={previewButton}
            type="button"
            aria-label={t`Preview ${props.name}`}
            onClick={() => setPreviewOpen(true)}
            className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-start hover:bg-accent"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-muted text-foreground">
              {props.mimeType === "text/html" ? (
                <Code2 size={21} strokeWidth={1.8} />
              ) : (
                <FileText size={21} strokeWidth={1.8} />
              )}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-body font-medium">{props.name}</span>
              <span className="mt-0.5 block text-body-sm text-muted-foreground">
                {formatSize(props.size)}
              </span>
            </span>
          </button>
          {canLocateOnCanvas ? (
            <IconTooltip label="在画布中定位">
              <button
                type="button"
                aria-label="在画布中定位"
                onClick={handleLocate}
                className="grid w-12 shrink-0 place-items-center border-s border-border text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <LocateFixed size={18} strokeWidth={1.85} />
              </button>
            </IconTooltip>
          ) : null}
          <IconTooltip label={t`Download ${props.name}`}>
            <button
              type="button"
              aria-label={t`Download ${props.name}`}
              onClick={() => void startDownload()}
              className="grid w-14 shrink-0 place-items-center border-s border-border text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Download size={19} strokeWidth={1.8} />
            </button>
          </IconTooltip>
        </BuiCard>
        {downloadError ? <DownloadError message={downloadError} /> : null}
      </div>
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent
          onKeyDown={(event) =>
            selectFilePreviewContents(
              event,
              event.currentTarget.querySelector("[data-file-preview-body]"),
            )
          }
          showCloseButton={false}
          initialFocus={closeButton}
          finalFocus={previewButton}
          className="flex h-[min(88vh,900px)] w-[min(960px,94vw)] flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
        >
          <FilePreview {...props} closeButtonRef={closeButton} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function FilePreview({
  target,
  artifactId,
  name,
  mimeType,
  closeButtonRef,
}: ArtifactFileCardProps & { closeButtonRef: RefObject<HTMLButtonElement | null> }) {
  const { t } = useLingui();
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; bytes: Uint8Array; text?: string }
    | { status: "error"; message: string }
  >({ status: "loading" });
  const [copied, copy, copyFailed, resetCopy, copyFailedText] = useCopyText();
  const [svgMode, setSvgMode] = useState<"preview" | "code">("preview");
  const [svgBackdrop, setSvgBackdrop] = useState<"checker" | "light" | "dark">("checker");
  const [exportingPng, setExportingPng] = useState(false);
  const [savingToLib, setSavingToLib] = useState(false);
  const [savedToLib, setSavedToLib] = useState(false);
  const targetBotId = "botId" in target ? target.botId : undefined;
  const targetGroupId = "groupId" in target ? target.groupId : undefined;

  useEffect(() => {
    let cancelled = false;
    const artifactTarget: ArtifactTarget =
      targetBotId !== undefined ? { botId: targetBotId } : { groupId: targetGroupId! };
    void fetchArtifactBytes(artifactTarget, artifactId)
      .then((bytes) => {
        if (cancelled) return;
        if (!isTextPreview(mimeType)) {
          setState({ status: "ready", bytes });
          return;
        }
        try {
          const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          setState({ status: "ready", bytes, text });
        } catch {
          setState({ status: "error", message: t`This file is not valid UTF-8 text.` });
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setState({
          status: "error",
          message: errorText(error, t`Could not load this file.`),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [artifactId, targetBotId, targetGroupId, mimeType, t]);
  const kind = artifactPreviewKind(mimeType);

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-border px-5">
        <DialogTitle className="min-w-0 flex-1 truncate text-body font-medium text-foreground">
          {name}
        </DialogTitle>
        {state.status === "ready" &&
        state.text !== undefined &&
        (kind === "markdown" || kind === "text" || kind === "svg") ? (
          <IconTooltip label={copied ? t`Copied` : t`Copy ${name}`}>
            <Button
              variant="ghost"
              size="icon-lg"
              className="rounded-full text-muted-foreground"
              aria-label={copied ? t`Copied` : t`Copy ${name}`}
              onClick={() => void copy(state.text!)}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </IconTooltip>
        ) : null}
        {state.status === "ready" && state.text !== undefined && kind === "svg" ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={exportingPng}
            className="text-muted-foreground"
            onClick={() =>
              void (async () => {
                setExportingPng(true);
                try {
                  const blob = await svgToPngBlob(state.text!, 2);
                  if (!blob) return;
                  const pngName = name.replace(/\.svg$/i, "") + ".png";
                  const url = URL.createObjectURL(blob);
                  const anchor = document.createElement("a");
                  anchor.href = url;
                  anchor.download = pngName;
                  anchor.click();
                  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
                } finally {
                  setExportingPng(false);
                }
              })()
            }
          >
            导出 PNG
          </Button>
        ) : null}
        <CopyTextFallback
          open={copyFailed}
          onOpenChange={resetCopy}
          text={copyFailedText}
          label={t`Copy ${name}`}
        />
        {state.status === "ready" ? (
          <IconTooltip label={savedToLib ? "已存入资料库" : "存入资料库"}>
            <Button
              variant="ghost"
              size="icon-lg"
              disabled={savingToLib}
              className="rounded-full text-muted-foreground"
              aria-label={savedToLib ? "已存入资料库" : "存入资料库"}
              onClick={() =>
                void (async () => {
                  setSavingToLib(true);
                  setDownloadError(null);
                  try {
                    await loomPersonalAssetsApi.createFromBytes({
                      name,
                      mime: mimeType,
                      bytes: state.bytes,
                    });
                    setSavedToLib(true);
                    toast.success(`已将「${name}」存入个人资料库`);
                  } catch {
                    setDownloadError(`存入资料库失败，请重试。`);
                  } finally {
                    setSavingToLib(false);
                  }
                })()
              }
            >
              {savingToLib ? (
                <Loader2 className="animate-spin" />
              ) : savedToLib ? (
                <Check className="text-[#2E9E5B]" />
              ) : (
                <BookmarkPlus />
              )}
            </Button>
          </IconTooltip>
        ) : null}
        <IconTooltip label={t`Download ${name}`}>
          <Button
            variant="ghost"
            size="icon-lg"
            className="rounded-full text-muted-foreground"
            aria-label={t`Download ${name}`}
            onClick={() =>
              void (async () => {
                setDownloadError(null);
                try {
                  if (state.status === "ready") downloadArtifactBytes(name, mimeType, state.bytes);
                  else await downloadArtifact(target, artifactId, name, mimeType);
                } catch {
                  setDownloadError(t`Could not download ${name}. Try again.`);
                }
              })()
            }
          >
            <Download />
          </Button>
        </IconTooltip>
        <DialogClose
          ref={closeButtonRef}
          aria-label={t`Close preview`}
          render={
            <Button variant="ghost" size="icon-lg" className="rounded-full text-muted-foreground" />
          }
        >
          <X />
        </DialogClose>
      </header>
      {downloadError ? (
        <div className="shrink-0 px-5 pt-4">
          <DownloadError message={downloadError} />
        </div>
      ) : null}
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {state.status === "loading" ? (
          <div className="absolute inset-0 grid place-items-center text-muted-foreground">
            <Spinner aria-label={t`Loading preview…`} />
          </div>
        ) : state.status === "error" ? (
          <Notice tone="error" className="m-5">
            {state.message}
          </Notice>
        ) : kind === "html" && state.text !== undefined ? (
          <SandboxedHtmlViewer html={state.text} title={name} />
        ) : kind === "svg" && state.text !== undefined ? (
          <SvgFilePreviewBody
            source={state.text}
            name={name}
            mode={svgMode}
            backdrop={svgBackdrop}
            onModeChange={setSvgMode}
            onBackdropChange={setSvgBackdrop}
          />
        ) : kind === "pdf" ? (
          <PdfViewer bytes={state.bytes} title={name} />
        ) : state.text !== undefined && kind === "text" ? (
          <pre
            data-file-preview-body
            className="px-8 py-10 font-mono text-body-sm leading-6 whitespace-pre-wrap break-words text-foreground sm:px-12 sm:py-12"
          >
            {state.text}
          </pre>
        ) : state.text !== undefined ? (
          <article
            data-file-preview-body
            className="mx-auto w-full max-w-[760px] px-8 py-10 text-body-lg leading-7 text-foreground sm:px-12 sm:py-12"
          >
            <ChatMarkdown>{state.text}</ChatMarkdown>
          </article>
        ) : null}
      </div>
    </>
  );
}

function useArtifactPlayback({ target, artifactId, mimeType }: ArtifactFileCardProps) {
  const [state, setState] = useState<
    { status: "idle" | "loading" | "error" } | { status: "ready"; src: string }
  >({ status: "idle" });
  const lifetime = useRef<{ cancelled: boolean; started: boolean; url?: string }>(null);

  useEffect(() => {
    const current: NonNullable<typeof lifetime.current> = { cancelled: false, started: false };
    lifetime.current = current;
    return () => {
      current.cancelled = true;
      if (current.url) URL.revokeObjectURL(current.url);
    };
  }, []);

  function playbackFailed() {
    const current = lifetime.current;
    if (!current || current.cancelled) return;
    if (current.url) URL.revokeObjectURL(current.url);
    current.url = undefined;
    current.started = false;
    setState({ status: "error" });
  }

  async function loadMedia() {
    const current = lifetime.current;
    if (!current || current.cancelled || current.started) return;
    current.started = true;
    setState({ status: "loading" });
    try {
      const bytes = await fetchArtifactBytes(target, artifactId);
      if (current.cancelled) return;
      current.url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType }));
      setState({ status: "ready", src: current.url });
    } catch {
      if (!current.cancelled) playbackFailed();
    }
  }

  return { state, loadMedia, playbackFailed };
}

type PlayableArtifactProps = ArtifactFileCardProps & {
  onDownload: (src?: string) => Promise<void>;
  onLocate?: (() => void) | undefined;
};

function AudioArtifactPreview({ onDownload, onLocate, ...props }: PlayableArtifactProps) {
  const { t } = useLingui();
  const { name } = props;
  const { state, loadMedia } = useArtifactPlayback(props);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (state.status !== "ready") return;
    const player = audio.current;
    void bestEffort("Start attachment audio", player?.play());
    return () => player?.pause();
  }, [state]);

  return (
    <>
      <div className="flex items-center gap-3">
        {state.status !== "ready" ? (
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label={t`Play ${name}`}
            aria-busy={state.status === "loading"}
            disabled={state.status === "loading"}
            onClick={() => void loadMedia()}
          >
            <Play />
          </Button>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-body font-medium">{name}</span>
        {onLocate ? (
          <Button
            variant="ghost"
            size="xs"
            onClick={onLocate}
            className="shrink-0 rounded-full text-muted-foreground hover:text-foreground"
          >
            在画布中定位
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label={t`Download ${name}`}
          onClick={() => void onDownload()}
          className="text-muted-foreground"
        >
          <Download strokeWidth={1.8} className="size-[19px]" />
        </Button>
      </div>
      {state.status === "loading" ? (
        <span className="text-body text-muted-foreground">
          <Spinner aria-label={t`Loading preview…`} />
        </span>
      ) : state.status === "error" ? (
        <DownloadError message={t`Could not load this file.`} />
      ) : state.status === "ready" ? (
        // biome-ignore lint/a11y/useMediaCaption: Attachment playback has no caption track supplied by the author.
        <audio
          ref={audio}
          src={state.src}
          controls
          preload="metadata"
          aria-label={name}
          className="mt-3 w-full"
        />
      ) : null}
    </>
  );
}

function VideoArtifactPreview({ onDownload, onLocate, ...props }: PlayableArtifactProps) {
  const { t } = useLingui();
  const { name } = props;
  const { state, loadMedia, playbackFailed } = useArtifactPlayback(props);
  const paused = useContext(AttachmentPlaybackPausedContext);
  const frame = useRef<HTMLDivElement>(null);
  const near = useNearViewport(frame);
  const video = useRef<HTMLVideoElement>(null);
  const startedSrc = useRef<string>(null);
  const [playRequested, setPlayRequested] = useState(false);
  const controls = playRequested && state.status === "ready";
  const preload = useEffectEvent(() => void loadMedia());

  useEffect(() => {
    if (near) preload();
  }, [near]);

  function playLoadedVideo(player: HTMLVideoElement, src: string) {
    startedSrc.current = src;
    void bestEffort("Start attachment video", player.play());
  }

  function play() {
    setPlayRequested(true);
    if (state.status === "ready" && video.current && !paused) {
      playLoadedVideo(video.current, state.src);
    } else {
      void loadMedia();
    }
  }

  useEffect(() => {
    const player = video.current;
    if (!player || !controls || state.status !== "ready") return;
    if (paused) {
      player.pause();
      return;
    }
    if (startedSrc.current === state.src) return;
    playLoadedVideo(player, state.src);
  }, [controls, paused, state]);

  return (
    <>
      <div
        ref={frame}
        className="relative grid aspect-video place-items-center overflow-hidden rounded-2xl bg-muted"
      >
        {state.status === "ready" ? (
          // biome-ignore lint/a11y/useMediaCaption: Attachment playback has no caption track supplied by the author.
          <video
            ref={video}
            src={state.src}
            controls={controls}
            playsInline
            preload="auto"
            aria-label={name}
            aria-hidden={controls ? undefined : true}
            onError={playbackFailed}
            className="absolute inset-0 h-full w-full object-contain aria-hidden:pointer-events-none"
          />
        ) : null}
        {controls ? null : playRequested && state.status === "loading" ? (
          <Spinner aria-label={t`Loading preview…`} />
        ) : (
          <IconTooltip label={t`Play ${name}`}>
            <Button
              variant="secondary"
              size="icon-lg"
              aria-label={t`Play ${name}`}
              className={
                state.status === "ready" ? "relative bg-background hover:bg-card" : undefined
              }
              onClick={play}
            >
              <Play />
            </Button>
          </IconTooltip>
        )}
        <div className="absolute end-2 top-2 flex items-center gap-1.5">
          {onLocate ? (
            <IconTooltip label="在画布中定位">
              <Button
                variant="secondary"
                size="icon"
                className={state.status === "ready" ? "bg-background hover:bg-card" : undefined}
                aria-label="在画布中定位"
                onClick={onLocate}
              >
                <LocateFixed />
              </Button>
            </IconTooltip>
          ) : null}
          <IconTooltip label={t`Download ${name}`}>
            <Button
              variant="secondary"
              size="icon"
              className={state.status === "ready" ? "bg-background hover:bg-card" : undefined}
              aria-label={t`Download ${name}`}
              onClick={() => void onDownload(state.status === "ready" ? state.src : undefined)}
            >
              <Download />
            </Button>
          </IconTooltip>
        </div>
      </div>
      {playRequested && state.status === "error" ? (
        <DownloadError message={t`Could not play that clip.`} />
      ) : null}
    </>
  );
}

export function VideoPreview({ bytes, name }: { bytes: Uint8Array; name: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "video/mp4" }));
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [bytes]);
  return (
    // biome-ignore lint/a11y/useMediaCaption: Attachment playback has no caption track supplied by the author.
    <video
      src={src}
      controls
      playsInline
      preload="metadata"
      aria-label={name}
      className="h-full w-full object-contain"
    />
  );
}

const SVG_CHECKER_STYLE = {
  backgroundColor: "#fafaf9",
  backgroundImage:
    "linear-gradient(45deg, rgba(20,21,24,0.05) 25%, transparent 25%), linear-gradient(-45deg, rgba(20,21,24,0.05) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(20,21,24,0.05) 75%), linear-gradient(-45deg, transparent 75%, rgba(20,21,24,0.05) 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
} as const;

function SvgFilePreviewBody({
  source,
  name,
  mode,
  backdrop,
  onModeChange,
  onBackdropChange,
}: {
  source: string;
  name: string;
  mode: "preview" | "code";
  backdrop: "checker" | "light" | "dark";
  onModeChange: (mode: "preview" | "code") => void;
  onBackdropChange: (backdrop: "checker" | "light" | "dark") => void;
}) {
  const dataUrl = buildSvgImageDataUrl(source);
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-5 py-2">
        <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-0.5">
          <button
            type="button"
            aria-pressed={mode === "preview"}
            onClick={() => onModeChange("preview")}
            className={`rounded-md px-2.5 py-1 text-caption font-medium transition-colors ${
              mode === "preview"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            预览
          </button>
          <button
            type="button"
            aria-pressed={mode === "code"}
            onClick={() => onModeChange("code")}
            className={`rounded-md px-2.5 py-1 text-caption font-medium transition-colors ${
              mode === "code"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            代码
          </button>
        </div>
        {mode === "preview" ? (
          <div className="flex items-center gap-1">
            {(
              [
                { id: "checker", label: "透明" },
                { id: "light", label: "浅底" },
                { id: "dark", label: "深底" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={backdrop === item.id}
                onClick={() => onBackdropChange(item.id)}
                className={`rounded-md border px-2 py-1 text-caption font-medium transition-colors ${
                  backdrop === item.id
                    ? "border-border bg-card text-foreground"
                    : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {mode === "preview" && dataUrl ? (
        <div
          className="grid flex-1 place-items-center overflow-auto p-8"
          style={
            backdrop === "checker"
              ? SVG_CHECKER_STYLE
              : { backgroundColor: backdrop === "dark" ? "#141518" : "#ffffff" }
          }
        >
          <img
            src={dataUrl}
            alt={name}
            className="max-h-full max-w-full object-contain"
          />
        </div>
      ) : (
        <pre
          data-file-preview-body
          className="flex-1 overflow-auto px-8 py-8 font-mono text-body-sm leading-6 whitespace-pre-wrap break-words text-foreground"
        >
          {source}
        </pre>
      )}
    </div>
  );
}

function SvgArtifactPreview({
  onDownload,
  onLocate,
  onOpenPreview,
  previewButtonRef,
  ...props
}: PlayableArtifactProps & {
  onOpenPreview: () => void;
  previewButtonRef: RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useLingui();
  const container = useRef<HTMLDivElement>(null);
  const near = useNearViewport(container);
  const [svgState, setSvgState] = useState<
    { status: "idle" | "loading" | "error" } | { status: "ready"; dataUrl: string }
  >({ status: "idle" });
  const startedRef = useRef(false);

  useEffect(() => {
    if (!near || startedRef.current) return;
    startedRef.current = true;
    let cancelled = false;
    setSvgState({ status: "loading" });
    void fetchArtifactBytes(props.target, props.artifactId)
      .then((bytes) => {
        if (cancelled) return;
        const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
        const dataUrl = buildSvgImageDataUrl(text);
        setSvgState(dataUrl ? { status: "ready", dataUrl } : { status: "error" });
      })
      .catch(() => {
        if (!cancelled) setSvgState({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [near, props.target, props.artifactId]);

  return (
    <div ref={container}>
      <BuiCard className="overflow-hidden text-start text-foreground">
        <button
          ref={previewButtonRef}
          type="button"
          aria-label={t`Preview ${props.name}`}
          onClick={onOpenPreview}
          className="grid h-44 w-full place-items-center overflow-hidden border-b border-border p-4 transition-opacity hover:opacity-95"
          style={SVG_CHECKER_STYLE}
        >
          {svgState.status === "ready" ? (
            <img
              src={svgState.dataUrl}
              alt={props.name}
              className="max-h-full max-w-full object-contain"
            />
          ) : svgState.status === "loading" ? (
            <Spinner aria-label={t`Loading preview…`} />
          ) : (
            <FileText size={24} className="text-muted-foreground" />
          )}
        </button>
        <div className="flex items-center gap-2 px-3.5 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="truncate text-body font-medium">{props.name}</div>
            <div className="text-body-sm text-muted-foreground">
              SVG · {formatSize(props.size)}
            </div>
          </div>
          {onLocate ? (
            <IconTooltip label="在画布中定位">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="在画布中定位"
                onClick={onLocate}
                className="text-muted-foreground"
              >
                <LocateFixed size={17} strokeWidth={1.85} />
              </Button>
            </IconTooltip>
          ) : null}
          <IconTooltip label={t`Download ${props.name}`}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t`Download ${props.name}`}
              onClick={() => void onDownload()}
              className="text-muted-foreground"
            >
              <Download size={18} strokeWidth={1.8} />
            </Button>
          </IconTooltip>
        </div>
      </BuiCard>
    </div>
  );
}

function DownloadError({ message }: { message: string }) {
  return (
    <div role="alert" className="mt-2 text-start text-body-sm text-destructive">
      {message}
    </div>
  );
}

function formatSize(bytes: number): string {
  const parts = fileSizeParts(bytes, i18n.locale || "en");
  if (!parts) return "";
  const size = parts.amount;
  switch (parts.unit) {
    case "B":
      return translate`${size} B`;
    case "KB":
      return translate`${parts.amount} KB`;
    case "MB":
      return translate`${parts.amount} MB`;
    case "GB":
      return translate`${parts.amount} GB`;
    case "TB":
      return translate`${parts.amount} TB`;
  }
}
