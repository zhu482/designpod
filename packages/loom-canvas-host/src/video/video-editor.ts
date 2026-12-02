import { buildLoomFileUrl } from "../ipc-transport";
import {
  isTimelineManifestPath,
  type LoomProjectMediaItem,
  type LoomTimelineManifest,
  videoDisplayName,
  videoProjectIdForPath,
} from "./runtime";

export interface MountLoomVideoEditorOptions {
  agentId: string;
  serverId?: string | undefined;
  filePath: string;
  title?: string;
  theme?: "light" | "dark";
  locale?: string;
  onReadProjectJson?: () => Promise<string | null>;
  onWriteProjectJson: (projectJson: string) => Promise<void> | void;
  onListProjectMedia?: () => Promise<LoomProjectMediaItem[]>;
  onExportToCanvas: (input: {
    filename: string;
    mimeType: string;
    base64: string;
    width?: number;
    height?: number;
  }) => Promise<{ exportedPath: string }>;
  onBackToCanvas?: () => void;
  onSaveStateChange?: (state: "idle" | "saving" | "saved" | "error") => void;
  onExportStateChange?: (state: { busy: boolean; progress: number; done?: boolean; error?: string }) => void;
}

export type LoomVideoAssetsTab =
  | "media"
  | "text"
  | "captions"
  | "settings";

export interface LoomVideoEditorHandle {
  setTheme: (theme: "light" | "dark") => void;
  setLocale: (locale: string) => void;
  setAssetsTab: (tab: LoomVideoAssetsTab) => void;
  triggerSaveToCanvas: () => void;
  openExportDialog: () => void;
  openShortcutsDialog: () => void;
  unmount: () => void;
}

export interface TimelineMediaFilePayload {
  path: string;
  name: string;
  mimeType: string;
  bytes: ArrayBuffer;
}

type HostToEditorMessage =
  | {
      t: "init";
      projectId: string;
      videoName: string;
      videoUrl: string;
      videoMimeType: string;
      videoBytes?: ArrayBuffer;
      timelineManifest?: LoomTimelineManifest;
      timelineMediaFiles?: TimelineMediaFilePayload[];
      timelineFingerprint?: string;
      projectMedia?: LoomProjectMediaItem[];
      autoAction?: "export" | "saveToCanvas";
      savedProjectJson?: string;
      theme: "light" | "dark";
      locale: string;
    }
  | { t: "setTheme"; theme: "light" | "dark" }
  | { t: "setLocale"; locale: string }
  | { t: "setAssetsTab"; tab: LoomVideoAssetsTab }
  | { t: "triggerSaveToCanvas" }
  | { t: "openExport" }
  | { t: "openShortcuts" }
  | { t: "projectMediaList"; items: LoomProjectMediaItem[] }
  | {
      t: "projectMediaBytes";
      requestId: string;
      ok: boolean;
      path?: string;
      name?: string;
      mimeType?: string;
      buffer?: ArrayBuffer;
      error?: string;
    }
  | {
      t: "exportAck";
      requestId: string;
      ok: boolean;
      exportedPath?: string;
      error?: string;
    };

interface EditorToHostMessage {
  oc?: unknown;
  t?: unknown;
  projectJson?: unknown;
  requestId?: unknown;
  filename?: unknown;
  path?: unknown;
  name?: unknown;
  mimeType?: unknown;
  width?: unknown;
  height?: unknown;
  buffer?: unknown;
  busy?: unknown;
  progress?: unknown;
  done?: unknown;
  error?: unknown;
}

function resolveOpenCutEmbedUrl(): string {
  if (typeof window === "undefined") return "/opencut/index.html";
  if (window.location.protocol !== "file:") return "/opencut/index.html";
  try {
    return new URL("./opencut/index.html", window.location.href).href;
  } catch {
    return "/opencut/index.html";
  }
}

function inferVideoMimeType(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mov")) return "video/quicktime";
  return "video/mp4";
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return btoa(chunks.join(""));
}

function isEditorToHostMessage(value: unknown): value is EditorToHostMessage {
  return typeof value === "object" && value !== null && "oc" in value && value.oc === "editor";
}

