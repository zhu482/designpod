import type { LoomPersonalAsset } from "../ipc.js";
import type { LoomAttachmentPreviewKind, LoomStoredFileRow } from "./types.js";

export function personalAssetContentUrl(asset: LoomPersonalAsset): string | undefined {
  const version = asset.versions.at(-1);
  if (!version) return undefined;
  return `loom-file://personal-asset/${encodeURIComponent(asset.id)}/${encodeURIComponent(version.id)}`;
}

export function personalAssetPreviewKind(
  asset: LoomPersonalAsset,
  mime: string,
  filename: string,
): LoomAttachmentPreviewKind {
  const lowerMime = mime.toLowerCase();
  const lowerName = filename.toLowerCase();
  if (asset.kind === "image" || lowerMime.startsWith("image/")) return "image";
  if (lowerMime === "application/pdf" || lowerName.endsWith(".pdf")) return "pdf";
  if (
    lowerMime.startsWith("text/") ||
    lowerMime === "application/json" ||
    /\.(md|txt|csv|tsv|json|yaml|yml|html?|tsx?|jsx?|py|sh|sql|css)$/i.test(lowerName)
  ) {
    return "text";
  }
  return "none";
}

function defaultMimeForKind(kind: LoomPersonalAsset["kind"]): string {
  switch (kind) {
    case "image":
      return "image/png";
    case "video":
      return "video/mp4";
    case "audio":
      return "audio/mpeg";
    case "webpage":
    case "slides":
      return "text/html";
    case "text":
      return "text/markdown";
    case "script":
      return "application/json";
    default:
      return "application/octet-stream";
  }
}

export function personalAssetToStoredRow(
  asset: LoomPersonalAsset,
  agentNameById: ReadonlyMap<string, string>,
): LoomStoredFileRow {
  const version = asset.versions.at(-1);
  const mime = version?.mime || defaultMimeForKind(asset.kind);
  const displayName = version?.filename || asset.name;
  const previewKind = personalAssetPreviewKind(asset, mime, displayName);
  const rawProjectId = asset.source.projectId?.trim() || null;
  const bareBotId =
    rawProjectId && rawProjectId.includes("::")
      ? rawProjectId.slice(rawProjectId.lastIndexOf("::") + 2).trim() || rawProjectId
      : rawProjectId;
  const ownerAgentId = bareBotId;
  const ownerAgentName = rawProjectId
    ? (agentNameById.get(rawProjectId) ?? (bareBotId ? agentNameById.get(bareBotId) : undefined))
    : undefined;
  return {
    id: asset.id,
    name: asset.name || displayName,
    kind: asset.kind === "image" ? "image" : "file",
    mimeType: mime,
    size: version?.size ?? 0,
    previewKind,
    previewUrl: personalAssetContentUrl(asset) ?? null,
    source: "attachment",
    agentId: ownerAgentId,
    messageId: null,
    status: "available",
    deletable: true,
    createdAt: new Date(asset.updatedAt || asset.createdAt).toISOString(),
    conversation: ownerAgentName
      ? {
          id: ownerAgentId!,
          title: ownerAgentName,
        }
      : {
          id: "library",
          title: "资料库",
        },
  };
}

export function buildVirtualPersonalAssetForStoredRow(file: LoomStoredFileRow): LoomPersonalAsset {
  const createdMs = Date.parse(file.createdAt) || Date.now();
  const kind: LoomPersonalAsset["kind"] =
    file.kind === "image" || file.mimeType.toLowerCase().startsWith("image/")
      ? "image"
      : file.mimeType.toLowerCase().startsWith("video/")
        ? "video"
        : file.mimeType.toLowerCase().startsWith("audio/")
          ? "audio"
          : file.mimeType.toLowerCase() === "text/html"
            ? "webpage"
            : file.mimeType.toLowerCase().startsWith("text/")
              ? "text"
              : "file";
  return {
    id: file.id,
    owner: "local-personal",
    kind,
    name: file.name,
    parentId: null,
    description: "",
    tags: [],
    favorite: false,
    source: {
      filename: file.name,
      attachmentId: file.id,
      ...(file.agentId ? { projectId: file.agentId } : {}),
      ...(file.previewUrl ? { url: file.previewUrl } : {}),
    },
    versions: [
      {
        id: "attachment",
        hash: file.id,
        filename: file.name,
        mime: file.mimeType,
        size: file.size,
        createdAt: createdMs,
      },
    ],
    createdAt: createdMs,
    updatedAt: createdMs,
    deletedAt: null,
    revision: 0,
  };
}

