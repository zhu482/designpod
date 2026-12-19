import { Button, Textarea, useConfirm } from "@designpod/canvas-components";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CopyPlus,
  Download,
  Image as ImageIcon,
  LayoutGrid,
  MessageSquareText,
  Minus,
  MoveUpRight,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  Plus,
  Ratio,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Type,
  X,
} from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import type {
  LoomPresentationAspectRatioId,
  LoomPresentationDeck,
  LoomPresentationEditorHandle,
  LoomPresentationLayoutId,
  LoomPresentationSlide,
} from "../presentation";
import {
  buildLayoutSlideBody,
  buildSingleSlideDocument,
  createBlankSlide,
  dispatchPresentationSaved,
  exportPresentationToPptxBase64,
  extractSlideFromSingleDocument,
  getPresentationAspectRatio,
  inlineDeckImagesForPrint,
  mountLoomPresentationEditor,
  PRESENTATION_ASPECT_RATIOS,
  PRESENTATION_LAYOUTS,
  parsePresentationDeck,
  presentationDisplayName,
  resizeSlideBodyHtml,
  serializePresentationDeck,
} from "../presentation";
import type { LoomWebSelectionContext } from "../webpage";
import {
  hasRelativeAssetRefs,
  inlineRelativeAssetsInHtml,
  restoreRelativeAssetsInHtml,
} from "../workspace/inline-relative-assets";
import type { LoomWorkspaceFileSyncPort } from "../workspace/live-focus-sync";
import {
  publishLoomLiveFocusWith,
  startExternalFileWatcherWith,
} from "../workspace/live-focus-sync";
import type { LoomPanelMountHandle, LoomPanelToastAdapter } from "./shared";
import { arrayBufferToBase64Chunked, createReactPanelMount } from "./shared";
import { formatWebSelectionChipLabel } from "./WebDetailWorkspace";

const PRESENTATION_SHAPE_ITEMS = [
  { id: "rect", label: "矩形", labelEn: "Rectangle", shortcut: "R" },
  { id: "ellipse", label: "圆形", labelEn: "Oval", shortcut: "O" },
  { id: "arrow", label: "箭头", labelEn: "Arrow", shortcut: "⇧L" },
  { id: "line", label: "直线", labelEn: "Line", shortcut: "L" },
] as const;

const PRESENTATION_SHAPE_TOOL_IDS = new Set<string>(
  PRESENTATION_SHAPE_ITEMS.map((item) => item.id),
);

const PRESENTATION_BLOCK_ITEMS = [
  {
    id: "heading",
    label: "主标题",
    labelEn: "Heading",
    html: '<h2 style="margin:0;font-size:44px;font-weight:700;line-height:1.2;color:#0f172a;">输入页面主标题</h2>',
    htmlEn:
      '<h2 style="margin:0;font-size:44px;font-weight:700;line-height:1.2;color:#0f172a;">Enter slide headline</h2>',
  },
  {
    id: "paragraph",
    label: "正文段落",
    labelEn: "Paragraph",
    html: '<p style="margin:0;font-size:20px;line-height:1.65;color:#475569;">在这里输入核心观点或补充说明。</p>',
    htmlEn:
      '<p style="margin:0;font-size:20px;line-height:1.65;color:#475569;">Enter key takeaways or supporting details here.</p>',
  },
  {
    id: "bullets",
    label: "要点列表",
    labelEn: "Bullet List",
    html: '<ul style="margin:0;padding-left:24px;font-size:20px;line-height:1.75;color:#334155;"><li>关键要点一</li><li>关键要点二</li><li>关键要点三</li></ul>',
    htmlEn:
      '<ul style="margin:0;padding-left:24px;font-size:20px;line-height:1.75;color:#334155;"><li>Key point one</li><li>Key point two</li><li>Key point three</li></ul>',
  },
  {
    id: "card",
    label: "内容卡片",
    labelEn: "Content Card",
    html: '<div style="padding:24px 28px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0;"><h3 style="margin:0 0 8px;font-size:22px;font-weight:600;color:#0f172a;">卡片标题</h3><p style="margin:0;font-size:16px;line-height:1.6;color:#475569;">简要阐述这部分内容的核心结论。</p></div>',
    htmlEn:
      '<div style="padding:24px 28px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0;"><h3 style="margin:0 0 8px;font-size:22px;font-weight:600;color:#0f172a;">Card Title</h3><p style="margin:0;font-size:16px;line-height:1.6;color:#475569;">Summarize the key takeaway for this section.</p></div>',
  },
  {
    id: "metric",
    label: "数据指标卡",
    labelEn: "Metric Card",
    html: '<div style="padding:24px 28px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0;"><div style="font-size:44px;font-weight:700;line-height:1.1;color:#0f172a;">98.6%</div><div style="margin-top:8px;font-size:15px;color:#64748b;">核心指标说明</div></div>',
    htmlEn:
      '<div style="padding:24px 28px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0;"><div style="font-size:44px;font-weight:700;line-height:1.1;color:#0f172a;">98.6%</div><div style="margin-top:8px;font-size:15px;color:#64748b;">Metric description</div></div>',
  },
  {
    id: "columns",
    label: "两栏内容",
    labelEn: "Two Columns",
    html: '<div style="display:flex;gap:24px;width:100%;"><div style="flex:1;padding:24px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0;"><h3 style="margin:0 0 8px;font-size:20px;font-weight:600;color:#0f172a;">左侧栏</h3><p style="margin:0;font-size:16px;line-height:1.6;color:#475569;">填写第一栏内容。</p></div><div style="flex:1;padding:24px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0;"><h3 style="margin:0 0 8px;font-size:20px;font-weight:600;color:#0f172a;">右侧栏</h3><p style="margin:0;font-size:16px;line-height:1.6;color:#475569;">填写第二栏内容。</p></div></div>',
    htmlEn:
      '<div style="display:flex;gap:24px;width:100%;"><div style="flex:1;padding:24px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0;"><h3 style="margin:0 0 8px;font-size:20px;font-weight:600;color:#0f172a;">Left Column</h3><p style="margin:0;font-size:16px;line-height:1.6;color:#475569;">Enter first column copy.</p></div><div style="flex:1;padding:24px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0;"><h3 style="margin:0 0 8px;font-size:20px;font-weight:600;color:#0f172a;">Right Column</h3><p style="margin:0;font-size:16px;line-height:1.6;color:#475569;">Enter second column copy.</p></div></div>',
  },
  {
    id: "divider",
    label: "分隔线",
    labelEn: "Divider",
    html: '<hr style="border:0;border-top:1px solid #cbd5e1;width:100%;margin:16px 0;" />',
    htmlEn: '<hr style="border:0;border-top:1px solid #cbd5e1;width:100%;margin:16px 0;" />',
  },
] as const;

function renderShapeToolIcon(id: (typeof PRESENTATION_SHAPE_ITEMS)[number]["id"]) {
  if (id === "rect") return <Square size={14} aria-hidden="true" />;
  if (id === "ellipse") return <Circle size={14} aria-hidden="true" />;
  if (id === "arrow") return <MoveUpRight size={14} aria-hidden="true" />;
  return <Minus size={14} aria-hidden="true" />;
}

function resolveSlideViewUrl(): string {
  if (typeof window === "undefined") return "/windcraft/editor/slide-view.html";
  if (window.location.protocol !== "file:") return "/windcraft/editor/slide-view.html";
  try {
    return new URL("./windcraft/editor/slide-view.html", window.location.href).href;
  } catch {
    return "/windcraft/editor/slide-view.html";
  }
}

