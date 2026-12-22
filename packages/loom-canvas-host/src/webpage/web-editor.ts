import { pickLocaleText } from "../locale-utils";
import type { HostKeyForwardMessage } from "./host-key-forwarder";
import { forwardHostEditorKeyDown } from "./host-key-forwarder";
import { dispatchWebPageSaved } from "./runtime";

export interface LoomWebSelectionContext {
  tag: string;
  path: string;
  label: string;
  text: string;
  html: string;
}

export interface LoomWebSiblingPage {
  id: string;
  title: string;
  htmlCode: string;
  kind?: "page" | "component";
}

export interface LoomWebEditorUiState {
  tool: string;
  viewport: string;
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  leftOpen: boolean;
  panelOpen: boolean;
  previewMode: boolean;
}

export interface MountLoomWebEditorOptions {
  agentId: string;
  filePath: string;
  title: string;
  initialHtml: string;
  resolveInitialHtml?: () => Promise<string>;
  theme?: "light" | "dark";
  locale?: string;
  siblingPages?: readonly LoomWebSiblingPage[];
  onWriteHtml: (filePath: string, html: string) => Promise<void> | void;
  onCreateSiblingPage?: (fields: {
    title: string;
    htmlCode: string;
  }) => Promise<{ id: string; version: number }>;
  onSaveStateChange?: (state: "idle" | "saving" | "saved" | "error") => void;
  onSelectionChange?: (selection: LoomWebSelectionContext | null) => void;
  onSendSelectionToAi?: (selection: LoomWebSelectionContext | null) => void;
  onUiStateChange?: (state: LoomWebEditorUiState) => void;
  onHtmlChange?: (html: string) => void;
  onPainted?: () => void;
}

export interface LoomWebEditorHandle {
  getHtml: () => string;
  updateExternalHtml: (html: string) => void;
  flushSave: () => Promise<void>;
  setTheme: (theme: "light" | "dark") => void;
  setLocale: (locale: string) => void;
  setTool: (
    tool: "move" | "text" | "hand" | "interact" | "frame" | "rect" | "ellipse" | "arrow" | "line",
  ) => void;
  setViewport: (viewport: "1280" | "768" | "390" | "fill") => void;
  fitCanvas: () => void;
  undo: () => void;
  redo: () => void;
  setLeftOpen: (open: boolean) => void;
  setPanelOpen: (open: boolean) => void;
  setPreviewMode: (preview: boolean) => void;
  getSelection: () => LoomWebSelectionContext | null;
  unmount: () => void;
}

interface EditorInitCategoryGroup {
  group: string;
  items: ReadonlyArray<{ slug: string; name: string }>;
}

interface EditorInitPlaneItem {
  id: string;
  title: string;
  htmlCode: string;
  kind: "page" | "component";
}

type RpcResultValue =
  | { _id: string; version: number }
  | { id: string; version: number }
  | { id: string; name: string }
  | undefined;

type HostToEditorMessage =
  | {
      t: "init";
      theme: "light" | "dark";
      locale: string;
      tailwind: boolean;
      unifiedToolbar: boolean;
      ui: { panels: boolean; nav: boolean; tools?: readonly string[] };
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
        categories: readonly EditorInitCategoryGroup[];
        plane: readonly EditorInitPlaneItem[];
      };
    }
  | { t: "setTheme"; theme: "light" | "dark" }
  | { t: "setLocale"; locale: string }
  | { t: "setHtml"; html: string }
  | { t: "setTool"; tool: string }
  | { t: "setViewport"; viewport: string }
  | { t: "fitCanvas" }
  | { t: "undo" }
  | { t: "redo" }
  | { t: "setLeftOpen"; open: boolean }
  | { t: "setPanelOpen"; open: boolean }
  | { t: "setPreviewMode"; preview: boolean }
  | { t: "setAltKey"; down: boolean }
  | HostKeyForwardMessage
  | { t: "release" }
  | { t: "rpcResult"; id: unknown; ok: true; value: RpcResultValue }
  | { t: "rpcResult"; id: unknown; ok: false; error: string };

interface EditorBridgeMessage {
  wc?: unknown;
  t?: unknown;
  id?: unknown;
  method?: unknown;
  args?: unknown;
  html?: unknown;
  selection?: unknown;
  ui?: unknown;
  state?: {
    html?: unknown;
    dirty?: unknown;
    status?: unknown;
    source?: unknown;
  };
}

