import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AgentInputImage } from "@designpod/adapter-kit";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import { isPersonalAssetAutoEmbeddable } from "@designpod/studio-engine/inspiration/web-grounding-core";
import { searchPersonalAssetsWithGraph } from "@designpod/studio-engine/personal-asset-recall";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import {
  parseReferenceStrategy,
  planLayeredReferenceCounts,
  recallPersonalStyleReferences,
} from "@designpod/studio-engine/reference-hub";
import type {
  HydratedInspirationReference,
  RetrievedInspirationRef,
} from "@designpod/studio-engine/web-design";
import {
  formatHydratedReferencePromptBlock,
  hydrateInspirationReferences,
} from "@designpod/studio-engine/web-design";
import { detectImageMimeType } from "../../../media/image-mime-type.js";
import type { ProjectConstitution } from "./project-constitution.js";
import { loadInspirationItemImageBytes, loadPersonalAssetPreview } from "./visual-tool-results.js";

// Generous provider-safety ceilings (no artificial low drop-off of reference/user images)
const MAX_EXISTING_ASSETS = 32;
const MAX_REFERENCE_IMAGES = 24;
const MAX_INSPIRATION_IDS = 12;

export interface ExistingAssetInput {
  readonly slot?: string;
  readonly assetRef: string;
  readonly usage?: string;
}

export interface StagedExistingAsset {
  readonly slot: string;
  readonly assetRef: string;
  readonly url: string;
  readonly relPath: string;
  readonly label: string;
  readonly usage?: string;
  readonly textExcerpt?: string;
  readonly autoRecalled?: boolean;
}

export interface ResolvedDesignPacket {
  readonly designSystemId?: string;
  readonly designBriefText?: string;
  readonly existingAssets: readonly StagedExistingAsset[];
  readonly referenceImages: readonly AgentInputImage[];
  /** True ONLY when the user explicitly supplied reference images (uploads, canvas focus, or explicit args) — never auto-recalled library assets. */
  readonly hasExplicitUserReferenceImages: boolean;
  readonly hydratedInspirationRefs: readonly HydratedInspirationReference[];
  readonly personalStyleRefTitles?: readonly string[];
  readonly promptBlock?: string;
}

function cleanStr(val: unknown): string | undefined {
  return typeof val === "string" && val.trim() ? val.trim() : undefined;
}

export function parseDesignBriefArg(raw: unknown): string | undefined {
  if (typeof raw === "string") {
    const clean = raw.trim();
    return clean ? clean.slice(0, 4000) : undefined;
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const entries = Object.entries(raw as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && v !== null && String(v).trim().length > 0)
      .map(([k, v]) => `- ${k}: ${typeof v === "string" ? v.trim() : JSON.stringify(v)}`);
    return entries.length > 0 ? entries.join("\n").slice(0, 4000) : undefined;
  }
  return undefined;
}

