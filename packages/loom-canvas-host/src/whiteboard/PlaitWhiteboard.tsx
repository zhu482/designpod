import "./drawnix.vendor.css";
import "./whiteboard.css";

import { Drawnix } from "@drawnix/drawnix";
import { BoardCreationMode, setCreationMode } from "@plait/common";
import type { PlaitBoard, PlaitElement, PlaitTheme, Viewport } from "@plait/core";
import {
  ATTACHED_ELEMENT_CLASS_NAME,
  BoardTransforms,
  getRectangleByElements,
  getSelectedElements,
  PlaitHistoryBoard,
  PlaitPointerType,
  RectangleClient,
  ThemeColorMode,
  Transforms,
  toHostPointFromViewBoxPoint,
  toImage,
  toScreenPointFromHostPoint,
  toSvgData,
  updateViewportOffset,
} from "@plait/core";
import type { MindThemeColor } from "@plait/mind";
import { MindThemeColors } from "@plait/mind";
import { Download, FileCode2, ImageDown } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import { OPENBOT_COLOR_SCHEME_ATTRIBUTE, readOpenbotColorScheme } from "../openbot-color-scheme";
import type { LoomPlaitWhiteboardEnvelope } from "./codec";
import {
  computeWhiteboardStats,
  extractWhiteboardAiContext,
  loadWhiteboardScene,
  renderWhiteboardFallbackDataUrl,
  resolvePlaitThemeForScheme,
} from "./codec";
import type { SelectionChromeController } from "./enhanceSelectionChrome";
import { enhanceSelectionChrome } from "./enhanceSelectionChrome";
import {
  dispatchReasoningSaved,
  REASONING_PREVIEW_VERSION,
  reasoningAiContextPath,
  reasoningDisplayName,
  reasoningPreviewPngPath,
  reasoningSelectionAiContextPath,
  reasoningSelectionPreviewPngPath,
} from "./paths";
import type { ReasoningAiExportPayload, WhiteboardHandle } from "./registry";
import { registerActiveReasoningHandle } from "./registry";
import type { WhiteboardAppearance, WhiteboardBackgroundHandle } from "./WhiteboardBackground";
import {
  loadWhiteboardAppearance,
  resolveWhiteboardCanvasFill,
  saveWhiteboardAppearance,
  WhiteboardBackground,
} from "./WhiteboardBackground";
import type { WhiteboardCanvasHudHandle } from "./WhiteboardCanvasHud";
import { WhiteboardCanvasHud } from "./WhiteboardCanvasHud";
import { WhiteboardMermaidDialog } from "./WhiteboardMermaidDialog";
import type { WhiteboardMindPopupActionsHandle } from "./WhiteboardMindPopupActions";
import { WhiteboardMindPopupActions } from "./WhiteboardMindPopupActions";

const AUTO_SAVE_DEBOUNCE_MS = 1200;
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.15;

/**
 * Ethereal Mist & Obsidian mindmap theme colors injected into Plait's board options.
 * - Light mode: Obsidian `#141518` root hero node + soft mist/lavender/apricot/sage tonal curves.
 * - Dark mode: Crisp `#F5F5F7` inverted root hero node + luminous pastel mist curves.
 */
const ETHEREAL_MIST_THEME_COLORS: MindThemeColor[] = [
  {
    mode: ThemeColorMode.default,
    boardBackground: "transparent",
    textColor: "#141518",
    rootFill: "#141518",
    rootTextColor: "#ffffff",
    branchColors: ["#9c8fc4", "#e59d79", "#69a986", "#7e9cc4", "#989ea9", "#c59bb6"],
  },
  {
    mode: ThemeColorMode.dark,
    boardBackground: "transparent",
    textColor: "#f5f5f7",
    rootFill: "#f5f5f7",
    rootTextColor: "#141518",
    branchColors: ["#c7bedb", "#f0b699", "#87c7a3", "#9bb9e0", "#a8acb5", "#d9b3cc"],
  },
  ...MindThemeColors.filter(
    (entry) => entry.mode !== ThemeColorMode.default && entry.mode !== ThemeColorMode.dark,
  ),
];

export interface PlaitWhiteboardProps {
  agentId: string;
  filePath: string;
  initialRawContent: string;
  externalReload?: { version: number; rawContent: string } | undefined;
  isActive?: boolean | undefined;
  readOnly?: boolean | undefined;
  locale?: string | null | undefined;
  topRightActions?: React.ReactNode | undefined;
  sendingToAi?: boolean | undefined;
  onSendSelectionToAi?: (() => void) | undefined;
  onWriteTextFile: (path: string, text: string) => Promise<void>;
  onWriteBase64File: (path: string, base64: string) => Promise<void>;
  onSaveStateChange?: (state: "idle" | "saving" | "saved" | "error") => void;
  onSelectionCountChange?: (count: number) => void;
  onHandleReady?: (handle: WhiteboardHandle | null) => void;
}

function detectHostDarkScheme(): boolean {
  if (typeof document === "undefined") return false;
  return readOpenbotColorScheme() === "dark";
}

function isEditableTarget(target: EventTarget | null): boolean {
  const check = (node: unknown): boolean => {
    if (!(node instanceof HTMLElement)) return false;
    const tag = node.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || node.isContentEditable) {
      return true;
    }
    return Boolean(
      node.closest?.(
        '[contenteditable="true"], [contenteditable=""], [role="textbox"], [data-composer-input="true"], [data-testid="composer-bar"]',
      ),
    );
  };
  return check(target) || (typeof document !== "undefined" && check(document.activeElement));
}

const HIDDEN_TOP_TOOL_PATTERNS = [
  /手形/,
  /^hand\b/i,
  /选择/,
  /^selection\b/i,
  /更多工具/,
  /extra\s*tools/i,
];

/**
 * Promote Drawnix native `title` tooltips on ALL toolbar, selection-bar, and
 * opened popover buttons (color swatches, stroke styles, shapes, arrows, pens)
 * into `data-wb-tip` attributes so every button renders the unified instant
 * Ethereal Mist hover bubble without a duplicate native OS tooltip.
 * Also semantically hides Hand, Selection, and legacy Extra Tools from the top dock.
 */
function promoteDrawnixTooltips(drawnixEl: HTMLElement): void {
  const candidates = drawnixEl.querySelectorAll<HTMLElement>(
    ".island button[title], .island button[aria-label], .island label.tool-icon[title], .island label.tool-icon[aria-label]",
  );
  for (const el of candidates) {
    if (
      el.tagName === "INPUT" ||
      el.classList.contains("loom-wb-popup-action-btn") ||
      el.classList.contains("loom-wb-popup-ai-btn") ||
      el.classList.contains("loom-wb-mermaid-trigger") ||
      el.classList.contains("loom-wb-export-trigger") ||
      el.classList.contains("loom-wb-export-item")
    ) {
      continue;
    }
    const rawTitle = el.getAttribute("title")?.trim();
    const rawAria = el.getAttribute("aria-label")?.trim();
    const label = rawTitle || rawAria;
    if (!label) continue;
    if (el.getAttribute("data-wb-tip") !== label) {
      el.setAttribute("data-wb-tip", label);
    }
    if (!rawAria) {
      el.setAttribute("aria-label", label);
    }
    if (rawTitle) {
      el.removeAttribute("title");
    }
    if (el.closest(".draw-toolbar") && HIDDEN_TOP_TOOL_PATTERNS.some((re) => re.test(label))) {
      el.dataset.wbHiddenTool = "true";
    }
  }
}