function readStringField(obj: unknown, key: string): string | undefined {
  if (typeof obj !== "object" || obj === null) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(obj, key);
  return descriptor && typeof descriptor.value === "string" ? descriptor.value : undefined;
}

function readBooleanField(obj: unknown, key: string): boolean | undefined {
  if (typeof obj !== "object" || obj === null) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(obj, key);
  return descriptor && typeof descriptor.value === "boolean" ? descriptor.value : undefined;
}

function readNumberField(obj: unknown, key: string): number | undefined {
  if (typeof obj !== "object" || obj === null) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(obj, key);
  return descriptor && typeof descriptor.value === "number" && Number.isFinite(descriptor.value)
    ? descriptor.value
    : undefined;
}

function isEditorBridgeMessage(value: unknown): value is EditorBridgeMessage {
  return typeof value === "object" && value !== null && "wc" in value && value.wc === "editor";
}

function decodeUiState(raw: unknown): LoomWebEditorUiState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const tool = readStringField(raw, "tool");
  const viewport = readStringField(raw, "viewport");
  const zoom = readNumberField(raw, "zoom");
  if (!tool || !viewport || zoom === undefined) return null;
  return {
    tool,
    viewport,
    zoom,
    canUndo: readBooleanField(raw, "canUndo") ?? false,
    canRedo: readBooleanField(raw, "canRedo") ?? false,
    leftOpen: readBooleanField(raw, "leftOpen") ?? true,
    panelOpen: readBooleanField(raw, "panelOpen") ?? true,
    previewMode: readBooleanField(raw, "previewMode") ?? false,
  };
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

