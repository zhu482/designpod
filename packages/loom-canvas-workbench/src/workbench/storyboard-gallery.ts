import type { StoryboardAsset } from "@designpod/canvas-contracts";
import { resolveStoryboardAssetDefaultVariantId } from "@designpod/canvas-contracts";
import { cr } from "../locales/canvas-remainder";
import { fitGroupBounds, planGroupGeometry, rebaseGroupPoint } from "./canvas-group-operations";
import type { WorkbenchImage } from "./ImageAssetNode";
import { getImageDisplaySize } from "./ImageAssetNode";
import { assetsForStoryboard } from "./storyboard-assets";
import type { StoryboardShot } from "./storyboard-card";
import type { StoryboardRelationTarget } from "./storyboard-relations";
import { selectedStoryboardShotImage } from "./storyboard-shot-images";
import { resolveVideoFrameSize } from "./video-frame-size";
import { VISUAL_NODE_SIZE } from "./visual-node-size";

type Script = {
  id: string;
  kind?: string;
  title?: string;
  videoAspect?: string;
  videoResults?: ReadonlyArray<{ id: string; path: string }>;
  storyboardVideoSource?: { storyboardId: string; shotId: string };
  x: number;
  y: number;
  width?: number;
  height?: number;
  storyboard?: { shots: StoryboardShot[]; assets?: StoryboardAsset[] };
};
export type StoryboardGalleryMember = {
  id: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  name: string;
  assetId?: string;
  variantId?: string;
  shotId?: string;
  frame?: "first" | "last";
  versions?: Array<{ id: string; path: string }>;
  absorbedIds?: string[];
};
export type StoryboardGallery = {
  id: string;
  storyboardId: string;
  kind: "character" | "scene" | "shot" | "video";
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  members: StoryboardGalleryMember[];
};

export type StoryboardGroupChainEdge = {
  id: string;
  source: string;
  sourceHandle?: string;
  target: string;
  targetHandle?: string;
  data: { storyboardRelation: true };
};

/**
 * Plan A pipeline routing:
 *   Upstream Text/Source ──→ Character & Scene input groups ──→ Storyboard script.
 * Keeps underlying Text ──→ Storyboard data edges intact for prompt/context sync while
 * presenting a clean left-to-right production flow without crossing wires.
 */
export function storyboardGroupChainEdges(
  scripts: Script[],
  galleries: StoryboardGallery[],
  positions: Record<string, { x: number; y: number }>,
  upstreamEdges: ReadonlyArray<{ source: string; target: string }> = [],
): StoryboardGroupChainEdge[] {
  const byId = new Map(scripts.map((node) => [node.id, node]));
  return scripts
    .filter((script) => script.storyboard)
    .flatMap((script) => {
      const incomingSources = [
        ...new Set(
          upstreamEdges
            .filter((edge) => edge.target === script.id && !edge.source.startsWith("storyboard-"))
            .map((edge) => edge.source),
        ),
      ];

      return (["character", "scene"] as const).flatMap((kind) => {
        const assetGroupId = `storyboard-assets:${script.id}:${kind}`;
        const gallery = galleries.find(
          (item) => item.storyboardId === script.id && item.kind === kind,
        );
        const groupNodeId = gallery?.id || assetGroupId;
        const groupX = gallery?.x ?? positions[assetGroupId]?.x ?? script.x - 540;
        const toScriptReversed = groupX > script.x;

        const edges: StoryboardGroupChainEdge[] = [
          {
            id: `chain-${assetGroupId}`,
            source: groupNodeId,
            ...(gallery
              ? { sourceHandle: toScriptReversed ? "relation-left" : "relation-right" }
              : toScriptReversed
                ? { sourceHandle: "relation-left" }
                : {}),
            target: script.id,
            data: { storyboardRelation: true as const },
          },
        ];

        for (const sourceId of incomingSources) {
          const sourceNode = byId.get(sourceId);
          const fromSourceReversed = sourceNode ? sourceNode.x > groupX : false;
          edges.push({
            id: `chain-storyboard-source:${sourceId}:${script.id}:${kind}`,
            source: sourceId,
            target: groupNodeId,
            targetHandle: fromSourceReversed ? "input-right" : "input-left",
            data: { storyboardRelation: true as const },
          });
        }

        return edges;
      });
    })
    .concat(
      scripts
        .filter((script) => script.storyboard)
        .flatMap((script) => {
          const videoGallery = galleries.find(
            (item) => item.storyboardId === script.id && item.kind === "video",
          );
          if (!videoGallery) return [];
          const reversed = videoGallery.x < script.x;
          return [
            {
              id: `chain-storyboard-video:${script.id}`,
              source: script.id,
              target: videoGallery.id,
              targetHandle: reversed ? "input-right" : "input-left",
              data: { storyboardRelation: true as const },
            },
          ];
        }),
    );
}