export function parseExistingAssetsArg(raw: unknown): ExistingAssetInput[] {
  if (!Array.isArray(raw)) return [];
  const out: ExistingAssetInput[] = [];
  for (const item of raw) {
    if (out.length >= MAX_EXISTING_ASSETS) break;
    if (typeof item === "string" && item.trim()) {
      out.push({ assetRef: item.trim() });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const assetRef = cleanStr(obj.asset_ref) ?? cleanStr(obj.assetRef) ?? cleanStr(obj.path);
    if (!assetRef) continue;
    const slot = cleanStr(obj.slot);
    const usage = cleanStr(obj.usage);
    out.push({
      assetRef,
      ...(slot ? { slot } : {}),
      ...(usage ? { usage } : {}),
    });
  }
  return out;
}

export function parseStringListArg(raw: unknown, maxItems: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (out.length >= maxItems) break;
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function extractPersonalAssetId(rawRef: string): string | undefined {
  const m =
    rawRef.match(/^personal-asset:([a-zA-Z0-9._-]+)$/) ??
    rawRef.match(/^\/api\/loom\/files\/personal-asset\/([a-zA-Z0-9._-]+)$/);
  return m?.[1];
}

export type ParsedInspirationKind = "gallery" | "web" | "brand" | "dataviz" | "slides";

export function parseInspirationRef(
  rawRef: string,
): { readonly kind: ParsedInspirationKind; readonly id: string } | undefined {
  const m = rawRef.match(/^inspiration:(gallery|web|brand|dataviz|slides):(.+)$/);
  if (m?.[1] && m[2]?.trim()) {
    return {
      kind: m[1] as ParsedInspirationKind,
      id: m[2].trim(),
    };
  }
  if (/^slides:pin:[a-f0-9]+$/i.test(rawRef)) {
    return { kind: "slides", id: rawRef };
  }
  if (/^dataviz:pin:[a-f0-9]+$/i.test(rawRef)) {
    return { kind: "dataviz", id: rawRef };
  }
  return undefined;
}

async function lookupInspirationItemByKind(
  inspirationService: LoomInspirationService,
  kind: ParsedInspirationKind,
  id: string,
) {
  switch (kind) {
    case "gallery":
      return typeof inspirationService.getGalleryItemAsync === "function"
        ? await inspirationService.getGalleryItemAsync(id)
        : inspirationService.getGalleryItem(id);
    case "web":
      return typeof inspirationService.getWebInspirationItemAsync === "function"
        ? await inspirationService.getWebInspirationItemAsync(id)
        : inspirationService.getWebInspirationItem(id);
    case "dataviz":
      return typeof inspirationService.getDatavizInspirationItemAsync === "function"
        ? await inspirationService.getDatavizInspirationItemAsync(id)
        : inspirationService.getDatavizInspirationItem(id);
    case "slides":
      return typeof inspirationService.getSlidesInspirationItemAsync === "function"
        ? await inspirationService.getSlidesInspirationItemAsync(id)
        : inspirationService.getSlidesInspirationItem(id);
  }
}

function encodeWorkspaceFileUrl(agentId: string, relPath: string): string {
  const cleanPath = relPath.replace(/^\/+/, "");
  const encodedPath = cleanPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/api/loom/files/agent/${encodeURIComponent(agentId)}/${encodedPath}`;
}

function extForImageMime(mime: AgentInputImage["mimeType"]): string {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  return "jpg";
}

function appendUniqueImage(
  list: AgentInputImage[],
  seenNames: Set<string>,
  image: AgentInputImage | undefined,
  maxImages: number,
): void {
  if (!image || list.length >= maxImages) return;
  if (image.data.byteLength === 0) return;
  const key = `${image.name}:${image.data.byteLength}`;
  if (seenNames.has(key)) return;
  seenNames.add(key);
  list.push(image);
}

/**
 * Resolves a single `personal-asset:` / `inspiration:` / workspace reference string into
 * a workspace-relative path (staging into `inputs/references/` when needed) for media generation.
 */
export async function stageReferenceImageToWorkspace(input: {
  readonly rawRef: string;
  readonly scopedKey: string;
  readonly canvasStore: LoomCanvasStore;
  readonly personalAssetStore: LoomPersonalAssetStore;
  readonly inspirationService: LoomInspirationService;
}): Promise<string | undefined> {
  const ref = input.rawRef.trim();
  if (!ref) return undefined;

  const personalId = extractPersonalAssetId(ref);
  if (personalId) {
    try {
      const { file } = await input.personalAssetStore.useInWorkspace(input.canvasStore, {
        assetId: personalId,
        agentId: input.scopedKey,
      });
      return file.path;
    } catch {
      return undefined;
    }
  }

  const insp = parseInspirationRef(ref);
  if (insp) {
    const item = await lookupInspirationItemByKind(input.inspirationService, insp.kind, insp.id);
    const bytes = await loadInspirationItemImageBytes(input.inspirationService, {
      kind: insp.kind,
      id: insp.id,
      thumbnailUrl: item && "thumbnailUrl" in item ? item.thumbnailUrl : undefined,
      imageUrl: item && "imageUrls" in item ? item.imageUrls[0] : undefined,
    });
    if (!bytes) return undefined;
    const mime = detectImageMimeType(bytes);
    if (!mime) return undefined;
    const ext = extForImageMime(mime);
    const relPath = `inputs/references/insp-${insp.kind}-${randomUUID().slice(0, 8)}.${ext}`;
    await input.canvasStore.writeFile({
      agentId: input.scopedKey,
      path: relPath,
      base64: Buffer.from(bytes).toString("base64"),
    });
    return relPath;
  }

  return ref;
}

/**
 * Resolves the complete Design Packet for `loom_generate_artifact` so the background generator
 * receives Project Constitution, structured brief, real embedded assets, and visual reference images.
 */
export async function resolveDesignPacketForArtifact(input: {
  readonly callArgs: Record<string, unknown>;
  readonly scopedKey: string;
  readonly agentId: string;
  readonly dataDir: string;
  readonly canvasStore: LoomCanvasStore;
  readonly personalAssetStore: LoomPersonalAssetStore;
  readonly inspirationService: LoomInspirationService;
  readonly projectConstitution?: ProjectConstitution;
  readonly turnReferenceImages?: readonly AgentInputImage[];
  readonly queryText?: string | undefined;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
  readonly modality?: "webpage" | "presentation" | undefined;
}): Promise<ResolvedDesignPacket> {
  const explicitDesignSystemId = cleanStr(input.callArgs.design_system_id);
  // Strictly explicit: never silently inherit a previous card's Design System from project metadata.
  const designSystemId = explicitDesignSystemId;
  const designBriefText = parseDesignBriefArg(input.callArgs.design_brief);
  let existingAssetInputs = parseExistingAssetsArg(input.callArgs.existing_assets);
  const explicitRefStrings = parseStringListArg(
    input.callArgs.reference_images,
    MAX_REFERENCE_IMAGES,
  );
  const inspirationIdStrings = parseStringListArg(
    input.callArgs.inspiration_ids,
    MAX_INSPIRATION_IDS,
  );
  const referenceStrategy = parseReferenceStrategy(
    input.referenceStrategy ?? input.callArgs.reference_strategy,
    "auto",
  );
  const allowAutoPersonal = planLayeredReferenceCounts(referenceStrategy, 3, 0).allowPersonal;

  // Auto-recall high-confidence personal library assets via the single searchPersonalAssetsWithGraph
  // engine when the main chat didn't explicitly pass `existing_assets`.
  if (allowAutoPersonal && existingAssetInputs.length === 0 && input.queryText?.trim()) {
    try {
      const embeddableAssets = input.personalAssetStore
        .list()
        .filter((a) => !a.deletedAt && isPersonalAssetAutoEmbeddable(a));
      if (embeddableAssets.length > 0) {
        const assetById = new Map(embeddableAssets.map((asset) => [asset.id, asset]));
        const graphLinks =
          typeof input.personalAssetStore.listGraphLinks === "function"
            ? input.personalAssetStore.listGraphLinks()
            : [];
        const useCounts =
          typeof input.personalAssetStore.listUseCountsForAgent === "function"
            ? input.personalAssetStore.listUseCountsForAgent(input.scopedKey)
            : undefined;
        const recall = await searchPersonalAssetsWithGraph(
          embeddableAssets,
          {
            query: input.queryText.trim(),
            limit: 6,
            includeLineage: true,
          },
          { graphLinks, useCounts },
        );
        const minAutoScore = referenceStrategy === "library_only" ? 10 : 14;
        const selected = recall.hits
          .filter((hit) => hit.score >= minAutoScore)
          .map((hit) => assetById.get(hit.assetId))
          .filter((asset): asset is NonNullable<typeof asset> => Boolean(asset))
          .slice(0, 3);

        if (selected.length > 0) {
          existingAssetInputs = selected.map((asset, idx) => ({
            slot:
              asset.kind === "image"
                ? `auto-library-img-${idx + 1}`
                : `auto-library-doc-${idx + 1}`,
            assetRef: `personal-asset:${asset.id}`,
            usage: asset.usage || `自动召回的个人资产库素材（${asset.name}）`,
          }));
        }
      }
    } catch {
      // Non-blocking: proceed without auto-recalled personal assets if store unavailable.
    }
  }

  const existingAssets: StagedExistingAsset[] = [];
  const referenceImages: AgentInputImage[] = [];
  let hasExplicitUserReferenceImages = false;
  const seenImageKeys = new Set<string>();

  // 1. Stage existing_assets into real workspace URLs so HTML/PPT can embed them directly (0s wait)
  for (let i = 0; i < existingAssetInputs.length; i++) {
    const entry = existingAssetInputs[i]!;
    const slot = entry.slot ?? `asset-${i + 1}`;
    const personalId = extractPersonalAssetId(entry.assetRef);
    if (personalId) {
      try {
        const { asset, file } = await input.personalAssetStore.useInWorkspace(input.canvasStore, {
          assetId: personalId,
          agentId: input.scopedKey,
        });
        const preview = loadPersonalAssetPreview(input.personalAssetStore, personalId);
        const url = encodeWorkspaceFileUrl(input.agentId, file.path);
        existingAssets.push({
          slot,
          assetRef: `personal-asset:${personalId}`,
          url,
          relPath: file.path,
          label: asset.name,
          ...(slot.startsWith("auto-library-") ? { autoRecalled: true } : {}),
          ...(entry.usage ? { usage: entry.usage } : asset.usage ? { usage: asset.usage } : {}),
          ...(preview.textExcerpt ? { textExcerpt: preview.textExcerpt } : {}),
        });
        if (preview.bytes && preview.mime) {
          const mime = detectImageMimeType(preview.bytes);
          if (mime) {
            appendUniqueImage(
              referenceImages,
              seenImageKeys,
              {
                name: path.basename(file.path) || `${slot}.${extForImageMime(mime)}`,
                mimeType: mime,
                data: preview.bytes,
              },
              MAX_REFERENCE_IMAGES,
            );
            if (!slot.startsWith("auto-library-")) {
              hasExplicitUserReferenceImages = true;
            }
          }
        }
      } catch {
        // Non-blocking: skip missing personal asset instead of aborting artifact generation.
      }
      continue;
    }

    try {
      const absPath = await input.canvasStore.resolveSafeFilePath(input.scopedKey, entry.assetRef);
      const url = encodeWorkspaceFileUrl(input.agentId, entry.assetRef);
      const bytes = readFileSync(absPath);
      const mime = detectImageMimeType(bytes);
      existingAssets.push({
        slot,
        assetRef: entry.assetRef,
        url,
        relPath: entry.assetRef,
        label: path.basename(entry.assetRef),
        ...(entry.usage ? { usage: entry.usage } : {}),
      });
      if (mime) {
        appendUniqueImage(
          referenceImages,
          seenImageKeys,
          { name: path.basename(absPath), mimeType: mime, data: new Uint8Array(bytes) },
          MAX_REFERENCE_IMAGES,
        );
        if (!slot.startsWith("auto-library-")) {
          hasExplicitUserReferenceImages = true;
        }
      }
    } catch {
      // Non-blocking: skip unreadable workspace path.
    }
  }

  // 2. Resolve explicit reference_images (personal-asset:, inspiration:, or workspace paths)
  for (const ref of explicitRefStrings) {
    if (referenceImages.length >= MAX_REFERENCE_IMAGES) break;
    const personalId = extractPersonalAssetId(ref);
    if (personalId) {
      const preview = loadPersonalAssetPreview(input.personalAssetStore, personalId);
      if (preview.bytes) {
        const mime = detectImageMimeType(preview.bytes);
        if (mime) {
          appendUniqueImage(
            referenceImages,
            seenImageKeys,
            {
              name: `ref-${personalId}.${extForImageMime(mime)}`,
              mimeType: mime,
              data: preview.bytes,
            },
            MAX_REFERENCE_IMAGES,
          );
        }
      }
      continue;
    }

    const insp = parseInspirationRef(ref);
    if (insp) {
      const item = await lookupInspirationItemByKind(input.inspirationService, insp.kind, insp.id);
      const bytes = await loadInspirationItemImageBytes(input.inspirationService, {
        kind: insp.kind,
        id: insp.id,
        thumbnailUrl: item && "thumbnailUrl" in item ? item.thumbnailUrl : undefined,
        imageUrl: item && "imageUrls" in item ? item.imageUrls[0] : undefined,
      });
      if (bytes) {
        const mime = detectImageMimeType(bytes);
        if (mime) {
          appendUniqueImage(
            referenceImages,
            seenImageKeys,
            {
              name: `insp-${insp.kind}-${insp.id.slice(0, 12)}.${extForImageMime(mime)}`,
              mimeType: mime,
              data: bytes,
            },
            MAX_REFERENCE_IMAGES,
          );
        }
      }
      continue;
    }

    try {
      const absPath = await input.canvasStore.resolveSafeFilePath(input.scopedKey, ref);
      const bytes = readFileSync(absPath);
      const mime = detectImageMimeType(bytes);
      if (mime) {
        appendUniqueImage(
          referenceImages,
          seenImageKeys,
          { name: path.basename(absPath), mimeType: mime, data: new Uint8Array(bytes) },
          MAX_REFERENCE_IMAGES,
        );
        if (!slot.startsWith("auto-library-")) {
          hasExplicitUserReferenceImages = true;
        }
      }
    } catch {
      // Skip invalid reference path.
    }
  }

  // 3. Resolve explicit inspiration_ids (exact full-dataset lookup across all 16k+ web & 1.9k+ brand items)
  const explicitWebRefs: RetrievedInspirationRef[] = [];
  if (inspirationIdStrings.length > 0) {
    for (const rawId of inspirationIdStrings) {
      const parsed = parseInspirationRef(rawId);
      const targetKind = parsed?.kind ?? "web";
      const targetId = parsed?.id ?? rawId;
      if (targetKind === "web") {
        const found =
          typeof input.inspirationService.getWebInspirationItemAsync === "function"
            ? await input.inspirationService.getWebInspirationItemAsync(targetId)
            : input.inspirationService.getWebInspirationItem(targetId);
        if (found) {
          explicitWebRefs.push({
            id: found.id,
            title: found.title,
            scope: found.scope === "module" ? "module" : "full-site",
            category: found.category,
            styles: found.styles ?? [],
            description: (found.description ?? "").trim().slice(0, 220),
            ...(found.thumbnailUrl ? { thumbnailUrl: found.thumbnailUrl } : {}),
            ...(found.liveUrl ? { liveUrl: found.liveUrl } : {}),
            ...(found.detailUrl ? { detailUrl: found.detailUrl } : {}),
            ...(found.sourceName ? { sourceName: found.sourceName } : {}),
            ...(found.taxonomy ? { taxonomy: found.taxonomy } : {}),
          });
          const bytes = await loadInspirationItemImageBytes(input.inspirationService, {
            kind: "web",
            id: found.id,
            thumbnailUrl: found.thumbnailUrl,
          });
          if (bytes) {
            const mime = detectImageMimeType(bytes);
            if (mime) {
              appendUniqueImage(
                referenceImages,
                seenImageKeys,
                {
                  name: `webref-${found.id.slice(0, 12)}.${extForImageMime(mime)}`,
                  mimeType: mime,
                  data: bytes,
                },
                MAX_REFERENCE_IMAGES,
              );
            }
          }
        }
      } else if (targetKind === "brand" || targetKind === "dataviz" || targetKind === "slides") {
        const found = await lookupInspirationItemByKind(
          input.inspirationService,
          targetKind,
          targetId,
        );
        if (found) {
          const thumbUrl = "thumbnailUrl" in found ? found.thumbnailUrl : undefined;
          const bytes = await loadInspirationItemImageBytes(input.inspirationService, {
            kind: targetKind,
            id: found.id,
            thumbnailUrl: thumbUrl,
          });
          if (bytes) {
            const mime = detectImageMimeType(bytes);
            if (mime) {
              appendUniqueImage(
                referenceImages,
                seenImageKeys,
                {
                  name: `${targetKind}ref-${found.id.slice(0, 12)}.${extForImageMime(mime)}`,
                  mimeType: mime,
                  data: bytes,
                },
                MAX_REFERENCE_IMAGES,
              );
            }
          }
        }
      } else {
        const found = await input.inspirationService.getGalleryItemAsync(targetId);
        if (found) {
          const bytes = await loadInspirationItemImageBytes(input.inspirationService, {
            kind: "gallery",
            id: found.id,
            thumbnailUrl: found.thumbnailUrl,
            imageUrl: found.imageUrls[0],
          });
          if (bytes) {
            const mime = detectImageMimeType(bytes);
            if (mime) {
              appendUniqueImage(
                referenceImages,
                seenImageKeys,
                {
                  name: `galleryref-${found.id.slice(0, 12)}.${extForImageMime(mime)}`,
                  mimeType: mime,
                  data: bytes,
                },
                MAX_REFERENCE_IMAGES,
              );
            }
          }
        }
      }
    }
  }

  const hydratedInspirationRefs =
    explicitWebRefs.length > 0 && !process.env.VITEST
      ? await hydrateInspirationReferences(explicitWebRefs, {
          dataDir: input.dataDir,
          maxRefs: 2,
          fetchLiveUrl: false,
        }).catch(() => [])
      : explicitWebRefs.map((ref) => ({ ref }));

  // 4. Inherit active turn visual images (user uploads + canvas focused cards)
  if (input.turnReferenceImages && input.turnReferenceImages.length > 0) {
    for (const img of input.turnReferenceImages) {
      appendUniqueImage(referenceImages, seenImageKeys, img, MAX_REFERENCE_IMAGES);
    }
    hasExplicitUserReferenceImages = true;
  }
  if (explicitRefStrings.length > 0 && referenceImages.length > 0) {
    hasExplicitUserReferenceImages = true;
  }

  // 4b. Auto-recall modality-matched Personal Library style references (never embedded as `<img src>`).
  const personalStyleRefTitles: string[] = [];
  if (
    allowAutoPersonal &&
    explicitRefStrings.length === 0 &&
    inspirationIdStrings.length === 0 &&
    input.queryText?.trim()
  ) {
    try {
      const styleHits = await recallPersonalStyleReferences({
        store: input.personalAssetStore,
        modality: input.modality === "presentation" ? "slides" : "webpage",
        query: input.queryText,
        maxRefs: 2,
        strategy: referenceStrategy,
      });
      for (const hit of styleHits) {
        const bytes = hit.readBytes();
        if (!bytes) continue;
        const mime = detectImageMimeType(bytes);
        if (!mime) continue;
        appendUniqueImage(
          referenceImages,
          seenImageKeys,
          {
            name: `personal-styleref-${hit.assetId.slice(0, 12)}.${extForImageMime(mime)}`,
            mimeType: mime,
            data: new Uint8Array(bytes),
          },
          MAX_REFERENCE_IMAGES,
        );
        personalStyleRefTitles.push(hit.title);
      }
    } catch {
      // Non-blocking: proceed without personal style refs if store read fails.
    }
  }

  // 5. Build structured Design Packet prompt block
  const blockLines: string[] = [];
  if (designBriefText) {
    blockLines.push(`[主控设计师对齐的设计简报 · Design Brief]\n${designBriefText}`);
  }
  if (existingAssets.length > 0) {
    const assetLines = existingAssets.map((a, idx) => {
      const usageNote = a.usage ? ` · 用途：${a.usage}` : "";
      const excerptNote = a.textExcerpt ? ` · 内容摘录：${a.textExcerpt}` : "";
      return `${idx + 1}. [${a.slot}] ${a.label} → 真实嵌入地址: \`${a.url}\`${usageNote}${excerptNote}`;
    });
    blockLines.push(
      `[已为你准备好的真实资料库/项目资产（必须直接使用以下真实 <img src="..."> 地址嵌入对应位置，禁止编造假路径或重新画一个假 Logo/产品图）]\n${assetLines.join("\n")}`,
    );
  }
  if (personalStyleRefTitles.length > 0) {
    blockLines.push(
      `[用户个人资产库风格参考（优先参考构图/配色/质感，严禁当作产品图直接贴进成品）]\n${personalStyleRefTitles.map((t, i) => `${i + 1}. ${t}`).join("\n")}`,
    );
  }
  if (hydratedInspirationRefs.length > 0) {
    blockLines.push(
      formatHydratedReferencePromptBlock(hydratedInspirationRefs, {
        hasBoundDesignSystem: Boolean(designSystemId),
      }),
    );
  }
  if (referenceImages.length > 0) {
    const imageRoles = referenceImages.map((img, idx) => {
      const role = img.name.startsWith("personal-styleref-")
        ? "个人资产库风格参考（优先学版式/质感/配色，严禁直接贴进成品）"
        : img.name.startsWith("webref-")
          ? "网页参考图（仅学版式/工艺/留白，严禁贴进网页）"
          : img.name.startsWith("brandref-") ||
              img.name.startsWith("galleryref-") ||
              img.name.startsWith("insp-")
            ? "视觉灵感参考（仅学构图/质感，严禁照抄）"
            : existingAssets.some((a) => img.name === path.basename(a.relPath))
              ? "个人真实素材（优先按上方地址原样嵌入）"
              : "用户/画布参考图";
      return `图${idx + 1}[${role}]`;
    });
    blockLines.push(
      `[视觉参考图分工] 本次共附带 ${referenceImages.length} 张图片：${imageRoles.join("、")}。严格按各自角色使用，严禁把参考图当产品素材贴进成品。`,
    );
  }

  return {
    ...(designSystemId ? { designSystemId } : {}),
    ...(designBriefText ? { designBriefText } : {}),
    existingAssets,
    referenceImages,
    hasExplicitUserReferenceImages,
    hydratedInspirationRefs,
    ...(personalStyleRefTitles.length > 0 ? { personalStyleRefTitles } : {}),
    ...(blockLines.length > 0 ? { promptBlock: blockLines.join("\n\n") } : {}),
  };
}
