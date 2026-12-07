import { t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { emitLoomCanvasEvent } from "@loom/canvas-workbench/events";
import type { DesignSystemAsset } from "@loom/contracts/design-system";
import { Checkbox, humanizeUiError, InlineFieldError, OptionSelect } from "@opendesignbot/ui-web";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark as BookmarkPlus,
  Camera,
  CircleCheck as CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  FileText,
  FolderPlus,
  Grid3X3,
  Hand,
  Home,
  Image as Images,
  LoaderCircle,
  Lock,
  Monitor,
  Moon,
  Palette,
  Pipette,
  Play,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Sparkles,
  Star,
  Sun,
  Tablet,
  X,
} from "lucide-react";
import type { FormEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  emitPersonalAssetsChanged,
  loomDesignSystemsApi,
  loomPersonalAssetsApi,
} from "../../../lib/loom/loom-api-client";
import { selectedSpaceId, withSpaceHeaders } from "../../../lib/query/rpc";

function browserFetch(url: string, init?: RequestInit): Promise<Response> {
  const headers = withSpaceHeaders(init?.headers);
  return fetch(url, { credentials: "include", ...init, headers });
}

import { desktopBridge } from "../../../lib/platform/desktop";
import {
  AssetEditorialCard,
  AssetPrimaryButton,
  AssetSecondaryButton,
  LoomAssetPreviewModal,
} from "./LoomAssetPreviewModal";
import { LoomBrowserInspirationShowcase } from "./LoomBrowserInspirationShowcase";

export type BrowserViewportMode = "desktop" | "tablet" | "mobile";
type InspectorTab = "specs" | "assets";
type SiteBrandId =
  | "godly"
  | "mobbin"
  | "awwwards"
  | "dribbble"
  | "behance"
  | "fontsinuse"
  | "pinterest"
  | "huaban";

interface QuickLaunchSite {
  readonly id: SiteBrandId;
  readonly name: string;
  readonly url: string;
}

const QUICK_LAUNCH_SITES: readonly QuickLaunchSite[] = [
  { id: "godly", name: "Godly", url: "https://godly.website" },
  { id: "mobbin", name: "Mobbin", url: "https://mobbin.com" },
  { id: "awwwards", name: "Awwwards", url: "https://www.awwwards.com" },
  { id: "dribbble", name: "Dribbble", url: "https://dribbble.com" },
  { id: "behance", name: "Behance", url: "https://www.behance.net" },
  { id: "fontsinuse", name: "Fonts In Use", url: "https://fontsinuse.com" },
  { id: "pinterest", name: "Pinterest", url: "https://www.pinterest.com" },
  { id: "huaban", name: "Huaban", url: "https://huaban.com" },
];

function SiteBrandIcon({ id }: { readonly id: SiteBrandId }) {
  switch (id) {
    case "godly":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="size-3.5 shrink-0 text-foreground"
          fill="currentColor"
        >
          <path d="M8 1.2L9.65 6.35L14.8 8L9.65 9.65L8 14.8L6.35 9.65L1.2 8L6.35 6.35L8 1.2Z" />
        </svg>
      );
    case "mobbin":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="size-3.5 shrink-0 text-foreground"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2.5 12V4L5.8 9L8 5.5L10.2 9L13.5 4V12" />
        </svg>
      );
    case "awwwards":
      return (
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-foreground text-[9px] font-bold tracking-tighter text-background"
        >
          W.
        </span>
      );
    case "dribbble":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="size-3.5 shrink-0 text-pink-500"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.45"
        >
          <circle cx="8" cy="8" r="6.2" />
          <path d="M2.2 6.8C5.4 6.8 9 7.8 11.4 12.8" />
          <path d="M5.2 2.4C8.1 5.2 9.9 8.7 10.6 13.5" />
          <path d="M2.6 11.4C5.4 8.9 9.2 7.6 14 8.2" />
        </svg>
      );
    case "behance":
      return (
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-blue-600 text-[9px] font-bold leading-none text-white"
        >
          Bē
        </span>
      );
    case "fontsinuse":
      return (
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-border bg-secondary font-serif text-caption font-bold leading-none text-foreground"
        >
          F
        </span>
      );
    case "pinterest":
      return (
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center rounded-full bg-red-600 text-caption font-bold leading-none text-white"
        >
          P
        </span>
      );
    case "huaban":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="size-3.5 shrink-0 text-rose-500"
          fill="currentColor"
        >
          <circle cx="8" cy="4" r="2.2" />
          <circle cx="11.8" cy="6.8" r="2.2" />
          <circle cx="10.4" cy="11.2" r="2.2" />
          <circle cx="5.6" cy="11.2" r="2.2" />
          <circle cx="4.2" cy="6.8" r="2.2" />
          <circle cx="8" cy="8" r="1.4" className="text-card" />
        </svg>
      );
  }
}

interface BrowserAiCursor {
  x: number;
  y: number;
  targetBox?: { x: number; y: number; width: number; height: number };
  gesture?: "move" | "click" | "type" | "scroll" | "scan";
  seq: number;
}

interface BrowserAiActivity {
  active: boolean;
  actionKind: string;
  label: string;
  updatedAt: number;
  cursor?: BrowserAiCursor;
}

interface BrowserSessionState {
  sessionId: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  viewportMode: BrowserViewportMode;
  viewportWidth: number;
  viewportHeight: number;
  loadError: string | null;
  active: boolean;
  controlMode?: "idle" | "ai" | "user";
  aiActivity?: BrowserAiActivity | null;
}

function detailCursorGestureTag(gesture?: BrowserAiCursor["gesture"]): string {
  switch (gesture) {
    case "click":
      return coreT`AI · Clicking`;
    case "type":
      return coreT`AI · Typing`;
    case "scroll":
      return coreT`AI · Scrolling`;
    case "scan":
      return coreT`AI · Scanning`;
    default:
      return coreT`AI acting`;
  }
}

interface ExtractedImage {
  src: string;
  alt: string;
  width: number;
  height: number;
}

interface ExtractedColor {
  hex: string;
  count: number;
  role: "background" | "surface" | "text" | "accent";
}

interface ExtractedFont {
  family: string;
  role: "display" | "body" | "mono";
  sizePx: number;
  weight: string;
}

interface DesignSpecsPayload {
  colors: ExtractedColor[];
  fonts: ExtractedFont[];
  layoutSummary: string;
  viewportWidth: number;
  viewportHeight: number;
}

interface PageExtractPayload {
  ok?: boolean;
  url?: string;
  title?: string;
  description?: string;
  text?: string;
  images?: ExtractedImage[];
  designSpecs?: DesignSpecsPayload;
  error?: string;
}

interface CollectDraft {
  kind: "image" | "selection";
  name: string;
  style: string;
  usage: string;
  spaceId: string;
  tagsText: string;
  description: string;
  rating: number;
  autoAnalyze: boolean;
  pageUrl: string;
  pageTitle: string;
  text?: string;
  imageUrl?: string;
  image?: { base64: string; mime: string; ext: string };
}