/** Resolve the small, in-group wires shown for the current explicit relation selection. */
export function storyboardRelationGalleryLinks(
  galleries: StoryboardGallery[],
  shots: StoryboardShot[],
  assets: StoryboardAsset[],
  focus?: StoryboardRelationTarget,
) {
  if (!focus) return [];
  const shot = focus.kind === "shot" ? shots.find((item) => item.id === focus.id) : undefined;
  const refs = shot
    ? [...(shot.characters || []), ...(shot.scene ? [shot.scene] : [])]
    : focus.kind === "asset"
      ? [{ assetId: focus.id, variantId: focus.variantId }]
      : [];
  // A shot resolves an omitted variant to its current default. Clicking an asset
  // card means the whole asset, so all generated variants remain discoverable.
  const resolved = refs.map((ref) => ({
    assetId: ref.assetId,
    variantId:
      focus.kind === "shot"
        ? ref.variantId ||
          resolveStoryboardAssetDefaultVariantId(assets.find((asset) => asset.id === ref.assetId))
        : ref.variantId,
  }));
  return galleries.flatMap((gallery) =>
    gallery.kind === "shot" || gallery.kind === "video"
      ? []
      : gallery.members.flatMap((member) => {
          if (!member.assetId) return [];
          const match = resolved.find(
            (ref) =>
              ref.assetId === member.assetId &&
              (!ref.variantId || !member.variantId || ref.variantId === member.variantId),
          );
          return match
            ? [
                {
                  galleryId: gallery.id,
                  assetId: member.assetId,
                  variantId: member.variantId,
                  memberId: member.id,
                },
              ]
            : [];
        }),
  );
}

function galleryPositionKey(id: string, kind?: StoryboardGallery["kind"]): string {
  // Layout 1 (T-shape) places shot galleries directly below the script so videos flow cleanly to the right.
  // Use a dedicated v3 anchor key for shot galleries so pre-existing right-side pins migrate cleanly once.
  return kind === "shot" || id.endsWith(":shot") ? id.replace(":v2:", ":v3:") : id;
}

/** Positions are relative to a stable layout anchor, not membership changes. */
export function commitGalleryPositions(
  galleries: StoryboardGallery[],
  positions: Record<string, { x: number; y: number }>,
  moved: Array<{ id: string; x: number; y: number }>,
) {
  const result = { ...positions };
  const changes = new Map(moved.map((item) => [item.id, item]));
  for (const gallery of galleries) {
    const posKey = galleryPositionKey(gallery.id, gallery.kind);
    const anchor = positions[posKey] || { x: gallery.x, y: gallery.y };
    const groupMove = changes.get(gallery.id);
    // Capture existing siblings too: future members can then be identified as new,
    // and dragging one member never implicitly relocates untouched siblings.
    if (groupMove || gallery.members.some((member) => changes.has(member.id))) {
      for (const member of gallery.members)
        result[`${gallery.id}:member:${member.id}`] = rebaseGroupPoint(member, gallery, anchor);
    }
    if (groupMove)
      result[posKey] = {
        x: anchor.x + groupMove.x - gallery.x,
        y: anchor.y + groupMove.y - gallery.y,
      };
    for (const member of gallery.members) {
      const change = changes.get(member.id);
      if (!change) continue;
      result[posKey] ||= anchor;
      result[`${gallery.id}:member:${member.id}`] = rebaseGroupPoint(change, gallery, anchor);
    }
  }
  return result;
}