export interface MergedLibrarySnapshot<TRow extends LoomStoredFileRow = LoomStoredFileRow> {
  /** Deduplicated feed combining standalone uploads/captures and conversation/agent files, newest first. */
  mergedRows: readonly (TRow | LoomStoredFileRow)[];
  /** Metadata record mapped by the row ID displayed in the UI (`asset.id` for standalone, `attachmentId` for linked chat files). */
  metadataByRowId: ReadonlyMap<string, LoomPersonalAsset>;
  /** Standalone uploaded/captured row IDs (not backed by a chat attachment). */
  standaloneRowIds: ReadonlySet<string>;
  /** Maps any persisted asset ID (`pa_...`) to the UI row ID (which is `attachmentId` when linked, or `asset.id` otherwise). */
  rowIdForAssetId: ReadonlyMap<string, string>;
}

export function mergeLibraryRows<TRow extends LoomStoredFileRow = LoomStoredFileRow>(
  chatFiles: readonly TRow[],
  personalAssets: readonly LoomPersonalAsset[],
  agentNameById: ReadonlyMap<string, string>,
): MergedLibrarySnapshot<TRow> {
  const metadataByRowId = new Map<string, LoomPersonalAsset>();
  const rowIdForAssetId = new Map<string, string>();
  const standaloneRows: LoomStoredFileRow[] = [];
  const standaloneRowIds = new Set<string>();
  const linkedByAttachmentId = new Map<string, LoomPersonalAsset>();

  for (const asset of personalAssets) {
    const linkedAttachmentId = asset.source.attachmentId?.trim();
    if (linkedAttachmentId) {
      linkedByAttachmentId.set(linkedAttachmentId, asset);
      rowIdForAssetId.set(asset.id, linkedAttachmentId);
    } else {
      metadataByRowId.set(asset.id, asset);
      rowIdForAssetId.set(asset.id, asset.id);
      standaloneRowIds.add(asset.id);
      standaloneRows.push(personalAssetToStoredRow(asset, agentNameById));
    }
  }

  for (const file of chatFiles) {
    const linked = linkedByAttachmentId.get(file.id);
    if (linked) {
      metadataByRowId.set(file.id, linked);
    }
  }

  // If a linked metadata record points to a missing/deleted chat file, keep it accessible as a fallback row.
  const chatIds = new Set(chatFiles.map((file) => file.id));
  for (const [attachmentId, asset] of linkedByAttachmentId) {
    if (!chatIds.has(attachmentId)) {
      metadataByRowId.set(asset.id, asset);
      rowIdForAssetId.set(asset.id, asset.id);
      standaloneRowIds.add(asset.id);
      standaloneRows.push(personalAssetToStoredRow(asset, agentNameById));
    }
  }

  const mergedRows = [...standaloneRows, ...chatFiles].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
  return {
    mergedRows,
    metadataByRowId,
    standaloneRowIds,
    rowIdForAssetId,
  };
}

export function matchesPersonalAssetFilters(
  asset: LoomPersonalAsset,
  options: {
    search: string;
    tag: string | null;
    favoritesOnly: boolean;
  },
): boolean {
  if (options.favoritesOnly && !asset.favorite) return false;
  if (options.tag) {
    const targetTag = options.tag.toLowerCase();
    const hasTag =
      asset.tags.some((t) => t.toLowerCase() === targetTag) ||
      (asset.aiTags ?? []).some((t) => t.toLowerCase() === targetTag);
    if (!hasTag) return false;
  }
  const q = options.search.trim().toLowerCase();
  if (!q) return true;
  const fields = [
    asset.name,
    asset.description,
    asset.style ?? "",
    asset.usage ?? "",
    asset.ocrText ?? "",
    asset.versions.at(-1)?.filename ?? "",
    ...asset.tags,
    ...(asset.aiTags ?? []),
  ];
  return fields.some((field) => field.toLowerCase().includes(q));
}
