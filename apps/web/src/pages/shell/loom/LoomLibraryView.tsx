import type { MessageDescriptor } from "@lingui/core";
import { msg, t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { StaticHtmlThumb } from "@designpod/canvas-host/workspace";
import { onLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import type {
  LoomPersonalAsset,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetAnalysisState,
  LoomPersonalAssetKind,
} from "@designpod/canvas-contracts/ipc";
import {
  classifyLibraryModality,
  classifyLibrarySubkind,
  DESIGNPOD_LIBRARY_MODALITY_FILTERS,
  type LibraryGraphLineageData,
  type LoomLibraryModalityFilter,
  resolvePersonalAssetBotId as resolvePersonalAssetBotIdFromIds,
} from "@designpod/canvas-contracts/library";
import type { Bot } from "@designpod/contracts";
import {
  BotAvatar,
  Checkbox,
  humanizeUiError,
  ListSearchInput,
  toast,
} from "@designpod/ui-web";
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
  LoaderCircle,
  MessageSquare,
  Monitor,
  Ellipsis as MoreHorizontal,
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
import { useConfirm } from "../../../components/ConfirmDialog";
import { loomDesignSystemsApi, loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";
import { LoomDesignAssetsView } from "../../space/LoomDesignAssetsView";
import { ShellTopBarSlot } from "../shell-topbar-context";
import type { LibraryItem, LibraryModality } from "./LoomLibraryDetailModal";
import { formatLibraryBytes, LoomLibraryDetailModal } from "./LoomLibraryDetailModal";
import { LoomLibraryGraphView } from "./LoomLibraryGraphView";

type LibraryViewMode = "masonry" | "list" | "graph";
type CollectionFilter = "all" | "recent" | "starred" | "unarchived";

function inferUploadKind(file: File): LoomPersonalAssetKind {
  const lower = file.name.toLowerCase();
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/") || /\.(timeline|video-edit)\.json$/i.test(lower)) return "video";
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
  if (diffDays === 0) return coreT`Today`;
  if (diffDays === 1) return coreT`Yesterday`;
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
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
      return coreT`Text`;
    case "audio":
      return coreT`Audio`;
    case "table":
      return coreT`Table`;
    case "code":
      return coreT`Code`;
    case "video":
      return item.subkind === "clip" ? coreT`Clip` : coreT`Video`;
    case "webpage":
      return coreT`Web`;
    case "presentation":
      return "PPT";
    case "whiteboard":
      return coreT`Board`;
    default:
      return coreT`File`;
  }
}

const MODALITY_FILTER_LABELS: Partial<Record<LibraryModalityFilter, MessageDescriptor>> = {
  all: msg`All`,
  image: msg`Images`,
  video: msg`Videos`,
  webpage: msg`Webpages`,
  presentation: msg`Slides`,
  whiteboard: msg`Whiteboards`,
  doc: msg`Docs`,
  audio: msg`Audio`,
  table: msg`Tables`,
  code: msg`Code`,
  "design-systems": msg`Design Specs`,
};

function resolvePersonalAssetBotId(asset: LoomPersonalAsset, bots: readonly Bot[]): string | null {
  return resolvePersonalAssetBotIdFromIds(
    asset.source?.projectId,
    bots.map((b) => b.id),
  );
}

type LibraryModalityFilter = LoomLibraryModalityFilter;

const MODALITY_FILTERS = DESIGNPOD_LIBRARY_MODALITY_FILTERS;

export function LoomLibraryView({
  active = true,
  bots,
  onUseInChat,
  onAddToCanvas,
  onBrowseDesignSystemMarket,
  onUseDesignSystem,
}: {
  active?: boolean;
  bots: readonly Bot[];
  onUseInChat: (items: readonly LibraryItem[]) => void | Promise<void>;
  onAddToCanvas: (items: readonly LibraryItem[]) => Promise<void>;
  onBrowseDesignSystemMarket?: () => void;
  onUseDesignSystem?: (asset: {
    readonly id: string;
    readonly name: string;
    readonly description: string;
  }) => void;
}) {
  const { t, i18n } = useLingui();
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
  const [activeItemKey, setActiveItemKey] = useState<string | null>(null);
  const setActiveItem = useCallback((item: LibraryItem | null) => {
    setActiveItemKey(item?.key ?? null);
  }, []);
  const [playingAudioKey, setPlayingAudioKey] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msgText: string) => {
    if (/fail|error|unable|timeout|失败|错误|异常|未能|超时|无法/i.test(msgText)) {
      toast.error(humanizeUiError(msgText));
    } else {
      toast.success(msgText);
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
        if (!silent) showToast(err instanceof Error ? err.message : coreT`Failed to load personal library`);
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
    const onChanged = () => {
      void loadPersonalAssets(true);
    };
    window.addEventListener("loom:personal-assets-changed", onChanged);
    return () => window.removeEventListener("loom:personal-assets-changed", onChanged);
  }, [loadPersonalAssets]);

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
      const modality = classifyLibraryModality(fileHint, mimeType, asset.kind);
      const subkind = classifyLibrarySubkind(fileHint, asset.kind);
      const extLabel =
        modality === "whiteboard"
          ? t`Board`
          : subkind === "clip"
            ? t`Clip`
            : subkind === "storyboard"
              ? t`Storyboard`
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
  }, [bots, personalAssets, t]);

  const activeItem = useMemo(
    () => (activeItemKey ? (allItems.find((i) => i.key === activeItemKey) ?? null) : null),
    [activeItemKey, allItems],
  );

  const isStarred = useCallback(
    (item: LibraryItem) =>
      Boolean(item.personalAsset?.favorite) || (item.rating !== null && item.rating >= 4),
    [],
  );

  const toggleStar = useCallback(
    (item: LibraryItem) => {
      const asset = item.personalAsset;
      if (!asset) return;
      const nextFavorite = !asset.favorite;
      setPersonalAssets((prev) =>
        prev.map((a) => (a.id === asset.id ? { ...a, favorite: nextFavorite } : a)),
      );
      void loomPersonalAssetsApi
        .patch(asset.id, { favorite: nextFavorite, revision: asset.revision })
        .then((updated) => {
          setPersonalAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
        })
        .catch((err) => {
          setPersonalAssets((prev) =>
            prev.map((a) => (a.id === asset.id ? { ...a, favorite: asset.favorite } : a)),
          );
          showToast(err instanceof Error ? err.message : coreT`Failed to update favorite state`);
        });
    },
    [showToast],
  );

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
    const refreshPersonalDesignSystemCount = () => {
      void loomDesignSystemsApi
        .list()
        .then((res) => {
          if (mounted) {
            setDesignSystemCount(res.assets.filter((a) => !a.isPreset).length);
          }
        })
        .catch(() => {});
    };
    refreshPersonalDesignSystemCount();
    const unsubscribe = onLoomCanvasEvent(
      "loom:design-systems-updated",
      refreshPersonalDesignSystemCount,
    );
    return () => {
      mounted = false;
      unsubscribe();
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
      showToast(t`Uploaded ${files.length} asset(s)`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t`Failed to upload assets`);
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
      showToast(
        next
          ? t`AI auto-summary enabled (extracts summaries & tags on upload)`
          : t`AI auto-summary disabled`,
      );
    } catch {
      setAutoAnalyzeOnSave(!next);
    }
  };

  const handleAnalyzePending = async () => {
    try {
      const res = await loomPersonalAssetsApi.analyzePending();
      await loadPersonalAssets(true);
      showToast(
        res.queued > 0
          ? t`Queued ${res.queued} asset(s) for AI analysis`
          : t`All assets are already analyzed`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : t`Failed to start AI analysis`);
    }
  };

  const handleAnalyzeAsset = async (
    assetId: string,
    kind: LoomPersonalAssetAnalysisKind = "metadata",
  ) => {
    try {
      await loomPersonalAssetsApi.analyze(assetId, kind);
      await loadPersonalAssets(true);
      showToast(
        kind === "prompt" ? t`Submitted AI prompt extraction` : t`Submitted AI auto-summary`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : t`Failed to start AI analysis`);
    }
  };

  const { confirm, dialog: confirmDialog } = useConfirm();

  const handleDeleteItems = async (targets: readonly LibraryItem[]) => {
    if (targets.length === 0) return;
    const firstName = targets[0]?.name ?? "";
    const ok = await confirm({
      title:
        targets.length === 1
          ? t`Delete asset "${firstName}"?`
          : t`Delete ${targets.length} selected assets?`,
      description: t`This will permanently remove them from your personal library and cannot be undone (copies already placed on canvas are unaffected).`,
      confirmLabel: t`Confirm Delete`,
    });
    if (!ok) return;
    const personalIds = targets.filter((it) => it.sourceType === "personal").map((it) => it.id);

    if (personalIds.length > 0) {
      await loomPersonalAssetsApi.remove(personalIds);
      setPersonalAssets((prev) => prev.filter((a) => !personalIds.includes(a.id)));
    }
    setActiveItem(null);
    setSelectedKeys(new Set());
    setBatchMode(false);
    showToast(t`Deleted ${targets.length} asset(s)`);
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
        aria-label={t`Select ${item.name}`}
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
        {isChecked ? <Check className="size-3.5" /> : null}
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
              <div className="flex h-44 w-full items-center justify-center bg-gradient-to-br from-muted via-card to-[#F0B699]/20 p-4 text-center text-body-sm font-medium text-foreground/80">
                {item.name}
              </div>
            )}
            <button
              type="button"
              aria-label={t`More actions`}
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
                {t`Use`}
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-[#C7BEDB]/35 px-1.5 py-0.5 font-mono text-caption font-medium text-foreground">
                {item.extLabel}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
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
          <div className="relative flex h-36 w-full items-center justify-center overflow-hidden bg-foreground/[0.05] dark:bg-muted/60">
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
                  {isClip ? <Scissors className="size-4" /> : <Film className="size-4" />}
                </div>
                <span className="line-clamp-2 text-label font-medium text-foreground/85">
                  {item.name}
                </span>
              </div>
            )}
            <span className="pointer-events-none absolute right-2.5 top-2.5 rounded-full bg-[#141518]/75 px-2 py-0.5 text-caption font-medium text-white backdrop-blur-xs">
              {isClip ? t`Edit Project` : isStoryboard ? t`Storyboard` : t`Video`}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-[#F0B699]/35 px-1.5 py-0.5 font-mono text-caption font-medium text-foreground">
                {getFileExtBadge(item)}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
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
        <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-muted via-card to-[#E8EBF4]/70 p-3.5 dark:from-muted/60 dark:to-muted/20">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-card/90 px-2 py-0.5 text-caption font-medium text-foreground shadow-2xs ring-1 ring-border/50">
              {isPpt ? (
                <Monitor className="size-3 text-muted-foreground" />
              ) : (
                <Globe className="size-3 text-muted-foreground" />
              )}
              <span>{isPpt ? t`Presentation` : t`Webpage`}</span>
            </span>
            {item.projectTitle ? (
              <span className="max-w-[110px] truncate text-caption text-muted-foreground">
                {item.projectTitle}
              </span>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            <p className="line-clamp-2 text-body font-semibold leading-snug text-foreground">
              {item.name}
            </p>
            {item.description ? (
              <p className="line-clamp-1 text-caption text-muted-foreground">{item.description}</p>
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
            <span className="pointer-events-none absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-card/90 px-2 py-0.5 text-caption font-medium text-foreground shadow-2xs ring-1 ring-border/50 backdrop-blur-xs">
              {isPpt ? (
                <Monitor className="size-3 text-muted-foreground" />
              ) : (
                <Globe className="size-3 text-muted-foreground" />
              )}
              <span>{isPpt ? t`Presentation` : t`Webpage`}</span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-[#C7BEDB]/35 px-1.5 py-0.5 font-mono text-caption font-medium text-foreground">
                {getFileExtBadge(item)}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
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
              <span className="inline-flex items-center gap-1 rounded-full bg-card/95 px-2 py-0.5 text-caption font-medium text-foreground shadow-2xs ring-1 ring-border/50">
                <Workflow className="size-3 text-muted-foreground" />
                <span>{t`Whiteboard`}</span>
              </span>
              {item.projectTitle ? (
                <span className="max-w-[110px] truncate text-caption text-muted-foreground">
                  {item.projectTitle}
                </span>
              ) : null}
            </div>
            <p className="line-clamp-2 text-body font-semibold leading-snug text-foreground">
              {item.name}
            </p>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-[#C7BEDB]/30 px-1.5 py-0.5 font-mono text-caption font-medium text-foreground">
                {t`Board`}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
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
                aria-label={playing ? t`Pause audio` : t`Play audio`}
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
              <span className="shrink-0 rounded-sm bg-[#F0B699]/35 px-1.5 py-0.5 font-mono text-caption font-medium text-foreground">
                {item.extLabel}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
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
            <p className="mb-1.5 truncate text-caption font-medium text-muted-foreground">
              {item.description || t`Data Table`}
            </p>
            <div className="overflow-hidden rounded-lg border border-border/60 text-caption">
              <div className="grid grid-cols-2 bg-success/10 px-2.5 py-1 font-medium text-foreground">
                <span>{t`Field`}</span>
                <span>{t`Value`}</span>
              </div>
              <div className="grid grid-cols-2 border-t border-border/40 px-2.5 py-1 text-muted-foreground">
                <span className="truncate">{item.name.replace(/\.[^.]+$/, "")}</span>
                <span className="text-foreground">{t`Ready`}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-success/15 px-1.5 py-0.5 font-mono text-caption font-medium text-[#242424] dark:text-foreground">
                {item.extLabel}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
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
          <div className="m-2 rounded-lg bg-muted/60 p-2.5 font-mono text-caption leading-relaxed text-foreground">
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
              <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-caption font-medium text-foreground">
                {item.extLabel}
              </span>
              <span className="truncate text-body-sm text-foreground">{item.name}</span>
            </div>
            <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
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
              <span className="rounded-sm bg-destructive/15 px-1.5 py-0.5 font-mono text-caption font-medium text-destructive">
                PDF
              </span>
              <span className="text-caption text-muted-foreground">
                {formatLibraryBytes(item.sizeBytes)}
              </span>
            </div>
            <p className="truncate text-body-sm font-semibold text-foreground">
              {item.name.replace(/\.pdf$/i, "")}
            </p>
            <div className="flex flex-col gap-1.5">
              <span className="h-1.5 w-3/4 rounded-full bg-border" />
              <span className="h-1.5 w-1/2 rounded-full bg-border" />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-sm bg-destructive/15 px-1.5 py-0.5 font-mono text-caption font-medium text-destructive">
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
          <h3 className="truncate text-body font-semibold text-foreground">{item.name}</h3>
          {item.description ? (
            <p className="line-clamp-3 text-body-sm leading-relaxed text-muted-foreground">
              {item.description}
            </p>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="shrink-0 rounded-sm bg-[#C7BEDB]/35 px-1.5 py-0.5 font-mono text-caption font-medium text-foreground">
              {item.extLabel}
            </span>
            <span className="truncate text-body-sm text-foreground">{item.name}</span>
          </div>
          <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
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
          <span className="shrink-0 text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground whitespace-nowrap">
            {t`Library`}
          </span>
          <div
            role="tablist"
            aria-label={t`Library view switcher`}
            className="flex h-8 items-center gap-0.5 rounded-full bg-secondary/90 p-0.5"
          >
            {(
              [
                { id: "masonry", label: t`Masonry`, icon: LayoutGrid },
                { id: "list", label: t`List`, icon: List },
                { id: "graph", label: t`Graph`, icon: Waypoints },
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
                  className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-label font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    active
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon className="size-3.5" />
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
            className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-secondary/80 px-3 text-label font-medium text-foreground transition-colors duration-120 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {activeAnalysisCount > 0 ? (
              <LoaderCircle className="size-3.5 animate-spin text-primary" />
            ) : (
              <Sparkles className="size-3.5 text-foreground/80" />
            )}
            <span>
              {activeAnalysisCount > 0
                ? t`AI Summarizing (${activeAnalysisCount})`
                : t`AI Auto-Summary`}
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
            className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              batchMode
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground"
            }`}
          >
            <CheckSquare className="size-3.5" />
            <span>{batchMode ? t`Done selecting` : t`Select`}</span>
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
            className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-label font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-50"
          >
            {uploading ? (
              <LoaderCircle className="size-3.5 animate-spin" />
            ) : (
              <Upload className="size-3.5" />
            )}
            <span>{uploading ? t`Uploading…` : t`Upload`}</span>
          </button>
        </div>
      </ShellTopBarSlot>

      {/* Left Library Sidebar (5.html: w-56 bg-card/65 backdrop-blur-md border-e border-border/50 p-3) */}
      <aside className="relative flex w-56 shrink-0 flex-col justify-between border-e border-border/50 bg-card/65 p-3 backdrop-blur-md">
        <div className="loom-no-scrollbar flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto">
          {/* Search Pill */}
          <form role="search" onSubmit={(e) => e.preventDefault()}>
            <ListSearchInput
              query={searchQuery}
              setQuery={setSearchQuery}
              label={t`Search assets or tags`}
              placeholder={t`Search name, tags...`}
              shape="pill"
              size="sm"
              surface="card"
            />
          </form>

          {/* Primary Collections */}
          <div className="flex flex-col gap-1">
            {[
              { id: "all" as const, label: t`All Assets`, icon: Package, count: stats.total },
              { id: "recent" as const, label: t`Recent`, icon: Clock, count: stats.recent },
              { id: "starred" as const, label: t`Starred`, icon: Star, count: undefined },
              { id: "unarchived" as const, label: t`Unarchived`, icon: Inbox, count: stats.unarchived },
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
                  <span className="inline-flex items-center gap-2 text-label">
                    <Icon className="size-3.5" />
                    <span>{entry.label}</span>
                  </span>
                  {entry.count !== undefined ? (
                    <span className="font-mono text-label tabular-nums">{entry.count}</span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Bots */}
          <div className="flex flex-col gap-1.5 pt-1">
            <div className="flex items-center justify-between px-2">
              <span className="text-label font-medium text-muted-foreground">{t`Assistants`}</span>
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
                      <span className="font-mono text-label tabular-nums text-muted-foreground">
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
            <div className="flex items-center justify-between text-label">
              <span className="text-muted-foreground">{t`Cloud Asset Storage`}</span>
              <span className="font-mono text-label tabular-nums text-foreground">{usedMb} MB</span>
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
              showToast(t`Added "${item.name}" to canvas`);
            }}
          />
        ) : (
          <main className="rk-scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
            {/* Modality Filter Strip */}
            <div className="flex items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label={t`Filter by format`}
                className="flex flex-wrap items-center gap-1.5"
              >
                {MODALITY_FILTERS.map((mod) => {
                  const active = modalityFilter === mod.id;
                  const count = modalityCounts[mod.id];
                  const modDescriptor = MODALITY_FILTER_LABELS[mod.id];
                  const modLabel = modDescriptor ? i18n._(modDescriptor) : mod.label;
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
                      {modLabel} {count}
                    </button>
                  );
                })}
              </div>
              <span className="hidden shrink-0 font-mono text-label text-muted-foreground tabular-nums sm:inline">
                {t`Newest first`}
              </span>
            </div>

            {modalityFilter === "design-systems" ? (
              <LoomDesignAssetsView
                embedded
                scope="library"
                onCountChange={setDesignSystemCount}
                onBrowseMarket={onBrowseDesignSystemMarket}
                onUseInChat={onUseDesignSystem}
              />
            ) : loadingPersonal && allItems.length === 0 ? (
              <div className="flex flex-1 items-center justify-center py-20 text-body-sm text-muted-foreground">
                <LoaderCircle className="mr-2 size-4 animate-spin" />
                <span>{t`Loading library…`}</span>
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="flex flex-1 items-center justify-center p-6">
                <section className="flex w-full max-w-[440px] flex-col items-start gap-5">
                  <span className="font-mono text-label tracking-wide text-muted-foreground">
                    {t`Asset Library · No Matches`}
                  </span>
                  <div className="flex flex-col gap-2">
                    <h2 className="text-heading2 font-semibold leading-[28px] tracking-[-0.44px] text-foreground">
                      {allItems.length === 0
                        ? t`Your library has no files yet`
                        : t`No assets match current filters`}
                    </h2>
                    <p className="text-body leading-relaxed text-muted-foreground">
                      {allItems.length === 0
                        ? t`Drag and drop or click to upload images, audio, documents, spreadsheets, and code to reuse with assistants or on the canvas.`
                        : t`Reset filters to view all assets, or upload new reference files.`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => uploadInputRef.current?.click()}
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-body-sm font-medium text-primary-foreground shadow-[0_4px_14px_rgba(20,21,24,0.16)] transition-colors hover:bg-primary/90"
                    >
                      <Upload className="size-4" />
                      <span>{t`Upload`}</span>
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
                        className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border/60 bg-card/90 px-5 py-2 text-body-sm font-medium text-foreground shadow-[0_2px_8px_rgba(20,21,24,0.04)] transition-colors hover:bg-card"
                      >
                        <span>{t`Reset Filters`}</span>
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
                      <h2 className="text-label font-medium text-muted-foreground">
                        {group.label}
                      </h2>
                      <span className="font-mono text-label text-muted-foreground tabular-nums">
                        {t`${group.items.length} items`}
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
                                <Checkbox
                                  aria-label={t`Select ${item.name}`}
                                  checked={checked}
                                  onCheckedChange={() => toggleSelectKey(item.key)}
                                  onClick={(e) => e.stopPropagation()}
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
                                  <Globe className="size-[18px]" />
                                </div>
                              ) : item.modality === "presentation" ? (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-[#C7BEDB]/40 bg-[#C7BEDB]/25 text-foreground">
                                  <Monitor className="size-[18px]" />
                                </div>
                              ) : item.modality === "whiteboard" ? (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-[#C7BEDB]/40 bg-muted text-foreground">
                                  <Workflow className="size-[18px]" />
                                </div>
                              ) : item.modality === "video" ? (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-[#F0B699]/25 text-foreground">
                                  {item.subkind === "clip" ? (
                                    <Scissors className="size-[18px]" />
                                  ) : (
                                    <Film className="size-[18px]" />
                                  )}
                                </div>
                              ) : item.modality === "doc" ? (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-[#C7BEDB]/40 bg-[#C7BEDB]/25 text-label font-medium text-foreground">
                                  {extBadge === "FILE" ? t`TEXT` : extBadge}
                                </div>
                              ) : item.modality === "audio" ? (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-muted text-foreground">
                                  <AudioLines className="size-[18px]" />
                                </div>
                              ) : (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-muted font-mono text-caption font-medium text-foreground">
                                  {extBadge}
                                </div>
                              )}

                              <div className="flex min-w-0 flex-col gap-0.5">
                                <div className="flex min-w-0 items-center gap-2">
                                  <span className="truncate text-body font-semibold leading-5 tracking-[-0.14px] text-foreground">
                                    {item.name}
                                  </span>
                                  {primaryTag ? (
                                    <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-caption font-medium text-muted-foreground dark:bg-muted">
                                      #{primaryTag}
                                    </span>
                                  ) : item.modality === "image" || item.modality === "doc" ? (
                                    <span className="shrink-0 rounded-[6px] bg-[#C7BEDB]/35 px-1.5 py-0.5 font-mono text-caption text-foreground">
                                      {extBadge}
                                    </span>
                                  ) : null}
                                </div>
                                <p className="truncate text-label leading-[18px] text-muted-foreground tabular-nums">
                                  {formatLibraryBytes(item.sizeBytes)}
                                  {item.description ? ` · ${item.description}` : ""}
                                </p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
                              {bot ? (
                                <span className="hidden items-center gap-1.5 rounded-full bg-muted/70 px-2.5 py-0.5 text-label font-medium text-muted-foreground sm:inline-flex">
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

                              <span className="w-11 text-right font-mono text-label text-muted-foreground tabular-nums">
                                {formatTimeHHmm(item.createdAtMs)}
                              </span>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onUseInChat([item]);
                                }}
                                className="rounded-full bg-primary px-3 py-1 text-label font-medium text-primary-foreground opacity-0 transition-opacity duration-150 hover:bg-primary/90 group-hover:opacity-100"
                              >
                                {t`Use`}
                              </button>

                              <button
                                type="button"
                                aria-label={starred ? t`Unstar` : t`Star`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleStar(item);
                                }}
                                className={`flex size-8 items-center justify-center rounded-full transition-all duration-150 hover:bg-muted ${
                                  starred
                                    ? "text-warning opacity-100"
                                    : "text-muted-foreground opacity-0 group-hover:opacity-100"
                                }`}
                              >
                                <Star className="size-4" fill={starred ? "currentColor" : "none"} />
                              </button>

                              <button
                                type="button"
                                aria-label={t`More actions`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveItem(item);
                                }}
                                className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                              >
                                <MoreHorizontal className="size-4" />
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
              {t`${selectedItems.length} selected`}
            </span>
            <button
              type="button"
              onClick={() => onUseInChat(selectedItems)}
              className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-label font-medium text-primary-foreground"
            >
              <MessageSquare className="size-3.5" />
              <span>{t`Send to chat`}</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await onAddToCanvas(selectedItems);
                setBatchMode(false);
                setSelectedKeys(new Set());
                showToast(t`Added ${selectedItems.length} item(s) to canvas`);
              }}
              className="inline-flex items-center gap-1 rounded-full bg-muted px-3 py-1 text-label font-medium text-foreground hover:bg-muted/80"
            >
              <PlusSquare className="size-3.5" />
              <span>{t`Add to canvas`}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteItems(selectedItems)}
              className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-3 py-1 text-label font-medium text-destructive hover:bg-destructive/20"
            >
              <Trash2 className="size-3.5" />
              <span>{t`Delete`}</span>
            </button>
            <button
              type="button"
              aria-label={t`Cancel selection`}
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
          showToast(t`Added "${item.name}" to canvas`);
        }}
        onDelete={async (item) => {
          await handleDeleteItems([item]);
        }}
        onPersonalAssetUpdated={(updated) => {
          setPersonalAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          showToast(t`Asset details saved`);
        }}
        onAnalyzeAsset={handleAnalyzeAsset}
        onSavedArtifact={() => {
          void loadPersonalAssets(true);
          showToast(t`Saved to personal library`);
        }}
      />
      {confirmDialog}
    </div>
  );
}