/** Storyboard-to-image/grouped-video provenance stays in data, but is not rendered as per-item spaghetti wires. */
export function visibleStoryboardEdges<T extends { source: string; target: string }>(
  edges: T[],
  scripts: Script[],
  assets: StoryboardAsset[],
  images: WorkbenchImage[],
  detached: Record<string, boolean> = {},
): T[] {
  const references = new Set<string>();
  for (const asset of assets)
    for (const variant of asset.variants) {
      if (variant.generationNodeId) references.add(variant.generationNodeId);
      for (const image of images) {
        if (
          (variant.generationNodeId && image.sourceInstanceId === variant.generationNodeId) ||
          (image.path &&
            (image.path === variant.referencePath ||
              variant.history?.some((item) => item.path === image.path)))
        ) {
          references.add(image.id);
          if (image.sourceInstanceId) references.add(image.sourceInstanceId);
        }
      }
    }
  const owners = new Map(
    scripts.filter((script) => script.storyboard).map((script) => [script.id, script.storyboard!]),
  );
  const scriptsById = new Map(scripts.map((node) => [node.id, node]));
  return edges.filter((edge) => {
    // Once a storyboard is materialized, upstream source → storyboard wires are visually
    // routed through Character/Scene input groups (Plan A), avoiding crossing wires.
    if (owners.has(edge.target) && !edge.source.startsWith("storyboard-")) return false;
    const storyboard = owners.get(edge.source);
    if (!storyboard) return true;
    if (references.has(edge.target)) return false;
    const targetNode = scriptsById.get(edge.target);
    if (
      !detached[edge.target] &&
      (storyboard.shots.some((shot) => shot.videoNodeId === edge.target) ||
        (targetNode?.kind === "video" &&
          targetNode.storyboardVideoSource?.storyboardId === edge.source))
    )
      return false;
    return !storyboard.shots.some((shot) =>
      [shot, shot.tailFrame].some(
        (frame) =>
          frame &&
          (frame.imageNodeId === edge.target || frame.imageNodeHistoryIds?.includes(edge.target)),
      ),
    );
  });
}

const GALLERY_PADDING = 24;
const GALLERY_COL_GAP = 32;
const GALLERY_ROW_GAP = 48;
const GALLERY_SIBLING_GAP = 64;
const GALLERY_LANE_GAP = 80;

type RectBox = { x: number; y: number; width: number; height: number };

function rectsOverlap(a: RectBox, b: RectBox, gapX = 0, gapY = gapX): boolean {
  return (
    a.x < b.x + b.width + gapX &&
    a.x + a.width + gapX > b.x &&
    a.y < b.y + b.height + gapY &&
    a.y + a.height + gapY > b.y
  );
}

function estimateAssetGroupHeight(assetCount: number): number {
  const count = Math.max(1, assetCount);
  // Header + padding + each 102px asset tile + 10px grid gaps + safety buffer.
  return 96 + count * 102 + Math.max(0, count - 1) * 10;
}

function estimateStackCardSize(
  image: WorkbenchImage,
  versionCount = 1,
): { width: number; height: number } {
  const size = getImageDisplaySize(image.naturalWidth, image.naturalHeight);
  const chromeHeight = versionCount > 1 ? 94 : 36;
  return {
    width: Math.max(320, size.width),
    height: Math.max(versionCount > 1 ? 334 : 276, size.height + chromeHeight),
  };
}

/**
 * Guarantee zero overlap between sibling input groups (character above scene)
 * and between independent galleries on the canvas.
 */
