import type { LoomPersonalAsset, LoomPersonalAssetPatchInput } from "@loom/contracts/ipc";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import { getLoomServices, scopedKeyForRun } from "./run-tools-loom-shared.js";

function cleanOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function wouldCreateFolderCycle(
  assets: readonly LoomPersonalAsset[],
  movingId: string,
  targetParentId: string,
): boolean {
  if (movingId === targetParentId) return true;
  const byId = new Map(assets.map((item) => [item.id, item]));
  const seen = new Set<string>([movingId]);
  let cursor: string | null | undefined = targetParentId;
  while (cursor) {
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return false;
}

async function loomManageLibrary(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const action = cleanOptionalString(call.args.action);
  if (!action) {
    return call.finish({ error: "action is required." });
  }

  const services = getLoomServices(ctx.deps.dataDir);
  const store = services.getPersonalAssetStore(scoped.spaceKey);

  try {
    if (action === "list_folders") {
      const spaceFilter = cleanOptionalString(call.args.space_id);
      const spaces = store.listSpaces();
      const activeItems = store
        .list()
        .filter((item) => !item.deletedAt && (!spaceFilter || item.spaceId === spaceFilter));
      const childCounts = new Map<string, number>();
      for (const item of activeItems) {
        if (item.parentId) {
          childCounts.set(item.parentId, (childCounts.get(item.parentId) ?? 0) + 1);
        }
      }
      const folders = activeItems
        .filter((item) => item.kind === "folder")
        .map((folder) => ({
          id: folder.id,
          name: folder.name,
          parentId: folder.parentId,
          spaceId: folder.spaceId,
          description: folder.description,
          childCount: childCounts.get(folder.id) ?? 0,
        }));
      return call.finish({
        ok: true,
        spaces,
        folders,
        totalAssets: activeItems.filter((item) => item.kind !== "folder").length,
      });
    }

    if (action === "create_folder") {
      const name = cleanOptionalString(call.args.name);
      if (!name) return call.finish({ error: "name is required for create_folder." });
      const parentId = cleanOptionalString(call.args.parent_id) ?? null;
      let inheritedSpaceId: string | undefined;
      if (parentId) {
        const parent = store.read(parentId);
        if (parent.kind !== "folder") {
          return call.finish({ error: `Target parent_id '${parentId}' is not a folder.` });
        }
        inheritedSpaceId = parent.spaceId;
      }
      const spaceId = cleanOptionalString(call.args.space_id) ?? inheritedSpaceId;
      const description =
        typeof call.args.description === "string" ? call.args.description.trim() : undefined;
      const created = store.create({
        kind: "folder",
        name,
        parentId,
        ...(spaceId ? { spaceId } : {}),
        ...(description ? { description } : {}),
      });
      return call.finish({
        ok: true,
        folder: {
          id: created.id,
          name: created.name,
          parentId: created.parentId,
          spaceId: created.spaceId,
          description: created.description,
        },
      });
    }

    if (action === "move_asset") {
      const assetId = cleanOptionalString(call.args.asset_id);
      if (!assetId) return call.finish({ error: "asset_id is required for move_asset." });
      const target = store.read(assetId);
      const hasParentArg =
        Object.hasOwn(call.args, "parent_id") && call.args.parent_id !== undefined;
      const rawParent = call.args.parent_id;
      let nextParentId: string | null | undefined;
      if (hasParentArg) {
        if (rawParent === null || (typeof rawParent === "string" && !rawParent.trim())) {
          nextParentId = null;
        } else if (typeof rawParent === "string") {
          const cleanParent = rawParent.trim();
          const parentFolder = store.read(cleanParent);
          if (parentFolder.kind !== "folder") {
            return call.finish({ error: `Target parent_id '${cleanParent}' is not a folder.` });
          }
          if (
            target.kind === "folder" &&
            wouldCreateFolderCycle(store.list(), target.id, cleanParent)
          ) {
            return call.finish({
              error: "Cannot move a folder into itself or one of its descendants.",
            });
          }
          nextParentId = cleanParent;
        } else {
          return call.finish({ error: "parent_id must be a folder ID string or null." });
        }
      }
      const nextSpaceId = cleanOptionalString(call.args.space_id);
      if (nextParentId === undefined && nextSpaceId === undefined) {
        return call.finish({ error: "Provide parent_id and/or space_id for move_asset." });
      }
      const updated = store.patch(assetId, {
        ...(nextParentId !== undefined ? { parentId: nextParentId } : {}),
        ...(nextSpaceId !== undefined ? { spaceId: nextSpaceId } : {}),
      });
      return call.finish({
        ok: true,
        asset: {
          id: updated.id,
          name: updated.name,
          kind: updated.kind,
          parentId: updated.parentId,
          spaceId: updated.spaceId,
        },
      });
    }

    if (action === "update_asset") {
      const assetId = cleanOptionalString(call.args.asset_id);
      if (!assetId) return call.finish({ error: "asset_id is required for update_asset." });
      store.read(assetId);
      let name: string | undefined;
      if (call.args.name !== undefined) {
        name = cleanOptionalString(call.args.name);
        if (!name) return call.finish({ error: "name cannot be empty." });
      }
      const description =
        typeof call.args.description === "string" ? call.args.description.trim() : undefined;
      const style = typeof call.args.style === "string" ? call.args.style.trim() : undefined;
      const usage = typeof call.args.usage === "string" ? call.args.usage.trim() : undefined;
      const tags = Array.isArray(call.args.tags)
        ? call.args.tags
            .filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0)
            .map((tag) => tag.trim())
        : undefined;
      const favorite = typeof call.args.favorite === "boolean" ? call.args.favorite : undefined;
      const rating =
        typeof call.args.rating === "number" && Number.isFinite(call.args.rating)
          ? Math.max(0, Math.min(5, Math.round(call.args.rating)))
          : undefined;

      const patch: LoomPersonalAssetPatchInput = {
        ...(name !== undefined ? { name } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(style !== undefined ? { style } : {}),
        ...(usage !== undefined ? { usage } : {}),
        ...(tags !== undefined ? { tags } : {}),
        ...(favorite !== undefined ? { favorite } : {}),
        ...(rating !== undefined ? { rating } : {}),
      };
      if (Object.keys(patch).length === 0) {
        return call.finish({
          error:
            "Provide at least one field to update (name, description, style, usage, tags, favorite, rating).",
        });
      }
      const updated = store.patch(assetId, patch);
      return call.finish({
        ok: true,
        asset: {
          id: updated.id,
          name: updated.name,
          kind: updated.kind,
          parentId: updated.parentId,
          spaceId: updated.spaceId,
          description: updated.description,
          style: updated.style,
          usage: updated.usage,
          tags: [...updated.tags],
          favorite: updated.favorite,
          rating: updated.rating,
        },
      });
    }

    if (action === "delete_asset") {
      const assetId = cleanOptionalString(call.args.asset_id);
      if (!assetId) return call.finish({ error: "asset_id is required for delete_asset." });
      store.read(assetId);
      const removedIds = store.remove([assetId]);
      return call.finish({
        ok: true,
        deleted: true,
        removedIds,
      });
    }

    return call.finish({ error: `Unsupported library action: ${action}` });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomLibraryToolHandlers: ToolHandlers = {
  loom_manage_library: loomManageLibrary,
};
