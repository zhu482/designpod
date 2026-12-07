import type { MessageDescriptor } from "@lingui/core";
import { i18n } from "@lingui/core";
import { msg, t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { isAttachmentImageMimeType } from "@opendesignbot/contracts";
import { inferAttachmentMimeType } from "@opendesignbot/core";
import {
  type LoomPersonalAsset,
  normalizeCanvasCardKind,
  resolveCanvasCardKindLabel,
} from "@loom/contracts";
import { Button, cn, Input } from "@opendesignbot/ui-web";
import {
  Check,
  Film as Clapperboard,
  FileText,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  Presentation,
  Search,
  Upload,
  Video,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { attachmentPickerAccept } from "../../lib/composer/attachment-picker-accept";
import {
  encodeLoomAgentFileUrl,
  loomPersonalAssetsApi,
  loomProjectsApi,
} from "../../lib/loom/loom-api-client";
import { useLoomCanvasContext } from "../../lib/loom/loom-canvas-navigation";
import type { AskResolvedAssetForAnswer } from "./ask-multimodal";

export type AskAssetSource = "canvas" | "library" | "upload";
export type AskAssetKindFilter = "image" | "video" | "document" | "all";

export type AskPickedAsset =
  | {
      id: string;
      source: "canvas";
      cardId: string;
      projectId: string;
      title: string;
      kind: "image" | "video" | "document" | "other";
      kindLabel: string;
      mediaUrl?: string | undefined;
      workspacePath?: string | undefined;
    }
  | {
      id: string;
      source: "library";
      assetId: string;
      title: string;
      kind: "image" | "video" | "document" | "other";
      kindLabel: string;
      mime: string;
      previewUrl?: string | undefined;
    }
  | {
      id: string;
      source: "upload";
      file: File;
      title: string;
      kindLabel: string;
      mime: string;
      previewUrl?: string | undefined;
    };

export type CanvasSelectableCard = {
  cardId: string;
  title: string;
  kind: "image" | "video" | "document" | "other";
  kindLabel: string;
  mediaUrl?: string | undefined;
  workspacePath?: string | undefined;
};

type RawRecord = Record<string, unknown>;

function asRecord(value: unknown): RawRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as RawRecord) : null;
}