function resolveGalleryCollisions(
  galleries: StoryboardGallery[],
  scripts: Script[],
  pinnedPositions: Record<string, { x: number; y: number }>,
): StoryboardGallery[] {
  const next = galleries.map((group) => ({ ...group }));
  const byStoryboard = new Map<string, StoryboardGallery[]>();
  for (const group of next) {
    const list = byStoryboard.get(group.storyboardId) || [];
    list.push(group);
    byStoryboard.set(group.storyboardId, list);
  }

  // 1. Within every storyboard, Character and Scene input groups must never overlap each other.
  for (const [, list] of byStoryboard) {
    const character = list.find((g) => g.kind === "character");
    const scene = list.find((g) => g.kind === "scene");
    if (character && scene && rectsOverlap(character, scene, 32, 48)) {
      if (character.y <= scene.y) {
        scene.y = character.y + character.height + GALLERY_SIBLING_GAP;
      } else {
        character.y = scene.y + scene.height + GALLERY_SIBLING_GAP;
      }
    }
  }

  // 2. Layout 1 (T-shape):
  //    - Shot image galleries hang directly below their script card (left-aligned).
  //    - Shot video galleries flow directly to the right of their script card.
  const groupedVideoIds = new Set(
    next.filter((g) => g.kind === "video").flatMap((g) => g.members.map((m) => m.id)),
  );
  const placed: RectBox[] = scripts
    .filter((node) => !groupedVideoIds.has(node.id))
    .map((node) => ({
      x: node.x,
      y: node.y,
      width: node.width || (node.storyboard ? 980 : 420),
      height: node.height || (node.storyboard ? 620 : 400),
    }));
  for (const group of next) {
    if (group.kind !== "shot" && group.kind !== "video") {
      placed.push(group);
      continue;
    }
    const owner = scripts.find((s) => s.id === group.storyboardId);
    const ownerBox = owner
      ? { x: owner.x, y: owner.y, width: owner.width || 980, height: owner.height || 620 }
      : undefined;
    const isPinned = Boolean(pinnedPositions[galleryPositionKey(group.id, group.kind)]);
    if (group.kind === "shot") {
      if (!isPinned) {
        if (ownerBox) {
          group.x = ownerBox.x;
          const minY = ownerBox.y + ownerBox.height + GALLERY_SIBLING_GAP;
          if (group.y < minY) group.y = minY;
        }
        for (let attempt = 0; attempt < 40; attempt += 1) {
          const hit = placed.find((rect) => rectsOverlap(group, rect, 48, 48));
          if (!hit) break;
          group.y = hit.y + hit.height + GALLERY_SIBLING_GAP;
        }
      } else if (ownerBox && rectsOverlap(group, ownerBox, 24, 32)) {
        // Even when manually placed below the script, expand-all / new shots must push it clear downward.
        group.y = ownerBox.y + ownerBox.height + GALLERY_SIBLING_GAP;
      }
    } else {
      // kind === 'video': sits cleanly to the right of its storyboard script card.
      if (!isPinned) {
        if (ownerBox) {
          const minX = ownerBox.x + Math.max(980, ownerBox.width) + GALLERY_LANE_GAP;
          if (group.x < minX) group.x = minX;
        }
        for (let attempt = 0; attempt < 40; attempt += 1) {
          const hit = placed.find((rect) => rectsOverlap(group, rect, 48, 48));
          if (!hit) break;
          group.y = hit.y + hit.height + GALLERY_SIBLING_GAP;
        }
      } else if (ownerBox && rectsOverlap(group, ownerBox, 24, 32)) {
        group.x = ownerBox.x + Math.max(980, ownerBox.width) + GALLERY_LANE_GAP;
      }
    }
    placed.push(group);
  }

  return next;
}