function dataUrlToBlobAndBase64(dataUrl: string): { blob: Blob; base64: string } | null {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return null;
  const header = dataUrl.slice(0, comma);
  const base64 = dataUrl.slice(comma + 1);
  const mimeMatch = header.match(/data:([^;]+)/);
  const mimeType = mimeMatch?.[1] || "image/png";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { blob: new Blob([bytes], { type: mimeType }), base64 };
}

export function PlaitWhiteboard(props: PlaitWhiteboardProps) {
  const isZh = isZhLocale(props.locale);

  // Sync Drawnix's language setting synchronously before mount so its UI strings match ODB locale
  React.useMemo(() => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem("language", isZh ? "zh" : "en");
      }
    } catch {
      // ignore restricted storage contexts
    }
  }, [isZh]);

  const initialScene = React.useMemo(() => {
    return loadWhiteboardScene(props.initialRawContent, props.filePath, props.locale);
    // Keyed by agentId + filePath at mount; externalReload updates scene imperatively.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [hostIsDark, setHostIsDark] = React.useState<boolean>(() => detectHostDarkScheme());
  const [appearance, setAppearance] = React.useState<WhiteboardAppearance>(() =>
    loadWhiteboardAppearance(),
  );
  const [drawStackEl, setDrawStackEl] = React.useState<HTMLElement | null>(null);
  const [popupStackEl, setPopupStackEl] = React.useState<HTMLElement | null>(null);
  const [mermaidOpen, setMermaidOpen] = React.useState(false);
  const [exportOpen, setExportOpen] = React.useState(false);
  const exportAnchorRef = React.useRef<HTMLDivElement | null>(null);
  const [boardChildren, setBoardChildren] = React.useState<PlaitElement[]>(
    () => initialScene.children,
  );
  const [boardTheme, setBoardTheme] = React.useState<PlaitTheme>(() =>
    resolvePlaitThemeForScheme(detectHostDarkScheme()),
  );

  const boardThemeRef = React.useRef<PlaitTheme>(boardTheme);
  boardThemeRef.current = boardTheme;
  const hostIsDarkRef = React.useRef<boolean>(hostIsDark);
  hostIsDarkRef.current = hostIsDark;
  const appearanceRef = React.useRef<WhiteboardAppearance>(appearance);
  appearanceRef.current = appearance;
  const applyingThemeRef = React.useRef<boolean>(false);
  const applyingExternalReloadRef = React.useRef<boolean>(false);

  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const boardRef = React.useRef<PlaitBoard | null>(null);
  const bgRef = React.useRef<WhiteboardBackgroundHandle | null>(null);
  const hudRef = React.useRef<WhiteboardCanvasHudHandle | null>(null);
  const mindPopupRef = React.useRef<WhiteboardMindPopupActionsHandle | null>(null);
  const chromeCtrlRef = React.useRef<SelectionChromeController | null>(null);
  const scrollCleanupRef = React.useRef<(() => void) | null>(null);
  const popupObserverRef = React.useRef<MutationObserver | null>(null);
  const boardContainerObserverRef = React.useRef<MutationObserver | null>(null);
  const chromeSyncRafRef = React.useRef<number | null>(null);
  const popupRafRef = React.useRef<number | null>(null);
  const popupScrollSnapRef = React.useRef<{
    left: number;
    top: number;
    zoom: number;
    valid: boolean;
  }>({
    left: 0,
    top: 0,
    zoom: 1,
    valid: false,
  });
  const childrenRef = React.useRef<PlaitElement[]>(initialScene.children);
  const viewportRef = React.useRef<Viewport>(
    initialScene.viewport ?? { zoom: 1, origination: [0, 0] },
  );

  const dirtyRef = React.useRef<boolean>(initialScene.migratedFromLegacy);
  const isSavingRef = React.useRef<boolean>(false);
  const queuedSaveRef = React.useRef<boolean>(false);
  const queuedCaptureRef = React.useRef<boolean>(false);
  const saveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = React.useRef<boolean>(true);
  const lastReloadVersionRef = React.useRef<number>(props.externalReload?.version ?? 0);
  const prevActiveRef = React.useRef<boolean>(props.isActive !== false);
  const pendingFitViewportRef = React.useRef<boolean>(false);
  const hasSavedOriginationRef = React.useRef<boolean>(
    Array.isArray(initialScene.viewport?.origination) &&
      initialScene.viewport.origination.length === 2,
  );
  const knownPreviewPathRef = React.useRef<string | undefined>(initialScene.previewPngPath);
  const knownPreviewVersionRef = React.useRef<number | undefined>(initialScene.previewVersion);
  const lastSaveStateRef = React.useRef<"idle" | "saving" | "saved" | "error">("idle");
  const lastSelectionCountRef = React.useRef<number>(0);

  const propsRef = React.useRef(props);
  propsRef.current = props;

  const repositionPopupToolbar = React.useCallback(() => {
    const board = boardRef.current;
    const rootEl = rootRef.current;
    if (!board || !rootEl) return;
    const drawnixEl = rootEl.querySelector<HTMLElement>(".drawnix");
    const popupEl = drawnixEl?.querySelector<HTMLElement>(".popup-toolbar");
    if (!drawnixEl || !popupEl) return;
    const selected = getSelectedElements(board);
    if (selected.length === 0) return;

    try {
      const rect = getRectangleByElements(board, selected, false);
      const [p1, p2] = RectangleClient.getPoints(rect);
      const s1 = toScreenPointFromHostPoint(board, toHostPointFromViewBoxPoint(board, p1));
      const s2 = toScreenPointFromHostPoint(board, toHostPointFromViewBoxPoint(board, p2));
      const containerRect = drawnixEl.getBoundingClientRect();
      const popupRect = popupEl.getBoundingClientRect();
      if (popupRect.width <= 0 || popupRect.height <= 0 || containerRect.width <= 0) return;

      const relLeft = s1[0] - containerRect.left;
      const relRight = s2[0] - containerRect.left;
      const relTop = s1[1] - containerRect.top;
      const relBottom = s2[1] - containerRect.top;
      const centerX = (relLeft + relRight) / 2;
      const centerY = (relTop + relBottom) / 2;

      // Collect bounding boxes of OTHER visible node labels so the floating bar
      // never overlaps sibling or child mindmap nodes.
      const obstacles: Array<{ left: number; top: number; right: number; bottom: number }> = [];
      const textEls = drawnixEl.querySelectorAll<HTMLElement>(
        ".board-host-svg .plait-text-container",
      );
      for (const el of textEls) {
        const b = el.getBoundingClientRect();
        if (b.width <= 0 || b.height <= 0) continue;
        const ol = b.left - containerRect.left - 12;
        const ot = b.top - containerRect.top - 8;
        const or = b.right - containerRect.left + 12;
        const ob = b.bottom - containerRect.top + 8;
        const insideSel =
          ol >= relLeft - 24 && or <= relRight + 24 && ot >= relTop - 16 && ob <= relBottom + 16;
        if (!insideSel) {
          obstacles.push({ left: ol, top: ot, right: or, bottom: ob });
        }
      }

      const margin = 12;
      const clampX = (x: number) =>
        Math.round(
          Math.min(
            Math.max(margin, x),
            Math.max(margin, containerRect.width - popupRect.width - margin),
          ),
        );
      const clampY = (y: number) =>
        Math.round(
          Math.min(Math.max(12, y), Math.max(12, containerRect.height - popupRect.height - 64)),
        );

      const candidates = [
        {
          left: clampX(centerX - popupRect.width / 2),
          top: Math.round(relTop - popupRect.height - 12),
        },
        { left: clampX(centerX - popupRect.width / 2), top: Math.round(relBottom + 12) },
        { left: Math.round(relRight + 42), top: clampY(centerY - popupRect.height / 2) },
        {
          left: Math.round(relLeft - popupRect.width - 14),
          top: clampY(centerY - popupRect.height / 2),
        },
      ];

      const inBounds = (c: { left: number; top: number }) =>
        c.left >= margin &&
        c.left + popupRect.width <= containerRect.width - margin &&
        c.top >= 12 &&
        c.top + popupRect.height <= containerRect.height - 62;

      const overlapsObstacle = (c: { left: number; top: number }) => {
        const cl = c.left;
        const ct = c.top;
        const cr = cl + popupRect.width;
        const cb = ct + popupRect.height;
        return obstacles.some(
          (ob) => cl < ob.right && cr > ob.left && ct < ob.bottom && cb > ob.top,
        );
      };

      const aboveBase = candidates[0]!;
      const collidingAbove = obstacles.filter(
        (ob) =>
          aboveBase.left < ob.right &&
          aboveBase.left + popupRect.width > ob.left &&
          aboveBase.top < ob.bottom &&
          aboveBase.top + popupRect.height > ob.top,
      );
      if (collidingAbove.length > 0) {
        const highestObstacleTop = Math.min(...collidingAbove.map((ob) => ob.top));
        candidates.push({
          left: aboveBase.left,
          top: Math.round(highestObstacleTop - popupRect.height - 10),
        });
      }

      const picked =
        candidates.find((c) => inBounds(c) && !overlapsObstacle(c)) ??
        candidates.find((c) => inBounds(c)) ??
        candidates[0]!;

      const desiredLeft = picked.left;
      const desiredTop = picked.top;

      const key = `${desiredLeft},${desiredTop}`;
      const viewportEl = rootEl.querySelector<HTMLElement>(".viewport-container");
      if (viewportEl) {
        popupScrollSnapRef.current = {
          left: viewportEl.scrollLeft,
          top: viewportEl.scrollTop,
          zoom: board.viewport?.zoom ?? 1,
          valid: true,
        };
      }
      if (popupEl.dataset.loomPlaced === key && popupEl.style.transform === "none") return;
      popupEl.dataset.loomPlaced = key;
      popupEl.style.left = `${desiredLeft}px`;
      popupEl.style.top = `${desiredTop}px`;
      popupEl.style.transform = "none";
    } catch {
      // ignore unmounted / mock board geometry
    }
  }, []);

  const scheduleRepositionPopup = React.useCallback(() => {
    if (typeof requestAnimationFrame === "undefined") return;
    if (popupRafRef.current !== null) cancelAnimationFrame(popupRafRef.current);
    popupRafRef.current = requestAnimationFrame(() => {
      popupRafRef.current = null;
      repositionPopupToolbar();
    });
  }, [repositionPopupToolbar]);

  const applyEtherealThemeSilently = React.useCallback(
    (board: PlaitBoard, mode: ThemeColorMode) => {
      board.options.themeColors = ETHEREAL_MIST_THEME_COLORS;
      if (
        typeof board.apply === "function" &&
        typeof PlaitHistoryBoard?.withoutSaving === "function"
      ) {
        applyingThemeRef.current = true;
        try {
          PlaitHistoryBoard.withoutSaving(board, () => {
            board.apply({
              type: "set_theme",
              properties: board.theme ?? {},
              newProperties: { themeColorMode: mode },
            });
          });
        } catch {
          // ignore minimal mock boards in unit tests
        } finally {
          applyingThemeRef.current = false;
        }
      }
    },
    [],
  );

  React.useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const syncScheme = () => {
      const nextDark = detectHostDarkScheme();
      setHostIsDark((prev) => (prev === nextDark ? prev : nextDark));
      const nextMode = nextDark ? ThemeColorMode.dark : ThemeColorMode.default;
      setBoardTheme((prev) =>
        prev.themeColorMode === nextMode ? prev : { themeColorMode: nextMode },
      );
      const board = boardRef.current;
      if (board && board.theme?.themeColorMode !== nextMode) {
        applyEtherealThemeSilently(board, nextMode);
      }
    };
    syncScheme();
    const observer = new MutationObserver(syncScheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [OPENBOT_COLOR_SCHEME_ATTRIBUTE, "class", "data-theme"],
    });
    return () => observer.disconnect();
  }, [applyEtherealThemeSilently]);

  React.useEffect(() => {
    const board = boardRef.current;
    if (board) {
      board.options.readonly = Boolean(props.readOnly);
      hudRef.current?.syncHistory(board);
    }
  }, [props.readOnly]);

  const handleAppearanceChange = React.useCallback((patch: Partial<WhiteboardAppearance>) => {
    setAppearance((prev) => {
      const next: WhiteboardAppearance = {
        background: patch.background ?? prev.background,
        tone: patch.tone ?? prev.tone,
      };
      saveWhiteboardAppearance(next);
      return next;
    });
  }, []);

  const emitSaveState = React.useCallback((next: "idle" | "saving" | "saved" | "error") => {
    if (lastSaveStateRef.current === next) return;
    lastSaveStateRef.current = next;
    propsRef.current.onSaveStateChange?.(next);
  }, []);

  const capturePng = React.useCallback(
    async (elements: readonly PlaitElement[]): Promise<{ blob: Blob; base64: string } | null> => {
      if (elements.length === 0) return null;
      const isDarkCanvas = hostIsDarkRef.current;
      const fillStyle = resolveWhiteboardCanvasFill(appearanceRef.current.tone, isDarkCanvas);
      const board = boardRef.current;
      if (board) {
        try {
          const dataUrl = await toImage(board, {
            elements: [...elements],
            ratio: 2,
            padding: 24,
            fillStyle,
          });
          if (dataUrl) {
            const decoded = dataUrlToBlobAndBase64(dataUrl);
            if (decoded) return decoded;
          }
        } catch {
          // Fall back to synchronous 2D canvas renderer
        }
      }
      const fallbackUrl = renderWhiteboardFallbackDataUrl(elements, isDarkCanvas);
      return fallbackUrl ? dataUrlToBlobAndBase64(fallbackUrl) : null;
    },
    [],
  );

  const saveScene = React.useCallback(
    async (captureImage = true, allowAfterUnmount = false): Promise<void> => {
      const latest = propsRef.current;
      if (latest.readOnly) return;
      if (!allowAfterUnmount && !mountedRef.current) return;

      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      if (isSavingRef.current) {
        queuedSaveRef.current = true;
        queuedCaptureRef.current = queuedCaptureRef.current || captureImage;
        return;
      }

      isSavingRef.current = true;
      dirtyRef.current = false;
      if (mountedRef.current) emitSaveState("saving");

      try {
        const activeChildren = boardRef.current?.children ?? childrenRef.current;
        const liveViewport = boardRef.current?.viewport ?? viewportRef.current;
        const title = reasoningDisplayName(latest.filePath, latest.locale);
        const extracted = extractWhiteboardAiContext(activeChildren, {
          title,
          locale: latest.locale,
        });
        const stats = computeWhiteboardStats(activeChildren);
        const previewPngPath = reasoningPreviewPngPath(latest.filePath);
        const aiContextPath = reasoningAiContextPath(latest.filePath);

        const isEmpty = activeChildren.length === 0;
        let previewUpdated = false;
        let previewCleared = false;
        let outPreviewPath = knownPreviewPathRef.current;
        let outPreviewVersion = knownPreviewVersionRef.current;

        if (isEmpty) {
          outPreviewPath = undefined;
          outPreviewVersion = REASONING_PREVIEW_VERSION;
          knownPreviewPathRef.current = undefined;
          knownPreviewVersionRef.current = REASONING_PREVIEW_VERSION;
          previewCleared = true;
        } else if (captureImage) {
          const captured = await capturePng(activeChildren);
          if (captured) {
            await latest.onWriteBase64File(previewPngPath, captured.base64);
            previewUpdated = true;
            outPreviewPath = previewPngPath;
            outPreviewVersion = REASONING_PREVIEW_VERSION;
            knownPreviewPathRef.current = previewPngPath;
            knownPreviewVersionRef.current = REASONING_PREVIEW_VERSION;
          } else {
            outPreviewPath = undefined;
            outPreviewVersion = REASONING_PREVIEW_VERSION;
            knownPreviewPathRef.current = undefined;
            knownPreviewVersionRef.current = REASONING_PREVIEW_VERSION;
            previewCleared = true;
          }
        } else {
          // Dirty unmount save cannot capture a fresh DOM PNG; drop any stale PNG pointer so
          // canvas and chat previews immediately render a fresh vector SVG from saved children.
          outPreviewPath = undefined;
          outPreviewVersion = REASONING_PREVIEW_VERSION;
          knownPreviewPathRef.current = undefined;
          knownPreviewVersionRef.current = REASONING_PREVIEW_VERSION;
          previewCleared = true;
        }

        await latest.onWriteTextFile(aiContextPath, `${extracted.markdown}\n`);

        const updatedAt = new Date().toISOString();
        const envelope: LoomPlaitWhiteboardEnvelope = {
          format: "loom-whiteboard-v3",
          title,
          updatedAt,
          children: [...activeChildren],
          viewport: liveViewport,
          theme: boardThemeRef.current,
          aiContextMarkdown: extracted.markdown,
          ...(outPreviewPath ? { previewPngPath: outPreviewPath } : {}),
          ...(outPreviewVersion !== undefined ? { previewVersion: outPreviewVersion } : {}),
          aiContextPath,
          stats,
        };

        await latest.onWriteTextFile(latest.filePath, JSON.stringify(envelope, null, 2));
        dispatchReasoningSaved({
          agentId: latest.agentId,
          path: latest.filePath,
          previewPngPath: outPreviewPath ?? "",
          previewUpdated,
          previewCleared,
          isEmpty,
          aiContextPath,
          updatedAt,
          stats,
        });

        if (mountedRef.current) emitSaveState("saved");
      } catch {
        dirtyRef.current = true;
        if (mountedRef.current) emitSaveState("error");
      } finally {
        isSavingRef.current = false;
        if (queuedSaveRef.current && (allowAfterUnmount || mountedRef.current)) {
          const nextCapture = queuedCaptureRef.current;
          queuedSaveRef.current = false;
          queuedCaptureRef.current = false;
          void saveScene(nextCapture, allowAfterUnmount);
        }
      }
    },
    [capturePng, emitSaveState],
  );

  const saveSceneRef = React.useRef(saveScene);
  saveSceneRef.current = saveScene;

  const scheduleSave = React.useCallback(() => {
    if (propsRef.current.readOnly || !mountedRef.current) return;
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void saveSceneRef.current(true, false);
    }, AUTO_SAVE_DEBOUNCE_MS);
  }, []);

  const exportForAi = React.useCallback(
    async (scope: "all" | "selection" = "all"): Promise<ReasoningAiExportPayload> => {
      const latest = propsRef.current;
      const board = boardRef.current;
      const activeChildren = board?.children ?? childrenRef.current;
      const selected = board ? getSelectedElements(board) : [];
      const selectedIdSet = new Set(selected.map((el) => el.id));
      const useSelection = scope === "selection" && selectedIdSet.size > 0;
      const title = reasoningDisplayName(latest.filePath, latest.locale);
      const previewPngPath = reasoningPreviewPngPath(latest.filePath);
      const aiContextPath = reasoningAiContextPath(latest.filePath);

      if (!useSelection) {
        if (!latest.readOnly) {
          await saveSceneRef.current(true, false);
        }
        const extracted = extractWhiteboardAiContext(activeChildren, {
          title,
          locale: latest.locale,
        });
        let pngFile: File | null = null;
        const captured = await capturePng(activeChildren);
        if (captured) {
          if (!latest.readOnly) {
            await latest.onWriteBase64File(previewPngPath, captured.base64);
          }
          const safeName = `${title.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, "_") || "whiteboard"}.png`;
          pngFile = new File([captured.blob], safeName, { type: "image/png" });
        }
        return {
          title,
          markdown: extracted.markdown,
          stats: extracted.stats,
          pngFile,
          previewPngPath,
          aiContextPath,
          tagRefId: latest.filePath,
          selectedOnly: false,
          selectedCount: 0,
        };
      }

      const extracted = extractWhiteboardAiContext(activeChildren, {
        title,
        locale: latest.locale,
        selectedIds: selectedIdSet,
      });
      const selKey = Date.now().toString(36);
      const selPreviewPngPath = reasoningSelectionPreviewPngPath(latest.filePath, selKey);
      const selAiContextPath = reasoningSelectionAiContextPath(latest.filePath, selKey);
      if (!latest.readOnly) {
        await latest.onWriteTextFile(selAiContextPath, `${extracted.markdown}\n`);
      }

      let pngFile: File | null = null;
      const captured = await capturePng(selected);
      if (captured) {
        if (!latest.readOnly) {
          await latest.onWriteBase64File(selPreviewPngPath, captured.base64);
        }
        const safeName = `${title.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, "_") || "whiteboard"}-selection.png`;
        pngFile = new File([captured.blob], safeName, { type: "image/png" });
      }

      return {
        title,
        markdown: extracted.markdown,
        stats: extracted.stats,
        pngFile,
        previewPngPath: selPreviewPngPath,
        aiContextPath: selAiContextPath,
        tagRefId: `${latest.filePath}#sel=${selKey}`,
        selectedOnly: true,
        selectedCount: selectedIdSet.size,
      };
    },
    [capturePng],
  );

  const downloadBlobFile = React.useCallback((blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const exportPng = React.useCallback(async () => {
    const latest = propsRef.current;
    const activeChildren = boardRef.current?.children ?? childrenRef.current;
    if (activeChildren.length === 0) return;
    const captured = await capturePng(activeChildren);
    if (!captured) return;
    const title = reasoningDisplayName(latest.filePath, latest.locale);
    const safeName = `${title.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, "_") || "whiteboard"}.png`;
    downloadBlobFile(captured.blob, safeName);
  }, [capturePng, downloadBlobFile]);

  const exportSvg = React.useCallback(async () => {
    const board = boardRef.current;
    if (!board || board.children.length === 0) return;
    const fillStyle = resolveWhiteboardCanvasFill(
      appearanceRef.current.tone,
      hostIsDarkRef.current,
    );
    const svgXml = await toSvgData(board, {
      elements: board.children,
      padding: 24,
      fillStyle,
    });
    const blob = new Blob([svgXml], { type: "image/svg+xml;charset=utf-8" });
    const latest = propsRef.current;
    const title = reasoningDisplayName(latest.filePath, latest.locale);
    const safeName = `${title.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, "_") || "whiteboard"}.svg`;
    downloadBlobFile(blob, safeName);
  }, [downloadBlobFile]);

  // Register handle on mount and flush dirty edits on unmount
  React.useEffect(() => {
    mountedRef.current = true;
    if (initialScene.migratedFromLegacy) {
      scheduleSave();
    }

    const handle: WhiteboardHandle = {
      flushSave: async () => {
        if (dirtyRef.current || saveTimerRef.current !== null) {
          await saveSceneRef.current(true, false);
        }
      },
      exportForAi,
      getAiMarkdown: () => {
        const latest = propsRef.current;
        const activeChildren = boardRef.current?.children ?? childrenRef.current;
        return extractWhiteboardAiContext(activeChildren, {
          title: reasoningDisplayName(latest.filePath, latest.locale),
          locale: latest.locale,
        }).markdown;
      },
      exportPng,
      exportSvg,
      unmount: () => {
        if (dirtyRef.current || saveTimerRef.current !== null) {
          void saveSceneRef.current(false, true);
        }
      },
    };

    const unregister = registerActiveReasoningHandle(props.agentId, props.filePath, handle);
    propsRef.current.onHandleReady?.(handle);

    return () => {
      mountedRef.current = false;
      chromeCtrlRef.current?.cleanup();
      chromeCtrlRef.current = null;
      scrollCleanupRef.current?.();
      scrollCleanupRef.current = null;
      popupObserverRef.current?.disconnect();
      popupObserverRef.current = null;
      boardContainerObserverRef.current?.disconnect();
      boardContainerObserverRef.current = null;
      if (chromeSyncRafRef.current !== null) {
        cancelAnimationFrame(chromeSyncRafRef.current);
        chromeSyncRafRef.current = null;
      }
      if (popupRafRef.current !== null) {
        cancelAnimationFrame(popupRafRef.current);
        popupRafRef.current = null;
      }
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (dirtyRef.current && !propsRef.current.readOnly) {
        void saveSceneRef.current(false, true);
      }
      unregister();
      propsRef.current.onHandleReady?.(null);
    };
  }, [
    exportForAi,
    exportPng,
    exportSvg,
    initialScene.migratedFromLegacy,
    props.agentId,
    props.filePath,
    scheduleSave,
  ]);

  const isContentOffViewport = React.useCallback((board: PlaitBoard): boolean => {
    const rootEl = rootRef.current;
    if (!rootEl || board.children.length === 0) return false;
    const containerEl =
      rootEl.querySelector<HTMLElement>(".viewport-container") ??
      rootEl.querySelector<HTMLElement>(".drawnix");
    if (!containerEl) return false;
    const cRect = containerEl.getBoundingClientRect();
    if (cRect.width < 120 || cRect.height < 120) return false;
    try {
      const rect = getRectangleByElements(board, board.children, false);
      if (rect.width <= 0 || rect.height <= 0) return false;
      const [p1, p2] = RectangleClient.getPoints(rect);
      const s1 = toScreenPointFromHostPoint(board, toHostPointFromViewBoxPoint(board, p1));
      const s2 = toScreenPointFromHostPoint(board, toHostPointFromViewBoxPoint(board, p2));
      const left = Math.min(s1[0], s2[0]);
      const right = Math.max(s1[0], s2[0]);
      const top = Math.min(s1[1], s2[1]);
      const bottom = Math.max(s1[1], s2[1]);
      const elemArea = Math.max(1, (right - left) * (bottom - top));
      const visLeft = Math.max(left, cRect.left + 16);
      const visRight = Math.min(right, cRect.right - 16);
      const visTop = Math.max(top, cRect.top + 48);
      const visBottom = Math.min(bottom, cRect.bottom - 64);
      const visArea = Math.max(0, visRight - visLeft) * Math.max(0, visBottom - visTop);
      return visArea / elemArea < 0.55;
    } catch {
      return false;
    }
  }, []);

  const fitBoardViewport = React.useCallback((board: PlaitBoard) => {
    try {
      updateViewportOffset(board);
      BoardTransforms.fitViewport(board);
      bgRef.current?.syncViewport(board.viewport);
      hudRef.current?.syncZoom(board.viewport?.zoom ?? 1);
      chromeCtrlRef.current?.syncChrome();
    } catch {
      // ignore minimal mock board in tests
    }
  }, []);

  // Keep-alive tab activation: refresh viewport offset & HUDs on activate, flush on deactivate
  React.useEffect(() => {
    const nextActive = props.isActive !== false;
    const prevActive = prevActiveRef.current;
    prevActiveRef.current = nextActive;

    if (!prevActive && nextActive) {
      const raf = requestAnimationFrame(() => {
        const board = boardRef.current;
        if (board) {
          updateViewportOffset(board);
          const shouldFit =
            pendingFitViewportRef.current ||
            (board.children.length > 0 && isContentOffViewport(board));
          if (shouldFit) {
            pendingFitViewportRef.current = false;
            fitBoardViewport(board);
          } else {
            bgRef.current?.syncViewport(board.viewport);
            hudRef.current?.syncZoom(board.viewport?.zoom ?? 1);
          }
          hudRef.current?.syncHistory(board);
          mindPopupRef.current?.sync(board);
        }
      });
      return () => cancelAnimationFrame(raf);
    }
    if (prevActive && !nextActive && dirtyRef.current && !propsRef.current.readOnly) {
      void saveSceneRef.current(true, false);
    }
  }, [fitBoardViewport, isContentOffViewport, props.isActive]);

  // External AI / file-sync reload: update the live Plait board in-place without unmounting
  React.useEffect(() => {
    const reload = props.externalReload;
    if (!reload || reload.version === lastReloadVersionRef.current) return;
    lastReloadVersionRef.current = reload.version;

    const nextScene = loadWhiteboardScene(reload.rawContent, props.filePath, props.locale);
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    dirtyRef.current = false;
    const prevIds = new Set(childrenRef.current.map((el) => el.id));
    childrenRef.current = nextScene.children;
    knownPreviewPathRef.current = nextScene.previewPngPath;
    knownPreviewVersionRef.current = nextScene.previewVersion;
    setBoardChildren(nextScene.children);

    const board = boardRef.current;
    if (board && typeof board.apply === "function") {
      const wasEmpty = board.children.length === 0;
      const nextHasOrigination =
        Array.isArray(nextScene.viewport?.origination) &&
        nextScene.viewport.origination.length === 2;
      const replacedBoard =
        nextScene.children.length > 0 &&
        (wasEmpty || !nextHasOrigination || nextScene.children.every((el) => !prevIds.has(el.id)));
      applyingExternalReloadRef.current = true;
      try {
        const applyReplace = () => {
          while (board.children.length > 0) {
            Transforms.removeNode(board, [board.children.length - 1]);
          }
          for (let i = 0; i < nextScene.children.length; i += 1) {
            Transforms.insertNode(board, nextScene.children[i]!, [i]);
          }
          Transforms.setSelection(board, null);
        };
        if (typeof PlaitHistoryBoard?.withoutSaving === "function") {
          PlaitHistoryBoard.withoutSaving(board, applyReplace);
        } else {
          applyReplace();
        }
        chromeCtrlRef.current?.syncChrome();
        hudRef.current?.syncHistory(board);
        mindPopupRef.current?.sync(board);
        if (replacedBoard && typeof requestAnimationFrame !== "undefined") {
          if (propsRef.current.isActive === false) {
            pendingFitViewportRef.current = true;
          } else {
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                fitBoardViewport(board);
              });
            });
          }
        }
      } catch {
        // ignore minimal mock board in tests
      } finally {
        applyingExternalReloadRef.current = false;
      }
    }
  }, [fitBoardViewport, props.externalReload, props.filePath, props.locale]);

  // Flush dirty edits on window hide
  React.useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden" && dirtyRef.current && !propsRef.current.readOnly) {
        void saveSceneRef.current(true, false);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  const resetPointerToSelection = React.useCallback((board: PlaitBoard) => {
    if (board.pointer === PlaitPointerType.selection) return;
    try {
      setCreationMode(board, BoardCreationMode.dnd);
      BoardTransforms.updatePointerType(board, PlaitPointerType.selection);
      board.afterChange?.();
    } catch {
      // ignore minimal mock board
    }
  }, []);

  // Close top-bar export dropdown on outside pointerdown or Escape
  React.useEffect(() => {
    if (!exportOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && exportAnchorRef.current?.contains(event.target)) return;
      setExportOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setExportOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [exportOpen]);

  // Global Esc returns active drawing/creation pointers cleanly back to selection mode
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        mermaidOpen ||
        propsRef.current.isActive === false ||
        isEditableTarget(event.target)
      ) {
        return;
      }
      const board = boardRef.current;
      if (board) resetPointerToSelection(board);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [mermaidOpen, resetPointerToSelection]);

  // Main-canvas-aligned shortcuts: Esc -> return to selection; Cmd/Ctrl+S/0/1/+/-
  const handleRootKeyDownCapture = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (propsRef.current.isActive === false || event.nativeEvent.isComposing) return;

    if (event.key === "Escape" && !mermaidOpen && !isEditableTarget(event.target)) {
      const board = boardRef.current;
      if (board) resetPointerToSelection(board);
      return;
    }

    const mod = event.metaKey || event.ctrlKey;
    if (!mod) return;

    const key = event.key.toLowerCase();
    if (key === "s") {
      event.preventDefault();
      event.stopPropagation();
      void saveSceneRef.current(true, false);
      return;
    }

    if (isEditableTarget(event.target)) return;
    const board = boardRef.current;
    if (!board) return;

    if (key === "0") {
      event.preventDefault();
      event.stopPropagation();
      try {
        BoardTransforms.updateZoom(board, 1);
        hudRef.current?.syncZoom(1);
      } catch {
        // ignore mock board
      }
    } else if (key === "1") {
      event.preventDefault();
      event.stopPropagation();
      try {
        BoardTransforms.fitViewport(board);
        hudRef.current?.syncZoom(board.viewport?.zoom ?? 1);
      } catch {
        // ignore mock board
      }
    } else if (key === "=" || key === "+") {
      event.preventDefault();
      event.stopPropagation();
      const next = Math.min(
        MAX_ZOOM,
        Math.round(((board.viewport?.zoom ?? 1) + ZOOM_STEP) * 100) / 100,
      );
      try {
        BoardTransforms.updateZoom(board, next);
        hudRef.current?.syncZoom(next);
      } catch {
        // ignore mock board
      }
    } else if (key === "-") {
      event.preventDefault();
      event.stopPropagation();
      const next = Math.max(
        MIN_ZOOM,
        Math.round(((board.viewport?.zoom ?? 1) - ZOOM_STEP) * 100) / 100,
      );
      try {
        BoardTransforms.updateZoom(board, next);
        hudRef.current?.syncZoom(next);
      } catch {
        // ignore mock board
      }
    }
  };

  // Blur external chat inputs (including contenteditable composer) when user interacts inside whiteboard
  const handleRootPointerDownCapture = () => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      !rootRef.current?.contains(active) &&
      (active.tagName === "TEXTAREA" || active.tagName === "INPUT" || active.isContentEditable)
    ) {
      active.blur();
    }
  };

  const syncPopupStackTarget = React.useCallback(() => {
    const drawnixEl = rootRef.current?.querySelector<HTMLElement>(".drawnix");
    if (drawnixEl) {
      promoteDrawnixTooltips(drawnixEl);
    }
    const nextStack =
      drawnixEl?.querySelector<HTMLElement>(".popup-toolbar .stack_horizontal") ??
      drawnixEl?.querySelector<HTMLElement>(".popup-toolbar") ??
      rootRef.current?.querySelector<HTMLElement>(".popup-toolbar .stack_horizontal") ??
      rootRef.current?.querySelector<HTMLElement>(".popup-toolbar") ??
      null;
    setPopupStackEl((prev) => (prev === nextStack ? prev : nextStack));
    return nextStack;
  }, []);

  const handleBoardChange = React.useCallback(() => {
    const board = boardRef.current;
    if (!board) return;
    hudRef.current?.syncHistory(board);
    mindPopupRef.current?.sync(board);
    if (lastSelectionCountRef.current > 0) {
      syncPopupStackTarget();
      scheduleRepositionPopup();
    }
  }, [scheduleRepositionPopup, syncPopupStackTarget]);

  const handleValueChange = React.useCallback(
    (nextChildren: PlaitElement[]) => {
      childrenRef.current = nextChildren;
      if (applyingExternalReloadRef.current) {
        return;
      }
      if (!propsRef.current.readOnly) {
        dirtyRef.current = true;
        scheduleSave();
      }
      if (boardRef.current) {
        hudRef.current?.syncHistory(boardRef.current);
      }
    },
    [scheduleSave],
  );

  const handleSelectionChange = React.useCallback(() => {
    const board = boardRef.current;
    if (!board) return;
    const count = getSelectedElements(board).length;
    if (count !== lastSelectionCountRef.current) {
      lastSelectionCountRef.current = count;
      propsRef.current.onSelectionCountChange?.(count);
    }
    mindPopupRef.current?.sync(board);
    if (count > 0) {
      syncPopupStackTarget();
      scheduleRepositionPopup();
      if (typeof requestAnimationFrame !== "undefined") {
        requestAnimationFrame(() => {
          syncPopupStackTarget();
          scheduleRepositionPopup();
          // Drawnix mounts `.popup-toolbar` after Plait's selection render commit on first selection
          requestAnimationFrame(() => {
            syncPopupStackTarget();
            scheduleRepositionPopup();
          });
        });
      }
    } else {
      popupScrollSnapRef.current.valid = false;
      setPopupStackEl((prev) => (prev === null ? null : null));
    }
  }, [scheduleRepositionPopup, syncPopupStackTarget]);

  const handleViewportChange = React.useCallback(
    (nextVp: Viewport) => {
      viewportRef.current = nextVp;
      bgRef.current?.syncViewport(nextVp);
      hudRef.current?.syncZoom(nextVp.zoom ?? 1);
      chromeCtrlRef.current?.syncChrome();
      if (lastSelectionCountRef.current > 0) {
        scheduleRepositionPopup();
      }
    },
    [scheduleRepositionPopup],
  );

  const handleThemeChange = React.useCallback((_nextMode: ThemeColorMode) => {
    if (applyingThemeRef.current) return;
  }, []);

  const handleAfterInit = React.useCallback(
    (board: PlaitBoard) => {
      boardRef.current = board;
      board.options.readonly = Boolean(propsRef.current.readOnly);
      board.options.hideScrollbar = true;
      const targetMode = hostIsDarkRef.current ? ThemeColorMode.dark : ThemeColorMode.default;
      applyEtherealThemeSilently(board, targetMode);
      chromeCtrlRef.current?.cleanup();
      chromeCtrlRef.current = enhanceSelectionChrome(board);
      try {
        setCreationMode(board, BoardCreationMode.dnd);
        BoardTransforms.updatePointerType(board, PlaitPointerType.selection);
      } catch {
        // ignore if test mock board has minimal pointer API
      }

      // Lockstep adaptive dot/grid background, active SVG selection box, and floating
      // popup bar to native 120FPS container scroll via GPU translate3d (zero reflows)
      scrollCleanupRef.current?.();
      const viewportEl = rootRef.current?.querySelector<HTMLElement>(".viewport-container");
      const hostSvg = rootRef.current?.querySelector<SVGSVGElement>(".board-host-svg");
      if (viewportEl && hostSvg) {
        const onScroll = () => {
          const zoom = board.viewport?.zoom ?? 1;
          const scrollLeft = viewportEl.scrollLeft;
          const scrollTop = viewportEl.scrollTop;
          const vb = hostSvg.viewBox?.baseVal;
          if (vb && (vb.width > 0 || vb.height > 0)) {
            bgRef.current?.syncViewport({
              zoom,
              origination: [vb.x + scrollLeft / zoom, vb.y + scrollTop / zoom],
            });
          } else {
            bgRef.current?.syncScrollDelta(scrollLeft, scrollTop, zoom);
          }

          // Hardware-accelerated 120FPS lockstep for selection box & multi-select frame
          chromeCtrlRef.current?.syncScrollLockstep(scrollLeft, scrollTop, zoom);

          // GPU-lockstep open floating popup toolbar during scroll (zero getBoundingClientRect)
          const snap = popupScrollSnapRef.current;
          if (
            snap.valid &&
            lastSelectionCountRef.current > 0 &&
            Math.abs(zoom - snap.zoom) <= 1e-4
          ) {
            const popupEl = rootRef.current?.querySelector<HTMLElement>(".drawnix .popup-toolbar");
            if (popupEl) {
              const dx = snap.left - scrollLeft;
              const dy = snap.top - scrollTop;
              popupEl.style.transform =
                dx === 0 && dy === 0 ? "none" : `translate3d(${dx}px, ${dy}px, 0)`;
            }
          }
        };
        viewportEl.addEventListener("scroll", onScroll, { passive: true });
        scrollCleanupRef.current = () => viewportEl.removeEventListener("scroll", onScroll);
      }

      // Observe ONLY direct children of `.drawnix` and `.plait-board-container` (toolbars &
      // FloatingUI popover islands) — NEVER observe SVG subtrees or `style` attribute mutations
      // so pan/zoom/drag stay locked at 120FPS with zero MutationObserver overhead.
      popupObserverRef.current?.disconnect();
      boardContainerObserverRef.current?.disconnect();
      const drawnixEl = rootRef.current?.querySelector<HTMLElement>(".drawnix");
      if (drawnixEl) {
        const syncDrawnixChrome = () => {
          promoteDrawnixTooltips(drawnixEl);
          const nextDrawStack = drawnixEl.querySelector<HTMLElement>(
            ".draw-toolbar .stack_horizontal",
          );
          setDrawStackEl((prev) => (prev === nextDrawStack ? prev : nextDrawStack));
          const nextStack =
            drawnixEl.querySelector<HTMLElement>(".popup-toolbar .stack_horizontal") ??
            drawnixEl.querySelector<HTMLElement>(".popup-toolbar");
          setPopupStackEl((prev) => (prev === nextStack ? prev : nextStack));
          if (nextStack && lastSelectionCountRef.current > 0) {
            scheduleRepositionPopup();
          }
        };
        const scheduleChromeSync = () => {
          if (typeof requestAnimationFrame === "undefined") {
            syncDrawnixChrome();
            return;
          }
          if (chromeSyncRafRef.current !== null) return;
          chromeSyncRafRef.current = requestAnimationFrame(() => {
            chromeSyncRafRef.current = null;
            syncDrawnixChrome();
          });
        };
        syncDrawnixChrome();
        if (typeof MutationObserver !== "undefined") {
          const drawnixObserver = new MutationObserver(scheduleChromeSync);
          drawnixObserver.observe(drawnixEl, { childList: true, subtree: false });
          popupObserverRef.current = drawnixObserver;

          const boardContainer = drawnixEl.querySelector<HTMLElement>(".plait-board-container");
          if (boardContainer) {
            const containerObserver = new MutationObserver(scheduleChromeSync);
            containerObserver.observe(boardContainer, { childList: true, subtree: false });
            boardContainerObserverRef.current = containerObserver;
          }
        }
      }

      bgRef.current?.syncViewport(board.viewport ?? viewportRef.current);
      hudRef.current?.syncZoom(board.viewport?.zoom ?? 1);
      hudRef.current?.syncHistory(board);
      mindPopupRef.current?.sync(board);

      // Ensure freshly generated or off-screen boards open centered & fitted just like the canvas card preview
      if (board.children.length > 0 && typeof requestAnimationFrame !== "undefined") {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (!mountedRef.current || boardRef.current !== board) return;
            if (propsRef.current.isActive === false) {
              if (!hasSavedOriginationRef.current) {
                pendingFitViewportRef.current = true;
              }
              return;
            }
            if (!hasSavedOriginationRef.current || isContentOffViewport(board)) {
              fitBoardViewport(board);
            }
          });
        });
      }
    },
    [applyEtherealThemeSilently, fitBoardViewport, isContentOffViewport, scheduleRepositionPopup],
  );

  return (
    <div
      ref={rootRef}
      className="loom-wb-root"
      data-theme={hostIsDark ? "dark" : "light"}
      data-canvas-tone={appearance.tone}
      data-canvas-pattern={appearance.background}
      data-board-mode={boardTheme.themeColorMode}
      onPointerDownCapture={handleRootPointerDownCapture}
      onKeyDownCapture={handleRootKeyDownCapture}
    >
      <header
        className={`loom-detail-header loom-wb-unified-header ${ATTACHED_ELEMENT_CLASS_NAME}`}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="loom-wb-header-left" aria-hidden="true" />
        <div className="loom-wb-header-center-slot" aria-hidden="true" />
        <div className="loom-wb-header-right">{props.topRightActions}</div>
      </header>

      <div className="loom-wb-canvas-area">
        <WhiteboardBackground
          ref={bgRef}
          pattern={appearance.background}
          tone={appearance.tone}
          isDark={hostIsDark}
          initialViewport={initialScene.viewport}
        />

        <Drawnix
          value={boardChildren}
          viewport={initialScene.viewport}
          theme={boardTheme}
          tutorial={false}
          onChange={handleBoardChange}
          onValueChange={handleValueChange}
          onSelectionChange={handleSelectionChange}
          onViewportChange={handleViewportChange}
          onThemeChange={handleThemeChange}
          afterInit={handleAfterInit}
        />

        <WhiteboardCanvasHud
          ref={hudRef}
          boardRef={boardRef}
          initialZoom={initialScene.viewport?.zoom ?? 1}
          appearance={appearance}
          onAppearanceChange={handleAppearanceChange}
          readOnly={props.readOnly}
          locale={props.locale}
        />

        <WhiteboardMindPopupActions
          ref={mindPopupRef}
          boardRef={boardRef}
          portalContainer={popupStackEl}
          readOnly={props.readOnly}
          locale={props.locale}
          sendingToAi={props.sendingToAi}
          onSendSelectionToAi={props.onSendSelectionToAi}
          onActionsChanged={scheduleRepositionPopup}
        />

        {drawStackEl
          ? createPortal(
              <>
                {!props.readOnly ? (
                  <button
                    type="button"
                    className={`loom-wb-mermaid-trigger ${mermaidOpen ? "is-active" : ""}`}
                    data-wb-tip={pickLocaleText(props.locale, "导入 Mermaid", "Import Mermaid")}
                    aria-label={pickLocaleText(props.locale, "导入 Mermaid", "Import Mermaid")}
                    aria-expanded={mermaidOpen}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      setExportOpen(false);
                      setMermaidOpen(true);
                    }}
                  >
                    <FileCode2 size={15.5} strokeWidth={1.85} aria-hidden="true" />
                  </button>
                ) : null}

                <span className="loom-wb-toolbar-sep" aria-hidden="true" />

                <div
                  ref={exportAnchorRef}
                  className={`loom-wb-export-anchor ${ATTACHED_ELEMENT_CLASS_NAME}`}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    className={`loom-wb-export-trigger ${exportOpen ? "is-active is-open" : ""}`}
                    data-wb-tip={pickLocaleText(props.locale, "导出", "Export")}
                    aria-label={pickLocaleText(props.locale, "导出白板", "Export whiteboard")}
                    aria-expanded={exportOpen}
                    onClick={(event) => {
                      event.stopPropagation();
                      setExportOpen((prev) => !prev);
                    }}
                  >
                    <Download size={15.5} strokeWidth={1.85} aria-hidden="true" />
                  </button>

                  {exportOpen ? (
                    <div
                      className="loom-wb-export-menu"
                      role="menu"
                      aria-label={pickLocaleText(props.locale, "导出白板菜单", "Export menu")}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className="loom-wb-export-item"
                        onClick={() => {
                          setExportOpen(false);
                          void exportPng();
                        }}
                      >
                        <ImageDown size={14} strokeWidth={1.85} aria-hidden="true" />
                        <span>{pickLocaleText(props.locale, "导出 PNG 图片", "Export PNG")}</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        className="loom-wb-export-item"
                        onClick={() => {
                          setExportOpen(false);
                          void exportSvg();
                        }}
                      >
                        <FileCode2 size={14} strokeWidth={1.85} aria-hidden="true" />
                        <span>{pickLocaleText(props.locale, "导出 SVG 矢量", "Export SVG")}</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              </>,
              drawStackEl,
            )
          : null}

        <WhiteboardMermaidDialog
          open={mermaidOpen}
          isDark={hostIsDark}
          locale={props.locale}
          boardRef={boardRef}
          themeColors={ETHEREAL_MIST_THEME_COLORS}
          onClose={() => setMermaidOpen(false)}
        />
      </div>
    </div>
  );
}