function asRecordArray(value: unknown): RawRecord[] {
  return Array.isArray(value)
    ? value.map(asRecord).filter((entry): entry is RawRecord => entry !== null)
    : [];
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function classifyBasicCanvasKind(
  rawKind: string | undefined,
  rawFormat: string | undefined,
  locale?: string,
): { kind: CanvasSelectableCard["kind"]; kindLabel: string } {
  const canonical = normalizeCanvasCardKind(rawKind, rawFormat);
  const kindLabel = resolveCanvasCardKindLabel(canonical, locale ?? i18n.locale);
  if (canonical === "image") return { kind: "image", kindLabel };
  if (canonical === "video" || canonical === "clip") return { kind: "video", kindLabel };
  if (canonical !== "other") return { kind: "document", kindLabel };
  return { kind: "other", kindLabel };
}

function matchesKindFilter(
  itemKind: CanvasSelectableCard["kind"],
  kinds?: readonly AskAssetKindFilter[],
): boolean {
  if (!kinds?.length || kinds.includes("all")) return true;
  if (itemKind === "other") return kinds.includes("document");
  return kinds.includes(itemKind);
}

/** Extracts selectable ready cards from a Loom canvas state snapshot. */
export function extractCanvasSelectableItems(
  state: Record<string, unknown> | null | undefined,
  agentId: string | undefined,
  kinds?: readonly AskAssetKindFilter[],
  locale?: string,
): CanvasSelectableCard[] {
  const root = asRecord(state);
  if (!root) return [];

  const resolvedLocale = locale ?? i18n.locale;
  const seen = new Set<string>();
  const items: CanvasSelectableCard[] = [];

  for (const img of asRecordArray(root.workbenchImages)) {
    const cardId = nonEmptyString(img.id);
    if (!cardId || seen.has(cardId)) continue;
    const status = nonEmptyString(img.status);
    if (status === "generating" || status === "failed") continue;
    if (!matchesKindFilter("image", kinds)) continue;
    const workspacePath = nonEmptyString(img.path);
    const mediaUrl =
      nonEmptyString(img.dataUrl) ??
      nonEmptyString(img.url) ??
      (agentId && workspacePath ? encodeLoomAgentFileUrl(agentId, workspacePath) : undefined);
    if (!mediaUrl && !workspacePath) continue;
    seen.add(cardId);
    items.push({
      cardId,
      title: nonEmptyString(img.title) ?? nonEmptyString(img.name) ?? coreT`Canvas image`,
      kind: "image",
      kindLabel: resolveCanvasCardKindLabel("image", resolvedLocale),
      mediaUrl,
      workspacePath,
    });
  }

  for (const node of asRecordArray(root.workbenchBasicNodes)) {
    const cardId = nonEmptyString(node.id);
    if (!cardId || seen.has(cardId)) continue;
    const status = nonEmptyString(node.status);
    const videoTask = asRecord(node.videoTask);
    const videoStatus = nonEmptyString(videoTask?.status);
    if (
      status === "generating" ||
      status === "failed" ||
      videoStatus === "running" ||
      videoStatus === "failed"
    ) {
      continue;
    }
    const { kind, kindLabel } = classifyBasicCanvasKind(
      nonEmptyString(node.kind),
      nonEmptyString(node.format),
      resolvedLocale,
    );
    if (!matchesKindFilter(kind, kinds)) continue;
    const videoResults = asRecordArray(node.videoResults);
    const workspacePath =
      kind === "video"
        ? (nonEmptyString(videoResults[0]?.path) ??
          nonEmptyString(node.projectFilePath) ??
          nonEmptyString(node.filePath))
        : (nonEmptyString(node.projectFilePath) ??
          nonEmptyString(node.filePath) ??
          nonEmptyString(node.path));
    const directUrl = nonEmptyString(node.dataUrl) ?? nonEmptyString(node.url);
    const mediaUrl =
      directUrl ??
      (agentId && workspacePath ? encodeLoomAgentFileUrl(agentId, workspacePath) : undefined);
    seen.add(cardId);
    items.push({
      cardId,
      title: nonEmptyString(node.title) ?? nonEmptyString(node.name) ?? kindLabel,
      kind,
      kindLabel,
      mediaUrl,
      workspacePath,
    });
  }

  return items;
}

function classifyPersonalAssetKind(asset: LoomPersonalAsset): {
  kind: CanvasSelectableCard["kind"];
  kindLabel: string;
} {
  switch (asset.kind) {
    case "image":
      return { kind: "image", kindLabel: coreT`Image` };
    case "video":
      return { kind: "video", kindLabel: coreT`Video` };
    case "slides":
      return { kind: "document", kindLabel: coreT`Slides` };
    case "webpage":
      return { kind: "document", kindLabel: coreT`Webpage` };
    case "text":
      return { kind: "document", kindLabel: coreT`Document` };
    case "audio":
      return { kind: "other", kindLabel: coreT`Audio` };
    default:
      return { kind: "document", kindLabel: coreT`File` };
  }
}

function isPreviewableVisualMime(mime: string): boolean {
  const lower = mime.toLowerCase();
  return isAttachmentImageMimeType(lower) || lower === "image/svg+xml";
}

function openDetachedFilePicker(
  accept: string,
  multiple: boolean,
  onFiles: (files: FileList) => void,
) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = multiple;
  input.onchange = () => {
    if (input.files && input.files.length > 0) {
      onFiles(input.files);
    }
    input.value = "";
  };
  input.click();
}