/** Presentation only: never changes files, ownership, source IDs or user-created groups. */
export function layoutStoryboardGalleries(
  scripts: Script[],
  assets: StoryboardAsset[],
  images: WorkbenchImage[],
  detached: Record<string, boolean>,
  positions: Record<string, { x: number; y: number }>,
  upstreamEdges: ReadonlyArray<{ source: string; target: string }> = [],
): StoryboardGallery[] {
  const claimed = new Set<string>();
  const galleries: StoryboardGallery[] = [];
  const scriptsById = new Map(scripts.map((node) => [node.id, node]));
  for (const script of scripts) {
    if (!script.storyboard) continue;
    const shots = script.storyboard.shots;
    const scriptAssets = assetsForStoryboard(script.storyboard, assets);
    const kinds = ["character", "scene", "shot", "video"] as const;
    const firstGallery = galleries.length;
    const nextX = script.x + Math.max(980, script.width || 0) + GALLERY_LANE_GAP;
    for (const kind of kinds) {
      const relevantAssets =
        kind === "character" || kind === "scene"
          ? scriptAssets.filter((asset) => asset.kind === kind)
          : [];
      const members: Array<{
        image: WorkbenchImage;
        label: string;
        assetId?: string;
        variantId?: string;
        shotId?: string;
        frame?: "first" | "last";
        explicitSize?: { width: number; height: number };
      }> = [];
      const append = (
        image: WorkbenchImage,
        label: string,
        relation: {
          assetId?: string;
          variantId?: string;
          shotId?: string;
          frame?: "first" | "last";
        } = {},
      ) => {
        const nodeId = image.embeddedInSource ? image.sourceInstanceId : image.id;
        if (
          !nodeId ||
          claimed.has(nodeId) ||
          detached[nodeId] ||
          image.groupId ||
          image.excludeFromAutoGroup
        )
          return;
        claimed.add(nodeId);
        members.push({ image: { ...image, id: nodeId }, label, ...relation });
      };
      if (kind === "video") {
        const scriptVideos = scripts.filter(
          (node) => node.kind === "video" && node.storyboardVideoSource?.storyboardId === script.id,
        );
        const pushVideo = (
          videoNode: Script,
          shotId: string | undefined,
          fallbackLabel: string,
        ) => {
          if (claimed.has(videoNode.id) || detached[videoNode.id]) return;
          claimed.add(videoNode.id);
          const frameSize = resolveVideoFrameSize(
            videoNode.width,
            videoNode.height,
            videoNode.videoAspect,
          );
          const versionStripHeight = (videoNode.videoResults?.length || 0) > 1 ? 54 : 0;
          members.push({
            image: {
              id: videoNode.id,
              x: 0,
              y: 0,
              name: videoNode.title || fallbackLabel,
              status: "ready",
            },
            label: videoNode.title || fallbackLabel,
            shotId,
            explicitSize: { width: frameSize.width, height: frameSize.height + versionStripHeight },
          });
        };
        shots.forEach((shot, index) => {
          const fallbackLabel = `Shot ${String(index + 1).padStart(2, "0")}`;
          const byId = shot.videoNodeId ? scriptsById.get(shot.videoNodeId) : undefined;
          if (byId && byId.kind === "video") pushVideo(byId, shot.id, fallbackLabel);
          for (const candidate of scriptVideos) {
            if (candidate.storyboardVideoSource?.shotId === shot.id) {
              pushVideo(candidate, shot.id, fallbackLabel);
            }
          }
        });
        for (const candidate of scriptVideos) {
          pushVideo(
            candidate,
            candidate.storyboardVideoSource?.shotId,
            candidate.title || cr().videoGroup,
          );
        }
      } else if (kind === "shot") {
        shots.forEach((shot, index) => {
          for (const frame of ["first", "last"] as const) {
            const state = frame === "first" ? shot : shot.tailFrame;
            if (!state) continue;
            const sources = new Set([state.imageNodeId, ...(state.imageNodeHistoryIds || [])]);
            images
              .filter((image) => image.sourceInstanceId && sources.has(image.sourceInstanceId))
              .forEach((image) =>
                append(image, cr().shotFrame(String(index + 1).padStart(2, "0"), frame), {
                  shotId: shot.id,
                  frame,
                }),
              );
          }
        });
      } else {
        relevantAssets.forEach((asset) => {
          asset.variants.forEach((variant) => {
            images
              .filter(
                (image) =>
                  (variant.generationNodeId &&
                    image.sourceInstanceId === variant.generationNodeId) ||
                  (image.path &&
                    (image.path === variant.referencePath ||
                      variant.history?.some((h) => h.path === image.path))),
              )
              .forEach((image, version) =>
                append(image, `${asset.name} · ${version + 1}`, {
                  assetId: asset.id,
                  variantId: variant.id,
                }),
              );
          });
        });
      }
      // Even an unlinked role/scene control occupies a real card in the lane.
      if (!members.length && !relevantAssets.length) continue;
      const id = `storyboard-gallery:v2:${script.id}:${kind}`;
      const stacks = new Map<string, Array<{ id: string; path: string }>>();
      const absorbed = new Map<string, string[]>();
      if (kind === "video") {
        // Video nodes stay native basicCanvas video nodes parented inside the group.
      } else if (kind === "shot") {
        for (const [index, shot] of shots.entries()) {
          for (const frame of ["first", "last"] as const) {
            const state = frame === "first" ? shot : shot.tailFrame;
            if (!state) continue;
            const frameMembers = members.filter(
              (member) => member.shotId === shot.id && member.frame === frame,
            );
            const ready = frameMembers.filter(
              (member) =>
                member.image.path &&
                member.image.status !== "generating" &&
                member.image.status !== "failed",
            );
            const tasks = frameMembers.filter((member) => !ready.includes(member));
            if (!ready.length && !tasks.length) continue;
            const stackKey = `${shot.id}:${frame}`;
            const versions: Array<{ id: string; path: string }> = [];
            for (const member of ready) {
              if (!versions.some((v) => v.path === member.image.path!)) {
                versions.push({ id: member.image.id, path: member.image.path! });
              }
            }
            stacks.set(stackKey, versions);
            absorbed.set(
              stackKey,
              tasks.map((member) => member.image.id),
            );
            for (const member of frameMembers) members.splice(members.indexOf(member), 1);
            const chosen = selectedStoryboardShotImage(state, images) || tasks[0]?.image;
            const label = cr().shotFrame(String(index + 1).padStart(2, "0"), frame);
            members.push({
              image: {
                ...chosen,
                id: `storyboard-stack:${script.id}:shot:${shot.id}${frame === "last" ? ":last" : ""}`,
                x: 0,
                y: 0,
                name: label,
                status: ready.length ? "ready" : "generating",
              },
              label,
              shotId: shot.id,
              frame,
            });
          }
        }
      } else {
        for (let index = members.length - 1; index >= 0; index--) {
          const member = members[index]!;
          if (
            !member.image.path ||
            member.image.status === "generating" ||
            member.image.status === "failed"
          )
            continue;
          const key = `${member.assetId}:${member.variantId}`;
          const versions = stacks.get(key) || [];
          versions.unshift({ id: member.image.id, path: member.image.path });
          stacks.set(key, versions);
          members.splice(index, 1);
        }
        for (const asset of relevantAssets)
          for (const variant of asset.variants) {
            const key = `${asset.id}:${variant.id}`;
            const versions = stacks.get(key) || [];
            for (const item of variant.history || [])
              if (!versions.some((v) => v.path === item.path))
                versions.push({ id: item.id, path: item.path });
            if (variant.referencePath && !versions.some((v) => v.path === variant.referencePath))
              versions.push({
                id: variant.referenceNodeId || variant.referencePath,
                path: variant.referencePath,
              });
            const tasks = members.filter(
              (member) => member.assetId === asset.id && member.variantId === variant.id,
            );
            if (!versions.length && !tasks.length) continue;
            absorbed.set(
              key,
              tasks.map((member) => member.image.id),
            );
            for (const task of tasks) members.splice(members.indexOf(task), 1);
            stacks.set(key, versions);
            const chosenImage = images.find(
              (image) => image.path === (variant.referencePath || versions[0]?.path),
            );
            members.push({
              image: {
                ...chosenImage,
                id: `storyboard-stack:${script.id}:${asset.id}:${variant.id}`,
                x: 0,
                y: 0,
                name: asset.name,
                status: "ready",
              },
              label: asset.name,
              assetId: asset.id,
              variantId: variant.id,
            });
          }
      }
      const sizes = members.map((member) => {
        if (member.explicitSize) return member.explicitSize;
        const { image } = member;
        if (image.id.startsWith("storyboard-stack:")) {
          const stackKey = member.shotId
            ? `${member.shotId}:${member.frame}`
            : `${member.assetId}:${member.variantId}`;
          return estimateStackCardSize(image, stacks.get(stackKey)?.length ?? 0);
        }
        return image.embeddedInSource
          ? VISUAL_NODE_SIZE[image.ratio || "1:1"]
          : getImageDisplaySize(image.naturalWidth, image.naturalHeight);
      });
      // Under Layout 1:
      // - shot galleries sit directly beneath the 980px script card (up to 3 columns wide)
      // - video galleries sit directly to the right of the script card (2 columns wide)
      const columns =
        kind === "shot"
          ? Math.max(1, Math.min(3, members.length))
          : kind === "video"
            ? Math.max(1, Math.min(2, members.length))
            : members.length >= 3
              ? 2
              : 1;
      const colWidths = Array.from({ length: columns }, (_, col) =>
        Math.max(320, ...sizes.filter((_, idx) => idx % columns === col).map((s) => s.width)),
      );
      const baseOffsetX = kind === "shot" || kind === "video" ? 0 : 460 + GALLERY_COL_GAP;
      const geometry: Array<{ id: string; x: number; y: number; width: number; height: number }> =
        [];
      let rowY = 0;
      for (let rowStart = 0; rowStart < members.length; rowStart += columns) {
        const rowSlice = members.slice(rowStart, rowStart + columns);
        let colX = baseOffsetX;
        let rowMaxH = 0;
        for (let col = 0; col < rowSlice.length; col += 1) {
          const idx = rowStart + col;
          const size = sizes[idx]!;
          geometry.push({
            id: rowSlice[col]!.image.id,
            x: colX,
            y: rowY,
            width: size.width,
            height: size.height,
          });
          colX += colWidths[col]! + GALLERY_COL_GAP;
          rowMaxH = Math.max(rowMaxH, size.height);
        }
        rowY += rowMaxH + GALLERY_ROW_GAP;
      }
      if (kind !== "shot" && kind !== "video") {
        const height = estimateAssetGroupHeight(relevantAssets.length);
        geometry.unshift({
          id: `storyboard-assets:${script.id}:${kind}`,
          x: 0,
          y: 0,
          width: 460,
          height,
        });
      }
      // Use the same world-to-group geometry as the native multi-select group.
      const layout =
        geometry.length >= 2
          ? planGroupGeometry(id, geometry, GALLERY_PADDING)
          : {
              group: {
                width: geometry[0]!.width + GALLERY_PADDING * 2,
                height: geometry[0]!.height + GALLERY_PADDING * 2,
              },
              placements: geometry.map((item) => ({
                ...item,
                x: GALLERY_PADDING,
                y: GALLERY_PADDING,
              })),
            };
      const { width, height } = layout.group;
      const posKey = galleryPositionKey(id, kind);
      const scriptHeight = Math.max(580, script.height || 0);
      const position = positions[posKey]
        ? { ...positions[posKey]! }
        : kind === "shot"
          ? { x: script.x, y: script.y + scriptHeight + GALLERY_SIBLING_GAP }
          : { x: nextX, y: script.y };
      const shotNumbers = shots.flatMap((shot, index) =>
        members.some((member) => member.shotId === shot.id)
          ? [String(index + 1).padStart(2, "0")]
          : [],
      );
      const title =
        kind === "character"
          ? cr().subjectGroup
          : kind === "scene"
            ? cr().sceneGroup
            : kind === "video"
              ? cr().videoGroup
              : cr().storyboardShots(shotNumbers.join("、"));
      galleries.push({
        id,
        storyboardId: script.id,
        kind,
        title,
        ...position,
        width,
        height,
        members: layout.placements
          .filter((item) => item.id !== `${id}:reservation`)
          .map((item) => {
            const member = members.find((candidate) => candidate.image.id === item.id);
            return {
              id: item.id,
              x: item.x,
              y: item.y,
              width: item.width,
              height: item.height,
              name: member?.label || "",
              assetId: member?.assetId,
              variantId: member?.variantId,
              shotId: member?.shotId,
              frame: member?.frame,
              absorbedIds: absorbed.get(
                member?.shotId
                  ? `${member.shotId}:${member.frame}`
                  : `${member?.assetId}:${member?.variantId}`,
              ),
              versions: item.id.startsWith("storyboard-stack:")
                ? stacks.get(
                    member?.shotId
                      ? `${member.shotId}:${member.frame}`
                      : `${member?.assetId}:${member?.variantId}`,
                  )
                : undefined,
            };
          }),
      });
    }
    // Inputs belong before the script; shot outputs hang below and video outputs flow to the right.
    const inputs = galleries
      .slice(firstGallery)
      .filter((group) => group.kind === "character" || group.kind === "scene");
    if (inputs.length) {
      const width = Math.max(...inputs.map((group) => group.width));
      const upstreamIds = new Set(
        upstreamEdges
          .filter((edge) => edge.target === script.id && !edge.source.startsWith("storyboard-"))
          .map((edge) => edge.source),
      );
      const upstreams = scripts.filter((node) => upstreamIds.has(node.id));
      let x =
        upstreams.length > 0
          ? Math.max(...upstreams.map((node) => node.x + (node.width || 420))) + GALLERY_LANE_GAP
          : script.x - width - GALLERY_LANE_GAP;
      const baseY = upstreams.length > 0 ? Math.min(...upstreams.map((node) => node.y)) : script.y;
      const defaults = inputs.map((group, index) => ({
        group,
        y:
          baseY +
          inputs.slice(0, index).reduce((sum, item) => sum + item.height + GALLERY_SIBLING_GAP, 0),
      }));
      if (upstreams.length === 0) {
        const obstacles = [
          ...scripts
            .filter((node) => node.id !== script.id)
            .map((node) => ({ ...node, width: node.width || 460, height: node.height || 400 })),
          ...galleries.slice(0, firstGallery).filter((group) => !positions[group.id]),
        ];
        for (let attempt = 0; attempt <= obstacles.length; attempt += 1) {
          const hits = obstacles.filter((rect) =>
            defaults.some(
              ({ group, y }) =>
                x < rect.x + rect.width + GALLERY_LANE_GAP &&
                x + group.width + GALLERY_LANE_GAP > rect.x &&
                y < rect.y + rect.height + 48 &&
                y + group.height + 48 > rect.y,
            ),
          );
          if (!hits.length) break;
          x = Math.min(...hits.map((rect) => rect.x - width - GALLERY_LANE_GAP));
        }
      }
      for (const { group, y } of defaults) {
        if (!positions[group.id]) Object.assign(group, { x, y });
      }
    }
  }
  const fitted = galleries.map((group) => {
    const saved = group.members.filter((member) => positions[`${group.id}:member:${member.id}`]);
    if (!saved.length) return group;
    const placed: Array<StoryboardGalleryMember & { width: number; height: number }> = [];
    // Place saved members first, separating any stale overlaps cleanly.
    for (const member of saved) {
      const stored = positions[`${group.id}:member:${member.id}`]!;
      const box = {
        ...member,
        x: stored.x,
        y: stored.y,
        width: member.width || 320,
        height: member.height || 344,
      };
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const hit = placed.find((other) => rectsOverlap(box, other, 20, 28));
        if (!hit) break;
        box.y = hit.y + hit.height + GALLERY_ROW_GAP;
      }
      placed.push(box);
    }
    const members = group.members.map((member) => {
      const already = placed.find((item) => item.id === member.id);
      if (already) return already;
      const width = member.width || 320;
      const height = member.height || 344;
      const control = placed.find((other) => other.id.startsWith("storyboard-assets:"));
      const outputs = placed.filter((other) => !other.id.startsWith("storyboard-assets:"));
      let candidateX = control ? control.x + control.width + GALLERY_COL_GAP : member.x;
      let candidateY = control ? control.y : member.y;
      if (
        group.kind !== "shot" &&
        group.kind !== "video" &&
        !member.id.startsWith("storyboard-assets:")
      ) {
        // Prefer 2-column non-overlapping grid to the right of the control card.
        const baseColX = control
          ? control.x + control.width + GALLERY_COL_GAP
          : (outputs[0]?.x ?? member.x);
        const colStep = Math.max(width, ...outputs.map((o) => o.width)) + GALLERY_COL_GAP;
        const baseTopY = control?.y ?? outputs[0]?.y ?? member.y;
        const rowStep = height + GALLERY_ROW_GAP;
        let found = false;
        for (let row = 0; row < 40 && !found; row += 1) {
          for (let col = 0; col < 2 && !found; col += 1) {
            const test = {
              x: baseColX + col * colStep,
              y: baseTopY + row * rowStep,
              width,
              height,
            };
            if (placed.every((other) => !rectsOverlap(test, other, 24, 32))) {
              candidateX = test.x;
              candidateY = test.y;
              found = true;
            }
          }
        }
      } else {
        // Scan a clean row-major grid from top-left so shot frames & videos pack cleanly without holes.
        const shotCols = group.kind === "video" ? 2 : group.members.length >= 3 ? 3 : 2;
        const baseLeftX = placed.length ? Math.min(...placed.map((o) => o.x)) : member.x;
        const baseTopY = placed.length ? Math.min(...placed.map((o) => o.y)) : member.y;
        const colStep = Math.max(width, ...placed.map((o) => o.width)) + GALLERY_COL_GAP;
        const rowStep = Math.max(height, ...placed.map((o) => o.height)) + GALLERY_ROW_GAP;
        let found = false;
        for (let row = 0; row < 40 && !found; row += 1) {
          for (let col = 0; col < shotCols && !found; col += 1) {
            const test = {
              x: baseLeftX + col * colStep,
              y: baseTopY + row * rowStep,
              width,
              height,
            };
            if (placed.every((other) => !rectsOverlap(test, other, 24, 32))) {
              candidateX = test.x;
              candidateY = test.y;
              found = true;
            }
          }
        }
      }
      const next = { ...member, x: candidateX, y: candidateY, width, height };
      placed.push(next);
      return next;
    });
    if (!members.length) return group;
    const bounds = fitGroupBounds(
      members.map((member) => ({
        ...member,
        width: member.width ?? 0,
        height: member.height ?? 0,
      })),
      GALLERY_PADDING,
    );
    if (!bounds) return group;
    return {
      ...group,
      x: group.x + bounds.x,
      y: group.y + bounds.y,
      width: bounds.width,
      height: bounds.height,
      members: members.map((member) => ({
        ...member,
        ...rebaseGroupPoint(member, { x: 0, y: 0 }, bounds),
      })),
    };
  });
  return resolveGalleryCollisions(fitted, scripts, positions);
}