function normalizeHtmlForCompare(raw: string): string {
  return raw.replace(/\r\n/g, "\n").trim();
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

export function mountLoomWebEditor(
  container: HTMLElement,
  options: MountLoomWebEditorOptions,
): LoomWebEditorHandle {
  let disposed = false;
  let editorMounted = false;
  let initSent = false;
  let externalHtmlBeforeInit = false;
  let pendingHtml = options.initialHtml;
  let currentHtml = options.initialHtml;
  let lastSavedHtml = options.initialHtml;
  let currentSelection: LoomWebSelectionContext | null = null;
  let saveTimer: number | null = null;
  let saveInFlight: Promise<void> | null = null;
  let saveSeq = 0;
  let dirtyPending = false;
  let versionCounter = 1;
  let currentLocale = options.locale;

  const initialHtmlTask = options.resolveInitialHtml
    ? options.resolveInitialHtml().catch(() => pendingHtml)
    : null;

  container.innerHTML = "";
  const iframe = document.createElement("iframe");
  iframe.src = resolveWindcraftEmbedUrl();
  iframe.allow = "clipboard-write";
  iframe.title =
    options.title || pickLocaleText(options.locale, "网页可视化编辑器", "Webpage Visual Editor");
  iframe.style.width = "100%";
  iframe.style.height = "100%";
  iframe.style.border = "0";
  iframe.style.display = "block";
  container.appendChild(iframe);

  const postToEditor = (payload: HostToEditorMessage) => {
    if (disposed || !iframe.contentWindow) return;
    iframe.contentWindow.postMessage({ wc: "host", ...payload }, "*");
  };

  const persistHtmlNow = async (nextHtml: string): Promise<void> => {
    if (disposed) return;
    if (normalizeHtmlForCompare(nextHtml) === normalizeHtmlForCompare(lastSavedHtml)) {
      options.onSaveStateChange?.("saved");
      return;
    }
    options.onSaveStateChange?.("saving");
    const seq = ++saveSeq;
    const task = (async () => {
      try {
        await options.onWriteHtml(options.filePath, nextHtml);
        lastSavedHtml = nextHtml;
        if (!disposed) {
          options.onSaveStateChange?.("saved");
          dispatchWebPageSaved({
            agentId: options.agentId,
            path: options.filePath,
            savedAt: Date.now(),
          });
        }
      } catch (err) {
        if (!disposed) options.onSaveStateChange?.("error");
        throw err;
      } finally {
        if (saveSeq === seq) {
          saveInFlight = null;
        }
      }
    })();
    saveInFlight = task;
    await task;
  };

  const scheduleAutoSave = () => {
    dirtyPending = true;
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
    }
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      if (!dirtyPending || disposed) return;
      dirtyPending = false;
      void persistHtmlNow(currentHtml).catch(() => {});
    }, 600);
  };

  const handleRpc = async (method: string, args: unknown[]): Promise<RpcResultValue> => {
    if (method === "updateComponent") {
      const nextHtml = readStringField(args[1], "htmlCode") ?? currentHtml;
      currentHtml = nextHtml;
      if (saveTimer !== null) {
        window.clearTimeout(saveTimer);
        saveTimer = null;
      }
      dirtyPending = false;
      await persistHtmlNow(nextHtml);
      versionCounter += 1;
      return { _id: options.filePath, version: versionCounter };
    }
    if (method === "createComponent") {
      const htmlCode = readStringField(args[0], "htmlCode") ?? "";
      const title =
        readStringField(args[0], "title") ?? pickLocaleText(currentLocale, "新画板", "New Board");
      if (options.onCreateSiblingPage) {
        return options.onCreateSiblingPage({ title, htmlCode });
      }
      versionCounter += 1;
      return { _id: `${options.filePath}#draft-${versionCounter}`, version: 1 };
    }
    if (method === "createProject") {
      return { id: options.agentId, name: "DesignPod" };
    }
    if (method === "saveLayout" || method === "saveLayoutOnExit" || method === "showDesign") {
      return undefined;
    }
    if (method === "openDesign") {
      return undefined;
    }
    return undefined;
  };

  const postInitToEditor = () => {
    if (disposed || initSent) return;
    initSent = true;
    postToEditor({
      t: "init",
      theme: options.theme ?? "light",
      locale: options.locale ?? "en",
      tailwind: false,
      unifiedToolbar: true,
      ui: { panels: true, nav: true, tools: ["move", "interact", "shape", "text", "add"] },
      hostMethods: [
        "createComponent",
        "updateComponent",
        "createProject",
        "saveLayout",
        "saveLayoutOnExit",
        "showDesign",
        "openDesign",
      ],
      data: {
        id: options.filePath,
        title: options.title,
        htmlCode: pendingHtml,
        version: versionCounter,
        category: "demo",
        description: "",
        tags: [],
        project: { id: options.agentId, name: "DesignPod" },
        categories: [
          {
            group: "Pages",
            items: [{ slug: "demo", name: pickLocaleText(options.locale, "网页", "Pages") }],
          },
        ],
        plane: (options.siblingPages ?? []).map((item) => ({
          id: item.id,
          title: item.title,
          htmlCode: item.htmlCode,
          kind: item.kind ?? "page",
        })),
      },
    });
  };

  const applyHydratedBeforeOrAfterInit = (resolved: string) => {
    if (disposed || externalHtmlBeforeInit || !resolved) return;
    if (normalizeHtmlForCompare(resolved) === normalizeHtmlForCompare(currentHtml)) return;
    pendingHtml = resolved;
    currentHtml = resolved;
    lastSavedHtml = resolved;
    if (initSent && editorMounted) {
      postToEditor({ t: "setHtml", html: resolved });
    }
    options.onHtmlChange?.(resolved);
  };

  const onMessage = (event: MessageEvent<unknown>) => {
    if (disposed || event.source !== iframe.contentWindow) return;
    if (!isEditorBridgeMessage(event.data)) return;
    const msg = event.data;

    if (msg.t === "ready") {
      if (!initialHtmlTask) {
        postInitToEditor();
        return;
      }
      let initialTaskAppliedAtInit = false;
      const INITIAL_HYDRATE_BUDGET_MS = 220;
      const RACE_TIMEOUT = Symbol("timeout");
      void (async () => {
        const result = await Promise.race([
          initialHtmlTask,
          new Promise<typeof RACE_TIMEOUT>((resolve) =>
            window.setTimeout(() => resolve(RACE_TIMEOUT), INITIAL_HYDRATE_BUDGET_MS),
          ),
        ]);
        if (disposed || initSent) return;
        const resolved = result === RACE_TIMEOUT ? null : result;
        if (resolved !== null) {
          initialTaskAppliedAtInit = true;
          if (!externalHtmlBeforeInit && resolved && resolved !== pendingHtml) {
            pendingHtml = resolved;
            currentHtml = resolved;
            lastSavedHtml = resolved;
            options.onHtmlChange?.(resolved);
          }
        }
        postInitToEditor();
      })();
      void initialHtmlTask.then((lateResolved) => {
        if (initSent && !initialTaskAppliedAtInit) applyHydratedBeforeOrAfterInit(lateResolved);
      });
      return;
    }

    if (msg.t === "mounted") {
      editorMounted = true;
      if (typeof msg.html === "string") {
        currentHtml = msg.html;
        options.onHtmlChange?.(currentHtml);
      }
      currentSelection = decodeSelection(msg.selection);
      options.onSelectionChange?.(currentSelection);
      const nextUi = decodeUiState(msg.ui);
      if (nextUi) options.onUiStateChange?.(nextUi);
      return;
    }

    if (msg.t === "painted") {
      options.onPainted?.();
      return;
    }

    if (msg.t === "uiState") {
      const nextUi = decodeUiState(msg.ui);
      if (nextUi) options.onUiStateChange?.(nextUi);
      return;
    }

    if (msg.t === "change" && msg.state && typeof msg.state === "object") {
      if (typeof msg.state.html === "string") {
        const nextHtml = msg.state.html;
        const source = typeof msg.state.source === "string" ? msg.state.source : "";
        if (nextHtml !== currentHtml) {
          currentHtml = nextHtml;
          options.onHtmlChange?.(nextHtml);
        }
        if (
          source === "editor" &&
          normalizeHtmlForCompare(nextHtml) !== normalizeHtmlForCompare(lastSavedHtml)
        ) {
          scheduleAutoSave();
        }
      }
      return;
    }

    if (msg.t === "selection") {
      currentSelection = decodeSelection(msg.selection);
      options.onSelectionChange?.(currentSelection);
      return;
    }

    if (msg.t === "sendToAi") {
      const targetSelection = decodeSelection(msg.selection) ?? currentSelection;
      options.onSendSelectionToAi?.(targetSelection);
      return;
    }

    if (msg.t === "rpc") {
      const rpcId = msg.id;
      const method = typeof msg.method === "string" ? msg.method : "";
      const args = Array.isArray(msg.args) ? msg.args : [];
      void handleRpc(method, args)
        .then((value) => {
          postToEditor({ t: "rpcResult", id: rpcId, ok: true, value });
        })
        .catch((err) => {
          const message = err instanceof Error ? err.message : String(err);
          postToEditor({ t: "rpcResult", id: rpcId, ok: false, error: message });
        });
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
    getHtml: () => currentHtml,
    updateExternalHtml: (html: string) => {
      if (disposed) return;
      if (!initSent) externalHtmlBeforeInit = true;
      if (normalizeHtmlForCompare(html) === normalizeHtmlForCompare(lastSavedHtml)) return;
      if (normalizeHtmlForCompare(html) === normalizeHtmlForCompare(currentHtml)) return;
      pendingHtml = html;
      currentHtml = html;
      lastSavedHtml = html;
      if (editorMounted) {
        postToEditor({ t: "setHtml", html });
      }
      options.onHtmlChange?.(html);
    },
    flushSave: async () => {
      if (saveTimer !== null) {
        window.clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (saveInFlight) {
        await saveInFlight.catch(() => {});
      }
      if (
        dirtyPending ||
        normalizeHtmlForCompare(currentHtml) !== normalizeHtmlForCompare(lastSavedHtml)
      ) {
        dirtyPending = false;
        await persistHtmlNow(currentHtml);
      }
    },
    setTheme: (theme: "light" | "dark") => {
      postToEditor({ t: "setTheme", theme });
    },
    setLocale: (locale: string) => {
      currentLocale = locale;
      postToEditor({ t: "setLocale", locale });
    },
    setTool: (tool) => {
      postToEditor({ t: "setTool", tool });
    },
    setViewport: (viewport) => {
      postToEditor({ t: "setViewport", viewport });
    },
    fitCanvas: () => {
      postToEditor({ t: "fitCanvas" });
    },
    undo: () => {
      postToEditor({ t: "undo" });
    },
    redo: () => {
      postToEditor({ t: "redo" });
    },
    setLeftOpen: (open) => {
      postToEditor({ t: "setLeftOpen", open });
    },
    setPanelOpen: (open) => {
      postToEditor({ t: "setPanelOpen", open });
    },
    setPreviewMode: (preview) => {
      postToEditor({ t: "setPreviewMode", preview });
    },
    getSelection: () => currentSelection,
    unmount: () => {
      if (disposed) return;
      if (saveTimer !== null) {
        window.clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (
        dirtyPending ||
        normalizeHtmlForCompare(currentHtml) !== normalizeHtmlForCompare(lastSavedHtml)
      ) {
        dirtyPending = false;
        void persistHtmlNow(currentHtml).catch(() => {});
      }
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