const SlideStageFrame = React.memo(function SlideStageFrame(props: {
  className?: string | undefined;
  html: string;
  title?: string | undefined;
  tabIndex?: number | undefined;
  ariaHidden?: boolean | undefined;
  style?: React.CSSProperties | undefined;
  /** Defer mounting off-screen thumbnail iframes until scrolled near the rail viewport. */
  lazy?: boolean | undefined;
  /** Pause initial thumbnail iframe mount until main editor has painted first frame. */
  paused?: boolean | undefined;
}) {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);
  const readyRef = React.useRef(false);
  const lastPushedHtmlRef = React.useRef<string>("");
  const htmlRef = React.useRef(props.html);
  htmlRef.current = props.html;

  const [inView, setInView] = React.useState(!props.lazy);

  React.useEffect(() => {
    if (!props.lazy || inView) return;
    const node = hostRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "260px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [props.lazy, inView]);

  const shouldMountFrame = inView && !props.paused;

  const pushHtml = React.useCallback((nextHtml: string) => {
    const win = iframeRef.current?.contentWindow;
    if (!win || !readyRef.current || !nextHtml) return;
    if (nextHtml === lastPushedHtmlRef.current) return;
    lastPushedHtmlRef.current = nextHtml;
    win.postMessage({ type: "loom-slide-render", html: nextHtml }, "*");
  }, []);

  React.useEffect(() => {
    if (!shouldMountFrame) {
      readyRef.current = false;
      lastPushedHtmlRef.current = "";
      return;
    }
    const onMessage = (event: MessageEvent<unknown>) => {
      const iframe = iframeRef.current;
      if (!iframe || event.source !== iframe.contentWindow) return;
      if (
        typeof event.data === "object" &&
        event.data !== null &&
        "type" in event.data &&
        (event.data as { type?: unknown }).type === "loom-slide-view-ready"
      ) {
        readyRef.current = true;
        pushHtml(htmlRef.current);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [pushHtml, shouldMountFrame]);

  React.useEffect(() => {
    if (!shouldMountFrame) return;
    pushHtml(props.html);
  }, [props.html, pushHtml, shouldMountFrame]);

  if (!shouldMountFrame) {
    return (
      <div
        ref={hostRef}
        className={props.className}
        aria-hidden={props.ariaHidden ? "true" : undefined}
        style={{
          ...props.style,
          background: "#f8fafc",
        }}
      />
    );
  }

  return (
    <iframe
      ref={iframeRef}
      className={props.className}
      src={resolveSlideViewUrl()}
      tabIndex={props.tabIndex}
      aria-hidden={props.ariaHidden ? "true" : undefined}
      title={props.title ?? ""}
      style={props.style}
      onLoad={() => {
        readyRef.current = true;
        pushHtml(htmlRef.current);
      }}
    />
  );
});

export function formatSlideSelectionPrompt(
  filePath: string,
  fileName: string,
  slideIndex: number,
  totalSlides: number,
  selection: { tag: string; label: string; text: string; html: string },
  locale?: string | null,
): string {
  const zh = isZhLocale(locale);
  const snippet = selection.html.trim();
  const excerpt = selection.text.trim();
  return [
    zh
      ? `[演示文稿元素：${fileName} (${filePath}) · 第 ${slideIndex + 1}/${totalSlides} 页 · <${selection.tag}> ${selection.label}]`
      : `[Presentation element: ${fileName} (${filePath}) · Slide ${slideIndex + 1}/${totalSlides} · <${selection.tag}> ${selection.label}]`,
    excerpt ? `${zh ? "元素文本：" : "Element text: "}${excerpt}` : "",
    snippet ? `\`\`\`html\n${snippet}\n\`\`\`` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildPresentationScopedPrompt(input: {
  filePath: string;
  fileName: string;
  slideIndex: number;
  totalSlides: number;
  slideTitle?: string;
  outline?: string;
  userPrompt: string;
  selections?: readonly LoomWebSelectionContext[];
  locale?: string | null;
}): string {
  const zh = isZhLocale(input.locale);
  const pageTitlePart = input.slideTitle
    ? zh
      ? `（${input.slideTitle}）`
      : ` (${input.slideTitle})`
    : "";
  const hasSelections = Boolean(input.selections && input.selections.length > 0);
  const firstSelector = input.selections?.[0]?.path?.trim() || "";
  const slideLabel = zh
    ? `第 ${input.slideIndex + 1}/${Math.max(1, input.totalSlides)} 页`
    : `Slide ${input.slideIndex + 1}/${Math.max(1, input.totalSlides)}`;
  const sections: string[] = [
    zh
      ? `[当前演示文稿局部编辑指令 · ${slideLabel}${pageTitlePart} · ${input.fileName} (${input.filePath})]`
      : `[Presentation Targeted Edit · ${slideLabel}${pageTitlePart} · ${input.fileName} (${input.filePath})]`,
    zh
      ? `执行铁律（指哪打哪，严禁重绘整份 PPT）：请仅原地修改当前文件 "${input.filePath}" 的 ${slideLabel}${hasSelections ? "中下方选中的元素" : ""}，绝对不要改动其他页面或新建卡片。调用 \`loom_slides(action="generate", output_path="${input.filePath}", edit_mode="patch"${firstSelector ? `, target_selector="${firstSelector}"` : ""})\`，并在 prompt 中保留 "${slideLabel}" 与下方选中元素的 DOM/HTML 锚点（增删页/调序则用 \`loom_slides(action="update_slide")\`）；严禁手写 \`write_file\` 覆盖整份文件，也严禁设为 rewrite。`
      : `Execution rule (surgical edit only, NEVER redraw the whole deck): Modify ONLY ${slideLabel}${hasSelections ? " (selected element below)" : ""} in "${input.filePath}". Call \`loom_slides(action="generate", output_path="${input.filePath}", edit_mode="patch"${firstSelector ? `, target_selector="${firstSelector}"` : ""})\` preserving "${slideLabel}" and the selected DOM/HTML anchors in prompt (use \`loom_slides(action="update_slide")\` for add/delete/reorder). Never use \`write_file\` to rewrite the whole deck or create a new card.`,
  ];
  if (input.outline) {
    sections.push(`${zh ? "当前目录参考：" : "Deck outline: "}${input.outline}`);
  }
  if (input.selections && input.selections.length > 0) {
    const blocks = input.selections.map((sel, index) => {
      const snippet = sel.html.trim();
      const excerpt = sel.text.trim();
      return [
        zh
          ? `选中元素 ${index + 1}：${formatWebSelectionChipLabel(sel)}（DOM 路径：${sel.path || "root"}）`
          : `Selected element ${index + 1}: ${formatWebSelectionChipLabel(sel)} (DOM path: ${sel.path || "root"})`,
        excerpt ? `${zh ? "元素文本：" : "Element text: "}${excerpt}` : "",
        snippet ? `\`\`\`html\n${snippet}\n\`\`\`` : "",
      ]
        .filter(Boolean)
        .join("\n");
    });
    sections.push(blocks.join("\n\n"));
  }
  sections.push(`${zh ? "修改要求：" : "Requested changes:"}\n${input.userPrompt.trim()}`);
  return sections.join("\n\n");
}

function cloneDeckState(deck: LoomPresentationDeck): LoomPresentationDeck {
  return {
    title: deck.title,
    headMarkup: deck.headMarkup,
    aspectRatio: deck.aspectRatio,
    ...(deck.htmlClassAttr ? { htmlClassAttr: deck.htmlClassAttr } : {}),
    ...(deck.htmlStyleAttr ? { htmlStyleAttr: deck.htmlStyleAttr } : {}),
    ...(deck.htmlThemeAttr ? { htmlThemeAttr: deck.htmlThemeAttr } : {}),
    ...(deck.bodyClassAttr ? { bodyClassAttr: deck.bodyClassAttr } : {}),
    ...(deck.bodyStyleAttr ? { bodyStyleAttr: deck.bodyStyleAttr } : {}),
    ...(deck.stageClassAttr ? { stageClassAttr: deck.stageClassAttr } : {}),
    ...(deck.stageStyleAttr ? { stageStyleAttr: deck.stageStyleAttr } : {}),
    ...(deck.hasDeckStage ? { hasDeckStage: true } : {}),
    ...(deck.bodyScripts && deck.bodyScripts.length > 0 ? { bodyScripts: [...deck.bodyScripts] } : {}),
    slides: deck.slides.map((slide) => ({ ...slide })),
  };
}

function inferImageExtension(file: File): string {
  const typeExt = file.type
    .split("/")[1]
    ?.toLowerCase()
    .replace("jpeg", "jpg")
    .replace("svg+xml", "svg");
  if (typeExt && /^[a-z0-9]{2,5}$/.test(typeExt)) return typeExt;
  const nameExt = file.name.split(".").at(-1)?.toLowerCase();
  if (nameExt && /^[a-z0-9]{2,5}$/.test(nameExt)) return nameExt;
  return "png";
}

function inferImageMimeType(file: File): string {
  if (file.type && file.type.startsWith("image/")) return file.type;
  const ext = inferImageExtension(file);
  if (ext === "jpg") return "image/jpeg";
  if (ext === "svg") return "image/svg+xml";
  return `image/${ext}`;
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatClock(now: Date): string {
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

export interface LoomPresentationWorkspacePort extends LoomWorkspaceFileSyncPort {
  writeBase64File(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
    base64: string;
  }): Promise<unknown>;
  exportHtmlPdf(input: { html: string; defaultName: string }): Promise<{ saved: boolean }>;
  saveBinaryFile(input: {
    defaultName: string;
    extension: string;
    filterName: string;
    base64: string;
  }): Promise<{ saved: boolean }>;
}

export interface LoomPresentationDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  isActive?: boolean | undefined;
  filePath: string;
  fileName: string;
  initialHtml: string;
  theme?: "light" | "dark" | undefined;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  presentationPort: LoomPresentationWorkspacePort;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onAttachSelection?: ((selection: LoomWebSelectionContext) => void) | undefined;
  onSlideScopeChange?:
    | ((scope: {
        slideIndex: number;
        totalSlides: number;
        slideTitle: string;
        outline: string;
        displayTitle: string;
      }) => void)
    | undefined;
  onPresentModeChange?: ((presentMode: boolean) => void) | undefined;
  onFlushSaveReady?: ((flush: (() => Promise<void>) | null) => void) | undefined;
  onSendPagePrompt?: ((prompt: string) => Promise<void> | void) | undefined;
  isAgentRunning?: boolean | undefined;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export function LoomPresentationDetailWorkspace(props: LoomPresentationDetailWorkspaceProps) {
  const isEn = !isZhLocale(props.locale);
  const isActive = props.isActive !== false;

  const initialParsed = React.useMemo(
    () =>
      parsePresentationDeck(
        props.initialHtml,
        presentationDisplayName(props.filePath, props.locale),
        props.locale,
      ),
    // Intentionally seeded once; subsequent prop updates synchronize via effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const workingDeckRef = React.useRef<LoomPresentationDeck>(cloneDeckState(initialParsed));
  const activeSlideDocHtmlRef = React.useRef("");
  const dirtyRef = React.useRef(false);
  const lastSavedDeckHtmlRef = React.useRef(props.initialHtml);
  const lastAppliedInitialHtmlRef = React.useRef(props.initialHtml);
  const saveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightSaveRef = React.useRef<Promise<void> | null>(null);
  const thumbTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const thumbUnlockTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingImageResolverRef = React.useRef<((url: string | null) => void) | null>(null);
  const lastSelfWriteAtRef = React.useRef(0);

  const [deck, setDeck] = React.useState<LoomPresentationDeck>(() => cloneDeckState(initialParsed));
  const [activeSlideId, setActiveSlideId] = React.useState<string>(
    () => initialParsed.slides[0]?.id ?? "slide-1",
  );
  const [internalRawMode, setInternalRawMode] = React.useState(false);
  const [railCollapsed, setRailCollapsed] = React.useState(false);
  const [notesOpen, setNotesOpen] = React.useState(false);
  const [presentMode, setPresentMode] = React.useState(false);
  const [presenterView, setPresenterView] = React.useState(false);
  const [presentScale, setPresentScale] = React.useState(0.75);
  const [nextPreviewScale, setNextPreviewScale] = React.useState(0.26);
  const [thumbScale, setThumbScale] = React.useState(0.125);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [timerRunning, setTimerRunning] = React.useState(true);
  const [clockText, setClockText] = React.useState(() => formatClock(new Date()));
  const [exportingKind, setExportingKind] = React.useState<"pdf" | "pptx" | null>(null);
  const [dropActive, setDropActive] = React.useState(false);
  const [saveState, setSaveState] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [selection, setSelection] = React.useState<LoomWebSelectionContext | null>(null);
  const [dragSlideId, setDragSlideId] = React.useState<string | null>(null);
  const [dragOverSlideId, setDragOverSlideId] = React.useState<string | null>(null);
  const [panelOpen, setPanelOpen] = React.useState(true);
  const [inspectorWidth, setInspectorWidth] = React.useState(288);
  const [activeTool, setActiveTool] = React.useState<string>("move");
  const [editorPainted, setEditorPainted] = React.useState(false);
  const [thumbsUnlocked, setThumbsUnlocked] = React.useState(false);

  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const railListRef = React.useRef<HTMLDivElement | null>(null);
  const playerStageRef = React.useRef<HTMLDivElement | null>(null);
  const nextPreviewRef = React.useRef<HTMLDivElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const handleRef = React.useRef<LoomPresentationEditorHandle | null>(null);
  const mountedKeyRef = React.useRef("");
  const activeSlideEditedRef = React.useRef(false);
  const thumbDocCacheRef = React.useRef<{
    deckSig: string;
    bySlideKey: Map<string, string>;
  }>({ deckSig: "", bySlideKey: new Map() });
  const assetCacheRef = React.useRef(new Map<string, string>());
  const reverseAssetMapRef = React.useRef(new Map<string, string>());
  const inlineSeqRef = React.useRef(0);
  const pendingBgHydrateRef = React.useRef<{
    agentId: string;
    filePath: string;
    rawHtml: string;
    seq: number;
  } | null>(null);

  const activeSlideIdRef = React.useRef(activeSlideId);
  const activeToolRef = React.useRef(activeTool);
  const presentModeRef = React.useRef(presentMode);
  const presenterViewRef = React.useRef(presenterView);
  const timerRunningRef = React.useRef(timerRunning);
  const saveStateRef = React.useRef(saveState);
  const propsRef = React.useRef(props);

  activeSlideIdRef.current = activeSlideId;
  activeToolRef.current = activeTool;
  presentModeRef.current = presentMode;
  presenterViewRef.current = presenterView;
  timerRunningRef.current = timerRunning;
  saveStateRef.current = saveState;
  propsRef.current = props;

  const rawMode = props.rawMode ?? internalRawMode;

  const slides = deck.slides;
  const activeIndex = React.useMemo(() => {
    const idx = slides.findIndex((slide) => slide.id === activeSlideId);
    return idx >= 0 ? idx : 0;
  }, [activeSlideId, slides]);
  const activeSlide: LoomPresentationSlide | undefined = slides[activeIndex];
  const nextSlide: LoomPresentationSlide | undefined = slides[activeIndex + 1];
  const activeRatio = getPresentationAspectRatio(deck.aspectRatio);
  const stageWidth = activeRatio.width;
  const stageHeight = activeRatio.height;
  const stageSizeRef = React.useRef({ width: stageWidth, height: stageHeight });
  stageSizeRef.current = { width: stageWidth, height: stageHeight };

  const displayDeckTitle = React.useMemo(() => {
    const raw = deck.title?.trim() ?? "";
    if (
      raw &&
      raw !== "PPT" &&
      raw !== "Untitled" &&
      raw !== "Untitled presentation" &&
      raw !== "未命名演示" &&
      raw !== "未命名演示文稿" &&
      !/^canvas-ppt-[a-z0-9_-]+$/i.test(raw)
    ) {
      return raw;
    }
    return props.fileName;
  }, [deck.title, props.fileName]);

  const syncActiveHtmlIntoWorkingDeck = React.useCallback(() => {
    const docHtml = activeSlideDocHtmlRef.current;
    if (!docHtml) return;
    const currentId = activeSlideIdRef.current;
    const index = workingDeckRef.current.slides.findIndex((slide) => slide.id === currentId);
    if (index < 0) return;
    const current = workingDeckRef.current.slides[index];
    if (!current) return;
    workingDeckRef.current.slides[index] = extractSlideFromSingleDocument(
      docHtml,
      current,
      index,
      propsRef.current.locale,
    );
    activeSlideEditedRef.current = false;
  }, []);

  const commitDeckSignal = React.useCallback(() => {
    setDeck(cloneDeckState(workingDeckRef.current));
  }, []);

  const persistDeck = React.useCallback(async (): Promise<void> => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (inFlightSaveRef.current) {
      await inFlightSaveRef.current;
      if (!dirtyRef.current) return;
    }
    syncActiveHtmlIntoWorkingDeck();
    const serializedRaw = serializePresentationDeck(
      workingDeckRef.current,
      propsRef.current.locale,
    );
    const serialized = restoreRelativeAssetsInHtml(serializedRaw, reverseAssetMapRef.current);
    dirtyRef.current = false;

    if (serialized === lastSavedDeckHtmlRef.current) {
      setSaveState("saved");
      return;
    }

    const latest = propsRef.current;
    if (latest.readOnly) {
      latest.toast?.error?.(
        pickLocaleText(
          latest.locale,
          "当前为只读权限，无法修改共享演示文稿",
          "Read-only permission: cannot modify shared presentation",
        ),
      );
      setSaveState("error");
      return;
    }
    setSaveState("saving");
    const targetAgentId = latest.agentId;
    const targetServerId = latest.serverId;
    const targetPath = latest.filePath;
    const promise = (async () => {
      try {
        lastSelfWriteAtRef.current = Date.now();
        await latest.presentationPort.writeFile({
          agentId: targetAgentId,
          ...(targetServerId !== undefined ? { serverId: targetServerId } : {}),
          path: targetPath,
          text: serialized,
        });
        lastSavedDeckHtmlRef.current = serialized;
        setSaveState("saved");
        dispatchPresentationSaved({
          agentId: targetAgentId,
          path: targetPath,
          savedAt: Date.now(),
        });
        propsRef.current.onSaved?.();
      } catch {
        dirtyRef.current = true;
        setSaveState("error");
      } finally {
        inFlightSaveRef.current = null;
      }
    })();
    inFlightSaveRef.current = promise;
    await promise;
  }, [syncActiveHtmlIntoWorkingDeck]);

  const scheduleSave = React.useCallback(() => {
    dirtyRef.current = true;
    setSaveState("saving");
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void persistDeck();
    }, 600);
  }, [persistDeck]);

  const scheduleThumbSync = React.useCallback(() => {
    if (thumbTimerRef.current !== null) clearTimeout(thumbTimerRef.current);
    thumbTimerRef.current = setTimeout(() => {
      thumbTimerRef.current = null;
      syncActiveHtmlIntoWorkingDeck();
      commitDeckSignal();
    }, 350);
  }, [commitDeckSignal, syncActiveHtmlIntoWorkingDeck]);

  const flushSave = React.useCallback(async () => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (thumbTimerRef.current !== null) {
      clearTimeout(thumbTimerRef.current);
      thumbTimerRef.current = null;
    }
    syncActiveHtmlIntoWorkingDeck();
    commitDeckSignal();
    if (dirtyRef.current || inFlightSaveRef.current) {
      await persistDeck();
    }
  }, [commitDeckSignal, persistDeck, syncActiveHtmlIntoWorkingDeck]);

  const saveImageFileToWorkspace = React.useCallback(async (file: File): Promise<string> => {
    const latest = propsRef.current;
    if (latest.readOnly) {
      latest.toast?.error?.(
        pickLocaleText(
          latest.locale,
          "当前为只读权限，无法上传图片到共享演示文稿",
          "Read-only permission: cannot upload images to shared presentation",
        ),
      );
      throw new Error("read-only");
    }
    const ext = inferImageExtension(file);
    const mime = inferImageMimeType(file);
    const relativePath = `inputs/ppt-img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
    const base64 = arrayBufferToBase64Chunked(await file.arrayBuffer());
    // Archive locally in workspace (best effort) while returning a self-contained data URL
    // so <iframe sandbox="allow-scripts"> can always render it without cross-origin cookie failures.
    void latest.presentationPort
      .writeBase64File({
        agentId: latest.agentId,
        ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
        path: relativePath,
        base64,
      })
      .catch(() => undefined);
    return `data:${mime};base64,${base64}`;
  }, []);

  const pickLocalImageUrl = React.useCallback((): Promise<string | null> => {
    const inputEl = fileInputRef.current;
    if (!inputEl) return Promise.resolve(null);
    if (pendingImageResolverRef.current) {
      pendingImageResolverRef.current(null);
      pendingImageResolverRef.current = null;
    }
    return new Promise<string | null>((resolve) => {
      pendingImageResolverRef.current = resolve;
      const onWindowFocus = () => {
        setTimeout(() => {
          if (pendingImageResolverRef.current === resolve) {
            pendingImageResolverRef.current = null;
            resolve(null);
          }
        }, 1200);
      };
      window.addEventListener("focus", onWindowFocus, { once: true });
      inputEl.click();
    });
  }, []);

  const handlePickedImageFile = async (file: File | undefined) => {
    const resolver = pendingImageResolverRef.current;
    pendingImageResolverRef.current = null;
    if (!file) {
      resolver?.(null);
      return;
    }
    try {
      const url = await saveImageFileToWorkspace(file);
      if (resolver) {
        resolver(url);
      } else {
        handleRef.current?.insertImage(url);
      }
      props.toast?.success?.(isEn ? "Image inserted" : "图片已插入当前页");
    } catch {
      resolver?.(null);
      props.toast?.error?.(isEn ? "Failed to insert image" : "插入图片失败");
    }
  };

  const handleInsertLocalImageButton = async () => {
    const url = await pickLocalImageUrl();
    if (!url) return;
    handleRef.current?.insertImage(url);
  };

  const mountEditorForDeck = React.useCallback(
    (agentId: string, filePath: string, initialHtml: string) => {
      const el = mountRef.current;
      if (!el) return;
      inlineSeqRef.current += 1;
      handleRef.current?.unmount();
      handleRef.current = null;
      mountedKeyRef.current = `${agentId}::${filePath}`;
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (thumbTimerRef.current !== null) {
        clearTimeout(thumbTimerRef.current);
        thumbTimerRef.current = null;
      }
      if (thumbUnlockTimerRef.current !== null) {
        clearTimeout(thumbUnlockTimerRef.current);
        thumbUnlockTimerRef.current = null;
      }

      const locale = propsRef.current.locale;
      const displayName = presentationDisplayName(filePath, locale);
      const parsedDeck = cloneDeckState(parsePresentationDeck(initialHtml, displayName, locale));
      const firstSlide = parsedDeck.slides[0] ?? createBlankSlide(0, undefined, "", locale);
      if (parsedDeck.slides.length === 0) {
        parsedDeck.slides = [firstSlide];
      }
      workingDeckRef.current = parsedDeck;
      lastSavedDeckHtmlRef.current = initialHtml;
      dirtyRef.current = false;
      activeSlideEditedRef.current = false;

      setDeck(cloneDeckState(parsedDeck));
      setActiveSlideId(firstSlide.id);
      activeSlideIdRef.current = firstSlide.id;
      setSaveState("idle");
      setSelection(null);
      setActiveTool("move");
      setPanelOpen(true);
      setInspectorWidth(288);
      setEditorPainted(false);
      setThumbsUnlocked(false);
      const initialSlideDoc = buildSingleSlideDocument(parsedDeck, firstSlide);
      activeSlideDocHtmlRef.current = initialSlideDoc;
      const initialRatio = getPresentationAspectRatio(parsedDeck.aspectRatio);
      const needsFirstSlideInline = hasRelativeAssetRefs(initialSlideDoc);
      const needsFullDeckInline = parsedDeck.slides.length > 1 && hasRelativeAssetRefs(initialHtml);
      const initialInlineSeq =
        needsFirstSlideInline || needsFullDeckInline ? ++inlineSeqRef.current : 0;
      pendingBgHydrateRef.current = needsFullDeckInline
        ? { agentId, filePath, rawHtml: initialHtml, seq: initialInlineSeq }
        : null;
      const resolveInitialSlideHtml = needsFirstSlideInline
        ? async () => {
            const hydratedFirstSlide = await inlineRelativeAssetsInHtml(initialSlideDoc, {
              agentId,
              filePath,
              ...(propsRef.current.serverId !== undefined
                ? { serverId: propsRef.current.serverId }
                : {}),
              dataUrlCache: assetCacheRef.current,
              reverseMap: reverseAssetMapRef.current,
            });
            if (
              initialInlineSeq !== inlineSeqRef.current ||
              mountedKeyRef.current !== `${agentId}::${filePath}` ||
              dirtyRef.current
            ) {
              return activeSlideDocHtmlRef.current || initialSlideDoc;
            }
            if (hydratedFirstSlide !== initialSlideDoc) {
              const first = workingDeckRef.current.slides[0];
              if (first && first.id === firstSlide.id) {
                workingDeckRef.current.slides[0] = extractSlideFromSingleDocument(
                  hydratedFirstSlide,
                  first,
                  0,
                  propsRef.current.locale,
                );
                if (activeSlideIdRef.current === firstSlide.id) {
                  activeSlideDocHtmlRef.current = hydratedFirstSlide;
                }
                setDeck(cloneDeckState(workingDeckRef.current));
              }
              return hydratedFirstSlide;
            }
            return initialSlideDoc;
          }
        : undefined;

      const kickBackgroundDeckHydration = () => {
        const pending = pendingBgHydrateRef.current;
        if (!pending) return;
        pendingBgHydrateRef.current = null;
        void (async () => {
          const hydrated = await inlineRelativeAssetsInHtml(pending.rawHtml, {
            agentId: pending.agentId,
            filePath: pending.filePath,
            ...(propsRef.current.serverId !== undefined
              ? { serverId: propsRef.current.serverId }
              : {}),
            dataUrlCache: assetCacheRef.current,
            reverseMap: reverseAssetMapRef.current,
          });
          if (
            pending.seq !== inlineSeqRef.current ||
            mountedKeyRef.current !== `${pending.agentId}::${pending.filePath}` ||
            dirtyRef.current
          ) {
            return;
          }
          if (hydrated !== pending.rawHtml) {
            const latest = propsRef.current;
            const reparsed = cloneDeckState(
              parsePresentationDeck(
                hydrated,
                presentationDisplayName(pending.filePath, latest.locale),
                latest.locale,
              ),
            );
            if (reparsed.slides.length === 0) return;
            const activeId = activeSlideIdRef.current;
            const mergedSlides = reparsed.slides.map((slide, idx) => {
              const existing = workingDeckRef.current.slides[idx];
              if (!existing) return slide;
              // Keep the active slide untouched if the user already started editing it or it was already hydrated.
              if (existing.id === activeId && activeSlideEditedRef.current) {
                return existing;
              }
              return { ...slide, id: existing.id };
            });
            const mergedDeck: LoomPresentationDeck = { ...reparsed, slides: mergedSlides };
            workingDeckRef.current = mergedDeck;
            setDeck(cloneDeckState(mergedDeck));
            // Only push to editor if the currently active slide still had relative asset refs (e.g. user jumped to slide 3 before background hydration finished).
            if (
              !activeSlideEditedRef.current &&
              hasRelativeAssetRefs(activeSlideDocHtmlRef.current)
            ) {
              const activeTarget = mergedDeck.slides.find((s) => s.id === activeId);
              if (activeTarget) {
                const nextDoc = buildSingleSlideDocument(mergedDeck, activeTarget);
                if (nextDoc !== activeSlideDocHtmlRef.current) {
                  activeSlideDocHtmlRef.current = nextDoc;
                  handleRef.current?.loadSlide(nextDoc);
                }
              }
            }
          }
        })();
      };

      thumbUnlockTimerRef.current = setTimeout(() => {
        thumbUnlockTimerRef.current = null;
        setThumbsUnlocked(true);
        kickBackgroundDeckHydration();
      }, 1800);

      handleRef.current = mountLoomPresentationEditor(el, {
        agentId,
        filePath,
        title: displayName,
        initialSlideHtml: initialSlideDoc,
        ...(resolveInitialSlideHtml ? { resolveInitialSlideHtml } : {}),
        slideSize: { width: initialRatio.width, height: initialRatio.height },
        ...(propsRef.current.theme ? { theme: propsRef.current.theme } : {}),
        ...(propsRef.current.locale ? { locale: propsRef.current.locale } : {}),
        onPickImage: pickLocalImageUrl,
        onPanelLayoutChange: (layout) => {
          setPanelOpen(layout.open);
          setInspectorWidth(layout.open ? layout.width : 0);
        },
        onToolChange: (tool) => setActiveTool(tool),
        onSelectionChange: (nextSelection) => setSelection(nextSelection),
        onSendSelectionToAi: (targetSelection) => {
          void (async () => {
            if (dirtyRef.current || inFlightSaveRef.current) {
              await persistDeck();
            }
            const latest = propsRef.current;
            const en = !isZhLocale(latest.locale);
            if (latest.onAttachSelection) {
              latest.onAttachSelection(targetSelection);
            } else {
              const currentIdx = Math.max(
                0,
                workingDeckRef.current.slides.findIndex(
                  (slide) => slide.id === activeSlideIdRef.current,
                ),
              );
              latest.onStageText(
                formatSlideSelectionPrompt(
                  latest.filePath,
                  latest.fileName,
                  currentIdx,
                  workingDeckRef.current.slides.length || 1,
                  targetSelection,
                  latest.locale,
                ),
              );
            }
            latest.toast?.success?.(
              en ? "Element added to input below" : "已将所选元素填入下方输入框",
            );
          })();
        },
        onSlideHtmlChange: (nextSlideHtml) => {
          if (nextSlideHtml === activeSlideDocHtmlRef.current) return;
          activeSlideDocHtmlRef.current = nextSlideHtml;
          activeSlideEditedRef.current = true;
          scheduleThumbSync();
          scheduleSave();
        },
        onPainted: () => {
          if (thumbUnlockTimerRef.current !== null) {
            clearTimeout(thumbUnlockTimerRef.current);
            thumbUnlockTimerRef.current = null;
          }
          setEditorPainted(true);
          setThumbsUnlocked(true);
          kickBackgroundDeckHydration();
        },
      });
    },
    [persistDeck, pickLocalImageUrl, scheduleSave, scheduleThumbSync],
  );

  const selectSlide = React.useCallback(
    (slideId: string) => {
      if (slideId === activeSlideIdRef.current && !presentModeRef.current) return;
      const hadPendingEdits = activeSlideEditedRef.current || thumbTimerRef.current !== null;
      if (hadPendingEdits) {
        if (thumbTimerRef.current !== null) {
          clearTimeout(thumbTimerRef.current);
          thumbTimerRef.current = null;
        }
        syncActiveHtmlIntoWorkingDeck();
      }
      const target = workingDeckRef.current.slides.find((slide) => slide.id === slideId);
      if (!target) return;
      const nextDoc = buildSingleSlideDocument(workingDeckRef.current, target);
      activeSlideDocHtmlRef.current = nextDoc;
      activeSlideIdRef.current = target.id;
      activeSlideEditedRef.current = false;
      setActiveSlideId(target.id);
      setSelection(null);
      if (hadPendingEdits) {
        commitDeckSignal();
      }
      handleRef.current?.loadSlide(nextDoc);
    },
    [commitDeckSignal, syncActiveHtmlIntoWorkingDeck],
  );

  const stepSlide = React.useCallback(
    (delta: number) => {
      const list = workingDeckRef.current.slides;
      if (list.length === 0) return;
      const current = Math.max(
        0,
        list.findIndex((slide) => slide.id === activeSlideIdRef.current),
      );
      const nextIdx = Math.min(list.length - 1, Math.max(0, current + delta));
      const target = list[nextIdx];
      if (target && target.id !== activeSlideIdRef.current) {
        selectSlide(target.id);
      }
    },
    [selectSlide],
  );

  const addSlideWithLayout = (layoutId: LoomPresentationLayoutId) => {
    syncActiveHtmlIntoWorkingDeck();
    const currentIndex = Math.max(
      0,
      workingDeckRef.current.slides.findIndex((slide) => slide.id === activeSlideIdRef.current),
    );
    const insertAt = currentIndex + 1;
    const bodyHtml = buildLayoutSlideBody(
      layoutId,
      workingDeckRef.current.aspectRatio,
      props.locale,
    );
    const nextSlideItem = createBlankSlide(insertAt, bodyHtml, "", props.locale);
    workingDeckRef.current.slides.splice(insertAt, 0, nextSlideItem);
    const nextDoc = buildSingleSlideDocument(workingDeckRef.current, nextSlideItem);
    activeSlideDocHtmlRef.current = nextDoc;
    activeSlideIdRef.current = nextSlideItem.id;
    setActiveSlideId(nextSlideItem.id);
    setSelection(null);
    commitDeckSignal();
    handleRef.current?.loadSlide(nextDoc);
    void persistDeck();
  };

  const applyAspectRatio = (ratioId: LoomPresentationAspectRatioId) => {
    syncActiveHtmlIntoWorkingDeck();
    const ratio = getPresentationAspectRatio(ratioId);
    if (workingDeckRef.current.aspectRatio === ratio.id) return;
    workingDeckRef.current.aspectRatio = ratio.id;
    workingDeckRef.current.slides = workingDeckRef.current.slides.map((slide) => ({
      ...slide,
      bodyHtml: resizeSlideBodyHtml(slide.bodyHtml, ratio.width, ratio.height),
    }));
    stageSizeRef.current = { width: ratio.width, height: ratio.height };
    const currentSlide =
      workingDeckRef.current.slides.find((slide) => slide.id === activeSlideIdRef.current) ??
      workingDeckRef.current.slides[0];
    handleRef.current?.setSlideSize(ratio.width, ratio.height);
    if (currentSlide) {
      const nextDoc = buildSingleSlideDocument(workingDeckRef.current, currentSlide);
      activeSlideDocHtmlRef.current = nextDoc;
      handleRef.current?.loadSlide(nextDoc);
    }
    setSelection(null);
    commitDeckSignal();
    void persistDeck();
  };

  const duplicateSlide = (slideId: string) => {
    syncActiveHtmlIntoWorkingDeck();
    const index = workingDeckRef.current.slides.findIndex((slide) => slide.id === slideId);
    if (index < 0) return;
    const source = workingDeckRef.current.slides[index];
    if (!source) return;
    const copy = createBlankSlide(index + 1, source.bodyHtml, source.notes, props.locale);
    copy.classAttr = source.classAttr;
    copy.styleAttr = source.styleAttr;
    workingDeckRef.current.slides.splice(index + 1, 0, copy);
    workingDeckRef.current.slides = workingDeckRef.current.slides.map((slide) => ({ ...slide }));
    const nextDoc = buildSingleSlideDocument(workingDeckRef.current, copy);
    activeSlideDocHtmlRef.current = nextDoc;
    activeSlideIdRef.current = copy.id;
    setActiveSlideId(copy.id);
    setSelection(null);
    commitDeckSignal();
    handleRef.current?.loadSlide(nextDoc);
    void persistDeck();
  };

  const { confirm, dialog: confirmDialog } = useConfirm(isEn ? "Cancel" : "取消", props.locale);

  const deleteSlide = async (slideId: string) => {
    if (workingDeckRef.current.slides.length <= 1) return;
    const index = workingDeckRef.current.slides.findIndex((slide) => slide.id === slideId);
    if (index < 0) return;
    const ok = await confirm({
      title: isEn ? `Delete slide ${index + 1}?` : `删除第 ${index + 1} 页幻灯片？`,
      description: isEn
        ? "This slide will be permanently removed from the presentation and cannot be undone."
        : "删除后该页内容将从演示文稿中永久移除，无法撤销。",
      confirmLabel: isEn ? "Delete" : "确认删除",
    });
    if (!ok) return;
    syncActiveHtmlIntoWorkingDeck();
    const currentIndex = workingDeckRef.current.slides.findIndex((slide) => slide.id === slideId);
    if (currentIndex < 0) return;
    workingDeckRef.current.slides.splice(currentIndex, 1);
    workingDeckRef.current.slides = workingDeckRef.current.slides.map((slide) => ({ ...slide }));
    if (slideId === activeSlideIdRef.current) {
      const fallback =
        workingDeckRef.current.slides[
          Math.min(currentIndex, workingDeckRef.current.slides.length - 1)
        ] ?? workingDeckRef.current.slides[0];
      if (fallback) {
        const nextDoc = buildSingleSlideDocument(workingDeckRef.current, fallback);
        activeSlideDocHtmlRef.current = nextDoc;
        activeSlideIdRef.current = fallback.id;
        setActiveSlideId(fallback.id);
        setSelection(null);
        handleRef.current?.loadSlide(nextDoc);
      }
    }
    commitDeckSignal();
    void persistDeck();
  };

  const reorderSlide = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    syncActiveHtmlIntoWorkingDeck();
    const fromIndex = workingDeckRef.current.slides.findIndex((slide) => slide.id === fromId);
    const toIndex = workingDeckRef.current.slides.findIndex((slide) => slide.id === toId);
    if (fromIndex < 0 || toIndex < 0) return;
    const [moved] = workingDeckRef.current.slides.splice(fromIndex, 1);
    if (!moved) return;
    workingDeckRef.current.slides.splice(toIndex, 0, moved);
    workingDeckRef.current.slides = workingDeckRef.current.slides.map((slide) => ({ ...slide }));
    commitDeckSignal();
    void persistDeck();
  };

  const updateActiveSlideNotes = (value: string) => {
    const currentId = activeSlideIdRef.current;
    const index = workingDeckRef.current.slides.findIndex((slide) => slide.id === currentId);
    if (index < 0) return;
    const current = workingDeckRef.current.slides[index];
    if (!current || current.notes === value) return;
    workingDeckRef.current.slides[index] = { ...current, notes: value };
    commitDeckSignal();
    scheduleSave();
  };

  const measureThumbScale = React.useCallback(() => {
    const rail = railListRef.current;
    if (!rail) return;
    const card = rail.querySelector<HTMLElement>(".loom-ppt-thumb-frame");
    const width = card?.clientWidth ?? 0;
    if (width > 0) {
      setThumbScale(width / stageSizeRef.current.width);
    }
  }, []);

  const measurePresentScale = React.useCallback(() => {
    const { width: stageW, height: stageH } = stageSizeRef.current;
    const stageEl = playerStageRef.current;
    if (stageEl) {
      const padW = presenterViewRef.current ? 36 : 64;
      const padH = presenterViewRef.current ? 32 : 48;
      const availW = Math.max(280, stageEl.clientWidth - padW);
      const availH = Math.max(160, stageEl.clientHeight - padH);
      const scale = Math.min(availW / stageW, availH / stageH);
      setPresentScale(Math.max(0.18, Math.min(2, scale)));
    }
    const nextEl = nextPreviewRef.current;
    if (nextEl) {
      const availW = Math.max(120, nextEl.clientWidth);
      const availH = Math.max(70, nextEl.clientHeight);
      setNextPreviewScale(Math.min(availW / stageW, availH / stageH));
    }
  }, []);

  React.useEffect(() => {
    mountEditorForDeck(
      propsRef.current.agentId,
      propsRef.current.filePath,
      propsRef.current.initialHtml,
    );

    let railObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && railListRef.current) {
      railObserver = new ResizeObserver(() => measureThumbScale());
      railObserver.observe(railListRef.current);
      measureThumbScale();
    }

    const handlePresentKeyDown = (event: KeyboardEvent) => {
      if (propsRef.current.isActive === false) return;
      if (!presentModeRef.current) {
        if (event.key === "Escape" && activeToolRef.current !== "move") {
          event.preventDefault();
          handleRef.current?.setTool("move");
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setPresentMode(false);
        return;
      }
      if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        setPresenterView((prev) => !prev);
        return;
      }
      if (event.key === "ArrowRight" || event.key === "PageDown" || event.key === " ") {
        event.preventDefault();
        stepSlide(1);
        return;
      }
      if (event.key === "ArrowLeft" || event.key === "PageUp") {
        event.preventDefault();
        stepSlide(-1);
      }
    };

    const handleForwardedPresentKey = (event: MessageEvent<unknown>) => {
      if (propsRef.current.isActive === false || !presentModeRef.current) return;
      if (
        typeof event.data === "object" &&
        event.data !== null &&
        (event.data as { type?: unknown }).type === "loom-slide-keydown"
      ) {
        const key = String((event.data as { key?: unknown }).key || "");
        if (key === "Escape") setPresentMode(false);
        else if (key === "ArrowRight" || key === "PageDown") stepSlide(1);
        else if (key === "ArrowLeft" || key === "PageUp") stepSlide(-1);
      }
    };
    window.addEventListener("message", handleForwardedPresentKey);

    const stopWatch = startExternalFileWatcherWith(propsRef.current.presentationPort, {
      agentId: () => propsRef.current.agentId,
      serverId: () => propsRef.current.serverId,
      filePath: () => propsRef.current.filePath,
      isLocallyBusy: () =>
        dirtyRef.current || saveStateRef.current === "saving" || inFlightSaveRef.current !== null,
      getLastSelfWriteAt: () => lastSelfWriteAtRef.current,
      getCurrentContent: () => lastSavedDeckHtmlRef.current,
      onExternalContent: (freshHtml) => {
        const latest = propsRef.current;
        const applyFresh = (resolvedHtml: string) => {
          if (mountedKeyRef.current !== `${latest.agentId}::${latest.filePath}`) return;
          const displayName = presentationDisplayName(latest.filePath, latest.locale);
          const parsed = cloneDeckState(
            parsePresentationDeck(resolvedHtml, displayName, latest.locale),
          );
          if (parsed.slides.length === 0) return;
          const prevIdx = Math.max(
            0,
            workingDeckRef.current.slides.findIndex(
              (slide) => slide.id === activeSlideIdRef.current,
            ),
          );
          const nextSlideItem =
            parsed.slides.find((slide) => slide.id === activeSlideIdRef.current) ??
            parsed.slides[Math.min(prevIdx, parsed.slides.length - 1)] ??
            parsed.slides[0];
          if (!nextSlideItem) return;
          workingDeckRef.current = parsed;
          lastSavedDeckHtmlRef.current = freshHtml;
          dirtyRef.current = false;
          activeSlideEditedRef.current = false;
          setDeck(cloneDeckState(parsed));
          activeSlideIdRef.current = nextSlideItem.id;
          setActiveSlideId(nextSlideItem.id);
          const nextDoc = buildSingleSlideDocument(parsed, nextSlideItem);
          activeSlideDocHtmlRef.current = nextDoc;
          const nextRatio = getPresentationAspectRatio(parsed.aspectRatio);
          stageSizeRef.current = { width: nextRatio.width, height: nextRatio.height };
          handleRef.current?.setSlideSize(nextRatio.width, nextRatio.height);
          handleRef.current?.loadSlide(nextDoc);
          dispatchPresentationSaved({
            agentId: latest.agentId,
            path: latest.filePath,
            savedAt: Date.now(),
          });
        };
        if (!hasRelativeAssetRefs(freshHtml)) {
          applyFresh(freshHtml);
          return;
        }
        const seq = ++inlineSeqRef.current;
        void inlineRelativeAssetsInHtml(freshHtml, {
          agentId: latest.agentId,
          filePath: latest.filePath,
          ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          dataUrlCache: assetCacheRef.current,
          reverseMap: reverseAssetMapRef.current,
        }).then((hydrated) => {
          if (seq !== inlineSeqRef.current) return;
          applyFresh(hydrated);
        });
      },
    });

    window.addEventListener("keydown", handlePresentKeyDown);

    return () => {
      stopWatch();
      window.removeEventListener("keydown", handlePresentKeyDown);
      window.removeEventListener("message", handleForwardedPresentKey);
      if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
      if (thumbTimerRef.current !== null) clearTimeout(thumbTimerRef.current);
      if (thumbUnlockTimerRef.current !== null) clearTimeout(thumbUnlockTimerRef.current);
      railObserver?.disconnect();
      handleRef.current?.unmount();
      handleRef.current = null;
      mountedKeyRef.current = "";
    };
  }, [measureThumbScale, mountEditorForDeck, stepSlide]);

  React.useEffect(() => {
    if (!isActive) return;
    propsRef.current.onFlushSaveReady?.(flushSave);
    return () => {
      propsRef.current.onFlushSaveReady?.(null);
    };
  }, [flushSave, isActive]);

  React.useEffect(() => {
    if (props.theme) handleRef.current?.setTheme(props.theme);
  }, [props.theme]);

  React.useEffect(() => {
    if (props.locale) handleRef.current?.setLocale(props.locale);
  }, [props.locale]);

  React.useEffect(() => {
    const nextKey = `${props.agentId}::${props.filePath}`;
    if (!mountRef.current) return;
    if (nextKey !== mountedKeyRef.current) {
      setInternalRawMode(false);
      propsRef.current.onRawModeChange?.(false);
      setPresentMode(false);
      lastAppliedInitialHtmlRef.current = props.initialHtml;
      mountEditorForDeck(props.agentId, props.filePath, props.initialHtml);
      return;
    }
    if (
      !props.initialHtml ||
      props.initialHtml === lastAppliedInitialHtmlRef.current ||
      props.initialHtml === lastSavedDeckHtmlRef.current
    ) {
      return;
    }
    lastAppliedInitialHtmlRef.current = props.initialHtml;
    lastSavedDeckHtmlRef.current = props.initialHtml;
    const targetAgentId = props.agentId;
    const targetFilePath = props.filePath;
    const targetLocale = props.locale;
    const targetRawHtml = props.initialHtml;
    const applyReparsed = (resolvedHtml: string) => {
      if (mountedKeyRef.current !== `${targetAgentId}::${targetFilePath}`) return;
      const prevSlideId = activeSlideIdRef.current;
      const prevIndex = workingDeckRef.current.slides.findIndex(
        (slide) => slide.id === prevSlideId,
      );
      const reparsed = cloneDeckState(
        parsePresentationDeck(
          resolvedHtml,
          presentationDisplayName(targetFilePath, targetLocale),
          targetLocale,
        ),
      );
      workingDeckRef.current = reparsed;
      activeSlideEditedRef.current = false;
      const nextSlideItem =
        reparsed.slides.find((slide) => slide.id === prevSlideId) ??
        reparsed.slides[Math.max(0, prevIndex)] ??
        reparsed.slides[0];
      const nextRatio = getPresentationAspectRatio(reparsed.aspectRatio);
      stageSizeRef.current = { width: nextRatio.width, height: nextRatio.height };
      handleRef.current?.setSlideSize(nextRatio.width, nextRatio.height);
      if (nextSlideItem) {
        const nextDoc = buildSingleSlideDocument(reparsed, nextSlideItem);
        activeSlideDocHtmlRef.current = nextDoc;
        activeSlideIdRef.current = nextSlideItem.id;
        setActiveSlideId(nextSlideItem.id);
        handleRef.current?.loadSlide(nextDoc);
      }
      setDeck(cloneDeckState(reparsed));
    };
    if (!hasRelativeAssetRefs(targetRawHtml)) {
      applyReparsed(targetRawHtml);
      return;
    }
    const seq = ++inlineSeqRef.current;
    void inlineRelativeAssetsInHtml(targetRawHtml, {
      agentId: targetAgentId,
      filePath: targetFilePath,
      ...(propsRef.current.serverId !== undefined ? { serverId: propsRef.current.serverId } : {}),
      dataUrlCache: assetCacheRef.current,
      reverseMap: reverseAssetMapRef.current,
    }).then((hydrated) => {
      if (seq !== inlineSeqRef.current) return;
      applyReparsed(hydrated);
    });
  }, [mountEditorForDeck, props.agentId, props.filePath, props.initialHtml, props.locale]);

  React.useEffect(() => {
    if (!isActive) return;
    propsRef.current.onPresentModeChange?.(presentMode);
  }, [isActive, presentMode]);

  React.useEffect(() => {
    if (!isActive) return;
    const idx = Math.max(0, activeIndex);
    const total = slides.length || 1;
    const outline = slides.map((item, i) => `${i + 1}. ${item.title}`).join(" / ");
    propsRef.current.onSlideScopeChange?.({
      slideIndex: idx,
      totalSlides: total,
      slideTitle: activeSlide?.title ?? "",
      outline,
      displayTitle: displayDeckTitle,
    });
  }, [activeIndex, activeSlide?.title, displayDeckTitle, isActive, slides]);

  React.useEffect(() => {
    if (railCollapsed) return;
    const frame = requestAnimationFrame(() => measureThumbScale());
    return () => cancelAnimationFrame(frame);
  }, [measureThumbScale, railCollapsed, slides.length, stageWidth, stageHeight]);

  React.useEffect(() => {
    if (!presentMode) return;
    const frame = requestAnimationFrame(() => measurePresentScale());
    return () => cancelAnimationFrame(frame);
  }, [measurePresentScale, presentMode, stageWidth, stageHeight]);

  React.useEffect(() => {
    if (!presentMode) return;
    const interval = setInterval(() => {
      setClockText(formatClock(new Date()));
      if (timerRunningRef.current) {
        setElapsedSeconds((prev) => prev + 1);
      }
    }, 1000);

    let playerObs: ResizeObserver | null = null;
    let nextObs: ResizeObserver | null = null;
    const frame = requestAnimationFrame(() => {
      if (typeof ResizeObserver !== "undefined" && playerStageRef.current) {
        playerObs = new ResizeObserver(() => measurePresentScale());
        playerObs.observe(playerStageRef.current);
      }
      if (typeof ResizeObserver !== "undefined" && nextPreviewRef.current) {
        nextObs = new ResizeObserver(() => measurePresentScale());
        nextObs.observe(nextPreviewRef.current);
      }
      measurePresentScale();
    });

    return () => {
      clearInterval(interval);
      cancelAnimationFrame(frame);
      playerObs?.disconnect();
      nextObs?.disconnect();
    };
  }, [measurePresentScale, presentMode, presenterView]);

  React.useEffect(() => {
    if (!isActive) return;
    publishLoomLiveFocusWith(props.presentationPort, {
      agentId: props.agentId,
      serverId: props.serverId,
      readOnly: props.readOnly,
      activeView: "file",
      activeFilePath: props.filePath,
      activeFileKind: "presentation",
      activeSlideIndex: activeIndex,
      activeSlideCount: slides.length,
      activeSlideTitle: activeSlide?.title ?? "",
      activeElementLabel: selection ? `<${selection.tag}> ${selection.label}` : "",
    });
  }, [
    activeIndex,
    activeSlide?.title,
    isActive,
    props.agentId,
    props.filePath,
    props.presentationPort,
    props.readOnly,
    props.serverId,
    selection,
    slides.length,
  ]);

  const handleAiRefineSlide = async (slideId: string) => {
    await flushSave();
    const idx = workingDeckRef.current.slides.findIndex((item) => item.id === slideId);
    if (idx < 0) return;
    const slide = workingDeckRef.current.slides[idx];
    if (!slide) return;
    if (slide.id !== activeSlideIdRef.current) {
      selectSlide(slide.id);
    }
    props.onStageText(
      isEn
        ? `Refine slide ${idx + 1} (${slide.title}) layout and visual hierarchy while keeping the deck theme consistent.`
        : `优化第 ${idx + 1} 页（${slide.title}）的排版与视觉层次，突出核心重点，保持整套风格一致。`,
    );
    props.toast?.success?.(
      isEn ? "Refine prompt staged to input below" : "已将当前页优化指令填入下方输入框",
    );
  };

  const handleAiContinueNextSlide = async () => {
    await flushSave();
    const idx = Math.max(0, activeIndex);
    const current = workingDeckRef.current.slides[idx];
    props.onStageText(
      isEn
        ? `Add slide ${idx + 2} right after slide ${idx + 1} (${current?.title ?? ""}), continuing the same visual style and layout rhythm.`
        : `在当前第 ${idx + 1} 页（${current?.title ?? ""}）之后，延续相同视觉风格与排版节奏续写第 ${idx + 2} 页。`,
    );
    props.toast?.success?.(
      isEn ? "Next-slide prompt staged to input below" : "已将续写下一页指令填入下方输入框",
    );
  };

  const handleExportPdf = async () => {
    if (exportingKind) return;
    setExportingKind("pdf");
    const cleanName = props.fileName.replace(/\.[^.]+$/, "") || "presentation";
    props.toast?.info?.(isEn ? "Exporting PDF…" : "正在生成 PDF，请稍候…");
    try {
      await flushSave();
      const printableHtml = await inlineDeckImagesForPrint(workingDeckRef.current);
      const result = await props.presentationPort.exportHtmlPdf({
        html: printableHtml,
        defaultName: props.fileName,
      });
      if (result.saved) {
        props.toast?.success?.(
          isEn
            ? `Exported "${cleanName}.pdf" to Downloads`
            : `已导出「${cleanName}.pdf」到下载文件夹`,
        );
      } else {
        props.toast?.error?.(
          isEn ? "PDF export could not complete" : "PDF 导出未完成，请重试",
        );
      }
    } catch (error) {
      const detail = error instanceof Error && error.message.trim() ? `：${error.message.trim()}` : "";
      props.toast?.error?.(isEn ? `PDF export failed${detail}` : `导出 PDF 失败${detail}`);
    } finally {
      setExportingKind(null);
    }
  };

  const handleExportPptx = async () => {
    if (exportingKind) return;
    setExportingKind("pptx");
    const cleanName = props.fileName.replace(/\.[^.]+$/, "") || "presentation";
    props.toast?.info?.(isEn ? "Exporting PowerPoint (.pptx)…" : "正在生成 PPTX，请稍候…");
    try {
      await flushSave();
      const base64 = await exportPresentationToPptxBase64(workingDeckRef.current);
      const result = await props.presentationPort.saveBinaryFile({
        defaultName: props.fileName,
        extension: "pptx",
        filterName: "PowerPoint",
        base64,
      });
      if (result.saved) {
        props.toast?.success?.(
          isEn
            ? `Exported "${cleanName}.pptx" to Downloads`
            : `已导出「${cleanName}.pptx」到下载文件夹`,
        );
      } else {
        props.toast?.error?.(
          isEn ? "PPTX export could not complete" : "PPTX 导出未完成，请重试",
        );
      }
    } catch (error) {
      const detail = error instanceof Error && error.message.trim() ? `：${error.message.trim()}` : "";
      props.toast?.error?.(isEn ? `PPTX export failed${detail}` : `导出 PPTX 失败${detail}`);
    } finally {
      setExportingKind(null);
    }
  };

  const enterPresentMode = async () => {
    await flushSave();
    setElapsedSeconds(0);
    setTimerRunning(true);
    setPresentMode(true);
    queueMicrotask(() => measurePresentScale());
  };

  const presentSlideDoc = React.useMemo(
    () =>
      presentMode && activeSlide
        ? buildSingleSlideDocument(deck, activeSlide, { mode: "present" })
        : "",
    [presentMode, activeSlide, deck],
  );

  const nextSlideDoc = React.useMemo(
    () => (presentMode && nextSlide ? buildSingleSlideDocument(deck, nextSlide) : ""),
    [presentMode, deck, nextSlide],
  );

  // Cache per-slide thumbnail HTML across re-renders so clicking slides, changing tools, or
  // updating selection never re-runs DOMParser across all slides synchronously.
  const thumbDocBySlideId = React.useMemo(() => {
    const deckSig = `${deck.aspectRatio ?? "16:9"}::${deck.htmlClassAttr ?? ""}::${deck.htmlStyleAttr ?? ""}::${deck.htmlThemeAttr ?? ""}::${deck.bodyClassAttr ?? ""}::${deck.bodyStyleAttr ?? ""}::${deck.stageClassAttr ?? ""}::${deck.stageStyleAttr ?? ""}::${deck.hasDeckStage ? "1" : "0"}::${deck.headMarkup}`;
    if (thumbDocCacheRef.current.deckSig !== deckSig) {
      thumbDocCacheRef.current = { deckSig, bySlideKey: new Map() };
    }
    const prevCache = thumbDocCacheRef.current.bySlideKey;
    const nextCache = new Map<string, string>();
    const result = new Map<string, string>();
    for (const slide of slides) {
      const slideKey = `${slide.id}::${slide.classAttr}::${slide.styleAttr}::${slide.bodyHtml}`;
      let html = prevCache.get(slideKey);
      if (html === undefined) {
        html = buildSingleSlideDocument(deck, slide);
      }
      nextCache.set(slideKey, html);
      result.set(slide.id, html);
    }
    thumbDocCacheRef.current.bySlideKey = nextCache;
    return result;
  }, [deck, slides]);

  const hasActiveNotes = (activeSlide?.notes ?? "").trim().length > 0;

  return (
    <>
      <input
        type="file"
        accept="image/*"
        hidden
        ref={fileInputRef}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          void handlePickedImageFile(file);
        }}
      />

      {!rawMode ? (
        <header className="loom-detail-header loom-ppt-unified-header">
          <div className="loom-ppt-header-spacer" aria-hidden="true" />

          <div className="loom-ppt-header-center">
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  className="loom-ppt-header-btn"
                  title={isEn ? "Slide Aspect Ratio" : "画布比例布局"}
                  aria-label={isEn ? "Slide Aspect Ratio" : "画布比例布局"}
                >
                  <Ratio size={14} aria-hidden="true" />
                  <span>{isEn ? "Layout" : "布局"}</span>
                  <span className="loom-ppt-ratio-tag">{activeRatio.id}</span>
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="loom-ppt-menu loom-ppt-ratio-menu" sideOffset={6}>
                  {PRESENTATION_ASPECT_RATIOS.map((ratio) => {
                    const isSelected = ratio.id === activeRatio.id;
                    const maxEdge = Math.max(ratio.width, ratio.height);
                    const previewW = Math.max(7, Math.round((ratio.width / maxEdge) * 16));
                    const previewH = Math.max(7, Math.round((ratio.height / maxEdge) * 16));
                    return (
                      <DropdownMenu.Item
                        key={ratio.id}
                        className={`loom-subtab-menu-item loom-ppt-ratio-item${isSelected ? " is-selected" : ""}`}
                        onSelect={() => applyAspectRatio(ratio.id)}
                      >
                        <span className="loom-ppt-ratio-item-left">
                          <span className="loom-ppt-ratio-preview-box" aria-hidden="true">
                            <span
                              className="loom-ppt-ratio-preview"
                              style={{ width: `${previewW}px`, height: `${previewH}px` }}
                            />
                          </span>
                          <span className="loom-subtab-menu-label">
                            {isEn ? ratio.labelEn : ratio.label}
                          </span>
                        </span>
                        <span className="loom-ppt-ratio-item-right">
                          <span className="loom-ppt-ratio-code">{ratio.id}</span>
                          {isSelected ? (
                            <Check size={13} className="loom-ppt-ratio-check" aria-hidden="true" />
                          ) : null}
                        </span>
                      </DropdownMenu.Item>
                    );
                  })}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>

            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  className={`loom-ppt-header-btn${PRESENTATION_SHAPE_TOOL_IDS.has(activeTool) ? " is-active" : ""}`}
                  title={isEn ? "Insert Shape" : "插入图形"}
                  aria-label={isEn ? "Insert Shape" : "插入图形"}
                >
                  <Square size={14} aria-hidden="true" />
                  <span>{isEn ? "Shape" : "图形"}</span>
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="loom-ppt-menu" sideOffset={6}>
                  {PRESENTATION_SHAPE_ITEMS.map((shape) => (
                    <DropdownMenu.Item
                      key={shape.id}
                      className="loom-subtab-menu-item loom-ppt-tool-menu-item"
                      onSelect={() => handleRef.current?.setTool(shape.id)}
                    >
                      <span className="loom-ppt-tool-menu-left">
                        {renderShapeToolIcon(shape.id)}
                        <span className="loom-subtab-menu-label">
                          {isEn ? shape.labelEn : shape.label}
                        </span>
                      </span>
                      <span className="loom-ppt-tool-kbd">{shape.shortcut}</span>
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>

            <button
              type="button"
              className={`loom-ppt-header-btn${activeTool === "text" ? " is-active" : ""}`}
              title={isEn ? "Insert Text (T)" : "插入文字 (T)"}
              aria-label={isEn ? "Insert Text" : "插入文字"}
              aria-pressed={activeTool === "text"}
              onClick={() => handleRef.current?.setTool(activeTool === "text" ? "move" : "text")}
            >
              <Type size={14} aria-hidden="true" />
              <span>{isEn ? "Text" : "文字"}</span>
            </button>

            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  className="loom-ppt-header-btn"
                  title={isEn ? "Insert Block" : "插入区块"}
                  aria-label={isEn ? "Insert Block" : "插入区块"}
                >
                  <LayoutGrid size={14} aria-hidden="true" />
                  <span>{isEn ? "Block" : "区块"}</span>
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="loom-ppt-menu" sideOffset={6}>
                  {PRESENTATION_BLOCK_ITEMS.map((block) => (
                    <DropdownMenu.Item
                      key={block.id}
                      className="loom-subtab-menu-item"
                      onSelect={() =>
                        handleRef.current?.insertBlock(isEn ? block.htmlEn : block.html)
                      }
                    >
                      <span className="loom-subtab-menu-label">
                        {isEn ? block.labelEn : block.label}
                      </span>
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>

            <button
              type="button"
              className="loom-ppt-header-btn"
              title={isEn ? "Insert Local Image (I)" : "插入本地图片 (I)"}
              aria-label={isEn ? "Insert Local Image" : "插入本地图片"}
              onClick={() => void handleInsertLocalImageButton()}
            >
              <ImageIcon size={14} aria-hidden="true" />
              <span>{isEn ? "Image" : "插图"}</span>
            </button>
          </div>

          <div className="loom-ppt-header-right">
            <button
              type="button"
              className={`loom-ppt-header-btn${notesOpen ? " is-active" : ""}`}
              title={isEn ? "Speaker Notes" : "演讲者注释"}
              aria-label={isEn ? "Speaker Notes" : "演讲者注释"}
              aria-pressed={notesOpen}
              onClick={() => setNotesOpen((prev) => !prev)}
            >
              <MessageSquareText size={14} aria-hidden="true" />
              <span>{isEn ? "Speaker Notes" : "演讲者注释"}</span>
              {hasActiveNotes ? <span className="loom-ppt-header-dot" aria-hidden="true" /> : null}
            </button>

            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  className="loom-ppt-header-btn"
                  title={
                    exportingKind !== null
                      ? isEn
                        ? "Exporting…"
                        : "导出中…"
                      : isEn
                        ? "Export"
                        : "导出"
                  }
                  aria-label={isEn ? "Export" : "导出"}
                  disabled={exportingKind !== null}
                >
                  <Download size={14} aria-hidden="true" />
                  <span>
                    {exportingKind !== null
                      ? isEn
                        ? "Exporting…"
                        : "导出中…"
                      : isEn
                        ? "Export"
                        : "导出"}
                  </span>
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="loom-ppt-menu" align="end" sideOffset={6}>
                  <DropdownMenu.Item
                    className="loom-subtab-menu-item"
                    onSelect={() => void handleExportPdf()}
                  >
                    <span className="loom-subtab-menu-label">
                      {isEn ? "Export PDF" : "导出 PDF"}
                    </span>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className="loom-subtab-menu-item"
                    onSelect={() => void handleExportPptx()}
                  >
                    <span className="loom-subtab-menu-label">
                      {isEn ? "Export PowerPoint (.pptx)" : "导出 PPTX"}
                    </span>
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>

            <button
              type="button"
              className="loom-ppt-header-present"
              aria-label={isEn ? "Present" : "放映"}
              onClick={() => void enterPresentMode()}
            >
              <Play size={13} aria-hidden="true" />
              <span>{isEn ? "Present" : "放映"}</span>
            </button>
          </div>
        </header>
      ) : null}

      <div className="loom-detail-body loom-ppt-workspace" hidden={rawMode}>
        <aside
          className={railCollapsed ? "loom-ppt-rail loom-ppt-rail--collapsed" : "loom-ppt-rail"}
        >
          <div className="loom-ppt-rail-head">
            <span className="loom-ppt-rail-title">{isEn ? "Slides" : "幻灯片"}</span>
            <div className="loom-ppt-rail-head-actions">
              <DropdownMenu.Root modal={false}>
                <DropdownMenu.Trigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    title={isEn ? "New Slide Layout" : "新增页面版式"}
                    aria-label={isEn ? "New Slide Layout" : "新增页面版式"}
                  >
                    <Plus size={14} aria-hidden="true" />
                  </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    className="loom-ppt-menu loom-ppt-layout-menu"
                    side="right"
                    align="start"
                    sideOffset={6}
                  >
                    <div className="loom-subtab-menu-heading" role="presentation">
                      {isEn ? "Choose Layout" : "选择新建版式"}
                    </div>
                    <div className="loom-ppt-layout-grid">
                      {PRESENTATION_LAYOUTS.map((layout) => (
                        <DropdownMenu.Item
                          key={layout.id}
                          className="loom-ppt-layout-item"
                          onSelect={() => addSlideWithLayout(layout.id)}
                        >
                          <span
                            className="loom-ppt-layout-thumb"
                            data-layout={layout.id}
                            aria-hidden="true"
                          >
                            <span className="loom-ppt-layout-wire" />
                          </span>
                          <span className="loom-ppt-layout-name">
                            {isEn ? layout.nameEn : layout.name}
                          </span>
                        </DropdownMenu.Item>
                      ))}
                    </div>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>

              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                title={isEn ? "Hide Slide Rail" : "收起页面栏"}
                aria-label={isEn ? "Hide Slide Rail" : "收起页面栏"}
                onClick={() => setRailCollapsed(true)}
              >
                <X size={14} aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div
            className="loom-ppt-rail-list"
            style={{ ["--loom-ppt-thumb-scale" as string]: String(thumbScale) }}
            ref={railListRef}
          >
            {slides.map((slide, index) => {
              const isSelected = slide.id === activeSlideId;
              const isDragOver = dragOverSlideId === slide.id && dragSlideId !== slide.id;
              const thumbDoc = thumbDocBySlideId.get(slide.id) ?? "";
              return (
                <div
                  key={slide.id}
                  className="loom-ppt-thumb-item"
                  data-active={isSelected ? "true" : undefined}
                  data-drag-over={isDragOver ? "true" : undefined}
                >
                  <span className="loom-ppt-thumb-index-col">
                    <span className="loom-ppt-thumb-index">{index + 1}</span>
                    {slide.notes.trim().length > 0 ? (
                      <span
                        className="loom-ppt-thumb-note-dot"
                        title={isEn ? "Speaker Notes" : "演讲者注释"}
                        aria-hidden="true"
                      />
                    ) : null}
                  </span>
                  <button
                    type="button"
                    className="loom-ppt-thumb-card"
                    aria-label={`${isEn ? "Slides" : "幻灯片"} ${index + 1}`}
                    aria-current={isSelected ? "true" : undefined}
                    draggable
                    onDragStart={(event) => {
                      setDragSlideId(slide.id);
                      if (event.dataTransfer) {
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", slide.id);
                      }
                    }}
                    onDragOver={(event) => {
                      event.preventDefault();
                      setDragOverSlideId(slide.id);
                    }}
                    onDragLeave={() => {
                      if (dragOverSlideId === slide.id) setDragOverSlideId(null);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const sourceId = dragSlideId;
                      setDragSlideId(null);
                      setDragOverSlideId(null);
                      if (sourceId) reorderSlide(sourceId, slide.id);
                    }}
                    onDragEnd={() => {
                      setDragSlideId(null);
                      setDragOverSlideId(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                      event.preventDefault();
                      stepSlide(event.key === "ArrowDown" ? 1 : -1);
                    }}
                    onClick={() => selectSlide(slide.id)}
                  >
                    <div
                      className="loom-ppt-thumb-frame"
                      style={{ aspectRatio: `${stageWidth} / ${stageHeight}` }}
                    >
                      <SlideStageFrame
                        className="loom-ppt-thumb-iframe"
                        html={thumbDoc}
                        tabIndex={-1}
                        ariaHidden
                        lazy
                        paused={!thumbsUnlocked || !isActive || presentMode}
                        title={slide.title}
                        style={{
                          width: `${stageWidth}px`,
                          height: `${stageHeight}px`,
                        }}
                      />
                    </div>
                  </button>
                  <div className="loom-ppt-thumb-actions">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="loom-ppt-thumb-action-btn"
                      title={isEn ? "AI Refine Slide" : "AI 优化本页"}
                      aria-label={isEn ? "AI Refine Slide" : "AI 优化本页"}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleAiRefineSlide(slide.id);
                      }}
                    >
                      <Sparkles size={12} aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="loom-ppt-thumb-action-btn"
                      title={isEn ? "Duplicate Slide" : "复制本页"}
                      aria-label={isEn ? "Duplicate Slide" : "复制本页"}
                      onClick={(event) => {
                        event.stopPropagation();
                        duplicateSlide(slide.id);
                      }}
                    >
                      <CopyPlus size={12} aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="loom-ppt-thumb-action-btn loom-ppt-thumb-action-btn--danger"
                      disabled={slides.length <= 1}
                      title={isEn ? "Delete Slide" : "删除本页"}
                      aria-label={isEn ? "Delete Slide" : "删除本页"}
                      onClick={(event) => {
                        event.stopPropagation();
                        deleteSlide(slide.id);
                      }}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="loom-ppt-rail-footer">
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className="loom-ppt-ai-next-btn"
              onClick={() => void handleAiContinueNextSlide()}
            >
              <Sparkles size={13} aria-hidden="true" />
              <span>{isEn ? "AI Next Slide" : "AI 续写下一页"}</span>
            </Button>
          </div>
        </aside>

        <div className="loom-ppt-stage-column">
          <section
            className="loom-ppt-editor-wrap"
            aria-label={props.fileName}
            onDragOver={(event) => {
              if (
                Array.from(event.dataTransfer?.items ?? []).some((item) => item.kind === "file")
              ) {
                event.preventDefault();
                setDropActive(true);
              }
            }}
            onDragLeave={(event) => {
              if (event.currentTarget === event.target) {
                setDropActive(false);
              }
            }}
            onDrop={(event) => {
              setDropActive(false);
              const imageFile = Array.from(event.dataTransfer?.files ?? []).find((file) =>
                file.type.startsWith("image/"),
              );
              if (!imageFile) return;
              event.preventDefault();
              void saveImageFileToWorkspace(imageFile)
                .then((url) => {
                  handleRef.current?.insertImage(url);
                  props.toast?.success?.(isEn ? "Image inserted" : "图片已插入当前页");
                })
                .catch(() => {
                  props.toast?.error?.(isEn ? "Failed to insert image" : "插入图片失败");
                });
            }}
          >
            <div className="loom-detail-editor-mount" ref={mountRef} />
            {!editorPainted && !rawMode && !presentMode ? (
              <div
                aria-hidden="true"
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  pointerEvents: "none",
                  background: "rgba(248, 250, 252, 0.72)",
                  backdropFilter: "blur(2px)",
                  zIndex: 5,
                }}
              >
                <div
                  style={{
                    width: "min(76%, 720px)",
                    aspectRatio: `${stageWidth} / ${stageHeight}`,
                    borderRadius: 14,
                    background: "linear-gradient(135deg, #ffffff 0%, #f1f5f9 50%, #ffffff 100%)",
                    border: "1px solid rgba(15, 23, 42, 0.08)",
                    boxShadow: "0 12px 36px rgba(15, 23, 42, 0.06)",
                    padding: "40px 48px",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                    gap: 16,
                  }}
                >
                  <div
                    style={{ width: "30%", height: 12, borderRadius: 6, background: "#e2e8f0" }}
                  />
                  <div
                    style={{ width: "68%", height: 26, borderRadius: 8, background: "#e2e8f0" }}
                  />
                  <div
                    style={{ width: "52%", height: 14, borderRadius: 6, background: "#eef2f6" }}
                  />
                </div>
              </div>
            ) : null}
            {!rawMode &&
            !presentMode &&
            (activeTool === "text" || PRESENTATION_SHAPE_TOOL_IDS.has(activeTool)) ? (
              <div className="loom-ppt-tool-hint" role="status" aria-live="polite">
                <span>
                  {activeTool === "text"
                    ? isEn
                      ? "Click anywhere on the slide to add text"
                      : "在幻灯片任意位置点击或拖拽以放置文字"
                    : isEn
                      ? "Click or drag on the slide to draw shape"
                      : "在幻灯片上点击或拖拽绘制图形"}
                </span>
                <button
                  type="button"
                  className="loom-ppt-tool-hint-exit"
                  onClick={() => handleRef.current?.setTool("move")}
                >
                  {isEn ? "Esc" : "退出"}
                </button>
              </div>
            ) : null}
            {railCollapsed ? (
              <button
                type="button"
                className="loom-web-float-toggle loom-web-float-toggle--left"
                title={isEn ? "Show Slide Rail" : "展开页面栏"}
                aria-label={isEn ? "Show Slide Rail" : "展开页面栏"}
                onClick={() => setRailCollapsed(false)}
              >
                <PanelLeft size={16} aria-hidden="true" />
              </button>
            ) : null}
            {!panelOpen ? (
              <button
                type="button"
                className="loom-web-float-toggle loom-web-float-toggle--right"
                title={isEn ? "Open inspector" : "展开属性"}
                aria-label={isEn ? "Toggle inspector panel" : "切换属性面板"}
                onClick={() => handleRef.current?.setPanelOpen(true)}
              >
                <PanelRight size={16} aria-hidden="true" />
              </button>
            ) : null}
            {!rawMode && !presentMode && notesOpen ? (
              <div
                className="loom-ppt-bottom-dock"
                style={{
                  left: 0,
                  right: panelOpen ? inspectorWidth : 0,
                }}
              >
                <div className="loom-ppt-notes-drawer">
                  <div className="loom-ppt-notes-head">
                    <span className="loom-ppt-notes-title">
                      <MessageSquareText size={13} aria-hidden="true" />
                      <span>{isEn ? "Speaker Notes" : "演讲者注释"}</span>
                    </span>
                    <div className="loom-ppt-notes-head-actions">
                      <span className="loom-ppt-notes-counter">{`${activeIndex + 1} / ${slides.length}`}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        title={isEn ? "Hide Notes" : "收起演讲者注释"}
                        aria-label={isEn ? "Hide Notes" : "收起演讲者注释"}
                        onClick={() => setNotesOpen(false)}
                      >
                        <ChevronDown size={14} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                  <Textarea
                    className="loom-ppt-notes-input"
                    rows={3}
                    placeholder={
                      isEn ? "Add speaker notes for this slide…" : "输入本页演讲者注释或提词…"
                    }
                    value={activeSlide?.notes ?? ""}
                    onChange={(event) => updateActiveSlideNotes(event.target.value)}
                  />
                </div>
              </div>
            ) : null}
            {dropActive ? (
              <div className="loom-ppt-drop-overlay" aria-hidden="true">
                <div className="loom-ppt-drop-pill">
                  <ImageIcon size={15} aria-hidden="true" />
                  <span>{isEn ? "Drop image onto slide" : "松开即可插入图片"}</span>
                </div>
              </div>
            ) : null}
          </section>
        </div>
      </div>

      {presentMode && typeof document !== "undefined"
        ? createPortal(
            <div
              className={
                presenterView ? "loom-ppt-player loom-ppt-player--presenter" : "loom-ppt-player"
              }
              role="dialog"
              aria-modal="true"
              aria-label={props.fileName}
            >
              {presenterView ? (
                <header className="loom-ppt-presenter-topbar">
                  <div className="loom-ppt-presenter-timer">
                    <span className="loom-ppt-timer-readout">{formatDuration(elapsedSeconds)}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="loom-ppt-player-btn"
                      title={
                        timerRunning
                          ? isEn
                            ? "Pause Timer"
                            : "暂停计时"
                          : isEn
                            ? "Resume Timer"
                            : "继续计时"
                      }
                      aria-label={
                        timerRunning
                          ? isEn
                            ? "Pause Timer"
                            : "暂停计时"
                          : isEn
                            ? "Resume Timer"
                            : "继续计时"
                      }
                      onClick={() => setTimerRunning((prev) => !prev)}
                    >
                      {timerRunning ? (
                        <Pause size={14} aria-hidden="true" />
                      ) : (
                        <Play size={14} aria-hidden="true" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="loom-ppt-player-btn"
                      title={isEn ? "Reset Timer" : "重置计时"}
                      aria-label={isEn ? "Reset Timer" : "重置计时"}
                      onClick={() => setElapsedSeconds(0)}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                    </Button>
                  </div>
                  <span className="loom-ppt-presenter-clock">{clockText}</span>
                </header>
              ) : null}

              <div className={presenterView ? "loom-ppt-presenter-grid" : "loom-ppt-cinema-wrap"}>
                <div className="loom-ppt-player-stage" ref={playerStageRef}>
                  <div
                    className="loom-ppt-player-frame"
                    style={{
                      width: `${Math.round(stageWidth * presentScale)}px`,
                      height: `${Math.round(stageHeight * presentScale)}px`,
                    }}
                  >
                    <SlideStageFrame
                      className="loom-ppt-player-iframe loom-ppt-player-iframe--interactive"
                      html={presentSlideDoc}
                      title={props.fileName}
                      style={{
                        width: `${stageWidth}px`,
                        height: `${stageHeight}px`,
                        transform: `scale(${presentScale})`,
                      }}
                    />
                  </div>
                </div>

                {presenterView ? (
                  <aside className="loom-ppt-presenter-side">
                    <div className="loom-ppt-presenter-next-card">
                      <div className="loom-ppt-presenter-card-label">
                        {isEn ? "Next Slide" : "下一页预览"}
                      </div>
                      <div className="loom-ppt-presenter-next-stage" ref={nextPreviewRef}>
                        {nextSlide ? (
                          <div
                            className="loom-ppt-presenter-next-frame"
                            style={{
                              width: `${Math.round(stageWidth * nextPreviewScale)}px`,
                              height: `${Math.round(stageHeight * nextPreviewScale)}px`,
                            }}
                          >
                            <SlideStageFrame
                              className="loom-ppt-player-iframe"
                              html={nextSlideDoc}
                              tabIndex={-1}
                              ariaHidden
                              title={isEn ? "Next Slide" : "下一页预览"}
                              style={{
                                width: `${stageWidth}px`,
                                height: `${stageHeight}px`,
                                transform: `scale(${nextPreviewScale})`,
                              }}
                            />
                          </div>
                        ) : (
                          <div className="loom-ppt-presenter-last">
                            {isEn ? "End of presentation" : "已是最后一页"}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="loom-ppt-presenter-notes-card">
                      <div className="loom-ppt-presenter-card-label">
                        {isEn ? "Speaker Notes" : "演讲者注释"}
                      </div>
                      <div className="loom-ppt-presenter-notes-body">
                        {activeSlide?.notes.trim() ||
                          (isEn ? "No speaker notes for this slide." : "本页暂无演讲者注释")}
                      </div>
                    </div>
                  </aside>
                ) : null}
              </div>

              <div className="loom-ppt-player-bar">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="loom-ppt-player-btn"
                  title={isEn ? "Previous Slide" : "上一页"}
                  aria-label={isEn ? "Previous Slide" : "上一页"}
                  disabled={activeIndex <= 0}
                  onClick={() => stepSlide(-1)}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                </Button>

                <span className="loom-ppt-player-counter">{`${activeIndex + 1} / ${slides.length}`}</span>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="loom-ppt-player-btn"
                  title={isEn ? "Next Slide" : "下一页"}
                  aria-label={isEn ? "Next Slide" : "下一页"}
                  disabled={activeIndex >= slides.length - 1}
                  onClick={() => stepSlide(1)}
                >
                  <ChevronRight size={16} aria-hidden="true" />
                </Button>

                <span className="loom-ppt-divider" aria-hidden="true" />

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="loom-ppt-player-exit"
                  onClick={() => setPresenterView((prev) => !prev)}
                >
                  <LayoutGrid size={14} aria-hidden="true" />
                  <span>
                    {presenterView
                      ? isEn
                        ? "Cinema View"
                        : "全屏放映"
                      : isEn
                        ? "Presenter View"
                        : "演讲者视图"}
                  </span>
                </Button>

                <span className="loom-ppt-divider" aria-hidden="true" />

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="loom-ppt-player-exit"
                  onClick={() => setPresentMode(false)}
                >
                  <X size={14} aria-hidden="true" />
                  <span>{isEn ? "Exit" : "退出放映"}</span>
                </Button>
              </div>
            </div>,
            document.body,
          )
        : null}
      {confirmDialog}
    </>
  );
}

export function mountLoomPresentationDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomPresentationDetailWorkspaceProps,
): LoomPanelMountHandle<LoomPresentationDetailWorkspaceProps> {
  return createReactPanelMount(LoomPresentationDetailWorkspace, container, initialProps);
}