export function mountLoomVideoEditor(
  container: HTMLElement,
  options: MountLoomVideoEditorOptions,
): LoomVideoEditorHandle {
  let disposed = false;
  let saveTimer: number | null = null;
  let lastSavedJson = "";
  let pendingProjectJson: string | null = null;

  container.innerHTML = "";
  const iframe = document.createElement("iframe");
  iframe.src = resolveOpenCutEmbedUrl();
  iframe.title = options.title || videoDisplayName(options.filePath);
  iframe.style.width = "100%";
  iframe.style.height = "100%";
  iframe.style.border = "0";
  iframe.style.display = "block";
  container.appendChild(iframe);

  const postToEditor = (payload: HostToEditorMessage, transfer?: Transferable[]) => {
    if (disposed || !iframe.contentWindow) return;
    if (transfer && transfer.length > 0) {
      iframe.contentWindow.postMessage({ oc: "host", ...payload }, "*", transfer);
    } else {
      iframe.contentWindow.postMessage({ oc: "host", ...payload }, "*");
    }
  };

  const persistProjectJson = async (projectJson: string) => {
    if (disposed || projectJson === lastSavedJson) {
      options.onSaveStateChange?.("saved");
      return;
    }
    options.onSaveStateChange?.("saving");
    try {
      await options.onWriteProjectJson(projectJson);
      lastSavedJson = projectJson;
      if (!disposed) options.onSaveStateChange?.("saved");
    } catch {
      if (!disposed) options.onSaveStateChange?.("error");
    }
  };

  const computeFingerprint = (raw: string): string => {
    let hash = 2166136261;
    for (let i = 0; i < raw.length; i += 1) {
      hash ^= raw.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  };

  const handleReady = async () => {
    const projectId = videoProjectIdForPath(options.agentId, options.filePath);
    const isTimeline = isTimelineManifestPath(options.filePath);

    let savedProjectJson: string | undefined;
    try {
      const read = await options.onReadProjectJson?.();
      if (read && read.trim()) {
        savedProjectJson = read;
        lastSavedJson = read;
      }
    } catch {
      // Fresh project if saved JSON could not be read.
    }

    let projectMedia: LoomProjectMediaItem[] = [];
    try {
      if (options.onListProjectMedia) {
        projectMedia = (await options.onListProjectMedia()).map((item) => ({
          ...item,
          thumbUrl: item.thumbUrl ?? buildLoomFileUrl(options.agentId, item.path, options.serverId),
        }));
      }
    } catch {
      projectMedia = [];
    }

    if (isTimeline) {
      const manifestUrl = buildLoomFileUrl(options.agentId, options.filePath, options.serverId);
      const manifestRes = await fetch(manifestUrl);
      if (!manifestRes.ok) {
        throw new Error(`Failed to load timeline manifest (${manifestRes.status})`);
      }
      const manifest = (await manifestRes.json()) as LoomTimelineManifest;
      const uniqueClips = new Map<string, { path: string; name: string; mimeType: string }>();
      for (const clip of manifest.clips || []) {
        if (!clip.path || uniqueClips.has(clip.path)) continue;
        uniqueClips.set(clip.path, {
          path: clip.path,
          name: clip.name || videoDisplayName(clip.path),
          mimeType: clip.mimeType || inferVideoMimeType(clip.path),
        });
      }

      const timelineMediaFiles: TimelineMediaFilePayload[] = [];
      const transfer: Transferable[] = [];
      await Promise.all(
        Array.from(uniqueClips.values()).map(async (entry) => {
          try {
            const assetUrl = buildLoomFileUrl(options.agentId, entry.path, options.serverId);
            const res = await fetch(assetUrl);
            if (!res.ok) return;
            const bytes = await res.arrayBuffer();
            timelineMediaFiles.push({
              path: entry.path,
              name: entry.name,
              mimeType: entry.mimeType,
              bytes,
            });
            transfer.push(bytes);
          } catch {
            // Skip unreachable media files instead of blocking session open.
          }
        }),
      );

      if (disposed) return;

      const timelineFingerprint = computeFingerprint(
        JSON.stringify({
          width: manifest.width,
          height: manifest.height,
          clips: manifest.clips,
          trackStates: manifest.trackStates,
        }),
      );

      postToEditor(
        {
          t: "init",
          projectId,
          videoName: manifest.title || options.title || videoDisplayName(options.filePath),
          videoUrl: "",
          videoMimeType: "video/mp4",
          timelineManifest: manifest,
          timelineMediaFiles,
          timelineFingerprint,
          projectMedia,
          ...(manifest.autoAction ? { autoAction: manifest.autoAction } : {}),
          ...(savedProjectJson ? { savedProjectJson } : {}),
          theme: options.theme ?? "dark",
          locale: options.locale ?? "en",
        },
        transfer,
      );
      return;
    }

    const videoUrl = buildLoomFileUrl(options.agentId, options.filePath, options.serverId);
    const videoMimeType = inferVideoMimeType(options.filePath);

    // Fetch video bytes from parent context where loom-file:// is privileged, so iframe never hits CORS/protocol issues.
    let videoBytes: ArrayBuffer | undefined;
    try {
      const res = await fetch(videoUrl);
      if (res.ok) {
        videoBytes = await res.arrayBuffer();
      }
    } catch {
      // Fallback to direct videoUrl fetch inside iframe.
    }

    if (disposed) return;

    const transfer = videoBytes ? [videoBytes] : undefined;
    postToEditor(
      {
        t: "init",
        projectId,
        videoName: options.title || videoDisplayName(options.filePath),
        videoUrl,
        videoMimeType,
        ...(videoBytes ? { videoBytes } : {}),
        projectMedia,
        ...(savedProjectJson ? { savedProjectJson } : {}),
        theme: options.theme ?? "dark",
        locale: options.locale ?? "en",
      },
      transfer,
    );
  };

  const onMessage = (event: MessageEvent<unknown>) => {
    if (disposed || event.source !== iframe.contentWindow) return;
    if (!isEditorToHostMessage(event.data)) return;
    const msg = event.data;

    if (msg.t === "ready") {
      void handleReady();
      return;
    }

    if (msg.t === "requestProjectMedia") {
      void (async () => {
        try {
          const items = ((await options.onListProjectMedia?.()) ?? []).map((item) => ({
            ...item,
            thumbUrl: item.thumbUrl ?? buildLoomFileUrl(options.agentId, item.path, options.serverId),
          }));
          if (!disposed) postToEditor({ t: "projectMediaList", items });
        } catch {
          if (!disposed) postToEditor({ t: "projectMediaList", items: [] });
        }
      })();
      return;
    }

    if (msg.t === "importProjectMedia") {
      const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
      const path = typeof msg.path === "string" ? msg.path : "";
      const name = typeof msg.name === "string" ? msg.name : videoDisplayName(path);
      const mimeType = typeof msg.mimeType === "string" ? msg.mimeType : "application/octet-stream";
      if (!path) {
        postToEditor({ t: "projectMediaBytes", requestId, ok: false, error: "Missing media path" });
        return;
      }
      void (async () => {
        try {
          const res = await fetch(buildLoomFileUrl(options.agentId, path, options.serverId));
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const buffer = await res.arrayBuffer();
          if (disposed) return;
          postToEditor(
            {
              t: "projectMediaBytes",
              requestId,
              ok: true,
              path,
              name,
              mimeType: res.headers.get("content-type") || mimeType,
              buffer,
            },
            [buffer],
          );
        } catch (err) {
          if (disposed) return;
          postToEditor({
            t: "projectMediaBytes",
            requestId,
            ok: false,
            error: err instanceof Error ? err.message : "Failed to fetch media",
          });
        }
      })();
      return;
    }

    if (msg.t === "saveProject" && typeof msg.projectJson === "string") {
      pendingProjectJson = msg.projectJson;
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        saveTimer = null;
        if (pendingProjectJson !== null) {
          const json = pendingProjectJson;
          pendingProjectJson = null;
          void persistProjectJson(json);
        }
      }, 400);
      return;
    }

    if (msg.t === "exportToCanvas") {
      const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
      const filename = typeof msg.filename === "string" ? msg.filename : "video-edit.mp4";
      const mimeType = typeof msg.mimeType === "string" ? msg.mimeType : "video/mp4";
      const width = typeof msg.width === "number" ? msg.width : undefined;
      const height = typeof msg.height === "number" ? msg.height : undefined;
      const buffer = msg.buffer instanceof ArrayBuffer ? msg.buffer : null;

      if (!buffer) {
        postToEditor({
          t: "exportAck",
          requestId,
          ok: false,
          error: "Missing exported video buffer",
        });
        return;
      }

      void (async () => {
        try {
          const base64 = arrayBufferToBase64(buffer);
          const result = await options.onExportToCanvas({
            filename,
            mimeType,
            base64,
            ...(width !== undefined ? { width } : {}),
            ...(height !== undefined ? { height } : {}),
          });
          postToEditor({
            t: "exportAck",
            requestId,
            ok: true,
            exportedPath: result.exportedPath,
          });
        } catch (err) {
          postToEditor({
            t: "exportAck",
            requestId,
            ok: false,
            error: err instanceof Error ? err.message : "Export failed",
          });
        }
      })();
      return;
    }

    if (msg.t === "exportState") {
      options.onExportStateChange?.({
        busy: msg.busy === true,
        progress: typeof msg.progress === "number" ? msg.progress : 0,
        done: msg.done === true,
        error: typeof msg.error === "string" ? msg.error : undefined,
      });
      return;
    }

    if (msg.t === "backToCanvas") {
      options.onBackToCanvas?.();
    }
  };

  window.addEventListener("message", onMessage);

  return {
    setTheme: (theme) => {
      postToEditor({ t: "setTheme", theme });
    },
    setLocale: (locale) => {
      postToEditor({ t: "setLocale", locale });
    },
    setAssetsTab: (tab) => {
      postToEditor({ t: "setAssetsTab", tab });
    },
    triggerSaveToCanvas: () => {
      postToEditor({ t: "triggerSaveToCanvas" });
    },
    openExportDialog: () => {
      postToEditor({ t: "openExport" });
    },
    openShortcutsDialog: () => {
      postToEditor({ t: "openShortcuts" });
    },
    unmount: () => {
      disposed = true;
      if (saveTimer !== null) {
        window.clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (pendingProjectJson !== null) {
        const json = pendingProjectJson;
        pendingProjectJson = null;
        void options.onWriteProjectJson(json);
      }
      window.removeEventListener("message", onMessage);
      container.innerHTML = "";
    },
  };
}