/** Uploads / materializes selected assets into workspace paths and returns normalized answer metadata. */
export async function materializePickedAssets(
  picked: readonly AskPickedAsset[],
  agentId?: string,
): Promise<AskResolvedAssetForAnswer[]> {
  const out: AskResolvedAssetForAnswer[] = [];
  for (const asset of picked) {
    if (asset.source === "canvas") {
      out.push({
        source: "canvas",
        title: asset.title,
        kindLabel: asset.kindLabel,
        canvasRef: `canvas:${asset.projectId}/${asset.cardId}`,
        workspacePath: asset.workspacePath,
      });
      continue;
    }
    if (asset.source === "library") {
      let workspacePath: string | undefined;
      if (agentId) {
        try {
          const used = await loomPersonalAssetsApi.useInWorkspace({
            assetId: asset.assetId,
            agentId,
          });
          workspacePath = used.file.path;
        } catch {
          // Still include the asset id/title even if workspace materialization is unavailable.
        }
      }
      out.push({
        source: "library",
        title: asset.title,
        kindLabel: asset.kindLabel,
        workspacePath: workspacePath ?? `personal-asset:${asset.assetId}`,
      });
      continue;
    }

    const bytes = new Uint8Array(await asset.file.arrayBuffer());
    const saved = await loomPersonalAssetsApi.createFromBytes({
      name: asset.title,
      mime: asset.mime,
      bytes,
    });
    let workspacePath: string | undefined;
    if (agentId) {
      try {
        const used = await loomPersonalAssetsApi.useInWorkspace({
          assetId: saved.id,
          agentId,
        });
        workspacePath = used.file.path;
      } catch {
        // Fallback to personal-asset reference if workspace sync fails.
      }
    }
    out.push({
      source: "upload",
      title: asset.title,
      kindLabel: asset.kindLabel,
      workspacePath: workspacePath ?? `personal-asset:${saved.id}`,
    });
  }
  return out;
}

const SOURCE_TAB_META: Record<AskAssetSource, { label: MessageDescriptor; Icon: typeof LayoutGrid }> = {
  canvas: { label: msg`Current canvas`, Icon: LayoutGrid },
  library: { label: msg`Library`, Icon: FolderOpen },
  upload: { label: msg`Local upload`, Icon: Upload },
};

function KindBadgeIcon({ kind, label }: { kind: CanvasSelectableCard["kind"]; label: string }) {
  if (kind === "video") return <Video className="size-4 text-muted-foreground" />;
  if (kind === "image") return <ImageIcon className="size-4 text-muted-foreground" />;
  if (/演示|slides|presentation/i.test(label))
    return <Presentation className="size-4 text-muted-foreground" />;
  if (/网页|web/i.test(label)) return <Globe className="size-4 text-muted-foreground" />;
  if (/分镜|storyboard/i.test(label))
    return <Clapperboard className="size-4 text-muted-foreground" />;
  return <FileText className="size-4 text-muted-foreground" />;
}

const DEFAULT_ASSET_SOURCES: readonly AskAssetSource[] = ["canvas", "library", "upload"];
const DEFAULT_ASSET_KINDS: readonly AskAssetKindFilter[] = ["all"];

