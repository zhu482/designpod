import type {
  LoomPersonalAsset,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetAnalysisState,
  LoomPersonalAssetKind,
} from "@loom/contracts/ipc";
import type { LibraryGraphLineageData } from "@loom/contracts/library";
import { StaticHtmlThumb } from "@loom/canvas-host/workspace";
import type { Bot } from "@rakazo/contracts";
import { BotAvatar, humanizeUiError, toast } from "@rakazo/ui-web";
import {
  AudioLines,
  Check,
  CheckSquare,
  Clock,
  Film,
  Globe,
  Inbox,
  LayoutGrid,
  List,
  Loader2,
  MessageSquare,
  Monitor,
  MoreHorizontal,
  Package,
  Pause,
  Play,
  PlusSquare,
  Scissors,
  Search,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Waypoints,
  Workflow,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loomDesignSystemsApi, loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";
import { LoomDesignAssetsView } from "../../space/LoomDesignAssetsView";
import { ShellTopBarSlot } from "../shell-topbar-context";
import type { LibraryItem, LibraryModality } from "./LoomLibraryDetailModal";
import { formatLibraryBytes, LoomLibraryDetailModal } from "./LoomLibraryDetailModal";
import { LoomLibraryGraphView } from "./LoomLibraryGraphView";

type LibraryViewMode = "masonry" | "list" | "graph";
type CollectionFilter = "all" | "recent" | "starred" | "unarchived";

const STARRED_STORAGE_KEY = "loom:library-starred-keys";

function loadStarredKeys(): Set<string> {
  try {
    const raw = localStorage.getItem(STARRED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((x): x is string => typeof x === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

function saveStarredKeys(keys: Set<string>): void {
  try {
    localStorage.setItem(STARRED_STORAGE_KEY, JSON.stringify([...keys]));
  } catch {
    // ignore storage quota
  }
}

function inferUploadKind(file: File): LoomPersonalAssetKind {
  const lower = file.name.toLowerCase();
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/") || /\.(timeline|opencut)\.json$/i.test(lower)) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  if (/\.storyboard\.json$/i.test(lower)) return "script";
  if (
    /\.(pptx?|key|odp|ppt\.html)$/i.test(lower) ||
    (/\.html?$/i.test(lower) && /(ppt|deck|slide|presentation)/i.test(lower))
  ) {
    return "slides";
  }
  if (file.type === "text/html" || /\.html?$/i.test(lower)) return "webpage";
  if (
    file.type.startsWith("text/") ||
    /\.(md|txt|json|csv|tsv|log|ts|tsx|js|py|css)$/i.test(lower)
  ) {
    return "text";
  }
  return "file";
}

function fileToBase64(file: File): Promise<string> {
  return file.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  });
}

function extFromName(name: string, mime: string): string {
  const m = /\.([a-zA-Z0-9]{1,8})$/.exec(name.trim());
  if (m?.[1]) return m[1].toUpperCase();
  if (mime.includes("png")) return "PNG";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "JPG";
  if (mime.includes("webp")) return "WEBP";
  if (mime.includes("pdf")) return "PDF";
  if (mime.includes("markdown")) return "MD";
  if (mime.includes("csv") || mime.includes("spreadsheet")) return "XLSX";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "MP3";
  if (mime.includes("wav")) return "WAV";
  if (mime.includes("mp4")) return "MP4";
  return "FILE";
}

function formatDateBucketLabel(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - dayStart) / 86_400_000);
  if (diffDays === 0) return "今天";
  if (diffDays === 1) return "昨天";
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function formatTimeHHmm(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function getFileExtBadge(item: LibraryItem): string {
  if (item.extLabel && item.extLabel !== "FILE") return item.extLabel;
  switch (item.modality) {
    case "doc":
      return "文本";
    case "audio":
      return "音频";
    case "table":
      return "表格";
    case "code":
      return "代码";
    case "video":
      return item.subkind === "clip" ? "剪辑" : "视频";
    case "webpage":
      return "网页";
    case "presentation":
      return "PPT";
    case "whiteboard":
      return "白板";
    default:
      return "文件";
  }
}

function classifyModality(
  name: string,
  mime: string,
  kind?: LoomPersonalAssetKind,
): LibraryModality {
  const lower = name.toLowerCase();
  if (kind === "image" || mime.startsWith("image/")) return "image";
  if (kind === "audio" || mime.startsWith("audio/")) return "audio";
  if (
    kind === "video" ||
    kind === "motion" ||
    kind === "script" ||
    mime.startsWith("video/") ||
    /\.(timeline|opencut|storyboard)\.json$/i.test(lower)
  ) {
    return "video";
  }
  if (/\.(reasoning|sketch)\.json$/i.test(lower) || /\.excalidraw$/i.test(lower)) {
    return "whiteboard";
  }
  if (
    kind === "slides" ||
    /\.(pptx?|key|odp|ppt\.html)$/i.test(lower) ||
    /(?:^|\/)(?:presentations?|decks?|slides?|ppt)\//i.test(lower) ||
    /canvas-ppt-/i.test(lower)
  ) {
    return "presentation";
  }
  if (kind === "webpage" || mime === "text/html" || /\.html?$/i.test(lower)) {
    return "webpage";
  }
  if (
    mime.includes("csv") ||
    mime.includes("spreadsheet") ||
    mime.includes("excel") ||
    /\.(csv|tsv|xlsx|xls)$/i.test(lower)
  ) {
    return "table";
  }
  if (
    mime.includes("json") ||
    mime.includes("javascript") ||
    mime.includes("typescript") ||
    /\.(log|ts|tsx|js|jsx|py|json|yaml|yml|css|sh|sql|go|rs)$/i.test(lower)
  ) {
    return "code";
  }
  return "doc";
}

function classifySubkind(
  name: string,
  kind?: LoomPersonalAssetKind,
): "clip" | "storyboard" | undefined {
  const lower = name.toLowerCase();
  if (/\.(timeline|opencut)\.json$/i.test(lower)) return "clip";
  if (/\.storyboard\.json$/i.test(lower) || kind === "script") return "storyboard";
  return undefined;
}

function resolvePersonalAssetBotId(
  asset: LoomPersonalAsset,
  bots: readonly Bot[],
): string | null {
  const raw = asset.source?.projectId?.trim();
  if (!raw) return null;
  for (const bot of bots) {
    if (
      raw === bot.id ||
      raw.endsWith(`:${bot.id}`) ||
      raw.endsWith(`/${bot.id}`) ||
      raw.endsWith(`__${bot.id}`)
    ) {
      return bot.id;
    }
  }
  return null;
}

type LibraryModalityFilter = "all" | LibraryModality | "design-systems";

const MODALITY_FILTERS: ReadonlyArray<{ id: LibraryModalityFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "image", label: "图片" },
  { id: "video", label: "视频" },
  { id: "webpage", label: "网页" },
  { id: "presentation", label: "演示文稿" },
  { id: "whiteboard", label: "白板" },
  { id: "doc", label: "文档" },
  { id: "audio", label: "音频" },
  { id: "table", label: "表格" },
  { id: "code", label: "代码" },
  { id: "design-systems", label: "设计资产" },
];

export function LoomLibraryView({
  active = true,
  bots,
  onUseInChat,
  onAddToCanvas,
}: {
  active?: boolean;
  bots: readonly Bot[];
  onUseInChat: (items: readonly LibraryItem[]) => void | Promise<void>;
  onAddToCanvas: (items: readonly LibraryItem[]) => Promise<void>;
}) {
  const [viewMode, setViewMode] = useState<LibraryViewMode>("masonry");
  const [collection, setCollection] = useState<CollectionFilter>("all");
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const [modalityFilter, setModalityFilter] = useState<LibraryModalityFilter>("all");
  const [designSystemCount, setDesignSystemCount] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState("");

  const [personalAssets, setPersonalAssets] = useState<readonly LoomPersonalAsset[]>([]);
  const [analysisStates, setAnalysisStates] = useState<
    Readonly<Record<string, LoomPersonalAssetAnalysisState>>
  >({});
  const [graphLineage, setGraphLineage] = useState<LibraryGraphLineageData | undefined>(undefined);
  const [autoAnalyzeOnSave, setAutoAnalyzeOnSave] = useState(true);
  const [loadingPersonal, setLoadingPersonal] = useState(true);
  const [uploading, setUploading] = useState(false);

  const [batchMode, setBatchMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [starredKeys, setStarredKeys] = useState<Set<string>>(() => loadStarredKeys());
  const [activeItemKey, setActiveItemKey] = useState<string | null>(null);
  const setActiveItem = useCallback((item: LibraryItem | null) => {
    setActiveItemKey(item?.key ?? null);
  }, []);
  const [playingAudioKey, setPlayingAudioKey] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msg: string) => {
    if (/失败|错误|异常|未能|超时|无法/.test(msg)) {
      toast.error(humanizeUiError(msg));
    } else {
      toast.success(msg);
    }
  }, []);

  const loadPersonalAssets = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingPersonal(true);
      try {
        const res = await loomPersonalAssetsApi.list();
        setPersonalAssets(res.assets.filter((a) => !a.deletedAt && a.kind !== "folder"));
        if (res.settings) setAutoAnalyzeOnSave(res.settings.autoAnalyzeOnSave);
        setAnalysisStates(res.analysisByAssetId ?? {});
      } catch (err) {
        if (!silent) showToast(err instanceof Error ? err.message : "加载个人素材库失败");
      } finally {
        if (!silent) setLoadingPersonal(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    void loadPersonalAssets();
  }, [loadPersonalAssets]);

  useEffect(() => {
    if (!active || viewMode !== "graph") return;
    let cancelled = false;
    loomPersonalAssetsApi
      .lineage()
      .then((lineageRes) => {
        if (!cancelled && lineageRes?.lineage) setGraphLineage(lineageRes.lineage);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [active, viewMode, personalAssets.length]);

  const wasActiveRef = useRef(active);
  useEffect(() => {
    if (active && !wasActiveRef.current) {
      void loadPersonalAssets(true);
    }
    wasActiveRef.current = active;
  }, [active, loadPersonalAssets]);

  useEffect(() => {
    if (!active) return;
    const onFocus = () => {
      void loadPersonalAssets(true);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active, loadPersonalAssets]);

  const activeAnalysisCount = useMemo(
    () =>
      Object.values(analysisStates).filter(
        (s) =>
          s.metadataStatus === "queued" ||
          s.metadataStatus === "running" ||
          s.promptStatus === "queued" ||
          s.promptStatus === "running",
      ).length,
    [analysisStates],
  );

  const unanalyzedPersonalCount = useMemo(
    () =>
      personalAssets.filter(
        (a) =>
          !a.description?.trim() && a.tags.length === 0 && (!a.aiTags || a.aiTags.length === 0),
      ).length,
    [personalAssets],
  );

  useEffect(() => {
    if (!active || activeAnalysisCount <= 0) return undefined;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void loadPersonalAssets(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [active, activeAnalysisCount, loadPersonalAssets]);

  const botsById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);

  const allItems = useMemo<LibraryItem[]>(() => {
    const out: LibraryItem[] = [];
    for (const asset of personalAssets) {
      const latest = asset.versions.at(-1);
      const mimeType = latest?.mime || "application/octet-stream";
      const fileHint = latest?.filename || asset.source?.filename || asset.name;
      const previewUrl = loomPersonalAssetsApi.fileUrl(asset.id, latest?.id);
      const mergedTags = Array.from(new Set([...asset.tags, ...(asset.aiTags ?? [])]));
      const modality = classifyModality(fileHint, mimeType, asset.kind);
      const subkind = classifySubkind(fileHint, asset.kind);
      const extLabel =
        modality === "whiteboard"
          ? "白板"
          : subkind === "clip"
            ? "剪辑"
            : subkind === "storyboard"
              ? "分镜"
              : modality === "presentation"
                ? "PPT"
                : extFromName(fileHint, mimeType);
      out.push({
        key: `personal:${asset.id}`,
        sourceType: "personal",
        id: asset.id,
        name: asset.name,
        description: asset.description,
        mimeType,
        extLabel,
        modality,
        ...(subkind ? { subkind } : {}),
        sizeBytes: latest?.size ?? 0,
        createdAtMs: asset.updatedAt || asset.createdAt,
        botId: resolvePersonalAssetBotId(asset, bots),
        spaceId: asset.spaceId ?? null,
        tags: mergedTags,
        rating: asset.rating ?? null,
        style: asset.style || undefined,
        usage: asset.usage || undefined,
        previewUrl,
        personalAsset: asset,
      });
    }

    return out.sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [bots, personalAssets]);

  const activeItem = useMemo(
    () => (activeItemKey ? (allItems.find((i) => i.key === activeItemKey) ?? null) : null),
    [activeItemKey, allItems],
  );

  const isStarred = useCallback(
    (item: LibraryItem) => starredKeys.has(item.key) || (item.rating !== null && item.rating >= 4),
    [starredKeys],
  );

  const toggleStar = useCallback((item: LibraryItem) => {
    setStarredKeys((prev) => {
      const next = new Set(prev);
      if (next.has(item.key)) next.delete(item.key);
      else next.add(item.key);
      saveStarredKeys(next);
      return next;
    });
  }, []);

  const collectionFiltered = useMemo(() => {
    const now = Date.now();
    const sevenDaysMs = 7 * 86_400_000;
    const q = searchQuery.trim().toLowerCase();
    return allItems.filter((item) => {
      if (collection === "recent" && now - item.createdAtMs > sevenDaysMs) return false;
      if (collection === "starred" && !isStarred(item)) return false;
      if (collection === "unarchived" && item.spaceId) return false;
      if (selectedBotId && item.botId !== selectedBotId) return false;
      if (q) {
        const hit =
          item.name.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          item.tags.some((t) => t.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [allItems, collection, isStarred, searchQuery, selectedBotId]);

  useEffect(() => {
    let mounted = true;
    void loomDesignSystemsApi
      .list()
      .then((res) => {
        if (mounted) setDesignSystemCount(res.assets.length);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const modalityCounts = useMemo(() => {
    const counts: Record<LibraryModalityFilter, number> = {
      all: collectionFiltered.length,
      image: 0,
      video: 0,
      webpage: 0,
      presentation: 0,
      whiteboard: 0,
      doc: 0,
      audio: 0,
      table: 0,
      code: 0,
      "design-systems": designSystemCount,
    };
    for (const item of collectionFiltered) counts[item.modality] += 1;
    return counts;
  }, [collectionFiltered, designSystemCount]);

  const visibleItems = useMemo(() => {
    if (modalityFilter === "all" || modalityFilter === "design-systems") return collectionFiltered;
    return collectionFiltered.filter((item) => item.modality === modalityFilter);
  }, [collectionFiltered, modalityFilter]);

  const masonryColumns = useMemo(() => {
    const cols: [LibraryItem[], LibraryItem[], LibraryItem[], LibraryItem[]] = [[], [], [], []];
    visibleItems.forEach((item, idx) => {
      cols[idx % 4]!.push(item);
    });
    return cols;
  }, [visibleItems]);

  const groupedListItems = useMemo(() => {
    const groups: Array<{ label: string; items: LibraryItem[] }> = [];
    for (const item of visibleItems) {
      const label = formatDateBucketLabel(item.createdAtMs);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(item);
      } else {
        groups.push({ label, items: [item] });
      }
    }
    return groups;
  }, [visibleItems]);

  const stats = useMemo(() => {
    const now = Date.now();
    const sevenDaysMs = 7 * 86_400_000;
    let recent = 0;
    let unarchived = 0;
    let totalBytes = 0;
    const byBot = new Map<string, number>();
    for (const item of allItems) {
      totalBytes += item.sizeBytes;
      if (now - item.createdAtMs <= sevenDaysMs) recent += 1;
      if (!item.spaceId) unarchived += 1;
      if (item.botId) byBot.set(item.botId, (byBot.get(item.botId) ?? 0) + 1);
    }
    return { total: allItems.length, recent, unarchived, totalBytes, byBot };
  }, [allItems]);

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const base64 = await fileToBase64(file);
        await loomPersonalAssetsApi.create({
          name: file.name,
          kind: inferUploadKind(file),
          filename: file.name,
          mime: file.type || "application/octet-stream",
          base64,
          skipAutoAnalyze: !autoAnalyzeOnSave,
        });
      }
      await loadPersonalAssets();
      showToast(`已上传 ${files.length} 个资料`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "上传资料失败");
    } finally {
      setUploading(false);
    }
  };

  const handleToggleAutoAnalyze = async () => {
    const next = !autoAnalyzeOnSave;
    setAutoAnalyzeOnSave(next);
    try {
      const res = await loomPersonalAssetsApi.updateSettings({ autoAnalyzeOnSave: next });
      setAutoAnalyzeOnSave(res.settings.autoAnalyzeOnSave);
      showToast(next ? "已开启 AI 自动总结（上传后自动识别摘要与标签）" : "已关闭 AI 自动总结");
    } catch {
      setAutoAnalyzeOnSave(!next);
    }
  };

  const handleAnalyzePending = async () => {
    try {
      const res = await loomPersonalAssetsApi.analyzePending();
      await loadPersonalAssets(true);
      showToast(
        res.queued > 0 ? `已将 ${res.queued} 项资料加入 AI 分析队列` : "当前资料已全部完成分析",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "启动 AI 分析失败");
    }
  };

  const handleAnalyzeAsset = async (
    assetId: string,
    kind: LoomPersonalAssetAnalysisKind = "metadata",
  ) => {
    try {
      await loomPersonalAssetsApi.analyze(assetId, kind);
      await loadPersonalAssets(true);
      showToast(kind === "prompt" ? "已提交 AI 反推提示词" : "已提交 AI 自动总结");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "AI 分析启动失败");
    }
  };

  const handleDeleteItems = async (targets: readonly LibraryItem[]) => {
    const personalIds = targets.filter((t) => t.sourceType === "personal").map((t) => t.id);

    if (personalIds.length > 0) {
      await loomPersonalAssetsApi.remove(personalIds);
      setPersonalAssets((prev) => prev.filter((a) => !personalIds.includes(a.id)));
    }
    setActiveItem(null);
    setSelectedKeys(new Set());
    setBatchMode(false);
    showToast(`已删除 ${targets.length} 项资料`);
  };

  const toggleSelectKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleToggleAudio = (item: LibraryItem) => {
    if (!item.previewUrl) {
      setActiveItem(item);
      return;
    }
    if (playingAudioKey === item.key) {
      audioRef.current?.pause();
      setPlayingAudioKey(null);
      return;
    }
    if (audioRef.current) audioRef.current.pause();
    const audio = new Audio(item.previewUrl);
    audioRef.current = audio;
    audio.onended = () => setPlayingAudioKey(null);
    void audio.play().catch(() => setPlayingAudioKey(null));
    setPlayingAudioKey(item.key);
  };

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const renderCard = (item: LibraryItem) => {
    const isChecked = selectedKeys.has(item.key);
    const cardSelectOverlay = batchMode ? (
      <button
        type="button"
        aria-label={`选择 ${item.name}`}
        onClick={(e) => {
          e.stopPropagation();
          toggleSelectKey(item.key);
        }}
        className={`absolute left-2.5 top-2.5 z-20 flex size-6 items-center justify-center rounded-full border shadow-xs transition-colors ${
          isChecked
            ? "border-primary bg-primary text-primary-foreground"
            : "border-white/80 bg-card/90 text-muted-foreground"
        }`}
      >
        {isChecked ? <Check className="size-3.5" strokeWidth={2.2} /> : null}
      </button>
    ) : null;

    if (item.modality === "image") {
      return (
        <article
          key={item.key}
          onClick={() => (batchMode ? toggleSelectKey(item.key) : setActiveItem(item))}
          className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card shadow-[0_8px_24px_rgba(20,21,24,0.05)] transition-shadow hover:shadow-[0_12px_32px_rgba(20,21,24,0.09)] ${
            isChecked
              ? "border-primary ring-2 ring-primary/20"
              : "border-white/80 dark:border-border"
          }`}
        >
          {cardSelectOverlay}
          <div className="relative overflow-hidden bg-muted/40">
            {item.previewUrl ? (
              <img
                src={item.previewUrl}
                alt={item.name}
                loading="lazy"
                className="block max-h-72 w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
              />
            ) : (
              <div className="flex h-44 w-full items-center justify-center bg-gradient-to-br from-[#F4F2F7] via-card to-[#F0B699]/20 p-4 text-center text-body-sm font-medium text-foreground/80">
                {item.name}
              </div>
            )}
            <button
              type="button"
              aria-label="更多操作"
              onClick={(e) => {
                e.stopPropagation();
                setActiveItem(item);
              }}
              className="absolute right-2.5 top-2.5 flex size-7 items-center justify-center rounded-full bg-card/90 text-foreground opacity-0 shadow-xs transition-opacity group-hover:opacity-100"
            >
              <MoreHorizontal className="size-4" />
            </button>
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center opacity-0 transition-opacity group-hover:opacity-100">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onUseInChat([item]);
                }}
                className="pointer-events-auto rounded-full bg-primary/90 px-4 py-1 text-label font-medium text-primary-foreground shadow-[0_4px_12px_rgba(20,21,24,0.22)] hover:bg-primary"
              >
                使用
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-[#C7BEDB]/35 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                {item.extLabel}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
              {formatLibraryBytes(item.sizeBytes)}
            </span>
          </div>
        </article>
      );
    }

    if (item.modality === "video") {
      const isClip = item.subkind === "clip";
      const isStoryboard = item.subkind === "storyboard";
      return (
        <article
          key={item.key}
          onClick={() => (batchMode ? toggleSelectKey(item.key) : setActiveItem(item))}
          className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card shadow-[0_8px_24px_rgba(20,21,24,0.05)] transition-shadow hover:shadow-[0_12px_32px_rgba(20,21,24,0.09)] ${
            isChecked
              ? "border-primary ring-2 ring-primary/20"
              : "border-white/80 dark:border-border"
          }`}
        >
          {cardSelectOverlay}
          <div className="relative flex h-36 w-full items-center justify-center overflow-hidden bg-[#141518]/[0.05] dark:bg-muted/60">
            {!isClip && !isStoryboard && item.previewUrl ? (
              <video
                src={item.previewUrl}
                muted
                preload="none"
                className="block h-full w-full object-cover"
              />
            ) : (
              <div className="flex flex-col items-center gap-2 px-4 text-center">
                <div className="flex size-10 items-center justify-center rounded-2xl bg-card/90 text-foreground shadow-xs ring-1 ring-border/50">
                  {isClip ? (
                    <Scissors className="size-4" strokeWidth={1.8} />
                  ) : (
                    <Film className="size-4" strokeWidth={1.8} />
                  )}
                </div>
                <span className="line-clamp-2 text-[12px] font-medium text-foreground/85">
                  {item.name}
                </span>
              </div>
            )}
            <span className="pointer-events-none absolute right-2.5 top-2.5 rounded-full bg-[#141518]/75 px-2 py-0.5 text-[10.5px] font-medium text-white backdrop-blur-xs">
              {isClip ? "剪辑工程" : isStoryboard ? "分镜" : "视频"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-[#F0B699]/35 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                {getFileExtBadge(item)}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
              {formatLibraryBytes(item.sizeBytes)}
            </span>
          </div>
        </article>
      );
    }

    if (item.modality === "webpage" || item.modality === "presentation") {
      const isPpt = item.modality === "presentation";
      const revision = item.personalAsset?.revision ?? 1;
      const fallbackCover = (
        <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-[#F4F2F7] via-card to-[#E8EBF4]/70 p-3.5 dark:from-muted/60 dark:to-muted/20">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-card/90 px-2 py-0.5 text-[10.5px] font-medium text-foreground shadow-2xs ring-1 ring-border/50">
              {isPpt ? (
                <Monitor className="size-3 text-muted-foreground" strokeWidth={1.8} />
              ) : (
                <Globe className="size-3 text-muted-foreground" strokeWidth={1.8} />
              )}
              <span>{isPpt ? "演示文稿" : "网页"}</span>
            </span>
            {item.projectTitle ? (
              <span className="max-w-[110px] truncate text-[10.5px] text-muted-foreground">
                {item.projectTitle}
              </span>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            <p className="line-clamp-2 text-[13.5px] font-semibold leading-snug text-foreground">
              {item.name}
            </p>
            {item.description ? (
              <p className="line-clamp-1 text-[11px] text-muted-foreground">{item.description}</p>
            ) : null}
          </div>
        </div>
      );
      return (
        <article
          key={item.key}
          onClick={() => (batchMode ? toggleSelectKey(item.key) : setActiveItem(item))}
          className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card shadow-[0_8px_24px_rgba(20,21,24,0.05)] transition-shadow hover:shadow-[0_12px_32px_rgba(20,21,24,0.09)] ${
            isChecked
              ? "border-primary ring-2 ring-primary/20"
              : "border-white/80 dark:border-border"
          }`}
        >
          {cardSelectOverlay}
          <div className="relative h-36 w-full overflow-hidden bg-muted/40">
            <StaticHtmlThumb
              cacheKey={`pa:${item.id}@r${revision}`}
              sourceUrl={item.previewUrl ?? null}
              cachedThumbnailUrl={item.personalAsset?.thumbnailUrl ?? null}
              isPresentation={isPpt}
              onPersist={(dataUrl) =>
                loomPersonalAssetsApi
                  .saveThumbnail({ assetId: item.id, revision, dataUrl })
                  .then((res) => (res?.thumbnailUrl ? { thumbnailUrl: res.thumbnailUrl } : null))
                  .catch(() => null)
              }
              className={`block h-full w-full [&_img]:h-full [&_img]:w-full [&_img]:object-cover ${
                isPpt ? "[&_img]:object-center" : "[&_img]:object-top"
              }`}
              fallback={fallbackCover}
            />
            <span className="pointer-events-none absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-card/90 px-2 py-0.5 text-[10.5px] font-medium text-foreground shadow-2xs ring-1 ring-border/50 backdrop-blur-xs">
              {isPpt ? (
                <Monitor className="size-3 text-muted-foreground" strokeWidth={1.8} />
              ) : (
                <Globe className="size-3 text-muted-foreground" strokeWidth={1.8} />
              )}
              <span>{isPpt ? "演示文稿" : "网页"}</span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-[#C7BEDB]/35 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                {getFileExtBadge(item)}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
              {formatLibraryBytes(item.sizeBytes)}
            </span>
          </div>
        </article>
      );
    }

    if (item.modality === "whiteboard") {
      return (
        <article
          key={item.key}
          onClick={() => (batchMode ? toggleSelectKey(item.key) : setActiveItem(item))}
          className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card shadow-[0_8px_24px_rgba(20,21,24,0.05)] transition-shadow hover:shadow-[0_12px_32px_rgba(20,21,24,0.09)] ${
            isChecked
              ? "border-primary ring-2 ring-primary/20"
              : "border-white/80 dark:border-border"
          }`}
        >
          {cardSelectOverlay}
          <div
            className="relative flex h-32 w-full flex-col justify-between overflow-hidden p-3.5"
            style={{
              backgroundImage: "radial-gradient(rgba(20,21,24,0.12) 1px, transparent 1px)",
              backgroundSize: "14px 14px",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-card/95 px-2 py-0.5 text-[10.5px] font-medium text-foreground shadow-2xs ring-1 ring-border/50">
                <Workflow className="size-3 text-muted-foreground" strokeWidth={1.8} />
                <span>思考白板</span>
              </span>
              {item.projectTitle ? (
                <span className="max-w-[110px] truncate text-[10.5px] text-muted-foreground">
                  {item.projectTitle}
                </span>
              ) : null}
            </div>
            <p className="line-clamp-2 text-[13.5px] font-semibold leading-snug text-foreground">
              {item.name}
            </p>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-[#C7BEDB]/30 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                白板
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
              {formatLibraryBytes(item.sizeBytes)}
            </span>
          </div>
        </article>
      );
    }

    if (item.modality === "audio") {
      const playing = playingAudioKey === item.key;
      return (
        <article
          key={item.key}
          onClick={() => (batchMode ? toggleSelectKey(item.key) : setActiveItem(item))}
          className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card shadow-[0_8px_24px_rgba(20,21,24,0.05)] ${
            isChecked
              ? "border-primary ring-2 ring-primary/20"
              : "border-white/80 dark:border-border"
          }`}
        >
          {cardSelectOverlay}
          <div className="m-2 flex flex-col gap-2 rounded-lg bg-muted/60 p-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                aria-label={playing ? "暂停音频" : "播放音频"}
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleAudio(item);
                }}
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-card text-foreground shadow-xs"
              >
                {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
              </button>
              <svg className="h-8 flex-1" viewBox="0 0 180 32" fill="none" aria-hidden="true">
                {[12, 8, 5, 10, 4, 9, 6, 11, 3, 9, 13, 7, 10, 5, 11, 8].map((y, idx) => (
                  <rect
                    key={idx}
                    x={4 + idx * 8}
                    y={y}
                    width="3"
                    height={32 - y * 2}
                    rx="1.5"
                    fill={idx === 1 || idx === 2 || idx === 4 ? "currentColor" : "#8E929B"}
                    className="text-foreground"
                  />
                ))}
              </svg>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-[#F0B699]/35 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                {item.extLabel}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
              {formatLibraryBytes(item.sizeBytes)}
            </span>
          </div>
        </article>
      );
    }

    if (item.modality === "table") {
      return (
        <article
          key={item.key}
          onClick={() => (batchMode ? toggleSelectKey(item.key) : setActiveItem(item))}
          className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card shadow-[0_8px_24px_rgba(20,21,24,0.05)] ${
            isChecked
              ? "border-primary ring-2 ring-primary/20"
              : "border-white/80 dark:border-border"
          }`}
        >
          {cardSelectOverlay}
          <div className="p-2.5">
            <p className="mb-1.5 truncate text-[11px] font-medium text-muted-foreground">
              {item.description || "数据表格"}
            </p>
            <div className="overflow-hidden rounded-lg border border-border/60 text-[11px]">
              <div className="grid grid-cols-2 bg-[#2E9E5B]/10 px-2.5 py-1 font-medium text-foreground">
                <span>字段</span>
                <span>数值</span>
              </div>
              <div className="grid grid-cols-2 border-t border-border/40 px-2.5 py-1 text-muted-foreground">
                <span className="truncate">{item.name.replace(/\.[^.]+$/, "")}</span>
                <span className="text-foreground">已就绪</span>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-[#2E9E5B]/15 px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#242424] dark:text-foreground">
                {item.extLabel}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
              {formatLibraryBytes(item.sizeBytes)}
            </span>
          </div>
        </article>
      );
    }

    if (item.modality === "code") {
      return (
        <article
          key={item.key}
          onClick={() => (batchMode ? toggleSelectKey(item.key) : setActiveItem(item))}
          className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card shadow-[0_8px_24px_rgba(20,21,24,0.05)] ${
            isChecked
              ? "border-primary ring-2 ring-primary/20"
              : "border-white/80 dark:border-border"
          }`}
        >
          {cardSelectOverlay}
          <div className="m-2 rounded-lg bg-muted/60 p-2.5 font-mono text-[11px] leading-relaxed text-foreground">
            <p className="truncate">
              <span className="mr-1.5 text-muted-foreground">1</span>
              {item.name}
            </p>
            <p className="truncate text-muted-foreground">
              <span className="mr-1.5">2</span>
              {item.description || item.mimeType}
            </p>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                {item.extLabel}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
              {formatLibraryBytes(item.sizeBytes)}
            </span>
          </div>
        </article>
      );
    }

    if (item.mimeType === "application/pdf") {
      return (
        <article
          key={item.key}
          onClick={() => (batchMode ? toggleSelectKey(item.key) : setActiveItem(item))}
          className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card shadow-[0_8px_24px_rgba(20,21,24,0.05)] ${
            isChecked
              ? "border-primary ring-2 ring-primary/20"
              : "border-white/80 dark:border-border"
          }`}
        >
          {cardSelectOverlay}
          <div className="m-2 flex flex-col gap-2 rounded-lg bg-muted/50 p-3">
            <div className="flex items-center justify-between">
              <span className="rounded-sm bg-destructive/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-destructive">
                PDF
              </span>
              <span className="text-[11px] text-muted-foreground">
                {formatLibraryBytes(item.sizeBytes)}
              </span>
            </div>
            <p className="truncate text-[13px] font-semibold text-foreground">
              {item.name.replace(/\.pdf$/i, "")}
            </p>
            <div className="flex flex-col gap-1.5">
              <span className="h-1.5 w-3/4 rounded-full bg-border" />
              <span className="h-1.5 w-1/2 rounded-full bg-border" />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-destructive/15 px-1.5 py-0.5 font-mono text-[11px] font-medium text-destructive">
                PDF
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
          </div>
        </article>
      );
    }

    // Doc fallback card
    return (
      <article
        key={item.key}
        onClick={() => (batchMode ? toggleSelectKey(item.key) : setActiveItem(item))}
        className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card shadow-[0_8px_24px_rgba(20,21,24,0.05)] transition-shadow hover:shadow-[0_12px_32px_rgba(20,21,24,0.08)] ${
          isChecked ? "border-primary ring-2 ring-primary/20" : "border-white/80 dark:border-border"
        }`}
      >
        {cardSelectOverlay}
        <div className="flex flex-col gap-1.5 p-3.5">
          <h3 className="truncate text-[14px] font-semibold text-foreground">{item.name}</h3>
          {item.description ? (
            <p className="line-clamp-3 text-body-sm leading-relaxed text-muted-foreground">
              {item.description}
            </p>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="shrink-0 rounded-sm bg-[#C7BEDB]/35 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
              {item.extLabel}
            </span>
            <span className="truncate text-body-sm text-foreground">{item.name}</span>
          </div>
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
            {formatLibraryBytes(item.sizeBytes)}
          </span>
        </div>
      </article>
    );
  };

  const selectedItems = useMemo(
    () => allItems.filter((item) => selectedKeys.has(item.key)),
    [allItems, selectedKeys],
  );

  const usedMb = (stats.totalBytes / (1024 * 1024)).toFixed(1);
  const progressPct = Math.min(
    100,
    Math.max(6, Math.round((stats.totalBytes / (100 * 1024 * 1024)) * 100)),
  );

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files?.length) {
          void handleUpload(e.dataTransfer.files);
        }
      }}
      className="relative z-10 flex min-h-0 min-w-0 flex-1 overflow-hidden bg-transparent"
    >
      {/* Unified 48px Titlebar Slot (5.html #topbar-library) */}
      <ShellTopBarSlot owner="library">
        {/* Left: Title + View Mode Segmented Switcher */}
        <div className="app-no-drag flex min-w-0 items-center gap-3">
          <span className="shrink-0 text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground whitespace-nowrap">
            资料库
          </span>
          <div
            role="tablist"
            aria-label="资料视图切换"
            className="flex h-8 items-center gap-0.5 rounded-full bg-secondary/90 p-0.5"
          >
            {(
              [
                { id: "masonry", label: "瀑布流", icon: LayoutGrid },
                { id: "list", label: "列表", icon: List },
                { id: "graph", label: "图谱", icon: Waypoints },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setViewMode(tab.id)}
                  className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[12px] font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    active
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon className="size-3.5" strokeWidth={1.8} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Global Actions */}
        <div className="app-no-drag flex shrink-0 items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={autoAnalyzeOnSave}
            onClick={() => void handleToggleAutoAnalyze()}
            className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-secondary/80 px-3 text-[12px] font-medium text-foreground transition-colors duration-120 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {activeAnalysisCount > 0 ? (
              <Loader2 className="size-3.5 animate-spin text-primary" />
            ) : (
              <Sparkles className="size-3.5 text-foreground/80" strokeWidth={1.8} />
            )}
            <span>
              {activeAnalysisCount > 0 ? `AI 总结中 (${activeAnalysisCount})` : "AI 自动总结"}
            </span>
            <span
              aria-hidden="true"
              className={`size-1.5 rounded-full transition-colors ${
                autoAnalyzeOnSave ? "bg-success" : "bg-muted-foreground/35"
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => {
              setBatchMode((prev) => !prev);
              setSelectedKeys(new Set());
            }}
            className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              batchMode
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground"
            }`}
          >
            <CheckSquare className="size-3.5" strokeWidth={1.8} />
            <span>{batchMode ? "退出多选" : "批量选择"}</span>
          </button>

          <input
            ref={uploadInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleUpload(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => uploadInputRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-[12px] font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-50"
          >
            {uploading ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Upload className="size-3.5" strokeWidth={1.8} />
            )}
            <span>{uploading ? "上传中…" : "上传资料"}</span>
          </button>
        </div>
      </ShellTopBarSlot>

      {/* Left Library Sidebar (5.html: w-56 bg-card/65 backdrop-blur-md border-e border-border/50 p-3) */}
      <aside className="relative flex w-56 shrink-0 flex-col justify-between border-e border-border/50 bg-card/65 p-3 backdrop-blur-md">
        <div className="rk-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto">
          {/* Search Pill */}
          <form
            role="search"
            onSubmit={(e) => e.preventDefault()}
            className="flex h-8 items-center gap-2 rounded-full border border-border/70 bg-card px-3 transition-colors focus-within:border-foreground/25 focus-within:ring-1 focus-within:ring-border"
          >
            <Search className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="搜索资料名称或标签"
              placeholder="搜索资料名称、标签..."
              className="w-full bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground outline-none"
            />
          </form>

          {/* Primary Collections */}
          <div className="flex flex-col gap-1">
            {[
              { id: "all" as const, label: "全部资料", icon: Package, count: stats.total },
              { id: "recent" as const, label: "最近", icon: Clock, count: stats.recent },
              { id: "starred" as const, label: "星标收藏", icon: Star, count: undefined },
              { id: "unarchived" as const, label: "未归档", icon: Inbox, count: stats.unarchived },
            ].map((entry) => {
              const Icon = entry.icon;
              const active = collection === entry.id && !selectedBotId;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => {
                    if (modalityFilter === "design-systems") setModalityFilter("all");
                    setCollection(entry.id);
                    setSelectedBotId(null);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-1.5 transition-colors ${
                    active
                      ? "border border-border/60 bg-card font-medium text-foreground shadow-xs"
                      : "border border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground"
                  }`}
                >
                  <span className="inline-flex items-center gap-2 text-[12px]">
                    <Icon className="size-3.5" strokeWidth={1.75} />
                    <span>{entry.label}</span>
                  </span>
                  {entry.count !== undefined ? (
                    <span className="font-mono text-[12px] tabular-nums">{entry.count}</span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Bots */}
          <div className="flex flex-col gap-1.5 pt-1">
            <div className="flex items-center justify-between px-2">
              <span className="text-label font-medium text-muted-foreground">智能体</span>
            </div>

            <div className="flex flex-col gap-1">
              {bots.map((bot) => {
                const count = stats.byBot.get(bot.id) ?? 0;
                const active = selectedBotId === bot.id;
                return (
                  <button
                    key={bot.id}
                    type="button"
                    onClick={() => {
                      if (modalityFilter === "design-systems") setModalityFilter("all");
                      setSelectedBotId(active ? null : bot.id);
                      setCollection("all");
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 transition-colors ${
                      active ? "bg-card shadow-xs" : "hover:bg-card/60"
                    }`}
                  >
                    <span className="inline-flex min-w-0 items-center gap-2">
                      <BotAvatar
                        avatarSet={bot.avatarSet}
                        color={bot.color}
                        identity={bot.id}
                        size={20}
                        status={bot.status}
                      />
                      <span className="truncate text-body-sm text-foreground">{bot.name}</span>
                    </span>
                    {count > 0 ? (
                      <span className="font-mono text-[12px] tabular-nums text-muted-foreground">
                        {count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom Storage Summary */}
        <div className="pt-2">
          <div className="flex flex-col gap-1.5 rounded-xl border border-border/60 bg-card p-2.5">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-muted-foreground">云端素材空间</span>
              <span className="font-mono text-[12px] tabular-nums text-foreground">
                {usedMb} MB
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        </div>
      </aside>

      {/* Main Multi-Modal Asset Library Area */}
      <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Body */}
        {viewMode === "graph" ? (
          <LoomLibraryGraphView
            items={visibleItems}
            botsById={botsById}
            lineage={graphLineage}
            unanalyzedCount={unanalyzedPersonalCount}
            analyzingCount={activeAnalysisCount}
            onAnalyzePending={() => void handleAnalyzePending()}
            onSelectItem={(item) => setActiveItem(item)}
            onUseInChat={(item) => onUseInChat([item])}
            onAddToCanvas={async (item) => {
              await onAddToCanvas([item]);
              showToast(`已将「${item.name}」加入画布`);
            }}
          />
        ) : (
          <main className="rk-scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
            {/* Modality Filter Strip */}
            <div className="flex items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="模态筛选"
                className="flex flex-wrap items-center gap-1.5"
              >
                {MODALITY_FILTERS.map((mod) => {
                  const active = modalityFilter === mod.id;
                  const count = modalityCounts[mod.id];
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setModalityFilter(mod.id)}
                      className={`whitespace-nowrap rounded-full px-3 py-1 text-label font-medium tabular-nums transition-colors ${
                        active
                          ? "bg-primary text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.12)]"
                          : "border border-white/80 bg-card/90 text-muted-foreground hover:text-foreground dark:border-border"
                      }`}
                    >
                      {mod.label} {count}
                    </button>
                  );
                })}
              </div>
              <span className="hidden shrink-0 font-mono text-[12px] text-muted-foreground tabular-nums sm:inline">
                按时间倒序
              </span>
            </div>

            {modalityFilter === "design-systems" ? (
              <LoomDesignAssetsView embedded onCountChange={setDesignSystemCount} />
            ) : loadingPersonal && allItems.length === 0 ? (
              <div className="flex flex-1 items-center justify-center py-20 text-body-sm text-muted-foreground">
                <Loader2 className="mr-2 size-4 animate-spin" />
                <span>正在加载资料库…</span>
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="flex flex-1 items-center justify-center p-6">
                <section className="flex w-full max-w-[440px] flex-col items-start gap-5">
                  <span className="font-mono text-[12px] tracking-wide text-muted-foreground">
                    创作资料库 · 暂无匹配
                  </span>
                  <div className="flex flex-col gap-2">
                    <h2 className="text-[22px] font-semibold leading-[28px] tracking-[-0.44px] text-foreground">
                      {allItems.length === 0 ? "资料库还没有文件" : "当前筛选下没有资料"}
                    </h2>
                    <p className="text-[14px] leading-relaxed text-muted-foreground">
                      {allItems.length === 0
                        ? "可直接拖拽或点击上传图片、音频、文档、表格与代码，随时发给助手或加入画布。"
                        : "可以重置筛选条件查看全部资料，或继续上传新的参考文件。"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => uploadInputRef.current?.click()}
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-[13px] font-medium text-primary-foreground shadow-[0_4px_14px_rgba(20,21,24,0.16)] transition-colors hover:bg-primary/90"
                    >
                      <Upload className="size-4" strokeWidth={1.8} />
                      <span>上传资料</span>
                    </button>
                    {allItems.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery("");
                          setCollection("all");
                          setSelectedBotId(null);
                          setModalityFilter("all");
                        }}
                        className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border/60 bg-card/90 px-5 py-2 text-[13px] font-medium text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.04)] transition-colors hover:bg-card"
                      >
                        <span>重置筛选</span>
                      </button>
                    ) : null}
                  </div>
                </section>
              </div>
            ) : viewMode === "list" ? (
              <div className="flex flex-col gap-5 pb-4">
                {groupedListItems.map((group) => (
                  <section key={group.label} className="flex flex-col gap-2">
                    <div className="flex items-center justify-between px-1">
                      <h2 className="text-[12px] font-medium text-muted-foreground">
                        {group.label}
                      </h2>
                      <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
                        {group.items.length} 项
                      </span>
                    </div>

                    <div className="divide-y divide-border/40 overflow-hidden rounded-[24px] border border-white/90 bg-card shadow-[0_8px_24px_rgba(20,21,24,0.04)] dark:border-border">
                      {group.items.map((item) => {
                        const bot = item.botId ? botsById.get(item.botId) : undefined;
                        const checked = selectedKeys.has(item.key);
                        const starred = isStarred(item);
                        const primaryTag = item.tags[0];
                        const extBadge = getFileExtBadge(item);
                        return (
                          <article
                            key={item.key}
                            onClick={() =>
                              batchMode ? toggleSelectKey(item.key) : setActiveItem(item)
                            }
                            className="group flex cursor-pointer items-center justify-between gap-4 px-4 py-3 transition-colors duration-150 hover:bg-muted/45"
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              {batchMode ? (
                                <input
                                  type="checkbox"
                                  aria-label={`选择 ${item.name}`}
                                  checked={checked}
                                  onChange={() => toggleSelectKey(item.key)}
                                  onClick={(e) => e.stopPropagation()}
                                  className="size-4 shrink-0 rounded-[6px] border-border accent-primary"
                                />
                              ) : null}

                              {item.modality === "image" && item.previewUrl ? (
                                <img
                                  src={item.previewUrl}
                                  alt={item.name}
                                  loading="lazy"
                                  decoding="async"
                                  className="size-10 shrink-0 rounded-[12px] object-cover ring-1 ring-border/40"
                                />
                              ) : item.modality === "webpage" ? (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-[#C7BEDB]/40 bg-[#C7BEDB]/25 text-foreground">
                                  <Globe className="size-[18px]" strokeWidth={1.8} />
                                </div>
                              ) : item.modality === "presentation" ? (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-[#C7BEDB]/40 bg-[#C7BEDB]/25 text-foreground">
                                  <Monitor className="size-[18px]" strokeWidth={1.8} />
                                </div>
                              ) : item.modality === "whiteboard" ? (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-[#C7BEDB]/40 bg-[#F4F2F7] text-foreground dark:bg-muted">
                                  <Workflow className="size-[18px]" strokeWidth={1.8} />
                                </div>
                              ) : item.modality === "video" ? (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-[#F0B699]/25 text-foreground">
                                  {item.subkind === "clip" ? (
                                    <Scissors className="size-[18px]" strokeWidth={1.8} />
                                  ) : (
                                    <Film className="size-[18px]" strokeWidth={1.8} />
                                  )}
                                </div>
                              ) : item.modality === "doc" ? (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-[#C7BEDB]/40 bg-[#C7BEDB]/25 text-[12px] font-medium text-foreground">
                                  {extBadge === "FILE" ? "文本" : extBadge}
                                </div>
                              ) : item.modality === "audio" ? (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-muted text-foreground">
                                  <AudioLines className="size-[18px]" strokeWidth={1.8} />
                                </div>
                              ) : (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-muted font-mono text-[11px] font-medium text-foreground">
                                  {extBadge}
                                </div>
                              )}

                              <div className="flex min-w-0 flex-col gap-0.5">
                                <div className="flex min-w-0 items-center gap-2">
                                  <span className="truncate text-[14px] font-semibold leading-5 tracking-[-0.14px] text-foreground">
                                    {item.name}
                                  </span>
                                  {primaryTag ? (
                                    <span className="shrink-0 rounded-full bg-[#F4F2F7] px-2 py-0.5 text-[11px] font-medium text-muted-foreground dark:bg-muted">
                                      #{primaryTag}
                                    </span>
                                  ) : item.modality === "image" || item.modality === "doc" ? (
                                    <span className="shrink-0 rounded-[6px] bg-[#C7BEDB]/35 px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                                      {extBadge}
                                    </span>
                                  ) : null}
                                </div>
                                <p className="truncate text-[12px] leading-[18px] text-muted-foreground tabular-nums">
                                  {formatLibraryBytes(item.sizeBytes)}
                                  {item.description ? ` · ${item.description}` : ""}
                                </p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
                              {bot ? (
                                <span className="hidden items-center gap-1.5 rounded-full bg-muted/70 px-2.5 py-0.5 text-[12px] font-medium text-muted-foreground sm:inline-flex">
                                  <BotAvatar
                                    avatarSet={bot.avatarSet}
                                    color={bot.color}
                                    identity={bot.id}
                                    size={14}
                                    status={bot.status}
                                  />
                                  <span>{bot.name}</span>
                                </span>
                              ) : null}

                              <span className="w-11 text-right font-mono text-[12px] text-muted-foreground tabular-nums">
                                {formatTimeHHmm(item.createdAtMs)}
                              </span>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onUseInChat([item]);
                                }}
                                className="rounded-full bg-primary px-3 py-1 text-[12px] font-medium text-primary-foreground opacity-0 transition-opacity duration-150 hover:bg-primary/90 group-hover:opacity-100"
                              >
                                使用
                              </button>

                              <button
                                type="button"
                                aria-label={starred ? "取消星标" : "星标收藏"}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleStar(item);
                                }}
                                className={`flex size-8 items-center justify-center rounded-full transition-all duration-150 hover:bg-muted ${
                                  starred
                                    ? "text-[#C47000] opacity-100"
                                    : "text-muted-foreground opacity-0 group-hover:opacity-100"
                                }`}
                              >
                                <Star
                                  className="size-4"
                                  strokeWidth={1.8}
                                  fill={starred ? "currentColor" : "none"}
                                />
                              </button>

                              <button
                                type="button"
                                aria-label="更多操作"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveItem(item);
                                }}
                                className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                              >
                                <MoreHorizontal className="size-4" strokeWidth={1.8} />
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="flex flex-col gap-3">{masonryColumns[0].map(renderCard)}</div>
                <div className="flex flex-col gap-3">{masonryColumns[1].map(renderCard)}</div>
                <div className="flex flex-col gap-3">{masonryColumns[2].map(renderCard)}</div>
                <div className="flex flex-col gap-3">{masonryColumns[3].map(renderCard)}</div>
              </div>
            )}
          </main>
        )}

        {/* Batch Action Bar */}
        {batchMode && selectedItems.length > 0 ? (
          <div className="pointer-events-auto fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/80 bg-card/95 px-4 py-2 shadow-[0_12px_36px_rgba(20,21,24,0.16)] backdrop-blur-md dark:border-border">
            <span className="px-2 text-label font-medium text-foreground tabular-nums">
              已选 {selectedItems.length} 项
            </span>
            <button
              type="button"
              onClick={() => onUseInChat(selectedItems)}
              className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-label font-medium text-primary-foreground"
            >
              <MessageSquare className="size-3.5" />
              <span>发到对话</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await onAddToCanvas(selectedItems);
                setBatchMode(false);
                setSelectedKeys(new Set());
                showToast(`已将 ${selectedItems.length} 项加入画布`);
              }}
              className="inline-flex items-center gap-1 rounded-full bg-muted px-3 py-1 text-label font-medium text-foreground hover:bg-muted/80"
            >
              <PlusSquare className="size-3.5" />
              <span>加入画布</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteItems(selectedItems)}
              className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-3 py-1 text-label font-medium text-destructive hover:bg-destructive/20"
            >
              <Trash2 className="size-3.5" />
              <span>删除</span>
            </button>
            <button
              type="button"
              aria-label="取消多选"
              onClick={() => {
                setBatchMode(false);
                setSelectedKeys(new Set());
              }}
              className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ) : null}
      </div>

      {/* Detail Modal */}
      <LoomLibraryDetailModal
        item={activeItem}
        botsById={botsById}
        starred={activeItem ? isStarred(activeItem) : false}
        analysisState={
          activeItem?.sourceType === "personal" ? analysisStates[activeItem.id] : undefined
        }
        onToggleStar={toggleStar}
        onPrev={
          visibleItems.length > 1 && activeItem
            ? () => {
                const idx = visibleItems.findIndex((x) => x.key === activeItem.key);
                if (idx >= 0) {
                  setActiveItem(
                    visibleItems[(idx - 1 + visibleItems.length) % visibleItems.length] ?? null,
                  );
                }
              }
            : undefined
        }
        onNext={
          visibleItems.length > 1 && activeItem
            ? () => {
                const idx = visibleItems.findIndex((x) => x.key === activeItem.key);
                if (idx >= 0) {
                  setActiveItem(visibleItems[(idx + 1) % visibleItems.length] ?? null);
                }
              }
            : undefined
        }
        onClose={() => setActiveItem(null)}
        onUseInChat={(item) => {
          setActiveItem(null);
          onUseInChat([item]);
        }}
        onAddToCanvas={async (item) => {
          await onAddToCanvas([item]);
          showToast(`已将「${item.name}」加入画布`);
        }}
        onDelete={async (item) => {
          await handleDeleteItems([item]);
        }}
        onPersonalAssetUpdated={(updated) => {
          setPersonalAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          showToast("素材档案已保存");
        }}
        onAnalyzeAsset={handleAnalyzeAsset}
        onSavedArtifact={() => {
          void loadPersonalAssets(true);
          showToast("已存入个人资料库");
        }}
      />
    </div>
  );
}
