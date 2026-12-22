import { pickLocaleText } from "../locale-utils";
import type { HostKeyForwardMessage } from "../webpage/host-key-forwarder";
import { forwardHostEditorKeyDown } from "../webpage/host-key-forwarder";
import type { LoomWebSelectionContext } from "../webpage/web-editor";

export interface MountLoomPresentationEditorOptions {
  agentId: string;
  filePath: string;
  title: string;
  initialSlideHtml: string;
  resolveInitialSlideHtml?: () => Promise<string>;
  slideSize?: { width: number; height: number };
  theme?: "light" | "dark";
  locale?: string;
  onSlideHtmlChange?: (slideHtml: string) => void;
  onSelectionChange?: (selection: LoomWebSelectionContext | null) => void;
  onSendSelectionToAi?: (selection: LoomWebSelectionContext) => void;
  onToolChange?: (tool: string) => void;
  onPickImage?: () => Promise<string | null>;
  onPanelLayoutChange?: (layout: { open: boolean; width: number }) => void;
  onPainted?: () => void;
}

export interface LoomPresentationEditorHandle {
  loadSlide: (slideHtml: string) => void;
  insertImage: (url: string) => void;
  insertBlock: (html: string) => void;
  setTool: (tool: string) => void;
  setSlideSize: (width: number, height: number) => void;
  setTheme: (theme: "light" | "dark") => void;
  setLocale: (locale: string) => void;
  setPanelOpen: (open: boolean) => void;
  getSelection: () => LoomWebSelectionContext | null;
  unmount: () => void;
}

type RpcResultValue =
  | { _id: string; version: number }
  | { id: string; name: string }
  | string
  | null
  | undefined;

type HostToSlideEditorMessage =
  | {
      t: "init";
      mode: "presentation";
      theme: "light" | "dark";
      locale: string;
      tailwind: false;
      slideSize?: { width: number; height: number };
      ui: { panels: true; nav: true; tools: readonly string[] };
      hostMethods: readonly string[];
      data: {
        id: string;
        title: string;
        htmlCode: string;
        version: number;
        category: string;
        description: string;
        tags: readonly string[];
        project: { id: string; name: string };
        categories: ReadonlyArray<{
          group: string;
          items: ReadonlyArray<{ slug: string; name: string }>;
        }>;
        plane: readonly never[];
      };
    }
  | { t: "loadSlide"; html: string }
  | { t: "insertImage"; url: string }
  | { t: "insertBlock"; html: string }
  | { t: "setTool"; tool: string }
  | { t: "setSlideSize"; width: number; height: number }
  | { t: "setTheme"; theme: "light" | "dark" }
  | { t: "setLocale"; locale: string }
  | { t: "setPanelOpen"; open: boolean }
  | { t: "setAltKey"; down: boolean }
  | HostKeyForwardMessage
  | { t: "release" }
  | { t: "rpcResult"; id: unknown; ok: true; value: RpcResultValue };

interface EditorBridgeMessage {
  wc?: unknown;
  t?: unknown;
  id?: unknown;
  method?: unknown;
  html?: unknown;
  selection?: unknown;
  open?: unknown;
  width?: unknown;
  ui?: {
    tool?: unknown;
  };
  state?: {
    html?: unknown;
    source?: unknown;
  };
}

function readStringField(obj: unknown, key: string): string | undefined {
  if (typeof obj !== "object" || obj === null) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(obj, key);
  return descriptor && typeof descriptor.value === "string" ? descriptor.value : undefined;
}

function isEditorBridgeMessage(value: unknown): value is EditorBridgeMessage {
  return typeof value === "object" && value !== null && "wc" in value && value.wc === "editor";
}

function decodeSelection(raw: unknown): LoomWebSelectionContext | null {
  const tag = readStringField(raw, "tag");
  const path = readStringField(raw, "path");
  if (!tag || !path) return null;
  return {
    tag,
    path,
    label: readStringField(raw, "label") ?? `<${tag}>`,
    text: readStringField(raw, "text") ?? "",
    html: readStringField(raw, "html") ?? "",
  };
}

function resolveWindcraftEmbedUrl(): string {
  if (typeof window === "undefined") return "/windcraft/editor/embed.html";
  if (window.location.protocol !== "file:") return "/windcraft/editor/embed.html";
  try {
    return new URL("./windcraft/editor/embed.html", window.location.href).href;
  } catch {
    return "/windcraft/editor/embed.html";
  }
}