export function AskAssetPicker({
  sources = DEFAULT_ASSET_SOURCES,
  kinds = DEFAULT_ASSET_KINDS,
  maxItems = 4,
  label,
  selected,
  onChange,
  disabled = false,
}: {
  sources?: readonly AskAssetSource[] | undefined;
  kinds?: readonly AskAssetKindFilter[] | undefined;
  maxItems?: number | undefined;
  label?: string | undefined;
  selected: readonly AskPickedAsset[];
  onChange: (next: AskPickedAsset[]) => void;
  disabled?: boolean;
}) {
  const { t, i18n: activeI18n } = useLingui();
  const { agentId, activeProjectId } = useLoomCanvasContext();
  const sourcesKey = sources.join(",");
  const kindsKey = kinds.join(",");
  const stableKinds = useMemo(
    () => (kindsKey ? (kindsKey.split(",") as AskAssetKindFilter[]) : DEFAULT_ASSET_KINDS),
    [kindsKey],
  );
  const availableSources = useMemo<AskAssetSource[]>(() => {
    const parsed = sourcesKey ? (sourcesKey.split(",") as AskAssetSource[]) : DEFAULT_ASSET_SOURCES;
    const filtered = parsed.filter((src) => src !== "canvas" || Boolean(agentId));
    return filtered.length > 0 ? filtered : ["library", "upload"];
  }, [sourcesKey, agentId]);
  const [activeSource, setActiveSource] = useState<AskAssetSource>(
    () => availableSources[0] ?? "library",
  );
  const [canvasItems, setCanvasItems] = useState<CanvasSelectableCard[]>([]);
  const [canvasLoading, setCanvasLoading] = useState(false);
  const [libraryAssets, setLibraryAssets] = useState<readonly LoomPersonalAsset[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const uploadObjectUrls = useRef(new Set<string>());

  useEffect(() => {
    if (!availableSources.includes(activeSource)) {
      setActiveSource(availableSources[0] ?? "library");
    }
  }, [availableSources, activeSource]);

  useEffect(() => {
    if (!agentId || !availableSources.includes("canvas")) {
      setCanvasItems([]);
      return;
    }
    let cancelled = false;
    setCanvasLoading(true);
    void loomProjectsApi
      .getCanvasState(agentId, activeProjectId ?? undefined)
      .then((res) => {
        if (cancelled) return;
        setCanvasItems(extractCanvasSelectableItems(res.state, agentId, stableKinds));
      })
      .catch(() => {
        if (!cancelled) setCanvasItems([]);
      })
      .finally(() => {
        if (!cancelled) setCanvasLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, activeProjectId, availableSources, stableKinds]);

  useEffect(() => {
    if (activeSource !== "library" || libraryLoaded) return;
    let cancelled = false;
    setLibraryLoading(true);
    void loomPersonalAssetsApi
      .list()
      .then((res) => {
        if (cancelled) return;
        setLibraryAssets(res.assets.filter((asset) => !asset.deletedAt));
        setLibraryLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setLibraryAssets([]);
      })
      .finally(() => {
        if (!cancelled) setLibraryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSource, libraryLoaded]);

  useEffect(() => {
    const urls = uploadObjectUrls.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const selectedIds = useMemo(() => new Set(selected.map((item) => item.id)), [selected]);
  const projectKey = activeProjectId ?? "active";

  const toggleAsset = (item: AskPickedAsset) => {
    if (disabled) return;
    if (selectedIds.has(item.id)) {
      if (
        item.source === "upload" &&
        item.previewUrl &&
        uploadObjectUrls.current.has(item.previewUrl)
      ) {
        URL.revokeObjectURL(item.previewUrl);
        uploadObjectUrls.current.delete(item.previewUrl);
      }
      onChange(selected.filter((existing) => existing.id !== item.id));
      return;
    }
    if (selected.length >= maxItems) {
      if (maxItems === 1) {
        onChange([item]);
      }
      return;
    }
    onChange([...selected, item]);
  };

  const filteredLibraryAssets = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return libraryAssets.filter((asset) => {
      const { kind } = classifyPersonalAssetKind(asset);
      if (!matchesKindFilter(kind, stableKinds)) return false;
      if (!query) return true;
      return (
        asset.name.toLowerCase().includes(query) ||
        asset.tags.some((tag) => tag.toLowerCase().includes(query))
      );
    });
  }, [libraryAssets, stableKinds, searchQuery]);

  const handleUploadPick = () => {
    if (disabled) return;
    const accept =
      typeof navigator !== "undefined" ? attachmentPickerAccept(navigator.userAgent) : "*/*";
    openDetachedFilePicker(accept, maxItems > 1, (fileList) => {
      const additions: AskPickedAsset[] = [];
      for (const file of Array.from(fileList)) {
        if (selected.length + additions.length >= maxItems) break;
        const mime =
          (inferAttachmentMimeType(file.name, file.type) ?? file.type) ||
          "application/octet-stream";
        const kindLabel = isPreviewableVisualMime(mime)
          ? mime === "image/svg+xml"
            ? "SVG"
            : t`Image`
          : mime.startsWith("video/")
            ? t`Video`
            : t`File`;
        let previewUrl: string | undefined;
        if (isPreviewableVisualMime(mime)) {
          previewUrl = URL.createObjectURL(file);
          uploadObjectUrls.current.add(previewUrl);
        }
        additions.push({
          id: `upload:${file.name}:${file.size}:${Date.now()}:${additions.length}`,
          source: "upload",
          file,
          title: file.name,
          kindLabel,
          mime,
          previewUrl,
        });
      }
      if (additions.length > 0) {
        onChange([...selected, ...additions].slice(0, maxItems));
      }
    });
  };

  return (
    <div
      data-testid="ask-asset-picker"
      className="mt-3 rounded-xl border border-border/80 bg-background/70 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-caption font-medium text-foreground">
          {label ?? t`Select reference assets (up to ${maxItems})`}
        </span>
        <span className="text-caption tabular-nums text-muted-foreground">
          {t`Selected ${selected.length}/${maxItems}`}
        </span>
      </div>

      {selected.length > 0 ? (
        <div data-testid="ask-selected-assets" className="mt-2 flex flex-wrap gap-1.5">
          {selected.map((item) => (
            <span
              key={item.id}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 text-caption text-foreground shadow-2xs"
            >
              {item.source === "canvas" && item.mediaUrl && item.kind === "image" ? (
                <img
                  src={item.mediaUrl}
                  alt=""
                  className="size-4 shrink-0 rounded-full object-cover"
                />
              ) : item.source !== "canvas" && item.previewUrl ? (
                <img
                  src={item.previewUrl}
                  alt=""
                  className="size-4 shrink-0 rounded-full object-cover"
                />
              ) : null}
              <span className="shrink-0 text-muted-foreground">
                {activeI18n._(SOURCE_TAB_META[item.source].label)}
              </span>
              <span className="max-w-[140px] truncate font-medium">{item.title}</span>
              {!disabled ? (
                <button
                  type="button"
                  aria-label={t`Remove ${item.title}`}
                  onClick={() => toggleAsset(item)}
                  className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}

      <div className="mt-2.5 flex flex-wrap items-center gap-1 border-b border-border/70 pb-2">
        {availableSources.map((src) => {
          const { label: tabLabel, Icon } = SOURCE_TAB_META[src];
          const active = activeSource === src;
          return (
            <button
              key={src}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => setActiveSource(src)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption font-medium transition-colors",
                active
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" />
              <span>{activeI18n._(tabLabel)}</span>
            </button>
          );
        })}
      </div>

      {activeSource === "canvas" ? (
        <div className="mt-2.5">
          {canvasLoading ? (
            <div className="py-5 text-center text-caption text-muted-foreground">
              {t`Loading canvas assets…`}
            </div>
          ) : canvasItems.length === 0 ? (
            <div className="py-5 text-center text-caption text-muted-foreground">
              {t`No selectable assets on the current canvas. Switch to Library or Local upload.`}
            </div>
          ) : (
            <div className="grid max-h-48 grid-cols-3 gap-2 overflow-y-auto pr-0.5">
              {canvasItems.map((item) => {
                const assetId = `canvas:${projectKey}/${item.cardId}`;
                const isSelected = selectedIds.has(assetId);
                return (
                  <button
                    key={item.cardId}
                    type="button"
                    disabled={disabled}
                    aria-pressed={isSelected}
                    onClick={() =>
                      toggleAsset({
                        id: assetId,
                        source: "canvas",
                        cardId: item.cardId,
                        projectId: projectKey,
                        title: item.title,
                        kind: item.kind,
                        kindLabel: item.kindLabel,
                        mediaUrl: item.mediaUrl,
                        workspacePath: item.workspacePath,
                      })
                    }
                    className={cn(
                      "group relative flex flex-col overflow-hidden rounded-lg border text-start transition-all",
                      isSelected
                        ? "border-foreground ring-2 ring-foreground/20"
                        : "border-border/80 bg-card hover:border-foreground/40",
                    )}
                  >
                    <div className="relative grid h-16 w-full place-items-center overflow-hidden bg-muted">
                      {item.mediaUrl && item.kind === "image" ? (
                        <img
                          src={item.mediaUrl}
                          alt={item.title}
                          className="size-full object-cover"
                        />
                      ) : (
                        <KindBadgeIcon kind={item.kind} label={item.kindLabel} />
                      )}
                      {isSelected ? (
                        <span className="absolute end-1 top-1 grid size-4 place-items-center rounded-full bg-foreground text-background">
                          <Check className="size-2.5" />
                        </span>
                      ) : null}
                    </div>
                    <div className="px-1.5 py-1">
                      <div className="truncate text-caption font-medium text-foreground">
                        {item.title}
                      </div>
                      <div className="truncate text-caption text-muted-foreground">
                        {item.kindLabel}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {activeSource === "library" ? (
        <div className="mt-2.5 space-y-2">
          {libraryAssets.length > 6 ? (
            <div className="relative">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t`Search library assets…`}
                className="h-8 ps-8 text-caption"
              />
            </div>
          ) : null}
          {libraryLoading ? (
            <div className="py-5 text-center text-caption text-muted-foreground">
              {t`Loading personal library…`}
            </div>
          ) : filteredLibraryAssets.length === 0 ? (
            <div className="py-5 text-center text-caption text-muted-foreground">
              {t`No matching assets in library`}
            </div>
          ) : (
            <div className="grid max-h-48 grid-cols-3 gap-2 overflow-y-auto pr-0.5">
              {filteredLibraryAssets.map((asset) => {
                const latest = asset.versions[asset.versions.length - 1];
                const mime = latest?.mime ?? "";
                const { kind, kindLabel } = classifyPersonalAssetKind(asset);
                const previewUrl = isPreviewableVisualMime(mime)
                  ? loomPersonalAssetsApi.fileUrl(asset.id, latest?.id)
                  : undefined;
                const pickedId = `library:${asset.id}`;
                const isSelected = selectedIds.has(pickedId);
                return (
                  <button
                    key={asset.id}
                    type="button"
                    disabled={disabled}
                    aria-pressed={isSelected}
                    onClick={() =>
                      toggleAsset({
                        id: pickedId,
                        source: "library",
                        assetId: asset.id,
                        title: asset.name,
                        kind,
                        kindLabel,
                        mime,
                        previewUrl,
                      })
                    }
                    className={cn(
                      "group relative flex flex-col overflow-hidden rounded-lg border text-start transition-all",
                      isSelected
                        ? "border-foreground ring-2 ring-foreground/20"
                        : "border-border/80 bg-card hover:border-foreground/40",
                    )}
                  >
                    <div className="relative grid h-16 w-full place-items-center overflow-hidden bg-muted">
                      {previewUrl ? (
                        <img src={previewUrl} alt={asset.name} className="size-full object-cover" />
                      ) : (
                        <KindBadgeIcon kind={kind} label={kindLabel} />
                      )}
                      {isSelected ? (
                        <span className="absolute end-1 top-1 grid size-4 place-items-center rounded-full bg-foreground text-background">
                          <Check className="size-2.5" />
                        </span>
                      ) : null}
                    </div>
                    <div className="px-1.5 py-1">
                      <div className="truncate text-caption font-medium text-foreground">
                        {asset.name}
                      </div>
                      <div className="truncate text-caption text-muted-foreground">{kindLabel}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {activeSource === "upload" ? (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-dashed border-border bg-card/60 px-3 py-3">
          <div className="text-caption text-muted-foreground">
            {t`Supports PNG / JPG / WebP / SVG / PDF / document assets`}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || selected.length >= maxItems}
            onClick={handleUploadPick}
          >
            <Upload className="me-1.5 size-3.5" />
            {t`Choose file`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