function formatCompactUrl(raw: string): string {
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.replace(/^www\./, "");
    const suffix = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${host}${suffix}${parsed.search}`;
  } catch {
    return raw;
  }
}

function roleLabel(role: ExtractedFont["role"]): string {
  if (role === "display") return coreT`Display`;
  if (role === "mono") return coreT`Mono`;
  return coreT`Body`;
}

export interface LoomBrowserDetailWorkspaceProps {
  agentId: string;
  projectId?: string;
  sessionId: string;
  nodeId?: string;
  initialUrl?: string;
  initialMode?: BrowserViewportMode;
  onMetaChange?: (meta: { title: string; url: string }) => void;
  onStageText?: (text: string) => void;
  onBackToCanvas?: () => void;
  onNotice?: (message: string) => void;
}

export function LoomBrowserDetailWorkspace({
  agentId,
  sessionId,
  nodeId,
  initialUrl,
  initialMode = "desktop",
  onMetaChange,
  onStageText,
  onBackToCanvas,
  onNotice,
}: LoomBrowserDetailWorkspaceProps) {
  const { t } = useLingui();
  const nativeBrowser = desktopBridge()?.browser;
  const isNative = Boolean(nativeBrowser);

  const [state, setState] = useState<BrowserSessionState>(() => ({
    sessionId,
    url: initialUrl || "",
    title: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    viewportMode: initialMode,
    viewportWidth: initialMode === "mobile" ? 390 : initialMode === "tablet" ? 768 : 1440,
    viewportHeight: initialMode === "mobile" ? 844 : initialMode === "tablet" ? 1024 : 900,
    loadError: null,
    active: false,
  }));
  const [addressDraft, setAddressDraft] = useState(() => formatCompactUrl(initialUrl || ""));
  const [startQuery, setStartQuery] = useState("");
  const [editingAddress, setEditingAddress] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [sniffing, setSniffing] = useState(false);
  const [sniffedForUrl, setSniffedForUrl] = useState("");
  const [extractedText, setExtractedText] = useState("");
  const [extractedImages, setExtractedImages] = useState<readonly ExtractedImage[]>([]);
  const [designSpecs, setDesignSpecs] = useState<DesignSpecsPayload | null>(null);
  const [extractedAsset, setExtractedAsset] = useState<DesignSystemAsset | null>(null);
  const [extractedAssetForUrl, setExtractedAssetForUrl] = useState("");
  const [extractingAsset, setExtractingAsset] = useState(false);
  const [extractAssetError, setExtractAssetError] = useState<string | null>(null);
  const [drawerTheme, setDrawerTheme] = useState<"light" | "dark">("light");
  const [showRawMd, setShowRawMd] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("specs");
  const [gridMode, setGridMode] = useState<"off" | "columns" | "baseline8">("off");
  const [copiedColorHex, setCopiedColorHex] = useState<string | null>(null);
  const [savingImageUrl, setSavingImageUrl] = useState<string | null>(null);
  const [savingSpecsLibrary, setSavingSpecsLibrary] = useState(false);
  const [batchSavingImages, setBatchSavingImages] = useState(false);
  const [batchSavingLibrary, setBatchSavingLibrary] = useState(false);
  const [takingOver, setTakingOver] = useState(false);
  const [librarySpaces, setLibrarySpaces] = useState<ReadonlyArray<{ id: string; name: string }>>(
    [],
  );
  const [collectDraft, setCollectDraft] = useState<CollectDraft | null>(null);
  const [savingCollect, setSavingCollect] = useState(false);
  const [collectSaveError, setCollectSaveError] = useState<string | null>(null);
  const [collectNaturalDim, setCollectNaturalDim] = useState<{ w: number; h: number } | null>(null);

  const addressInputRef = useRef<HTMLInputElement>(null);
  const workspaceRootRef = useRef<HTMLDivElement>(null);
  const viewportHostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  // Zero-rerender screencast & coalesced input pipeline refs
  const frameMetaRef = useRef<{ width: number; height: number }>({
    width: initialMode === "mobile" ? 390 : initialMode === "tablet" ? 768 : 1440,
    height: initialMode === "mobile" ? 844 : initialMode === "tablet" ? 1024 : 900,
  });
  const pendingFrameSrcRef = useRef<string | null>(null);
  const frameRafRef = useRef<number | null>(null);
  const hasFrameRef = useRef(false);
  const lastMoveAtRef = useRef(0);
  const moveInFlightRef = useRef(false);
  const wheelPendingRef = useRef<{ x: number; y: number; deltaX: number; deltaY: number } | null>(
    null,
  );
  const wheelTimerRef = useRef<number | null>(null);
  const wheelInFlightRef = useRef(false);

  const editingAddressRef = useRef(false);
  editingAddressRef.current = editingAddress;
  const autoLoadedUrlRef = useRef("");
  const sniffInFlightUrlRef = useRef("");
  const onMetaChangeRef = useRef(onMetaChange);
  onMetaChangeRef.current = onMetaChange;
  const onNoticeRef = useRef(onNotice);
  onNoticeRef.current = onNotice;
  const onBackToCanvasRef = useRef(onBackToCanvas);
  onBackToCanvasRef.current = onBackToCanvas;
  const stateRef = useRef(state);
  stateRef.current = state;

  const notify = useCallback((message: string) => {
    onNoticeRef.current?.(message);
  }, []);

  const returnToCanvas = useCallback(() => {
    if (nativeBrowser) {
      void nativeBrowser.sync({ sessionId, visible: false });
    }
    onBackToCanvasRef.current?.();
  }, [nativeBrowser, sessionId]);

  const ensureLibrarySpaces = useCallback(async () => {
    try {
      const data = await loomPersonalAssetsApi.list();
      if (data.spaces.length > 0) {
        setLibrarySpaces(data.spaces.map((s) => ({ id: s.id, name: s.name })));
      }
    } catch {
      // Keep default space fallback
    }
  }, []);

  const openSaveToLibraryModal = useCallback(
    (draftInput: {
      kind: "image" | "selection";
      name: string;
      pageUrl: string;
      pageTitle: string;
      text?: string;
      imageUrl?: string;
      image?: { base64: string; mime: string; ext: string };
    }) => {
      setCollectSaveError(null);
      setCollectNaturalDim(null);
      setCollectDraft({
        kind: draftInput.kind,
        name: draftInput.name.slice(0, 60),
        style: "",
        usage: "",
        spaceId: "",
        tagsText: "",
        description: draftInput.pageTitle ? t`Source: ${draftInput.pageTitle}` : "",
        rating: 0,
        autoAnalyze: true,
        pageUrl: draftInput.pageUrl,
        pageTitle: draftInput.pageTitle,
        ...(draftInput.text ? { text: draftInput.text } : {}),
        ...(draftInput.imageUrl ? { imageUrl: draftInput.imageUrl } : {}),
        ...(draftInput.image ? { image: draftInput.image } : {}),
      });
      void ensureLibrarySpaces();
      if (
        draftInput.kind === "image" &&
        !draftInput.image &&
        draftInput.imageUrl &&
        nativeBrowser
      ) {
        const targetUrl = draftInput.imageUrl;
        void nativeBrowser
          .fetchImage(sessionId, targetUrl)
          .then((fetched) => {
            if (!fetched?.base64) return;
            setCollectDraft((prev) =>
              prev && prev.kind === "image" && prev.imageUrl === targetUrl && !prev.image
                ? { ...prev, image: fetched }
                : prev,
            );
          })
          .catch(() => undefined);
      }
    },
    [ensureLibrarySpaces, nativeBrowser, sessionId],
  );

  const lastCapturedSyncUrlRef = useRef("");
  const syncMeta = useCallback(
    (next: BrowserSessionState, options?: { captureFrame?: boolean }) => {
      if (!next.url && !next.title) return;
      onMetaChangeRef.current?.({
        title: next.title || formatCompactUrl(next.url) || coreT`Browser`,
        url: next.url || "",
      });
      if (!next.url) return;
      const w = window as unknown as {
        __loomBrowserSyncCache?: Record<
          string,
          {
            sessionId: string;
            nodeId?: string;
            url: string;
            title?: string;
            canGoBack?: boolean;
            canGoForward?: boolean;
            frameDataUrl?: string;
            source: "card" | "detail";
            updatedAt: number;
          }
        >;
      };
      if (!w.__loomBrowserSyncCache) w.__loomBrowserSyncCache = {};
      const prevCached = w.__loomBrowserSyncCache[sessionId];
      const baseDetail = {
        sessionId,
        ...(nodeId ? { nodeId } : {}),
        url: next.url,
        title: next.title || formatCompactUrl(next.url) || coreT`Browser`,
        canGoBack: next.canGoBack,
        canGoForward: next.canGoForward,
        ...(prevCached?.url === next.url && prevCached.frameDataUrl
          ? { frameDataUrl: prevCached.frameDataUrl }
          : {}),
        source: "detail" as const,
        updatedAt: Date.now(),
      };
      w.__loomBrowserSyncCache[sessionId] = baseDetail;
      emitLoomCanvasEvent("loom:browser-sync", baseDetail as unknown as Record<string, unknown>);

      if (options?.captureFrame && nativeBrowser) {
        const targetUrl = next.url;
        const captureKey = `${targetUrl}::${Date.now() >> 11}`;
        if (lastCapturedSyncUrlRef.current === captureKey) return;
        lastCapturedSyncUrlRef.current = captureKey;
        void nativeBrowser
          .capture(sessionId, false)
          .then((shot) => {
            if (!shot?.base64 || shot.base64.length < 200) return;
            const withFrame = {
              ...baseDetail,
              url: shot.url || targetUrl,
              title: shot.title || baseDetail.title,
              frameDataUrl: `data:image/png;base64,${shot.base64}`,
              updatedAt: Date.now(),
            };
            w.__loomBrowserSyncCache![sessionId] = withFrame;
            emitLoomCanvasEvent(
              "loom:browser-sync",
              withFrame as unknown as Record<string, unknown>,
            );
          })
          .catch(() => undefined);
      }
    },
    [nativeBrowser, nodeId, sessionId],
  );

  const measureDesktopHostSize = useCallback(() => {
    const host = viewportHostRef.current;
    if (host && host.clientWidth >= 320 && host.clientHeight >= 320) {
      return {
        width: Math.max(360, Math.min(1920, Math.round(host.clientWidth))),
        height: Math.max(420, Math.min(1280, Math.round(host.clientHeight))),
      };
    }
    const root = workspaceRootRef.current;
    if (!root) return null;
    const width = Math.round(root.clientWidth);
    const height = Math.round(root.clientHeight - 56);
    if (width < 320 || height < 320) return null;
    return {
      width: Math.max(360, Math.min(1920, width)),
      height: Math.max(420, Math.min(1280, height)),
    };
  }, []);

  // Keyboard shortcut Cmd+L / Ctrl+L focuses address bar.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "l") {
        event.preventDefault();
        addressInputRef.current?.focus();
        addressInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const fetchDesignSniff = useCallback(
    async (targetUrl: string, force = false) => {
      if (!targetUrl) return;
      if (!force && (sniffedForUrl === targetUrl || sniffInFlightUrlRef.current === targetUrl)) {
        return;
      }
      sniffInFlightUrlRef.current = targetUrl;
      setSniffing(true);
      try {
        if (nativeBrowser) {
          const payload = await nativeBrowser.extract(sessionId);
          if (!payload) {
            throw new Error(coreT`Design inspection failed`);
          }
          setExtractedImages(payload.images ?? []);
          setExtractedText(payload.text ?? "");
          setDesignSpecs(payload.designSpecs ?? null);
          setSniffedForUrl(targetUrl);
          return;
        }
        const res = await browserFetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/extract`,
          { credentials: "include" },
        );
        const payload = (await res.json()) as PageExtractPayload;
        if (!res.ok || !payload.ok) {
          throw new Error(payload.error || coreT`Design inspection failed`);
        }
        setExtractedImages(payload.images ?? []);
        setExtractedText(payload.text ?? "");
        setDesignSpecs(payload.designSpecs ?? null);
        setSniffedForUrl(targetUrl);
      } catch (err) {
        if (force) {
          notify(err instanceof Error ? err.message : coreT`Design inspection failed`);
        }
      } finally {
        if (sniffInFlightUrlRef.current === targetUrl) {
          sniffInFlightUrlRef.current = "";
        }
        setSniffing(false);
      }
    },
    [nativeBrowser, notify, sessionId, sniffedForUrl],
  );

  const navigate = useCallback(
    async (
      action: "load" | "back" | "forward" | "reload" | "home" | "set-mode" | "resize",
      options?: { url?: string; mode?: BrowserViewportMode; width?: number; height?: number },
    ) => {
      if (action === "load") {
        setSniffedForUrl("");
        setExtractedImages([]);
        setExtractedText("");
        setDesignSpecs(null);
        setExtractedAsset(null);
        setExtractedAssetForUrl("");
        setExtractAssetError(null);
        setCopiedColorHex(null);
        setHasFrame(false);
        hasFrameRef.current = false;
        setState((prev) => ({
          ...prev,
          loading: true,
          loadError: null,
          url: options?.url || prev.url,
        }));
      } else if (action === "reload") {
        setSniffedForUrl("");
      }

      if (nativeBrowser) {
        if (action === "resize") return;
        if (action === "set-mode") {
          const nextMode: BrowserViewportMode = options?.mode ?? "desktop";
          const nextW = nextMode === "mobile" ? 390 : nextMode === "tablet" ? 768 : 1440;
          const nextH = nextMode === "mobile" ? 844 : nextMode === "tablet" ? 1024 : 900;
          setState((prev) => ({
            ...prev,
            viewportMode: nextMode,
            viewportWidth: nextW,
            viewportHeight: nextH,
          }));
          const labels: Record<BrowserViewportMode, string> = {
            desktop: coreT`Desktop full width`,
            tablet: coreT`Tablet 768px`,
            mobile: coreT`Mobile 390px`,
          };
          notify(coreT`Switched viewport: ${labels[nextMode]}`);
          return;
        }
        try {
          const next = await nativeBrowser.navigate({
            sessionId,
            action,
            ...(options?.url ? { url: options.url } : {}),
          });
          if (action === "home") {
            setSniffedForUrl("");
            setExtractedImages([]);
            setExtractedText("");
            setDesignSpecs(null);
            setExtractedAsset(null);
            setExtractedAssetForUrl("");
            setExtractAssetError(null);
            setInspectorOpen(false);
            setState((prev) => ({
              ...prev,
              url: "",
              title: "",
              loading: false,
              canGoBack: false,
              canGoForward: false,
              loadError: null,
              active: false,
            }));
            onMetaChangeRef.current?.({ title: coreT`Browser`, url: "" });
            return;
          }
          if (next) {
            const merged: BrowserSessionState = {
              ...stateRef.current,
              url: next.url || stateRef.current.url,
              title: next.title,
              loading: next.loading,
              canGoBack: next.canGoBack,
              canGoForward: next.canGoForward,
              loadError: next.loadError,
              active: Boolean(next.url),
            };
            setState(merged);
            if (!editingAddressRef.current) {
              setAddressDraft(formatCompactUrl(merged.url));
            }
            syncMeta(merged);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : coreT`Failed to load page`;
          setState((prev) => ({ ...prev, loading: false, loadError: msg }));
        }
        return;
      }

      let resolvedWidth = options?.width;
      let resolvedHeight = options?.height;
      const effectiveMode = options?.mode ?? stateRef.current.viewportMode;
      if (
        (action === "load" || (action === "set-mode" && effectiveMode === "desktop")) &&
        effectiveMode === "desktop" &&
        (resolvedWidth === undefined || resolvedHeight === undefined)
      ) {
        const measured = measureDesktopHostSize();
        if (measured) {
          resolvedWidth = measured.width;
          resolvedHeight = measured.height;
        }
      }

      try {
        const res = await browserFetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/navigate`,
          {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              action,
              ...(options?.url ? { url: options.url } : {}),
              ...(options?.mode ? { mode: options.mode } : {}),
              ...(resolvedWidth !== undefined ? { width: resolvedWidth } : {}),
              ...(resolvedHeight !== undefined ? { height: resolvedHeight } : {}),
            }),
          },
        );
        const payload = (await res.json()) as BrowserSessionState & { error?: string };
        if (!res.ok) {
          throw new Error(payload.error || coreT`Browser navigation failed`);
        }
        setState(payload);
        frameMetaRef.current = {
          width: payload.viewportWidth || frameMetaRef.current.width,
          height: payload.viewportHeight || frameMetaRef.current.height,
        };
        if (!editingAddressRef.current) {
          setAddressDraft(formatCompactUrl(payload.url));
        }
        if (action === "home") {
          if (imgRef.current) {
            imgRef.current.removeAttribute("src");
          }
          pendingFrameSrcRef.current = null;
          hasFrameRef.current = false;
          setHasFrame(false);
          setSniffedForUrl("");
          setExtractedImages([]);
          setExtractedText("");
          setDesignSpecs(null);
          setInspectorOpen(false);
          onMetaChangeRef.current?.({ title: coreT`Browser`, url: "" });
        } else {
          syncMeta(payload);
        }
        if (action === "set-mode" && options?.mode) {
          const labels: Record<BrowserViewportMode, string> = {
            desktop: coreT`Desktop full width`,
            tablet: coreT`Tablet 768px`,
            mobile: coreT`Mobile 390px`,
          };
          notify(coreT`Switched viewport: ${labels[options.mode]}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : coreT`Failed to load page`;
        setState((prev) => ({ ...prev, loading: false, loadError: msg }));
      }
    },
    [measureDesktopHostSize, nativeBrowser, notify, sessionId, syncMeta],
  );

  // Hydrate existing session state or auto-open initialUrl on mount.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (nativeBrowser) {
        try {
          const syncCache = (
            window as unknown as {
              __loomBrowserSyncCache?: Record<string, { url?: string; source?: string }>;
            }
          ).__loomBrowserSyncCache?.[sessionId];
          const remote = await nativeBrowser.sync({ sessionId, visible: false });
          if (cancelled) return;
          const cardRequestedUrl =
            syncCache?.source === "card" && syncCache.url
              ? syncCache.url
              : initialUrl && !remote?.url
                ? initialUrl
                : "";
          if (cardRequestedUrl && cardRequestedUrl !== remote?.url) {
            autoLoadedUrlRef.current = cardRequestedUrl;
            await navigate("load", { url: cardRequestedUrl });
            return;
          }
          if (remote?.url) {
            const merged: BrowserSessionState = {
              ...stateRef.current,
              url: remote.url,
              title: remote.title,
              loading: remote.loading,
              canGoBack: remote.canGoBack,
              canGoForward: remote.canGoForward,
              loadError: remote.loadError,
              active: true,
            };
            setState(merged);
            if (!editingAddressRef.current) setAddressDraft(formatCompactUrl(remote.url));
            autoLoadedUrlRef.current = remote.url;
            syncMeta(merged, { captureFrame: !remote.loading });
            return;
          }
          if (initialUrl && autoLoadedUrlRef.current !== initialUrl) {
            autoLoadedUrlRef.current = initialUrl;
            await navigate("load", { url: initialUrl });
          }
        } catch {
          // Ignore transient IPC hydration errors.
        }
        return;
      }

      try {
        const res = await browserFetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/state?mode=${initialMode}`,
          { credentials: "include" },
        );
        if (!res.ok || cancelled) return;
        const remote = (await res.json()) as BrowserSessionState;
        if (cancelled) return;
        if (remote.controlMode === "ai" || (remote.active && remote.url)) {
          setState(remote);
          frameMetaRef.current = {
            width: remote.viewportWidth || frameMetaRef.current.width,
            height: remote.viewportHeight || frameMetaRef.current.height,
          };
          if (!editingAddressRef.current) setAddressDraft(formatCompactUrl(remote.url));
          if (remote.url) autoLoadedUrlRef.current = remote.url;
          syncMeta(remote);
          return;
        }
        if (initialUrl && autoLoadedUrlRef.current !== initialUrl) {
          autoLoadedUrlRef.current = initialUrl;
          await navigate("load", { url: initialUrl });
        }
      } catch {
        // Ignore transient hydration failures.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialMode, initialUrl, nativeBrowser, navigate, sessionId, syncMeta]);

  // Native Electron WebContentsView live state updates + bounds/visibility synchronization.
  useEffect(() => {
    if (!nativeBrowser) return;
    const unsub = nativeBrowser.onState((next) => {
      if (next.sessionId !== sessionId) return;
      const merged: BrowserSessionState = {
        ...stateRef.current,
        url: next.url,
        title: next.title,
        loading: next.loading,
        canGoBack: next.canGoBack,
        canGoForward: next.canGoForward,
        loadError: next.loadError,
        active: Boolean(next.url),
      };
      setState(merged);
      if (!editingAddressRef.current) {
        setAddressDraft(formatCompactUrl(next.url));
      }
      syncMeta(merged, { captureFrame: !next.loading && Boolean(next.url) });
    });
    const unsubCollect = nativeBrowser.onCollect((evt) => {
      if (evt.sessionId !== sessionId) return;
      if (evt.target === "canvas") {
        if (evt.kind === "selection" && evt.text) {
          const cardTitle = evt.title || evt.pageTitle || coreT`Web Selection`;
          const md = `# ${cardTitle}\n\n${coreT`Source: ${evt.pageUrl}`}\n\n${evt.text}`;
          emitLoomCanvasEvent("loom:browser-spawn-text", {
            ...(nodeId ? { sourceNodeId: nodeId } : {}),
            title: cardTitle.slice(0, 28),
            text: md.slice(0, 6000),
          });
          notify(coreT`Added selected text to canvas`);
          returnToCanvas();
          return;
        }
        if (evt.kind === "image" && evt.imageUrl) {
          void (async () => {
            try {
              let pathResult = "";
              if (evt.image?.base64) {
                const upRes = await browserFetch("/api/loom/browser/upload-capture", {
                  method: "POST",
                  credentials: "include",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    agentId,
                    base64: evt.image.base64,
                    title: evt.title || evt.pageTitle || coreT`Web Reference Image`,
                  }),
                });
                const upJson = (await upRes.json()) as {
                  ok?: boolean;
                  file?: { path: string };
                  error?: string;
                };
                if (!upRes.ok || !upJson.ok || !upJson.file?.path) {
                  throw new Error(upJson.error || coreT`Failed to save image`);
                }
                pathResult = upJson.file.path;
              } else {
                const res = await browserFetch(
                  `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/save-image`,
                  {
                    method: "POST",
                    credentials: "include",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                      agentId,
                      imageUrl: evt.imageUrl,
                      title: evt.title || evt.pageTitle || coreT`Web Reference Image`,
                      target: "canvas",
                    }),
                  },
                );
                const payload = (await res.json()) as {
                  ok?: boolean;
                  file?: { path: string };
                  error?: string;
                };
                if (!res.ok || !payload.ok || !payload.file?.path) {
                  throw new Error(payload.error || coreT`Failed to fetch image`);
                }
                pathResult = payload.file.path;
              }
              emitLoomCanvasEvent("loom:browser-spawn-image", {
                ...(nodeId ? { sourceNodeId: nodeId } : {}),
                path: pathResult,
                title: evt.title || evt.pageTitle || coreT`Web Reference Image`,
              });
              notify(coreT`Added image to canvas`);
              returnToCanvas();
            } catch (err) {
              notify(err instanceof Error ? err.message : coreT`Failed to add image to canvas`);
            }
          })();
        }
        return;
      }

      // Open Loom's official "Save to Personal Library" modal (same dialog used by Inspiration)
      const defaultName =
        evt.title?.trim() ||
        (evt.kind === "selection" && evt.text
          ? evt.text.replace(/\s+/g, " ").trim().slice(0, 28)
          : evt.pageTitle || coreT`Web Capture`);
      openSaveToLibraryModal({
        kind: evt.kind,
        name: defaultName,
        pageUrl: evt.pageUrl,
        pageTitle: evt.pageTitle,
        ...(evt.text ? { text: evt.text } : {}),
        ...(evt.imageUrl ? { imageUrl: evt.imageUrl } : {}),
        ...(evt.image ? { image: evt.image } : {}),
      });
    });
    return () => {
      unsub();
      unsubCollect();
    };
  }, [
    agentId,
    nativeBrowser,
    nodeId,
    notify,
    openSaveToLibraryModal,
    returnToCanvas,
    sessionId,
    syncMeta,
  ]);

  // Hide the native WebContentsView only when this workspace unmounts or switches session.
  useEffect(() => {
    if (!nativeBrowser) return;
    lastNativeSyncRef.current = null;
    return () => {
      lastNativeSyncRef.current = null;
      void nativeBrowser.sync({ sessionId, visible: false });
    };
  }, [nativeBrowser, sessionId]);

  const hasActiveUrl = Boolean(state.url);
  const hasCollectModal = Boolean(collectDraft);
  const lastNativeSyncRef = useRef<{
    visible: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  useEffect(() => {
    if (!nativeBrowser) return;
    const sendHide = () => {
      if (lastNativeSyncRef.current && !lastNativeSyncRef.current.visible) return;
      lastNativeSyncRef.current = { visible: false, x: 0, y: 0, width: 0, height: 0 };
      void nativeBrowser.sync({ sessionId, visible: false });
    };
    const el = stageRef.current;
    if (!hasActiveUrl || state.loadError || !el || hasCollectModal) {
      sendHide();
      return;
    }

    let rafId: number | null = null;
    const syncBoundsNow = () => {
      rafId = null;
      const target = stageRef.current;
      if (!target) {
        sendHide();
        return;
      }
      const rect = target.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) {
        sendHide();
        return;
      }
      const hasBlockingOverlay = Boolean(
        document.querySelector('[role="dialog"], [data-testid="canvas-new-browser-tab"]'),
      );
      const centerEl = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      const isVisibleCenter =
        !hasBlockingOverlay &&
        Boolean(centerEl && (centerEl === target || target.contains(centerEl)));

      if (!isVisibleCenter) {
        sendHide();
        return;
      }

      const nextBounds = {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
      const prev = lastNativeSyncRef.current;
      if (
        prev &&
        prev.visible &&
        prev.x === nextBounds.x &&
        prev.y === nextBounds.y &&
        prev.width === nextBounds.width &&
        prev.height === nextBounds.height
      ) {
        return;
      }
      lastNativeSyncRef.current = { visible: true, ...nextBounds };
      void nativeBrowser.sync({
        sessionId,
        visible: true,
        bounds: nextBounds,
      });
    };

    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(syncBoundsNow);
    };

    scheduleSync();
    const resizeObs = new ResizeObserver(scheduleSync);
    resizeObs.observe(el);
    const mutObs = new MutationObserver(scheduleSync);
    mutObs.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style", "hidden", "data-state"],
    });
    window.addEventListener("resize", scheduleSync);
    window.addEventListener("scroll", scheduleSync, true);

    return () => {
      if (stateRef.current.url) {
        // Push the latest visible screenshot frame to the Canvas Card right before hiding the Detail Tab!
        syncMeta(stateRef.current, { captureFrame: true });
      }
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      mutObs.disconnect();
      window.removeEventListener("resize", scheduleSync);
      window.removeEventListener("scroll", scheduleSync, true);
    };
  }, [
    hasActiveUrl,
    hasCollectModal,
    inspectorOpen,
    nativeBrowser,
    sessionId,
    state.loadError,
    state.viewportMode,
  ]);

  // Subscribe to SSE live frame and state stream only while browsing a URL in non-native (web) mode.
  useEffect(() => {
    if (nativeBrowser || !hasActiveUrl) return;
    let closed = false;
    const source = new EventSource(
      `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/stream?mode=${initialMode}${selectedSpaceId() ? `&spaceId=${encodeURIComponent(selectedSpaceId()!)}` : ""}`,
      { withCredentials: true },
    );
    source.onopen = () => {
      void browserFetch(
        `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/state?mode=${initialMode}`,
        { credentials: "include" },
      )
        .then((res) => (res.ok ? (res.json() as Promise<BrowserSessionState>) : null))
        .then((remote) => {
          if (closed || !remote || (!remote.active && !remote.url && remote.controlMode !== "ai")) {
            return;
          }
          setState(remote);
          frameMetaRef.current = {
            width: remote.viewportWidth || frameMetaRef.current.width,
            height: remote.viewportHeight || frameMetaRef.current.height,
          };
          if (!editingAddressRef.current) {
            setAddressDraft(formatCompactUrl(remote.url));
          }
          syncMeta(remote);
        })
        .catch(() => undefined);
    };

    const flushFrame = () => {
      frameRafRef.current = null;
      const src = pendingFrameSrcRef.current;
      if (!src) return;
      pendingFrameSrcRef.current = null;
      if (imgRef.current) {
        imgRef.current.src = src;
      }
      if (!hasFrameRef.current) {
        hasFrameRef.current = true;
        setHasFrame(true);
      }
    };

    source.addEventListener("frame", (event) => {
      try {
        const msg = JSON.parse((event as MessageEvent).data) as {
          data?: string;
          metadata?: { deviceWidth?: number; deviceHeight?: number };
        };
        if (msg.metadata?.deviceWidth || msg.metadata?.deviceHeight) {
          frameMetaRef.current = {
            width: msg.metadata?.deviceWidth ?? frameMetaRef.current.width,
            height: msg.metadata?.deviceHeight ?? frameMetaRef.current.height,
          };
        }
        if (msg.data) {
          pendingFrameSrcRef.current = `data:image/jpeg;base64,${msg.data}`;
          if (frameRafRef.current === null) {
            frameRafRef.current = window.requestAnimationFrame(flushFrame);
          }
        }
      } catch {
        // Ignore malformed SSE frame.
      }
    });

    source.addEventListener("state", (event) => {
      try {
        const msg = JSON.parse((event as MessageEvent).data) as { state?: BrowserSessionState };
        if (msg.state) {
          setState(msg.state);
          frameMetaRef.current = {
            width: msg.state.viewportWidth || frameMetaRef.current.width,
            height: msg.state.viewportHeight || frameMetaRef.current.height,
          };
          if (!editingAddressRef.current) {
            setAddressDraft(formatCompactUrl(msg.state.url));
          }
          syncMeta(msg.state);
        }
      } catch {
        // Ignore malformed SSE state.
      }
    });

    return () => {
      closed = true;
      source.close();
      if (frameRafRef.current !== null) {
        window.cancelAnimationFrame(frameRafRef.current);
        frameRafRef.current = null;
      }
    };
  }, [hasActiveUrl, initialMode, nativeBrowser, sessionId, syncMeta]);

  // Keep Chromium's desktop viewport matched to the actual container dimensions in non-native (web) mode.
  useEffect(() => {
    const host = viewportHostRef.current;
    if (nativeBrowser || !hasActiveUrl || state.viewportMode !== "desktop" || !host) return;

    let timer: number | null = null;
    const scheduleResize = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        const measured = measureDesktopHostSize();
        if (!measured) return;
        const curr = stateRef.current;
        if (curr.viewportMode !== "desktop" || !curr.active) return;
        if (
          Math.abs(measured.width - curr.viewportWidth) <= 8 &&
          Math.abs(measured.height - curr.viewportHeight) <= 8
        ) {
          return;
        }
        void navigate("resize", measured);
      }, 320);
    };

    scheduleResize();
    const observer = new ResizeObserver(scheduleResize);
    observer.observe(host);

    return () => {
      observer.disconnect();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [hasActiveUrl, measureDesktopHostSize, navigate, state.viewportMode]);

  // Auto-sniff design specs & images ONLY when the inspector drawer is explicitly open.
  useEffect(() => {
    if (!inspectorOpen || !state.active || !state.url || state.loading || state.loadError) return;
    if (sniffedForUrl === state.url) return;
    const timer = window.setTimeout(() => {
      void fetchDesignSniff(state.url);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    fetchDesignSniff,
    inspectorOpen,
    sniffedForUrl,
    state.active,
    state.loadError,
    state.loading,
    state.url,
  ]);

  const mapCoords = useCallback((clientX: number, clientY: number) => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const vw = frameMetaRef.current.width || stateRef.current.viewportWidth || 1440;
    const vh = frameMetaRef.current.height || stateRef.current.viewportHeight || 900;
    return {
      x: Math.max(0, Math.min(vw, Math.round(((clientX - rect.left) / rect.width) * vw))),
      y: Math.max(0, Math.min(vh, Math.round(((clientY - rect.top) / rect.height) * vh))),
    };
  }, []);

  const postInput = useCallback(
    async (payload: Record<string, unknown>) => {
      await browserFetch(`/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/input`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => undefined);
    },
    [sessionId],
  );

  const flushWheel = useCallback(() => {
    if (wheelTimerRef.current !== null) {
      window.clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = null;
    }
    if (wheelInFlightRef.current || !wheelPendingRef.current) return;
    const batch = wheelPendingRef.current;
    wheelPendingRef.current = null;
    wheelInFlightRef.current = true;
    void postInput({
      type: "input_mouse",
      eventType: "mouseWheel",
      x: batch.x,
      y: batch.y,
      deltaX: Math.round(batch.deltaX),
      deltaY: Math.round(batch.deltaY),
    }).finally(() => {
      wheelInFlightRef.current = false;
      if (wheelPendingRef.current) {
        flushWheel();
      }
    });
  }, [postInput]);

  useEffect(() => {
    return () => {
      if (wheelTimerRef.current !== null) {
        window.clearTimeout(wheelTimerRef.current);
      }
    };
  }, []);

  const isAiControlling = !isNative && state.controlMode === "ai";
  const isUserTakenOver = !isNative && state.controlMode === "user";
  const aiCursor = isAiControlling ? state.aiActivity?.cursor : undefined;
  const cursorVw = frameMetaRef.current.width || state.viewportWidth || 1440;
  const cursorVh = frameMetaRef.current.height || state.viewportHeight || 900;

  useEffect(() => {
    if (!isAiControlling) return;
    setEditingAddress(false);
    setAddressDraft(formatCompactUrl(state.url));
    const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (activeEl && (activeEl.closest("header") || activeEl === stageRef.current)) {
      activeEl.blur();
    }
  }, [isAiControlling, state.url]);

  const handleControlMode = useCallback(
    async (mode: "user" | "idle") => {
      if (isNative || takingOver) return;
      setTakingOver(true);
      try {
        const res = await browserFetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/control`,
          {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ mode }),
          },
        );
        const payload = (await res.json()) as {
          ok?: boolean;
          state?: BrowserSessionState;
          error?: string;
        };
        if (!res.ok || !payload.ok || !payload.state) {
          throw new Error(payload.error || coreT`Failed to switch control`);
        }
        setState(payload.state);
        if (mode === "user") {
          stageRef.current?.focus();
          notify(coreT`You are in control — click or type directly`);
        } else {
          notify(coreT`Control handed back to AI`);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : coreT`Failed to switch control`);
      } finally {
        setTakingOver(false);
      }
    },
    [isNative, notify, sessionId, takingOver],
  );

  const handleSubmitUrl = (event: FormEvent) => {
    event.preventDefault();
    if (isAiControlling) return;
    const raw = addressDraft.trim();
    if (!raw) return;
    setEditingAddress(false);
    void navigate("load", { url: raw });
  };

  const handleStartSubmit = (event: FormEvent) => {
    event.preventDefault();
    const raw = startQuery.trim();
    if (!raw) return;
    setAddressDraft(raw);
    void navigate("load", { url: raw });
  };

  const extractAndSyncDesignSystem = useCallback(
    async (targetUrl: string, force = false) => {
      if (!targetUrl) return;
      if (!force && extractedAssetForUrl === targetUrl && extractedAsset) return;
      setExtractingAsset(true);
      setExtractAssetError(null);
      try {
        let asset: DesignSystemAsset;
        if (nativeBrowser) {
          const [payload, shot] = await Promise.all([
            nativeBrowser.extract(sessionId),
            nativeBrowser.capture(sessionId, false).catch(() => null),
          ]);
          if (!payload) {
            throw new Error(coreT`Unable to read page structure, please try again later`);
          }
          setExtractedImages(payload.images ?? []);
          setExtractedText(payload.text ?? "");
          setDesignSpecs(payload.designSpecs ?? null);
          setSniffedForUrl(targetUrl);

          const res = await loomDesignSystemsApi.extract({
            mode: "browser-snapshot",
            captureMode: "quick",
            ...(shot?.base64 ? { coverBase64: shot.base64 } : {}),
            snapshot: {
              url: payload.url || targetUrl,
              title: payload.title || state.title || formatCompactUrl(targetUrl),
              viewportWidth: payload.designSpecs?.viewportWidth || state.viewportWidth,
              colors: payload.designSpecs?.colors ?? [],
              fonts: payload.designSpecs?.fonts ?? [],
              layoutSummary: payload.designSpecs?.layoutSummary ?? "",
            },
          });
          asset = res.asset;
        } else {
          try {
            const res = await loomDesignSystemsApi.extract({
              mode: "browser-session",
              sessionId,
              captureMode: "quick",
            });
            asset = res.asset;
          } catch {
            const sniffRes = await browserFetch(
              `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/extract`,
              { credentials: "include" },
            );
            const sniffPayload = (await sniffRes.json()) as PageExtractPayload;
            if (!sniffRes.ok || !sniffPayload.ok) {
              throw new Error(sniffPayload.error || coreT`Failed to extract design system`);
            }
            setExtractedImages(sniffPayload.images ?? []);
            setExtractedText(sniffPayload.text ?? "");
            setDesignSpecs(sniffPayload.designSpecs ?? null);
            setSniffedForUrl(targetUrl);
            const res = await loomDesignSystemsApi.extract({
              mode: "browser-snapshot",
              captureMode: "quick",
              snapshot: {
                url: sniffPayload.url || targetUrl,
                title: sniffPayload.title || state.title || formatCompactUrl(targetUrl),
                viewportWidth: sniffPayload.designSpecs?.viewportWidth || state.viewportWidth,
                colors: sniffPayload.designSpecs?.colors ?? [],
                fonts: sniffPayload.designSpecs?.fonts ?? [],
                layoutSummary: sniffPayload.designSpecs?.layoutSummary ?? "",
              },
            });
            asset = res.asset;
          }
        }

        setExtractedAsset(asset);
        setExtractedAssetForUrl(targetUrl);

        const light = asset.parsed.colors.light;
        const dark = asset.parsed.colors.dark;
        const topAccents = Object.values(asset.parsed.colors.topLevel).filter((v) =>
          /^#[0-9A-Fa-f]{6}$/.test(v),
        );
        const isDark =
          /dark|obsidian-beam|metal-beams/i.test(String(asset.parsed.materials.archetype || "")) ||
          /dark|暗黑/i.test(`${asset.name} ${asset.tags.join(" ")}`);
        setDrawerTheme(isDark ? "dark" : "light");
        const active = isDark ? dark : light;
        const dots = Array.from(
          new Set(
            [
              active.primary,
              ...topAccents,
              active.secondary,
              active.surface,
              active.background,
            ].filter((v): v is string => Boolean(v && /^#[0-9A-Fa-f]{6}$/.test(v))),
          ),
        ).slice(0, 5);

        // Automatically spawn a brand-new interactive Design System Card on the Canvas
        emitLoomCanvasEvent("loom:browser-spawn-design-system", {
          ...(nodeId ? { sourceNodeId: nodeId } : {}),
          designSystemId: asset.id,
          title: asset.name,
          markdown: asset.markdown,
          snapshot: {
            id: asset.id,
            name: asset.name,
            description: asset.description,
            source: asset.source,
            ...(asset.coverImageUrl ? { coverImageUrl: asset.coverImageUrl } : {}),
            ...(asset.brandIconUrl ? { brandIconUrl: asset.brandIconUrl } : {}),
            displayFont: asset.parsed.typography["display-md"]?.fontFamily || "Inter",
            bodyFont: asset.parsed.typography["body-md"]?.fontFamily || "Inter",
            auditScore: asset.audit.totalScore,
            previewTheme: {
              isDark,
              background: active.background || (isDark ? "#0C0D10" : "#F5F5F7"),
              surface: active.surface || (isDark ? "#17181E" : "#FFFFFF"),
              ink: active["on-background"] || (isDark ? "#F5F5F7" : "#141518"),
              mutedInk: active["on-surface-variant"] || (isDark ? "#9EA3B0" : "#6C727B"),
              primary: active.primary || (isDark ? "#FFFFFF" : "#141518"),
              onPrimary: active["on-primary"] || (isDark ? "#0C0D10" : "#FFFFFF"),
              border:
                active["outline-variant"] ||
                (isDark ? "rgba(255,255,255,0.14)" : "rgba(12,18,24,0.10)"),
              dots,
            },
          },
        });
        notify(
          coreT`Extracted "${asset.name}" spec, saved to library and added to canvas`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : coreT`Failed to extract design system`;
        setExtractAssetError(msg);
        notify(msg);
      } finally {
        setExtractingAsset(false);
      }
    },
    [
      extractedAsset,
      extractedAssetForUrl,
      nativeBrowser,
      nodeId,
      notify,
      sessionId,
      state.title,
      state.viewportWidth,
    ],
  );

  const handleOpenInspectorTab = (tab: InspectorTab) => {
    if (!state.url) {
      notify(t`Open a webpage first to extract its design system`);
      return;
    }
    if (inspectorOpen && inspectorTab === tab) {
      setInspectorOpen(false);
      return;
    }
    setInspectorTab("specs");
    setInspectorOpen(true);
    void extractAndSyncDesignSystem(state.url, false);
  };

  const handleToggleGrid = () => {
    if (!state.url) {
      notify(t`Open a webpage to toggle reference grids`);
      return;
    }
    const next: "off" | "columns" | "baseline8" =
      gridMode === "off" ? "columns" : gridMode === "columns" ? "baseline8" : "off";
    setGridMode(next);
    if (nativeBrowser) {
      void nativeBrowser.setGrid(sessionId, next);
    }
    const colCount = state.viewportMode === "mobile" ? 4 : state.viewportMode === "tablet" ? 8 : 12;
    notify(
      next === "columns"
        ? t`Enabled ${colCount}-column grid (click again for 8px baseline grid)`
        : next === "baseline8"
          ? t`Switched to 8px / 32px spacing grid (click again to hide)`
          : t`Reference grid hidden`,
    );
  };

  const handleCaptureToCanvas = async (fullPage = false) => {
    if (!agentId || !state.url || capturing) return;
    setCapturing(true);
    try {
      let filePath = "";
      if (nativeBrowser) {
        const shot = await nativeBrowser.capture(sessionId, fullPage);
        if (!shot?.base64) {
          throw new Error(t`Screenshot failed`);
        }
        const uploadRes = await browserFetch("/api/loom/browser/upload-capture", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            agentId,
            base64: shot.base64,
            title: shot.title || state.title || t`Web Screenshot`,
          }),
        });
        const uploadPayload = (await uploadRes.json()) as {
          ok?: boolean;
          file?: { path: string };
          error?: string;
        };
        if (!uploadRes.ok || !uploadPayload.ok || !uploadPayload.file?.path) {
          throw new Error(uploadPayload.error || t`Failed to save screenshot`);
        }
        filePath = uploadPayload.file.path;
      } else {
        const res = await browserFetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/capture`,
          {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              agentId,
              target: "canvas",
              ...(fullPage ? { fullPage: true } : {}),
            }),
          },
        );
        const payload = (await res.json()) as {
          ok?: boolean;
          file?: { path: string };
          error?: string;
        };
        if (!res.ok || !payload.ok || !payload.file?.path) {
          throw new Error(payload.error || t`Screenshot failed`);
        }
        filePath = payload.file.path;
      }
      emitLoomCanvasEvent("loom:browser-spawn-image", {
        ...(nodeId ? { sourceNodeId: nodeId } : {}),
        path: filePath,
        title: state.title || t`Web Screenshot`,
      });
      notify(
        fullPage
          ? t`Full-page screenshot added to canvas`
          : t`Screenshot captured as canvas card`,
      );
      returnToCanvas();
    } catch (err) {
      notify(err instanceof Error ? err.message : t`Screenshot failed`);
    } finally {
      setCapturing(false);
    }
  };

  const handleCopyColor = async (hex: string) => {
    setCopiedColorHex(hex);
    try {
      await navigator.clipboard.writeText(hex);
    } catch {
      // Ignore clipboard permission errors in restricted contexts.
    }
    notify(t`Copied color ${hex}`);
  };

  const formatDesignSpecsMarkdown = useCallback(() => {
    const title = state.title || formatCompactUrl(state.url) || coreT`Web Design Specs`;
    const colorsLine =
      designSpecs && designSpecs.colors.length > 0
        ? designSpecs.colors
            .map((c) => coreT`- \`${c.hex}\` (${c.role} · ${c.count} occurrences)`)
            .join("\n")
        : coreT`- No explicit color tokens detected`;
    const fontsLine =
      designSpecs && designSpecs.fonts.length > 0
        ? designSpecs.fonts
            .map((f) => `- **${roleLabel(f.role)}**: \`${f.family}\` · ${f.sizePx}px / ${f.weight}`)
            .join("\n")
        : coreT`- No font information detected`;
    const summary =
      designSpecs?.layoutSummary ||
      coreT`Captured visual design tokens for layout, color, and typography reference.`;
    return coreT`# ${title} · Design Specs\n\nSource: ${state.url}\nViewport: ${state.viewportWidth}px\n\n## Colors\n${colorsLine}\n\n## Typography\n${fontsLine}\n\n## Layout Notes\n${summary}`;
  }, [designSpecs, state.title, state.url, state.viewportWidth]);

  const handleSavePaletteToCanvas = () => {
    if (!state.url || !designSpecs?.colors.length) {
      notify(t`No valid colors extracted yet`);
      return;
    }
    const pageTitle = state.title || formatCompactUrl(state.url);
    const md = t`# ${pageTitle} · Color Palette\n\nSource: ${state.url}\n\n${designSpecs.colors
      .map((c) => `- \`${c.hex}\` (${c.role})`)
      .join("\n")}`;
    const shortName = (state.title || t`Webpage`).slice(0, 18);
    emitLoomCanvasEvent("loom:browser-spawn-text", {
      ...(nodeId ? { sourceNodeId: nodeId } : {}),
      title: t`${shortName} · Palette`,
      text: md,
    });
    notify(t`Saved ${designSpecs.colors.length} color(s) as a palette card on canvas`);
    returnToCanvas();
  };

  const handleSpawnSpecsToCanvas = () => {
    if (!state.url) return;
    const shortName = (state.title || t`Webpage`).slice(0, 18);
    emitLoomCanvasEvent("loom:browser-spawn-text", {
      ...(nodeId ? { sourceNodeId: nodeId } : {}),
      title: t`${shortName} · Design Specs`,
      text: formatDesignSpecsMarkdown(),
    });
    notify(t`Extracted page design specs and added to canvas`);
    returnToCanvas();
  };

  const handleSendSpecsToAi = () => {
    if (!state.url) return;
    const md = extractedAsset?.markdown || formatDesignSpecsMarkdown();
    const assetName = extractedAsset?.name || state.title || formatCompactUrl(state.url);
    emitLoomCanvasEvent("loom:stage-composer-context", {
      id: `design-spec:${extractedAsset?.id || state.url}`,
      kind: "canvas",
      label: t`Design Spec · ${assetName}`,
      hiddenContext: t`Please strictly follow this extracted design system "${assetName}" when designing or generating the page:\n\n${md}`,
      openChat: true,
    });
    notify(t`Attached design spec to chat composer`);
  };

  const handleExtractTextToCanvas = () => {
    if (!state.url) return;
    if (!extractedText.trim()) {
      void fetchDesignSniff(state.url, true);
      notify(t`Scanning page copy, please try again shortly`);
      return;
    }
    const pageHeading = state.title || t`Web Summary`;
    const bodyText = `# ${pageHeading}\n\n${t`Source: ${state.url}`}\n\n${extractedText.trim()}`;
    const shortName = (state.title || t`Webpage`).slice(0, 22);
    emitLoomCanvasEvent("loom:browser-spawn-text", {
      ...(nodeId ? { sourceNodeId: nodeId } : {}),
      title: t`${shortName} · Copy`,
      text: bodyText.slice(0, 6000),
    });
    notify(t`Extracted page copy as a text card`);
    returnToCanvas();
  };

  const saveOneImageToCanvas = useCallback(
    async (img: ExtractedImage, silent = false) => {
      if (!agentId) return false;
      let savedPath = "";
      if (nativeBrowser) {
        const fetched = await nativeBrowser.fetchImage(sessionId, img.src);
        if (fetched?.base64) {
          const uploadRes = await browserFetch("/api/loom/browser/upload-capture", {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              agentId,
              base64: fetched.base64,
              title: img.alt || state.title || coreT`Web Reference Image`,
            }),
          });
          const uploadPayload = (await uploadRes.json()) as {
            ok?: boolean;
            file?: { path: string };
          };
          if (uploadRes.ok && uploadPayload.ok && uploadPayload.file?.path) {
            savedPath = uploadPayload.file.path;
          }
        }
      }

      if (!savedPath) {
        const res = await browserFetch(
          `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/save-image`,
          {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              agentId,
              imageUrl: img.src,
              title: img.alt || state.title || coreT`Web Reference Image`,
              target: "canvas",
            }),
          },
        );
        const payload = (await res.json()) as {
          ok?: boolean;
          file?: { path: string };
          error?: string;
        };
        if (!res.ok || !payload.ok || !payload.file?.path) {
          if (!silent) {
            throw new Error(payload.error || coreT`Failed to fetch image`);
          }
          return false;
        }
        savedPath = payload.file.path;
      }

      emitLoomCanvasEvent("loom:browser-spawn-image", {
        ...(nodeId ? { sourceNodeId: nodeId } : {}),
        path: savedPath,
        title: img.alt || state.title || coreT`Web Reference Image`,
      });
      return true;
    },
    [agentId, nativeBrowser, nodeId, sessionId, state.title],
  );

  const saveOneImageToLibrary = useCallback(
    async (img: ExtractedImage, silent = false) => {
      if (nativeBrowser) {
        const fetched = await nativeBrowser.fetchImage(sessionId, img.src);
        if (fetched?.base64) {
          const title = (img.alt || state.title || coreT`Web Reference Image`).slice(0, 64);
          await loomPersonalAssetsApi.create({
            name: title,
            kind: "image",
            base64: fetched.base64,
            mime: fetched.mime,
            filename: `${title}${fetched.ext}`,
            source: { url: state.url },
          });
          return true;
        }
      }
      if (!agentId) return false;
      const res = await browserFetch(
        `/api/loom/browser/sessions/${encodeURIComponent(sessionId)}/save-image`,
        {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            agentId,
            imageUrl: img.src,
            title: img.alt || state.title || coreT`Web Reference Image`,
            target: "personal-asset",
          }),
        },
      );
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        if (!silent) {
          throw new Error(payload.error || coreT`Failed to save to library`);
        }
        return false;
      }
      emitPersonalAssetsChanged();
      return true;
    },
    [agentId, nativeBrowser, sessionId, state.title, state.url],
  );

  const handleSaveExtractedImage = async (img: ExtractedImage) => {
    if (savingImageUrl || batchSavingImages) return;
    setSavingImageUrl(img.src);
    try {
      const saved = await saveOneImageToCanvas(img);
      if (saved) {
        notify(t`Added image to canvas`);
        returnToCanvas();
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : t`Failed to fetch image`);
    } finally {
      setSavingImageUrl(null);
    }
  };

  const handleSaveExtractedImageToLibrary = (img: ExtractedImage) => {
    if (savingImageUrl || batchSavingLibrary) return;
    openSaveToLibraryModal({
      kind: "image",
      name: img.alt || state.title || t`Web Reference Image`,
      imageUrl: img.src,
      pageUrl: state.url,
      pageTitle: state.title || formatCompactUrl(state.url) || t`Web Reference Image`,
    });
  };

  const handleBatchSaveImages = async () => {
    if (batchSavingImages || extractedImages.length === 0) return;
    const targets = extractedImages.slice(0, 6);
    setBatchSavingImages(true);
    let successCount = 0;
    try {
      for (const img of targets) {
        const ok = await saveOneImageToCanvas(img, true);
        if (ok) successCount += 1;
      }
      if (successCount > 0) {
        notify(t`Added ${successCount} page image(s) to canvas`);
        returnToCanvas();
      } else {
        notify(t`External images are hotlink-protected; use full-page screenshot instead`);
      }
    } finally {
      setBatchSavingImages(false);
    }
  };

  const handleBatchSaveLibraryImages = async () => {
    if (batchSavingLibrary || extractedImages.length === 0) return;
    const targets = extractedImages.slice(0, 6);
    setBatchSavingLibrary(true);
    let successCount = 0;
    try {
      for (const img of targets) {
        const ok = await saveOneImageToLibrary(img, true);
        if (ok) successCount += 1;
      }
      if (successCount > 0) {
        notify(t`Saved ${successCount} image(s) to library`);
      } else {
        notify(t`Some images are hotlink-protected; right-click on the page to save directly`);
      }
    } finally {
      setBatchSavingLibrary(false);
    }
  };

  const handleSaveSpecsToLibrary = async () => {
    if (!state.url || savingSpecsLibrary) return;
    setSavingSpecsLibrary(true);
    try {
      const title = state.title || formatCompactUrl(state.url) || t`Webpage`;
      const shortTitle = title.slice(0, 48);
      await loomPersonalAssetsApi.create({
        name: t`${shortTitle} · Design Specs`,
        kind: "text",
        content: formatDesignSpecsMarkdown(),
        filename: `${title.slice(0, 32)}-design-specs.md`,
        mime: "text/markdown",
        source: { url: state.url },
      });
      notify(t`Saved page design specs to library`);
    } catch (err) {
      notify(err instanceof Error ? err.message : t`Failed to save design specs`);
    } finally {
      setSavingSpecsLibrary(false);
    }
  };

  const handleSaveCollectDraftToLibrary = async () => {
    if (!collectDraft || savingCollect) return;
    const cleanName = collectDraft.name.trim();
    if (!cleanName) {
      setCollectSaveError(t`Please enter an asset name`);
      return;
    }
    setSavingCollect(true);
    setCollectSaveError(null);
    try {
      const tags = collectDraft.tagsText
        .split(/[,，、\n]+/)
        .map((tag) => tag.trim())
        .filter(Boolean);
      const description = collectDraft.description.trim();
      const style = collectDraft.style.trim();
      const usage = collectDraft.usage.trim();
      const sharedMeta = {
        spaceId: collectDraft.spaceId || "default",
        tags,
        ...(description ? { description } : {}),
        ...(style ? { style } : {}),
        ...(usage ? { usage } : {}),
        ...(collectDraft.rating > 0 ? { rating: collectDraft.rating } : {}),
        source: { url: collectDraft.pageUrl },
        skipAutoAnalyze: !collectDraft.autoAnalyze,
      };
      if (collectDraft.kind === "selection") {
        const body = `# ${cleanName}\n\n${t`Source: ${collectDraft.pageUrl}`}\n\n${collectDraft.text || ""}`;
        await loomPersonalAssetsApi.create({
          name: cleanName,
          kind: "text",
          content: body,
          filename: `${cleanName.slice(0, 40)}.md`,
          mime: "text/markdown",
          ...sharedMeta,
        });
      } else {
        let fetched = collectDraft.image;
        if (!fetched && collectDraft.imageUrl && nativeBrowser) {
          fetched = (await nativeBrowser.fetchImage(sessionId, collectDraft.imageUrl)) ?? undefined;
        }
        if (!fetched?.base64) {
          throw new Error(t`Failed to read image data; try adding to canvas or taking a full-page screenshot`);
        }
        await loomPersonalAssetsApi.create({
          name: cleanName,
          kind: "image",
          base64: fetched.base64,
          mime: fetched.mime,
          filename: `${cleanName.slice(0, 40)}${fetched.ext}`,
          ...sharedMeta,
        });
      }
      notify(
        collectDraft.autoAnalyze
          ? t`Saved to library — AI is extracting tags and prompts`
          : t`Saved to library`,
      );
      setCollectDraft(null);
      setCollectSaveError(null);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : t`Failed to save to library, please try again later`;
      setCollectSaveError(msg);
      notify(msg);
    } finally {
      setSavingCollect(false);
    }
  };

  const hasPage = Boolean(state.url);
  const isDesktop = state.viewportMode === "desktop";

  return (
    <div
      ref={workspaceRootRef}
      data-testid="loom-browser-detail-workspace"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Ambient Ethereal Mist Glows on Start Page */}
      {!hasPage ? (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-32 left-1/4 size-96 rounded-full bg-violet-300/18 blur-3xl dark:bg-violet-500/10" />
          <div className="absolute right-1/4 bottom-0 size-96 rounded-full bg-orange-200/18 blur-3xl dark:bg-amber-500/10" />
        </div>
      ) : null}

      {/* Unified Top Chrome: Navigation + Centered Address Bar + Designer Tools */}
      <header className="relative z-20 grid h-14 shrink-0 grid-cols-12 items-center gap-2.5 border-b border-border/60 bg-card/90 px-4 backdrop-blur-md">
        {/* Left: Browser Navigation */}
        <div className="col-span-3 flex items-center gap-0.5 lg:col-span-4">
          <button
            type="button"
            disabled={isAiControlling || !state.canGoBack}
            title={t`Back`}
            aria-label={t`Back`}
            onClick={() => void navigate("back")}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            <ArrowLeft className="size-4" />
          </button>
          <button
            type="button"
            disabled={isAiControlling || !state.canGoForward}
            title={t`Forward`}
            aria-label={t`Forward`}
            onClick={() => void navigate("forward")}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            <ArrowRight className="size-4" />
          </button>
          <button
            type="button"
            disabled={isAiControlling || !hasPage}
            title={t`Reload`}
            aria-label={t`Reload`}
            onClick={() => void navigate("reload")}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            <RefreshCw className={`size-3.5 ${state.loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            disabled={isAiControlling || !hasPage}
            title={t`Back to start page`}
            aria-label={t`Back to start page`}
            onClick={() => void navigate("home")}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            <Home className="size-3.5" />
          </button>
        </div>

        {/* Center: Dead-Center Sleek Address Bar */}
        <form
          onSubmit={handleSubmitUrl}
          className="col-span-5 flex min-w-0 justify-center lg:col-span-4"
        >
          <div className="relative w-full max-w-md">
            <Search className="pointer-events-none absolute start-3.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={addressInputRef}
              type="text"
              value={addressDraft}
              readOnly={isAiControlling}
              disabled={isAiControlling}
              placeholder={t`Enter URL or search inspiration…`}
              aria-label={t`Browser address bar`}
              data-testid="browser-tab-url-input"
              onFocus={(event) => {
                if (isAiControlling) {
                  event.currentTarget.blur();
                  return;
                }
                setEditingAddress(true);
                if (state.url) setAddressDraft(state.url);
                event.currentTarget.select();
              }}
              onBlur={() => {
                setEditingAddress(false);
                setAddressDraft(formatCompactUrl(state.url));
              }}
              onChange={(event) => setAddressDraft(event.target.value)}
              className="h-8 w-full rounded-full border border-border/70 bg-secondary/75 ps-9 pe-11 text-body-sm text-foreground placeholder:text-muted-foreground focus:border-primary/40 focus:bg-card focus:outline-none focus:ring-2 focus:ring-primary/10 disabled:cursor-not-allowed disabled:opacity-70"
            />
            <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 font-mono text-caption text-muted-foreground">
              ⌘L
            </span>
          </div>
        </form>

        {/* Right: Viewport + Grid Aids & Core Design Inspector Actions */}
        <div className="col-span-4 flex items-center justify-end gap-1.5">
          <div className="hidden items-center rounded-full border border-border/60 bg-secondary/80 p-0.5 xl:inline-flex">
            <button
              type="button"
              title={t`Desktop full width`}
              aria-label={t`Desktop viewport`}
              onClick={() => void navigate("set-mode", { mode: "desktop" })}
              className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                state.viewportMode === "desktop"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Monitor className="size-3.5" />
            </button>
            <button
              type="button"
              title={t`Tablet viewport 768px`}
              aria-label={t`Tablet viewport`}
              onClick={() => void navigate("set-mode", { mode: "tablet" })}
              className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                state.viewportMode === "tablet"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Tablet className="size-3.5" />
            </button>
            <button
              type="button"
              title={t`Mobile viewport 390px`}
              aria-label={t`Mobile viewport`}
              onClick={() => void navigate("set-mode", { mode: "mobile" })}
              className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                state.viewportMode === "mobile"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Smartphone className="size-3.5" />
            </button>
            <span className="mx-0.5 h-3.5 w-px bg-border/70" />
            <button
              type="button"
              title={
                gridMode === "columns"
                  ? t`Active: responsive column grid (click for 8px baseline grid)`
                  : gridMode === "baseline8"
                    ? t`Active: 8px / 32px spacing grid (click to hide)`
                    : t`Toggle reference grid (columns / 8px grid)`
              }
              aria-label={t`Reference grid`}
              aria-pressed={gridMode !== "off"}
              onClick={handleToggleGrid}
              className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                gridMode !== "off"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Grid3X3 className="size-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => handleOpenInspectorTab("specs")}
            className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-label font-medium transition-colors ${
              hasPage && inspectorOpen
                ? "bg-primary text-primary-foreground shadow-2xs hover:bg-primary/90"
                : "border border-border/70 bg-card text-foreground hover:bg-secondary/70"
            }`}
          >
            {extractingAsset ? (
              <LoaderCircle className="size-3.5 animate-spin" />
            ) : (
              <Pipette className="size-3.5" />
            )}
            <span>{extractingAsset ? t`Extracting…` : t`Extract Spec`}</span>
          </button>

          {hasPage ? (
            <button
              type="button"
              title={t`Open in system browser`}
              aria-label={t`Open in system browser`}
              onClick={() => window.open(state.url, "_blank", "noopener,noreferrer")}
              className="hidden size-8 items-center justify-center rounded-full border border-border/70 bg-card text-muted-foreground transition-colors hover:text-foreground sm:flex"
            >
              <ExternalLink className="size-3.5" />
            </button>
          ) : null}
        </div>
      </header>

      {/* Main Content Area */}
      {!hasPage ? (
        /* ======================================================= */
        /* VIEW 1: Editorial Visual Start Page                     */
        /* ======================================================= */
        <main className="rk-scroll relative z-10 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-6 py-8 pb-20 sm:px-8">
            {/* Serene Floating Hero Search */}
            <section className="flex flex-col items-center gap-5 pt-2 text-center">
              <div className="flex max-w-xl flex-col gap-1.5">
                <h1 className="text-balance text-[28px] font-semibold tracking-[-0.025em] text-foreground sm:text-[34px]">
                  {t`Discover & Capture Design Inspiration`}
                </h1>
                <p className="text-pretty text-body text-muted-foreground">
                  {t`Browse curated design sites, inspect live colors and typography, and capture straight to your canvas.`}
                </p>
              </div>

              <div className="flex w-full max-w-2xl flex-col gap-3.5">
                <form
                  onSubmit={handleStartSubmit}
                  className="relative flex items-center rounded-full border border-border/70 bg-card/95 p-1.5 ps-5 shadow-[0_6px_24px_rgba(20,21,24,0.05)] backdrop-blur-md focus-within:ring-2 focus-within:ring-primary/15 dark:shadow-none"
                >
                  <Search className="size-4 shrink-0 text-muted-foreground" />
                  <input
                    type="text"
                    value={startQuery}
                    onChange={(event) => setStartQuery(event.target.value)}
                    placeholder={t`Enter URL (e.g. godly.website) or search "minimal architecture" or "SaaS dashboard"…`}
                    aria-label={t`Quick open URL or search inspiration`}
                    className="flex-1 border-none bg-transparent px-3 py-2 text-body text-foreground placeholder:text-muted-foreground/85 focus:outline-none focus:ring-0"
                  />
                  <button
                    type="submit"
                    className="shrink-0 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-body-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    {t`Open`}
                  </button>
                </form>

                {/* Sleek Horizontal Site Dock with Brand Icons */}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {QUICK_LAUNCH_SITES.map((site) => (
                    <button
                      key={site.url}
                      type="button"
                      onClick={() => void navigate("load", { url: site.url })}
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border/60 bg-card/90 px-3.5 py-1.5 text-label font-medium text-foreground shadow-2xs transition-colors hover:border-border hover:bg-card"
                    >
                      <SiteBrandIcon id={site.id} />
                      <span>{site.id === "huaban" ? t`Huaban` : site.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Curated Websites Section (29 Categorized Design & AI Inspiration Sites) */}
            <LoomBrowserInspirationShowcase onOpenUrl={(url) => void navigate("load", { url })} />
          </div>
        </main>
      ) : (
        /* ======================================================= */
        /* VIEW 2: Normal Full-Bleed Browser + Optional Docked Drawer */
        /* ======================================================= */
        <main
          className={`relative z-10 flex min-h-0 flex-1 overflow-hidden ${
            isDesktop ? "bg-card" : "bg-secondary/40"
          }`}
        >
          {/* Webpage Viewport */}
          <section
            ref={viewportHostRef}
            className={`relative flex min-w-0 flex-1 overflow-hidden ${
              isDesktop ? "items-stretch justify-stretch" : "items-center justify-center p-4"
            }`}
          >
            {state.loading ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 animate-pulse bg-primary/80"
              />
            ) : null}

            {state.loadError ? (
              <div className="m-auto max-w-md rounded-2xl border border-border/70 bg-card/95 p-6 text-center shadow-sm backdrop-blur-md">
                <div className="text-body-lg font-semibold text-foreground">
                  {t`Failed to load page`}
                </div>
                <p className="mt-1.5 break-all text-label text-muted-foreground">
                  {state.loadError}
                </p>
                <div className="mt-4 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void navigate("reload")}
                    className="rounded-full bg-primary px-4 py-1.5 text-label font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    {t`Retry`}
                  </button>
                  <button
                    type="button"
                    onClick={() => void navigate("home")}
                    className="rounded-full border border-border/70 bg-card px-4 py-1.5 text-label font-medium text-foreground hover:bg-secondary"
                  >
                    {t`Back to Home`}
                  </button>
                </div>
              </div>
            ) : (
              <div
                ref={stageRef}
                role="application"
                aria-label={t`Built-in browser viewport`}
                tabIndex={isAiControlling ? undefined : -1}
                onKeyDown={(event) => {
                  if (isNative || isAiControlling || event.metaKey || event.ctrlKey) return;
                  event.preventDefault();
                  void postInput({
                    type: "input_keyboard",
                    eventType: "keyDown",
                    key: event.key,
                    code: event.code,
                    text: event.key.length === 1 ? event.key : undefined,
                  });
                }}
                onKeyUp={(event) => {
                  if (isNative || isAiControlling || event.metaKey || event.ctrlKey) return;
                  event.preventDefault();
                  void postInput({
                    type: "input_keyboard",
                    eventType: "keyUp",
                    key: event.key,
                    code: event.code,
                  });
                }}
                className={
                  isDesktop
                    ? "group/ai-stage relative h-full w-full overflow-hidden bg-card outline-none"
                    : state.viewportMode === "mobile"
                      ? "group/ai-stage relative aspect-[390/844] h-full max-h-[844px] w-auto overflow-hidden rounded-[28px] border border-border/80 bg-card shadow-[0_12px_36px_rgba(20,21,24,0.08)] outline-none dark:shadow-none"
                      : "group/ai-stage relative h-full w-full max-w-[768px] overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[0_12px_36px_rgba(20,21,24,0.08)] outline-none dark:shadow-none"
                }
              >
                {!isNative && gridMode !== "off"
                  ? (() => {
                      const colCount =
                        state.viewportMode === "mobile"
                          ? 4
                          : state.viewportMode === "tablet"
                            ? 8
                            : 12;
                      const gutterPx =
                        state.viewportMode === "mobile"
                          ? 12
                          : state.viewportMode === "tablet"
                            ? 16
                            : 20;
                      const marginPx =
                        state.viewportMode === "mobile"
                          ? 16
                          : state.viewportMode === "tablet"
                            ? 24
                            : 32;
                      return (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
                        >
                          {gridMode === "columns" ? (
                            <>
                              <div
                                className="grid h-full w-full"
                                style={{
                                  gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))`,
                                  gap: `${gutterPx}px`,
                                  paddingInline: `${marginPx}px`,
                                }}
                              >
                                {Array.from({ length: colCount }, (_, idx) => (
                                  <div
                                    key={`grid-col-${idx}`}
                                    className="relative h-full"
                                    style={{
                                      backgroundColor: "rgba(244, 63, 94, 0.09)",
                                      borderInline: "1px solid rgba(244, 63, 94, 0.28)",
                                    }}
                                  >
                                    <span
                                      className="absolute top-1.5 left-1/2 -translate-x-1/2 font-mono text-caption font-medium leading-none"
                                      style={{ color: "rgba(244, 63, 94, 0.85)" }}
                                    >
                                      {idx + 1}
                                    </span>
                                  </div>
                                ))}
                              </div>
                              <div
                                className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2"
                                style={{
                                  borderLeft: "1px dashed rgba(244, 63, 94, 0.42)",
                                }}
                              />
                            </>
                          ) : (
                            <div
                              className="h-full w-full"
                              style={{
                                backgroundImage: [
                                  "linear-gradient(to right, rgba(244, 63, 94, 0.14) 1px, transparent 1px)",
                                  "linear-gradient(to bottom, rgba(244, 63, 94, 0.14) 1px, transparent 1px)",
                                  "linear-gradient(to right, rgba(244, 63, 94, 0.30) 1px, transparent 1px)",
                                  "linear-gradient(to bottom, rgba(244, 63, 94, 0.30) 1px, transparent 1px)",
                                ].join(", "),
                                backgroundSize: "8px 8px, 8px 8px, 32px 32px, 32px 32px",
                              }}
                            />
                          )}
                          <div className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-foreground/85 px-2.5 py-1 font-mono text-caption font-medium text-white shadow-sm backdrop-blur-md">
                            <span
                              className="inline-block size-1.5 rounded-full"
                              style={{ backgroundColor: "#F43F5E" }}
                            />
                            <span>
                              {gridMode === "columns"
                                ? t`${colCount} cols · ${gutterPx}px gutter · ${marginPx}px margin`
                                : t`8px / 32px spacing grid`}
                            </span>
                          </div>
                        </div>
                      );
                    })()
                  : null}

                {!isNative ? (
                  <>
                    <img
                      ref={imgRef}
                      alt={state.title || state.url}
                      draggable={false}
                      className={`h-full w-full select-none object-contain object-top ${
                        hasFrame ? "opacity-100" : "opacity-0"
                      } ${isAiControlling ? "cursor-default" : ""}`}
                      onPointerDown={(event) => {
                        if (isAiControlling) return;
                        stageRef.current?.focus();
                        const pos = mapCoords(event.clientX, event.clientY);
                        if (!pos) return;
                        void postInput({
                          type: "input_mouse",
                          eventType: "mousePressed",
                          x: pos.x,
                          y: pos.y,
                          button:
                            event.button === 2 ? "right" : event.button === 1 ? "middle" : "left",
                          clickCount: event.detail || 1,
                        });
                      }}
                      onPointerUp={(event) => {
                        if (isAiControlling) return;
                        const pos = mapCoords(event.clientX, event.clientY);
                        if (!pos) return;
                        void postInput({
                          type: "input_mouse",
                          eventType: "mouseReleased",
                          x: pos.x,
                          y: pos.y,
                          button:
                            event.button === 2 ? "right" : event.button === 1 ? "middle" : "left",
                          clickCount: event.detail || 1,
                        });
                      }}
                      onPointerMove={(event) => {
                        if (isAiControlling) return;
                        const now = Date.now();
                        if (
                          wheelInFlightRef.current ||
                          moveInFlightRef.current ||
                          now - lastMoveAtRef.current < 90
                        ) {
                          return;
                        }
                        const pos = mapCoords(event.clientX, event.clientY);
                        if (!pos) return;
                        lastMoveAtRef.current = now;
                        moveInFlightRef.current = true;
                        void postInput({
                          type: "input_mouse",
                          eventType: "mouseMoved",
                          x: pos.x,
                          y: pos.y,
                        }).finally(() => {
                          moveInFlightRef.current = false;
                        });
                      }}
                      onWheel={(event) => {
                        if (isAiControlling) return;
                        event.preventDefault();
                        event.stopPropagation();
                        const pos = mapCoords(event.clientX, event.clientY);
                        if (!pos) return;
                        const prev = wheelPendingRef.current;
                        wheelPendingRef.current = {
                          x: pos.x,
                          y: pos.y,
                          deltaX: (prev?.deltaX ?? 0) + event.deltaX,
                          deltaY: (prev?.deltaY ?? 0) + event.deltaY,
                        };
                        if (!wheelInFlightRef.current && wheelTimerRef.current === null) {
                          wheelTimerRef.current = window.setTimeout(flushWheel, 32);
                        }
                      }}
                    />

                    {!hasFrame ? (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-card">
                        <div className="flex items-center gap-2 rounded-full border border-border/60 bg-secondary/75 px-4 py-2 text-body-sm text-muted-foreground">
                          <RefreshCw className="size-3.5 animate-spin" />
                          <span>{t`Loading page…`}</span>
                        </div>
                      </div>
                    ) : null}

                    {aiCursor ? (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
                      >
                        {aiCursor.targetBox ? (
                          <div
                            className="absolute rounded-md border-2 border-foreground/85 bg-primary/10 shadow-[0_0_0_2px_rgba(255,255,255,0.8)] transition-all duration-200 ease-out"
                            style={{
                              left: `${Math.max(0, Math.min(100, (aiCursor.targetBox.x / cursorVw) * 100))}%`,
                              top: `${Math.max(0, Math.min(100, (aiCursor.targetBox.y / cursorVh) * 100))}%`,
                              width: `${Math.max(0, Math.min(100, (aiCursor.targetBox.width / cursorVw) * 100))}%`,
                              height: `${Math.max(0, Math.min(100, (aiCursor.targetBox.height / cursorVh) * 100))}%`,
                            }}
                          />
                        ) : null}
                        <div
                          className="absolute -translate-x-1 -translate-y-1 drop-shadow-[0_4px_12px_rgba(0,0,0,0.3)] transition-all duration-200 ease-out"
                          style={{
                            left: `${Math.max(2, Math.min(98, (aiCursor.x / cursorVw) * 100))}%`,
                            top: `${Math.max(2, Math.min(96, (aiCursor.y / cursorVh) * 100))}%`,
                          }}
                        >
                          {aiCursor.gesture === "click" ? (
                            <span
                              key={`detail-ripple-${aiCursor.seq}`}
                              className="absolute -left-2.5 -top-2.5 size-7 animate-ping rounded-full border-2 border-foreground/80 bg-background/40"
                            />
                          ) : null}
                          <svg viewBox="0 0 24 24" width="28" height="28" fill="none">
                            <path
                              d="M4.5 3.5L19.5 11.4L12.6 13.4L10.3 20.1L4.5 3.5Z"
                              className="fill-foreground stroke-background"
                              strokeWidth="2.2"
                              strokeLinejoin="round"
                            />
                          </svg>
                          <span
                            className={`absolute whitespace-nowrap rounded-full bg-foreground px-2 py-0.5 text-caption font-medium text-background shadow-md ${
                              aiCursor.x / cursorVw > 0.7 ? "right-2" : "left-5"
                            } ${aiCursor.y / cursorVh > 0.78 ? "bottom-2" : "top-5"}`}
                          >
                            {detailCursorGestureTag(aiCursor.gesture)}
                          </span>
                        </div>
                      </div>
                    ) : null}

                    {isAiControlling ? (
                      <div
                        aria-hidden="true"
                        onPointerDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          notify(
                            t`AI is controlling this page. Hover the bar below and click "Take over" to edit`,
                          );
                        }}
                        onWheel={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        className="absolute inset-0 z-[15] cursor-default bg-transparent"
                      />
                    ) : null}

                    {isAiControlling || isUserTakenOver ? (
                      <div className="absolute bottom-4 left-1/2 z-30 flex h-9 max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-full border border-border/70 bg-card/95 px-3 shadow-lg backdrop-blur-md">
                        <span
                          aria-hidden="true"
                          className={`size-2 shrink-0 rounded-full ${
                            isAiControlling ? "animate-pulse bg-emerald-500" : "bg-emerald-500"
                          }`}
                        />
                        {isAiControlling ? (
                          <Lock className="size-3 shrink-0 text-muted-foreground" />
                        ) : null}
                        <span className="max-w-[280px] truncate text-label font-medium text-foreground">
                          {isAiControlling
                            ? state.aiActivity?.label || t`AI is operating on page…`
                            : t`Under your control · Click and type freely`}
                        </span>
                        {isAiControlling ? (
                          <>
                            <span className="rounded-full bg-secondary px-2 py-0.5 text-caption font-medium text-muted-foreground transition-all group-hover/ai-stage:hidden">
                              {t`View only`}
                            </span>
                            <button
                              type="button"
                              disabled={takingOver}
                              onClick={() => void handleControlMode("user")}
                              className="hidden h-6.5 items-center gap-1 rounded-full bg-primary px-2.5 text-label font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-55 group-hover/ai-stage:inline-flex"
                            >
                              <Hand className="size-3" />
                              <span>{takingOver ? t`Switching…` : t`Take over`}</span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={takingOver}
                            onClick={() => void handleControlMode("idle")}
                            className="inline-flex h-6.5 items-center gap-1 rounded-full bg-secondary px-2.5 text-label font-semibold text-foreground transition-colors hover:bg-secondary/80 disabled:opacity-55"
                          >
                            <Play className="size-3" />
                            <span>{takingOver ? t`Switching…` : t`Hand back to AI`}</span>
                          </button>
                        )}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            )}
          </section>

          {/* Right: Redesigned Minimalist Editorial Design System Extractor Drawer */}
          {inspectorOpen ? (
            <aside
              data-testid="browser-inspector-drawer"
              className="flex w-[348px] shrink-0 flex-col border-l border-border/60 bg-card/95 backdrop-blur-md"
            >
              {/* Clean Top Header (No Resource Sniffing Tab, No 100-Score Pill) */}
              <div className="flex items-center justify-between gap-2 border-b border-border/50 px-4 py-3.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="text-body font-semibold tracking-[-0.01em] text-foreground">
                    {t`Design System`}
                  </span>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={extractingAsset}
                    title={t`Re-extract current page spec`}
                    aria-label={t`Re-extract current page spec`}
                    onClick={() => void extractAndSyncDesignSystem(state.url, true)}
                    className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
                  >
                    <RefreshCw className={`size-3.5 ${extractingAsset ? "animate-spin" : ""}`} />
                  </button>
                  <button
                    type="button"
                    title={t`Collapse panel`}
                    aria-label={t`Collapse panel`}
                    onClick={() => setInspectorOpen(false)}
                    className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              </div>

              {/* Scrollable Editorial Body */}
              <div className="rk-scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
                {extractingAsset && !extractedAsset ? (
                  <div className="flex flex-col gap-3">
                    <div className="h-[196px] animate-pulse rounded-2xl bg-secondary/80" />
                    <div className="grid grid-cols-5 gap-2">
                      {Array.from({ length: 5 }, (_, idx) => (
                        <div
                          key={`sk-${idx}`}
                          className="h-12 animate-pulse rounded-xl bg-secondary/70"
                        />
                      ))}
                    </div>
                    <div className="h-24 animate-pulse rounded-2xl bg-secondary/60" />
                    <p className="text-center text-label text-muted-foreground">
                      {t`Capturing page palette, typography, materials, and contrast audit…`}
                    </p>
                  </div>
                ) : extractAssetError && !extractedAsset ? (
                  <div className="flex flex-col items-center gap-3 rounded-2xl border border-border/60 bg-secondary/50 p-5 text-center">
                    <Palette className="size-5 text-muted-foreground" />
                    <p className="text-body-sm text-muted-foreground">{extractAssetError}</p>
                    <button
                      type="button"
                      onClick={() => void extractAndSyncDesignSystem(state.url, true)}
                      className="rounded-full bg-primary px-4 py-1.5 text-label font-medium text-primary-foreground"
                    >
                      {t`Retry Extraction`}
                    </button>
                  </div>
                ) : extractedAsset ? (
                  (() => {
                    const colors =
                      drawerTheme === "dark"
                        ? extractedAsset.parsed.colors.dark
                        : extractedAsset.parsed.colors.light;
                    const topAccents = Object.entries(extractedAsset.parsed.colors.topLevel).filter(
                      ([, v]) => /^#[0-9A-Fa-f]{6}$/.test(v),
                    );
                    const isDark = drawerTheme === "dark";
                    const bg = colors.background || (isDark ? "#0C0D10" : "#F5F5F7");
                    const surface = colors.surface || (isDark ? "#17181E" : "#FFFFFF");
                    const ink =
                      colors["on-background"] ||
                      colors["on-surface"] ||
                      (isDark ? "#F5F5F7" : "#141518");
                    const mutedInk =
                      colors["on-surface-variant"] || (isDark ? "#9EA3B0" : "#6C727B");
                    const primary = colors.primary || (isDark ? "#FFFFFF" : "#141518");
                    const onPrimary = colors["on-primary"] || (isDark ? "#0C0D10" : "#FFFFFF");
                    const secondary = colors.secondary || mutedInk;
                    const border =
                      colors["outline-variant"] ||
                      (isDark ? "rgba(255,255,255,0.14)" : "rgba(12,18,24,0.10)");
                    const dots = Array.from(
                      new Set(
                        [primary, ...topAccents.map(([, v]) => v), secondary, surface, bg].filter(
                          (v): v is string => Boolean(v && /^#[0-9A-Fa-f]{6}$/.test(v)),
                        ),
                      ),
                    ).slice(0, 5);
                    const swatchOrder: Array<{ key: string; label: string }> = [
                      { key: "primary", label: t`Primary` },
                      { key: "primary-container", label: t`Primary Container` },
                      { key: "secondary", label: t`Secondary` },
                      { key: "surface", label: t`Surface` },
                      { key: "surface-container-low", label: t`Surface Low` },
                      { key: "surface-container-high", label: t`Surface High` },
                      { key: "background", label: t`Background` },
                      { key: "on-surface", label: t`On Surface` },
                      { key: "on-surface-variant", label: t`Muted Text` },
                      { key: "outline", label: t`Outline` },
                    ];
                    const swatches: Array<{ label: string; hex: string }> = [];
                    const seenHex = new Set<string>();
                    for (const item of swatchOrder) {
                      const val = colors[item.key];
                      if (val && /^#[0-9A-Fa-f]{6}$/.test(val)) {
                        const up = val.toUpperCase();
                        if (!seenHex.has(`${item.label}:${up}`)) {
                          seenHex.add(`${item.label}:${up}`);
                          swatches.push({ label: item.label, hex: up });
                        }
                      }
                    }
                    for (const [k, v] of topAccents.slice(0, 4)) {
                      const suffix = k.replace(/^accent-/, "");
                      swatches.push({
                        label: t`Accent ${suffix}`,
                        hex: v.toUpperCase(),
                      });
                    }

                    const typoRows = [
                      { key: "display-md", role: t`Display Title` },
                      { key: "headline-lg", role: t`Section Heading` },
                      { key: "title-md", role: t`Card Title` },
                      { key: "body-md", role: t`Body Text` },
                      { key: "mono-sm", role: t`Monospace` },
                    ]
                      .map((r) => ({
                        ...r,
                        tier: extractedAsset.parsed.typography[r.key],
                      }))
                      .filter((r) => Boolean(r.tier));

                    const displayTypo = extractedAsset.parsed.typography["display-md"];
                    const displayFont = displayTypo?.fontFamily || "Inter";
                    const archetype = String(extractedAsset.parsed.materials.archetype || "custom");
                    const cardRadius = extractedAsset.parsed.rounded.lg || "16px";
                    const btnRadius = extractedAsset.parsed.rounded.full || "9999px";
                    const inputRadius = extractedAsset.parsed.rounded.md || "10px";
                    const spacingEntries = Object.entries(extractedAsset.parsed.spacing).slice(
                      0,
                      6,
                    );
                    const radiusEntries = Object.entries(extractedAsset.parsed.rounded).slice(0, 6);

                    return (
                      <>
                        {/* 1. Refero-Style Living Specimen Preview Card */}
                        <div
                          className="overflow-hidden rounded-2xl transition-colors"
                          style={{ backgroundColor: bg, border: `1px solid ${border}` }}
                        >
                          <div className="flex items-start justify-between gap-2 px-4 pt-3.5 pb-3">
                            <div className="min-w-0">
                              <span
                                className="block text-[30px] leading-none font-semibold tracking-[-0.03em]"
                                style={{
                                  color: ink,
                                  fontFamily: `"${displayFont}", sans-serif`,
                                }}
                              >
                                Aa
                              </span>
                              <span
                                className="mt-1 block truncate text-caption"
                                style={{ color: mutedInk }}
                              >
                                {extractedAsset.name}
                              </span>
                            </div>

                            <div className="flex flex-col items-end gap-2">
                              <div className="flex items-center gap-1.5">
                                {dots.map((hex, i) => (
                                  <button
                                    key={`${hex}-${i}`}
                                    type="button"
                                    title={t`Copy ${hex}`}
                                    onClick={() => void handleCopyColor(hex)}
                                    className="size-4 rounded-full transition-transform hover:scale-110"
                                    style={{
                                      backgroundColor: hex,
                                      border: isDark
                                        ? "1px solid rgba(255,255,255,0.28)"
                                        : "1px solid rgba(12,18,24,0.14)",
                                    }}
                                  />
                                ))}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setDrawerTheme((prev) => (prev === "dark" ? "light" : "dark"))
                                }
                                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium backdrop-blur-xs"
                                style={{
                                  backgroundColor: isDark
                                    ? "rgba(255,255,255,0.10)"
                                    : "rgba(12,18,24,0.06)",
                                  color: ink,
                                }}
                              >
                                {isDark ? (
                                  <Sun className="size-2.5" />
                                ) : (
                                  <Moon className="size-2.5" />
                                )}
                                <span>{isDark ? t`Dark` : t`Light`}</span>
                              </button>
                            </div>
                          </div>

                          {/* Inset Cover or Mini Specimen */}
                          <div
                            className="mx-3.5 h-[132px] overflow-hidden rounded-t-xl"
                            style={{
                              backgroundColor: surface,
                              borderTop: `1px solid ${border}`,
                              borderLeft: `1px solid ${border}`,
                              borderRight: `1px solid ${border}`,
                            }}
                          >
                            {extractedAsset.coverImageUrl ? (
                              <img
                                src={extractedAsset.coverImageUrl}
                                alt={extractedAsset.name}
                                className="h-full w-full object-cover object-top"
                              />
                            ) : (
                              <div className="flex h-full flex-col justify-between p-3">
                                <div>
                                  <div
                                    className="truncate text-body-sm font-semibold"
                                    style={{
                                      color: ink,
                                      fontFamily: `"${displayFont}", sans-serif`,
                                    }}
                                  >
                                    {extractedAsset.name}
                                  </div>
                                  <p
                                    className="mt-1 line-clamp-2 text-caption leading-snug"
                                    style={{ color: mutedInk }}
                                  >
                                    {extractedAsset.description}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className="rounded-full px-2.5 py-0.5 text-caption font-semibold"
                                    style={{ backgroundColor: primary, color: onPrimary }}
                                  >
                                    {t`Primary`}
                                  </span>
                                  <span
                                    className="rounded-full px-2 py-0.5 text-caption"
                                    style={{ border: `1px solid ${border}`, color: ink }}
                                  >
                                    {t`Secondary`}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* 2. Semantic Color System Grid */}
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between">
                            <span className="text-label font-semibold text-foreground">
                              {t`Color System`}
                              <span className="ml-1.5 font-mono text-caption font-normal text-muted-foreground">
                                {swatches.length}
                              </span>
                            </span>
                            <span className="font-mono text-caption text-muted-foreground">
                              {copiedColorHex
                                ? t`Copied ${copiedColorHex}`
                                : t`Click swatch to copy`}
                            </span>
                          </div>
                          <div className="grid grid-cols-4 gap-2">
                            {swatches.slice(0, 12).map((sw, idx) => (
                              <button
                                key={`${sw.label}-${sw.hex}-${idx}`}
                                type="button"
                                onClick={() => void handleCopyColor(sw.hex)}
                                title={`${sw.label} ${sw.hex}`}
                                className="group flex flex-col gap-1 text-left"
                              >
                                <span
                                  className="block h-10 w-full rounded-xl border border-border/70 shadow-2xs transition-transform group-hover:scale-[1.03]"
                                  style={{ backgroundColor: sw.hex }}
                                />
                                <span className="truncate text-caption font-medium text-foreground">
                                  {sw.label}
                                </span>
                                <span className="truncate font-mono text-[9.5px] text-muted-foreground">
                                  {sw.hex}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* 3. Live Component Token Preview */}
                        <div className="flex flex-col gap-2">
                          <span className="text-label font-semibold text-foreground">
                            {t`Component Preview`}
                          </span>
                          <div
                            className="flex flex-col gap-2.5 rounded-2xl p-3"
                            style={{ backgroundColor: bg, border: `1px solid ${border}` }}
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className="px-3 py-1 text-caption font-semibold"
                                style={{
                                  borderRadius: btnRadius,
                                  backgroundColor: primary,
                                  color: onPrimary,
                                }}
                              >
                                {t`Primary Button`}
                              </span>
                              <span
                                className="px-2.5 py-1 text-caption font-medium"
                                style={{
                                  borderRadius: btnRadius,
                                  backgroundColor: surface,
                                  color: ink,
                                  border: `1px solid ${border}`,
                                }}
                              >
                                {t`Secondary`}
                              </span>
                              <span
                                className="px-2 py-0.5 font-mono text-caption"
                                style={{
                                  borderRadius: "9999px",
                                  backgroundColor: isDark
                                    ? "rgba(255,255,255,0.10)"
                                    : "rgba(12,18,24,0.06)",
                                  color: mutedInk,
                                }}
                              >
                                {archetype}
                              </span>
                            </div>
                            <div
                              className="flex items-center justify-between px-2.5 py-1.5 text-caption"
                              style={{
                                borderRadius: inputRadius,
                                backgroundColor: surface,
                                border: `1px solid ${border}`,
                                color: mutedInk,
                              }}
                            >
                              <span>{t`Input field example`}</span>
                              <span className="font-mono text-caption opacity-70">
                                {inputRadius}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* 4. Typography Scale */}
                        <div className="flex flex-col gap-2">
                          <span className="text-label font-semibold text-foreground">
                            {t`Typography Scale`}
                          </span>
                          <div className="divide-y divide-border/50 rounded-2xl border border-border/60 bg-secondary/40 px-3">
                            {typoRows.map(({ key, role, tier }) => (
                              <div
                                key={key}
                                className="flex items-center justify-between gap-2 py-2"
                              >
                                <div className="min-w-0">
                                  <div
                                    className="truncate text-body-sm font-semibold text-foreground"
                                    style={{ fontFamily: `"${tier!.fontFamily}", sans-serif` }}
                                  >
                                    {tier!.fontFamily}
                                  </div>
                                  <div className="text-caption text-muted-foreground">{role}</div>
                                </div>
                                <span className="shrink-0 font-mono text-caption text-muted-foreground tabular-nums">
                                  {tier!.fontSize} / {tier!.fontWeight}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* 5. Spacing & Border Radius Rulers */}
                        <div className="flex flex-col gap-2">
                          <span className="text-label font-semibold text-foreground">
                            {t`Spacing & Radius`}
                          </span>
                          <div className="flex flex-col gap-2.5 rounded-2xl border border-border/60 bg-secondary/40 p-3">
                            <div className="grid grid-cols-3 gap-1.5">
                              {spacingEntries.map(([k, v]) => {
                                const px = Number.parseFloat(v) || 8;
                                return (
                                  <div
                                    key={k}
                                    className="flex flex-col items-center gap-1 rounded-xl bg-card px-2 py-2"
                                  >
                                    <div className="flex h-4 items-center justify-center">
                                      <span
                                        className="block h-3 border-x border-muted-foreground/70 bg-foreground/10"
                                        style={{ width: `${Math.max(4, Math.min(36, px))}px` }}
                                      />
                                    </div>
                                    <span className="font-mono text-caption text-foreground">
                                      {v}
                                    </span>
                                    <span className="truncate text-[9.5px] text-muted-foreground">
                                      {k}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2">
                              {radiusEntries.map(([k, v]) => (
                                <span
                                  key={k}
                                  className="rounded-full bg-card px-2 py-0.5 font-mono text-caption text-muted-foreground"
                                >
                                  {k}: {v}
                                </span>
                              ))}
                              <span className="rounded-full bg-card px-2 py-0.5 font-mono text-caption text-muted-foreground">
                                card: {cardRadius}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* 6. Brand & Style Overview */}
                        {extractedAsset.parsed.overview || extractedAsset.description ? (
                          <div className="flex flex-col gap-1.5">
                            <span className="text-label font-semibold text-foreground">
                              {t`Style Overview`}
                            </span>
                            <p className="rounded-2xl border border-border/60 bg-secondary/35 p-3 text-label leading-relaxed text-muted-foreground">
                              {extractedAsset.parsed.overview || extractedAsset.description}
                            </p>
                          </div>
                        ) : null}

                        {/* 7. Collapsible DESIGN.md Source Preview */}
                        <div className="rounded-2xl border border-border/60 bg-secondary/35">
                          <div className="flex items-center justify-between px-3 py-2">
                            <button
                              type="button"
                              onClick={() => setShowRawMd((v) => !v)}
                              className="inline-flex items-center gap-1.5 text-label font-medium text-foreground"
                            >
                              <ChevronDown
                                className={`size-3.5 text-muted-foreground transition-transform ${
                                  showRawMd ? "rotate-180" : ""
                                }`}
                              />
                              <span>{t`DESIGN.md Source`}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(extractedAsset.markdown);
                                notify(t`Copied full DESIGN.md`);
                              }}
                              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
                            >
                              <Copy className="size-3" />
                              <span>{t`Copy`}</span>
                            </button>
                          </div>
                          {showRawMd ? (
                            <pre className="rk-scroll max-h-56 overflow-y-auto overflow-x-hidden border-t border-border/50 p-3 font-mono text-caption leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-muted-foreground">
                              {extractedAsset.markdown}
                            </pre>
                          ) : null}
                        </div>
                      </>
                    );
                  })()
                ) : null}
              </div>

              {/* Clean Footer: Single Obsidian Primary CTA ("发给 AI") + Focus Card Jump */}
              <div className="flex flex-col gap-2 border-t border-border/50 bg-card/90 p-4">
                <button
                  type="button"
                  disabled={!extractedAsset || extractingAsset}
                  onClick={handleSendSpecsToAi}
                  className="flex h-10 w-full items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary text-body-sm font-medium text-primary-foreground shadow-[0_6px_18px_rgba(20,21,24,0.16)] transition-all hover:bg-primary/90 disabled:opacity-45"
                >
                  <Send className="size-3.5" />
                  <span>{t`Ask AI`}</span>
                </button>
                {extractedAsset ? (
                  <div className="flex items-center justify-between px-1 text-caption text-muted-foreground">
                    <span>{t`Saved to My Extractions and placed on canvas`}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const targetDsId = extractedAsset.id;
                        returnToCanvas();
                        window.setTimeout(() => {
                          emitLoomCanvasEvent("loom:focus-design-system-card", {
                            designSystemId: targetDsId,
                            ...(nodeId ? { sourceNodeId: nodeId } : {}),
                          });
                        }, 90);
                      }}
                      className="shrink-0 font-medium text-foreground underline-offset-2 hover:underline"
                    >
                      {t`View Card`}
                    </button>
                  </div>
                ) : null}
              </div>
            </aside>
          ) : null}
        </main>
      )}

      {collectDraft ? (
        <LoomAssetPreviewModal
          open
          itemKey={collectDraft.imageUrl || collectDraft.pageUrl || collectDraft.name}
          title={t`Save to Personal Library`}
          subtitleSpecs={[
            formatCompactUrl(collectDraft.pageUrl),
            collectNaturalDim ? `${collectNaturalDim.w} × ${collectNaturalDim.h}` : "",
            t`Web Capture`,
          ].filter(Boolean)}
          categoryBadge={t`Save form`}
          stageBadgeLeft={formatCompactUrl(collectDraft.pageUrl) || t`Web Capture`}
          stageBadgeRight={
            collectNaturalDim ? `${collectNaturalDim.w} × ${collectNaturalDim.h}` : undefined
          }
          stageMode={collectDraft.kind === "image" ? "image" : "framed"}
          allowZoom={collectDraft.kind === "image"}
          allowFullscreen={collectDraft.kind === "image"}
          onClose={() => {
            if (!savingCollect) setCollectDraft(null);
          }}
          stageContent={
            collectDraft.kind === "image" ? (
              collectDraft.image?.base64 || collectDraft.imageUrl ? (
                <img
                  src={
                    collectDraft.image?.base64
                      ? `data:${collectDraft.image.mime};base64,${collectDraft.image.base64}`
                      : collectDraft.imageUrl
                  }
                  alt={collectDraft.name}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onLoad={(e) => {
                    const el = e.currentTarget;
                    if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                      setCollectNaturalDim({ w: el.naturalWidth, h: el.naturalHeight });
                    }
                  }}
                  className="block max-h-[min(520px,64vh)] w-auto max-w-full object-contain"
                />
              ) : (
                <div className="flex h-64 w-80 items-center justify-center text-body-sm text-muted-foreground">
                  {t`No preview available`}
                </div>
              )
            ) : (
              <div className="max-h-[min(460px,56vh)] w-full max-w-xl overflow-y-auto whitespace-pre-wrap rounded-2xl border border-border/50 bg-card p-6 text-body leading-relaxed text-foreground shadow-xs">
                {collectDraft.text}
              </div>
            )
          }
          fullscreenContent={
            collectDraft.kind === "image" &&
            (collectDraft.image?.base64 || collectDraft.imageUrl) ? (
              <img
                src={
                  collectDraft.image?.base64
                    ? `data:${collectDraft.image.mime};base64,${collectDraft.image.base64}`
                    : collectDraft.imageUrl
                }
                alt={collectDraft.name}
                draggable={false}
                referrerPolicy="no-referrer"
                className="block max-h-[88vh] max-w-[90vw] rounded-xl object-contain shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
              />
            ) : undefined
          }
          footerLeft={t`Access anytime in the Library from the left sidebar`}
          footerRight={
            /^https?:\/\//i.test(collectDraft.pageUrl) ? (
              <a
                href={collectDraft.pageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-label font-medium text-foreground transition-colors hover:underline"
              >
                <span>{t`View on original site`}</span>
                <ExternalLink className="size-3.5" />
              </a>
            ) : null
          }
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveCollectDraftToLibrary();
            }}
            className="flex flex-col gap-3.5"
          >
            <AssetEditorialCard
              title={t`Asset Details`}
              action={
                <div className="flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      aria-label={t`${star} stars`}
                      onClick={() =>
                        setCollectDraft((prev) =>
                          prev ? { ...prev, rating: prev.rating === star ? 0 : star } : null,
                        )
                      }
                      className="p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <Star
                        className={`size-3.5 ${
                          star <= collectDraft.rating ? "fill-amber-400 text-amber-500" : ""
                        }`}
                      />
                    </button>
                  ))}
                </div>
              }
            >
              <div className="flex flex-col gap-2.5">
                <label className="flex flex-col gap-1">
                  <span className="text-caption font-medium text-muted-foreground">{t`Asset name`}</span>
                  <input
                    type="text"
                    required
                    value={collectDraft.name}
                    onChange={(e) =>
                      setCollectDraft((prev) => (prev ? { ...prev, name: e.target.value } : null))
                    }
                    placeholder={t`Give this reference asset a memorable name`}
                    className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-caption font-medium text-muted-foreground">{t`Visual style`}</span>
                    <input
                      type="text"
                      value={collectDraft.style}
                      onChange={(e) =>
                        setCollectDraft((prev) =>
                          prev ? { ...prev, style: e.target.value } : null,
                        )
                      }
                      placeholder={t`e.g. Vintage · Print`}
                      className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-caption font-medium text-muted-foreground">{t`Use case`}</span>
                    <input
                      type="text"
                      value={collectDraft.usage}
                      onChange={(e) =>
                        setCollectDraft((prev) =>
                          prev ? { ...prev, usage: e.target.value } : null,
                        )
                      }
                      placeholder={t`e.g. Poster · Brand`}
                      className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                    />
                  </label>
                </div>

                {librarySpaces.length > 0 ? (
                  <div className="flex flex-col gap-1">
                    <span className="text-caption font-medium text-muted-foreground">{t`Target space`}</span>
                    <OptionSelect
                      aria-label={t`Target space`}
                      value={collectDraft.spaceId || "__default__"}
                      options={[
                        { value: "__default__", label: t`Default Space` },
                        ...librarySpaces.map((sp) => ({ value: sp.id, label: sp.name })),
                      ]}
                      onValueChange={(next) =>
                        setCollectDraft((prev) =>
                          prev ? { ...prev, spaceId: next === "__default__" ? "" : next } : null,
                        )
                      }
                    />
                  </div>
                ) : null}

                <label className="flex flex-col gap-1">
                  <span className="text-caption font-medium text-muted-foreground">
                    {t`Tags (comma-separated)`}
                  </span>
                  <input
                    type="text"
                    value={collectDraft.tagsText}
                    onChange={(e) =>
                      setCollectDraft((prev) =>
                        prev ? { ...prev, tagsText: e.target.value } : null,
                      )
                    }
                    placeholder={t`Graphic design, poster, layout`}
                    className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-caption font-medium text-muted-foreground">
                    {t`Notes`}
                  </span>
                  <textarea
                    rows={2}
                    value={collectDraft.description}
                    onChange={(e) =>
                      setCollectDraft((prev) =>
                        prev ? { ...prev, description: e.target.value } : null,
                      )
                    }
                    placeholder={t`Note why you saved this item for easier search later…`}
                    className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                  />
                </label>

                <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-label text-foreground">
                  <Checkbox
                    checked={collectDraft.autoAnalyze}
                    onCheckedChange={(checked) =>
                      setCollectDraft((prev) =>
                        prev ? { ...prev, autoAnalyze: Boolean(checked) } : null,
                      )
                    }
                  />
                  <span>{t`Auto-run AI analysis after saving (extracts tags & visual prompts)`}</span>
                </label>
              </div>
            </AssetEditorialCard>

            <InlineFieldError
              message={collectSaveError ? humanizeUiError(collectSaveError) : null}
            />

            <div className="flex flex-col gap-2">
              <AssetPrimaryButton type="submit" disabled={savingCollect}>
                {savingCollect ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <BookmarkPlus className="size-4" />
                )}
                <span>
                  {savingCollect ? t`Saving to library…` : t`Confirm Save to Library`}
                </span>
              </AssetPrimaryButton>
              <AssetSecondaryButton
                disabled={savingCollect}
                onClick={() => setCollectDraft(null)}
                className="w-full"
              >
                <span>{t`Cancel`}</span>
              </AssetSecondaryButton>
            </div>
          </form>
        </LoomAssetPreviewModal>
      ) : null}
    </div>
  );
}