export function mountLoomPresentationEditor(
  container: HTMLElement,
  options: MountLoomPresentationEditorOptions,
): LoomPresentationEditorHandle {
  let disposed = false;
  let editorReady = false;
  let initSent = false;
  let externalSlideBeforeInit = false;
  let pendingSlideHtml: string | null = options.initialSlideHtml;
  let currentSelection: LoomWebSelectionContext | null = null;
  let versionCounter = 1;

  const initialSlideTask = options.resolveInitialSlideHtml
    ? options.resolveInitialSlideHtml().catch(() => options.initialSlideHtml)
    : null;

  container.innerHTML = "";
  const iframe = document.createElement("iframe");
  iframe.src = resolveWindcraftEmbedUrl();
  iframe.allow = "clipboard-write";
  iframe.title =
    options.title ||
    pickLocaleText(options.locale, "幻灯片可视化编辑器", "Presentation Visual Editor");
  iframe.style.width = "100%";
  iframe.style.height = "100%";
  iframe.style.border = "0";
  iframe.style.display = "block";
  container.appendChild(iframe);

  const postToEditor = (payload: HostToSlideEditorMessage) => {
    if (disposed || !iframe.contentWindow) return;
    iframe.contentWindow.postMessage({ wc: "host", ...payload }, "*");
  };

  const postInitToEditor = (bootHtml: string) => {
    if (disposed || initSent) return;
    initSent = true;
    editorReady = true;
    postToEditor({
      t: "init",
      mode: "presentation",
      theme: options.theme ?? "light",
      locale: options.locale ?? "en",
      tailwind: false,
      ...(options.slideSize ? { slideSize: options.slideSize } : {}),
      ui: {
        panels: true,
        nav: true,
        tools: ["move", "hand", "shape", "rect", "ellipse", "line", "arrow", "text", "add"],
      },
      hostMethods: [
        "updateComponent",
        "createProject",
        "saveLayout",
        "saveLayoutOnExit",
        "showDesign",
        "openDesign",
        "pickImage",
      ],
      data: {
        id: options.filePath,
        title: options.title,
        htmlCode: bootHtml,
        version: versionCounter,
        category: "presentation",
        description: "",
        tags: [],
        project: { id: options.agentId, name: "DesignPod" },
        categories: [
          {
            group: "Slides",
            items: [
              {
                slug: "presentation",
                name: pickLocaleText(options.locale, "幻灯片", "Slides"),
              },
            ],
          },
        ],
        plane: [],
      },
    });
  };

  const onMessage = (event: MessageEvent<unknown>) => {
    if (disposed || event.source !== iframe.contentWindow) return;
    if (!isEditorBridgeMessage(event.data)) return;
    const msg = event.data;

    if (msg.t === "ready") {
      if (!initialSlideTask) {
        const bootHtml = pendingSlideHtml ?? options.initialSlideHtml;
        pendingSlideHtml = null;
        postInitToEditor(bootHtml);
        return;
      }
      let initialTaskAppliedAtInit = false;
      const INITIAL_HYDRATE_BUDGET_MS = 220;
      const RACE_TIMEOUT = Symbol("timeout");
      void (async () => {
        const result = await Promise.race([
          initialSlideTask,
          new Promise<typeof RACE_TIMEOUT>((resolve) =>
            window.setTimeout(() => resolve(RACE_TIMEOUT), INITIAL_HYDRATE_BUDGET_MS),
          ),
        ]);
        if (disposed || initSent) return;
        const resolved = result === RACE_TIMEOUT ? null : result;
        if (resolved !== null) {
          initialTaskAppliedAtInit = true;
        }
        const bootHtml = externalSlideBeforeInit
          ? (pendingSlideHtml ?? options.initialSlideHtml)
          : resolved || pendingSlideHtml || options.initialSlideHtml;
        pendingSlideHtml = null;
        postInitToEditor(bootHtml);
      })();
      void initialSlideTask.then((lateResolved) => {
        if (disposed || !initSent || externalSlideBeforeInit || initialTaskAppliedAtInit) return;
        if (lateResolved && lateResolved !== options.initialSlideHtml) {
          if (editorReady) {
            postToEditor({ t: "loadSlide", html: lateResolved });
          } else {
            pendingSlideHtml = lateResolved;
          }
        }
      });
      return;
    }

    if (msg.t === "mounted") {
      if (pendingSlideHtml !== null) {
        const queued = pendingSlideHtml;
        pendingSlideHtml = null;
        postToEditor({ t: "loadSlide", html: queued });
      }
      currentSelection = decodeSelection(msg.selection);
      options.onSelectionChange?.(currentSelection);
      if (typeof msg.ui?.tool === "string") {
        options.onToolChange?.(msg.ui.tool);
      }
      return;
    }

    if (msg.t === "painted") {
      options.onPainted?.();
      return;
    }

    if (msg.t === "uiState") {
      if (typeof msg.ui?.tool === "string") {
        options.onToolChange?.(msg.ui.tool);
      }
      return;
    }

    if (msg.t === "change" && msg.state && typeof msg.state === "object") {
      if (typeof msg.state.html === "string" && msg.state.source === "editor") {
        options.onSlideHtmlChange?.(msg.state.html);
      }
      return;
    }

    if (msg.t === "selection") {
      currentSelection = decodeSelection(msg.selection);
      options.onSelectionChange?.(currentSelection);
      return;
    }

    if (msg.t === "sendToAi") {
      const sel = decodeSelection(msg.selection);
      if (sel) options.onSendSelectionToAi?.(sel);
      return;
    }

    if (msg.t === "panelState") {
      const open = Boolean(msg.open);
      const width =
        typeof msg.width === "number" && Number.isFinite(msg.width) ? Math.max(0, msg.width) : 0;
      options.onPanelLayoutChange?.({ open, width: open ? width || 288 : 0 });
      return;
    }

    if (msg.t === "rpc") {
      const method = typeof msg.method === "string" ? msg.method : "";
      if (method === "pickImage") {
        void (async () => {
          const url = options.onPickImage ? await options.onPickImage() : null;
          postToEditor({ t: "rpcResult", id: msg.id, ok: true, value: url });
        })();
        return;
      }
      let value: RpcResultValue;
      if (method === "updateComponent") {
        versionCounter += 1;
        value = { _id: options.filePath, version: versionCounter };
      } else if (method === "createProject") {
        value = { id: options.agentId, name: "DesignPod" };
      }
      postToEditor({ t: "rpcResult", id: msg.id, ok: true, value });
    }
  };

  const isContainerHidden = () => container.closest("[hidden], [inert]") !== null;
  const onWindowKeyDown = (event: KeyboardEvent) => {
    if (disposed || isContainerHidden() || !container.isConnected) return;
    if (event.key === "Alt") {
      postToEditor({ t: "setAltKey", down: true });
      return;
    }
    forwardHostEditorKeyDown({
      event,
      selectedTag: currentSelection?.tag,
      postHostKey: (msg) => postToEditor(msg),
    });
  };
  const onWindowKeyUp = (event: KeyboardEvent) => {
    if (disposed || event.key !== "Alt" || isContainerHidden()) return;
    postToEditor({ t: "setAltKey", down: false });
  };
  const onWindowBlur = () => {
    if (disposed || isContainerHidden()) return;
    postToEditor({ t: "setAltKey", down: false });
  };

  window.addEventListener("message", onMessage);
  window.addEventListener("keydown", onWindowKeyDown, true);
  window.addEventListener("keyup", onWindowKeyUp, true);
  window.addEventListener("blur", onWindowBlur);

  return {
    loadSlide: (slideHtml: string) => {
      if (disposed) return;
      if (!initSent) externalSlideBeforeInit = true;
      if (!editorReady) {
        pendingSlideHtml = slideHtml;
        return;
      }
      postToEditor({ t: "loadSlide", html: slideHtml });
    },
    insertImage: (url: string) => {
      if (disposed || !editorReady) return;
      postToEditor({ t: "insertImage", url });
    },
    insertBlock: (html: string) => {
      if (disposed || !editorReady) return;
      postToEditor({ t: "insertBlock", html });
    },
    setTool: (tool: string) => {
      postToEditor({ t: "setTool", tool });
    },
    setSlideSize: (width: number, height: number) => {
      postToEditor({ t: "setSlideSize", width, height });
    },
    setTheme: (theme: "light" | "dark") => {
      postToEditor({ t: "setTheme", theme });
    },
    setLocale: (locale: string) => {
      postToEditor({ t: "setLocale", locale });
    },
    setPanelOpen: (open: boolean) => {
      postToEditor({ t: "setPanelOpen", open });
    },
    getSelection: () => currentSelection,
    unmount: () => {
      if (disposed) return;
      postToEditor({ t: "release" });
      disposed = true;
      window.removeEventListener("message", onMessage);
      window.removeEventListener("keydown", onWindowKeyDown, true);
      window.removeEventListener("keyup", onWindowKeyUp, true);
      window.removeEventListener("blur", onWindowBlur);
      iframe.remove();
    },
  };
}
