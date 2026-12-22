import { taxonomyToSearchTerms } from "@designpod/canvas-contracts/asset-taxonomy";
import type {
  LoomPersonalAsset,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetAnalysisState,
} from "@designpod/canvas-contracts/ipc";
import type {
  LibraryGraphLineageData,
  LoomLibraryModalityFilter,
} from "@designpod/canvas-contracts/library";
import {
  classifyLibraryModality,
  classifyLibrarySubkind,
  DESIGNPOD_LIBRARY_MODALITY_FILTERS,
  inferPersonalAssetKind,
  isPersonalAssetPendingAutoSummary,
  isUnorganizedPersonalAsset,
  matchesPersonalAssetSearch,
  resolvePersonalAssetBotId as resolvePersonalAssetBotIdFromIds,
} from "@designpod/canvas-contracts/library";
import { onLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import type { Bot } from "@designpod/contracts";
import { humanizeUiError, toast } from "@designpod/ui-web";
import { t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  CheckSquare,
  LayoutGrid,
  List,
  LoaderCircle,
  MessageSquare,
  PlusSquare,
  Trash2,
  Upload,
  Waypoints,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "../../../components/ConfirmDialog";
import { loomDesignSystemsApi, loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";
import { subscribePersonalAssetsChanged } from "../../../lib/query/space-changes";
import { useEventListener } from "../../../lib/use-event-listener";
import { LoomDesignAssetsView } from "../../space/LoomDesignAssetsView";
import { ShellTopBarSlot } from "../shell-topbar-context";
import type { LibraryItem } from "./LoomLibraryDetailModal";
import { LoomLibraryDetailModal } from "./LoomLibraryDetailModal";
import { LoomLibraryGraphView } from "./LoomLibraryGraphView";
import { LibraryAssetCard } from "./library/LibraryAssetCard";
import type { LibraryListGroup } from "./library/LibraryListView";
import { LibraryListView } from "./library/LibraryListView";
import { LibrarySidebar } from "./library/LibrarySidebar";
import { LoomLibrarySummaryPopover } from "./library/LoomLibrarySummaryPopover";
import type { CollectionFilter, LibraryViewMode } from "./library/library-helpers";
import {
  extFromName,
  formatDateBucketLabel,
  LIBRARY_PAGE_SIZE,
  MODALITY_FILTER_LABELS,
} from "./library/library-helpers";

type LibraryModalityFilter = LoomLibraryModalityFilter;
const MODALITY_FILTERS = DESIGNPOD_LIBRARY_MODALITY_FILTERS;

function resolvePersonalAssetBotId(asset: LoomPersonalAsset, bots: readonly Bot[]): string | null {
  return resolvePersonalAssetBotIdFromIds(
    asset.source?.projectId,
    bots.map((b) => b.id),
  );
}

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
  const [renderLimit, setRenderLimit] = useState<number>(LIBRARY_PAGE_SIZE);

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
  const loadMoreRef = useRef<HTMLDivElement>(null);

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
        if (!silent)
          showToast(err instanceof Error ? err.message : coreT`Failed to load personal library`);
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

  useEventListener(
    typeof window !== "undefined" ? (window as EventTarget) : null,
    "loom:personal-assets-changed",
    () => {
      void loadPersonalAssets(true);
    },
  );

  useEventListener(active && typeof window !== "undefined" ? window : null, "focus", () => {
    void loadPersonalAssets(true);
  });

  useEffect(() => {
    if (!active) return undefined;
    return subscribePersonalAssetsChanged(() => {
      void loadPersonalAssets(true);
    });
  }, [active, loadPersonalAssets]);

  useEffect(() => {
    let mounted = true;
    const refreshPersonalDesignSystemCount = () => {
      void loomDesignSystemsApi
        .list({ scope: "library" })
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

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const analysisSummary = useMemo(() => {
    let activeCount = 0;
    let pendingCount = 0;
    let failedCount = 0;
    let latestError: string | undefined;
    let latestErrorAt = -1;

    for (const asset of personalAssets) {
      const state = analysisStates[asset.id];
      const metadataActive =
        state?.metadataStatus === "queued" || state?.metadataStatus === "running";
      const promptActive = state?.promptStatus === "queued" || state?.promptStatus === "running";
      if (metadataActive || promptActive) {
        activeCount += 1;
      } else if (isPersonalAssetPendingAutoSummary(asset)) {
        pendingCount += 1;
      }
      if (state?.metadataStatus === "failed") {
        failedCount += 1;
        const ts = state.updatedAt ?? 0;
        if (state.metadataError && ts >= latestErrorAt) {
          latestError = state.metadataError;
          latestErrorAt = ts;
        }
      }
    }

    return { activeCount, pendingCount, failedCount, latestError };
  }, [analysisStates, personalAssets]);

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
        createdAtMs: asset.createdAt || asset.updatedAt,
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

  const isStarred = useCallback((item: LibraryItem) => Boolean(item.personalAsset?.favorite), []);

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
      if (
        collection === "unorganized" &&
        !isUnorganizedPersonalAsset({
          botId: item.botId,
          projectId: item.personalAsset?.source?.projectId,
          tags: item.personalAsset?.tags,
          aiTags: item.personalAsset?.aiTags,
        })
      ) {
        return false;
      }
      if (selectedBotId && item.botId !== selectedBotId) return false;
      if (q) {
        const asset = item.personalAsset;
        const hit = matchesPersonalAssetSearch(
          {
            name: item.name,
            description: item.description,
            tags: item.tags,
            aiTags: asset?.aiTags,
            style: item.style ?? asset?.style,
            usage: item.usage ?? asset?.usage,
            ocrText: asset?.ocrText,
            extraTerms: asset?.taxonomy ? taxonomyToSearchTerms(asset.taxonomy) : undefined,
          },
          q,
        );
        if (!hit) return false;
      }
      return true;
    });
  }, [allItems, collection, isStarred, searchQuery, selectedBotId]);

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

  useEffect(() => {
    setRenderLimit(LIBRARY_PAGE_SIZE);
  }, [collection, selectedBotId, modalityFilter, searchQuery, viewMode]);

  const renderedItems = useMemo(
    () => visibleItems.slice(0, renderLimit),
    [renderLimit, visibleItems],
  );
  const remainingCount = visibleItems.length - renderedItems.length;
  const hasMoreItems = remainingCount > 0;

  useEffect(() => {
    if (!hasMoreItems || viewMode === "graph" || modalityFilter === "design-systems") return;
    const sentinel = loadMoreRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRenderLimit((prev) => prev + LIBRARY_PAGE_SIZE);
        }
      },
      { rootMargin: "320px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreItems, modalityFilter, viewMode]);

  const masonryColumns = useMemo(() => {
    const cols: [LibraryItem[], LibraryItem[], LibraryItem[], LibraryItem[]] = [[], [], [], []];
    renderedItems.forEach((item, idx) => {
      cols[idx % 4]!.push(item);
    });
    return cols;
  }, [renderedItems]);

  const groupedListItems = useMemo<LibraryListGroup[]>(() => {
    const groups: Array<{ label: string; items: LibraryItem[] }> = [];
    for (const item of renderedItems) {
      const label = formatDateBucketLabel(item.createdAtMs);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(item);
      } else {
        groups.push({ label, items: [item] });
      }
    }
    return groups;
  }, [renderedItems]);

  const stats = useMemo(() => {
    const now = Date.now();
    const sevenDaysMs = 7 * 86_400_000;
    let recent = 0;
    let starred = 0;
    let unorganized = 0;
    const byBot = new Map<string, number>();
    for (const item of allItems) {
      if (now - item.createdAtMs <= sevenDaysMs) recent += 1;
      if (isStarred(item)) starred += 1;
      if (
        isUnorganizedPersonalAsset({
          botId: item.botId,
          projectId: item.personalAsset?.source?.projectId,
          tags: item.personalAsset?.tags,
          aiTags: item.personalAsset?.aiTags,
        })
      ) {
        unorganized += 1;
      }
      if (item.botId) byBot.set(item.botId, (byBot.get(item.botId) ?? 0) + 1);
    }
    return { total: allItems.length, recent, starred, unorganized, byBot };
  }, [allItems, isStarred]);

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        await loomPersonalAssetsApi.uploadFile(file, {
          name: file.name,
          kind: inferPersonalAssetKind(file.name, file.type || ""),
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

  const handleAnalyzePending = async (mode: "pending" | "failed" = "pending") => {
    try {
      const res = await loomPersonalAssetsApi.analyzePending({ mode });
      await loadPersonalAssets(true);
      showToast(
        res.queued > 0
          ? t`Queued ${res.queued} asset(s) for AI analysis`
          : mode === "failed"
            ? t`No failed summaries to retry`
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

  const toggleSelectKey = useCallback((key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleActivateItem = useCallback(
    (item: LibraryItem) => {
      if (batchMode) toggleSelectKey(item.key);
      else setActiveItem(item);
    },
    [batchMode, setActiveItem, toggleSelectKey],
  );

  const handleToggleAudio = useCallback(
    (item: LibraryItem) => {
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
    },
    [playingAudioKey, setActiveItem],
  );

  const selectedItems = useMemo(
    () => allItems.filter((item) => selectedKeys.has(item.key)),
    [allItems, selectedKeys],
  );

  return (
    <section
      aria-label={t`Asset Library`}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files?.length) {
          void handleUpload(e.dataTransfer.files);
        }
      }}
      className="relative flex min-h-0 flex-1 overflow-hidden bg-background text-foreground"
    >
      <ShellTopBarSlot owner="library">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-heading3 font-semibold tracking-tight text-foreground">
              {t`Asset Library`}
            </h1>
            <span className="shrink-0 font-mono text-label tabular-nums text-muted-foreground">
              {modalityFilter === "design-systems" ? designSystemCount : visibleItems.length}
            </span>
          </div>

          <div
            role="tablist"
            aria-label={t`Library view mode`}
            className="app-no-drag inline-flex items-center rounded-full bg-secondary/75 p-0.5"
          >
            {(
              [
                { id: "masonry", label: t`Masonry`, icon: LayoutGrid },
                { id: "list", label: t`List`, icon: List },
                { id: "graph", label: t`Graph`, icon: Waypoints },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const activeTab = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab}
                  onClick={() => setViewMode(tab.id)}
                  className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-label font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    activeTab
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

        <div className="app-no-drag flex shrink-0 items-center gap-2">
          <LoomLibrarySummaryPopover
            autoAnalyzeOnSave={autoAnalyzeOnSave}
            activeCount={analysisSummary.activeCount}
            pendingCount={analysisSummary.pendingCount}
            failedCount={analysisSummary.failedCount}
            latestError={analysisSummary.latestError}
            onToggleAutoAnalyze={handleToggleAutoAnalyze}
            onAnalyzePending={() => handleAnalyzePending("pending")}
            onRetryFailed={() => handleAnalyzePending("failed")}
          />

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

      <LibrarySidebar
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        collection={collection}
        selectedBotId={selectedBotId}
        bots={bots}
        stats={stats}
        onSelectCollection={(next) => {
          if (modalityFilter === "design-systems") setModalityFilter("all");
          setCollection(next);
          setSelectedBotId(null);
        }}
        onSelectBot={(botId) => {
          if (modalityFilter === "design-systems") setModalityFilter("all");
          setSelectedBotId(botId);
          setCollection("all");
        }}
      />

      <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col">
        {viewMode === "graph" ? (
          <LoomLibraryGraphView
            items={visibleItems}
            botsById={botsById}
            lineage={graphLineage}
            onSelectItem={(item) => setActiveItem(item)}
            onUseInChat={(item) => onUseInChat([item])}
            onAddToCanvas={async (item) => {
              await onAddToCanvas([item]);
              showToast(t`Added "${item.name}" to canvas`);
            }}
          />
        ) : (
          <main className="rk-scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
            <div className="flex items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label={t`Filter by format`}
                className="flex flex-wrap items-center gap-1.5"
              >
                {MODALITY_FILTERS.map((mod) => {
                  const activeTab = modalityFilter === mod.id;
                  const count = modalityCounts[mod.id];
                  const modDescriptor = MODALITY_FILTER_LABELS[mod.id];
                  const modLabel = modDescriptor ? i18n._(modDescriptor) : mod.label;
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      role="tab"
                      aria-selected={activeTab}
                      onClick={() => setModalityFilter(mod.id)}
                      className={`whitespace-nowrap rounded-full px-3 py-1 text-label font-medium tabular-nums transition-colors ${
                        activeTab
                          ? "bg-primary text-primary-foreground shadow-xs"
                          : "border border-border/70 bg-card/90 text-muted-foreground hover:text-foreground"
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
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-body-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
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
                        className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border/60 bg-card/90 px-5 py-2 text-body-sm font-medium text-foreground shadow-2xs transition-colors hover:bg-card"
                      >
                        <span>{t`Reset Filters`}</span>
                      </button>
                    ) : null}
                  </div>
                </section>
              </div>
            ) : (
              <>
                {viewMode === "list" ? (
                  <LibraryListView
                    groups={groupedListItems}
                    botsById={botsById}
                    batchMode={batchMode}
                    selectedKeys={selectedKeys}
                    isStarred={isStarred}
                    onActivate={handleActivateItem}
                    onToggleSelect={toggleSelectKey}
                    onOpenDetail={(item) => setActiveItem(item)}
                    onUseInChat={(item) => onUseInChat([item])}
                    onToggleStar={toggleStar}
                  />
                ) : (
                  <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {masonryColumns.map((col, colIdx) => (
                      <div key={colIdx} className="flex flex-col gap-3">
                        {col.map((item) => (
                          <LibraryAssetCard
                            key={item.key}
                            item={item}
                            batchMode={batchMode}
                            isChecked={selectedKeys.has(item.key)}
                            playingAudio={playingAudioKey === item.key}
                            onActivate={handleActivateItem}
                            onToggleSelect={toggleSelectKey}
                            onOpenDetail={(target) => setActiveItem(target)}
                            onUseInChat={(target) => onUseInChat([target])}
                            onToggleAudio={handleToggleAudio}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                )}

                {hasMoreItems ? (
                  <div ref={loadMoreRef} className="flex justify-center py-4">
                    <button
                      type="button"
                      onClick={() => setRenderLimit((prev) => prev + LIBRARY_PAGE_SIZE)}
                      className="inline-flex items-center gap-2 rounded-full border border-border/70 bg-card px-4 py-1.5 text-label font-medium text-foreground shadow-2xs transition-colors hover:bg-muted"
                    >
                      <span>{t`Load more (${remainingCount})`}</span>
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </main>
        )}

        {batchMode && selectedItems.length > 0 ? (
          <div className="pointer-events-auto fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-border bg-card/95 px-4 py-2 shadow-lg backdrop-blur-md">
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
      />
      {confirmDialog}
    </section>
  );
}
