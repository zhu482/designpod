import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loomTools } from "../../tools/builtin-loom.tool-definition.js";
import { findBuiltinTools, partitionTools } from "../../tools/builtin-tool-bridge.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import type { ToolRequest } from "./run-tool-request.js";
import { applyLoomDestructiveApprovalHold } from "./run-tool-request.js";
import { READ_ONLY_AGENT_TOOLS } from "./run-tool-selection.js";
import { loomToolHandlers } from "./run-tools-loom.js";

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-lib-tools-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient SQLite handle locks during Windows/macOS teardown.
    }
  }
});

function fakeContext(dataDir: string): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId: "space-lib" },
    bot: { id: "bot-lib" },
    thread: { groupId: null },
  } as unknown as RunContext;
}

async function runTool(
  name: keyof typeof loomToolHandlers,
  ctx: RunContext,
  args: Record<string, unknown>,
) {
  let output: unknown;
  const call: ToolCall = {
    name,
    args,
    finish(result: unknown) {
      output = result;
      return result as never;
    },
  } as unknown as ToolCall;
  await loomToolHandlers[name]!(ctx, call);
  return output as Record<string, unknown>;
}

describe("loom_manage_library and folder placement", () => {
  it("creates folders, lists child counts, saves files into folders, moves assets safely, updates metadata, and deletes assets", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const rootFolderRes = await runTool("loom_manage_library", ctx, {
      action: "create_folder",
      name: "品牌视觉档案",
      description: "统一存放主视觉与品牌规范",
    });
    expect(rootFolderRes.ok).toBe(true);
    const rootFolder = rootFolderRes.folder as { id: string; parentId: string | null };
    expect(rootFolder.parentId).toBeNull();

    const childFolderRes = await runTool("loom_manage_library", ctx, {
      action: "create_folder",
      name: "海报参考",
      parent_id: rootFolder.id,
    });
    expect(childFolderRes.ok).toBe(true);
    const childFolder = childFolderRes.folder as { id: string; parentId: string | null };
    expect(childFolder.parentId).toBe(rootFolder.id);

    const writeRes = await runTool("loom_write_file", ctx, {
      path: "outputs/notes/brand-tone.md",
      content: "# 品牌语气规范\n\n克制、通透、留白。",
      add_to_canvas: false,
    });
    expect(writeRes.ok).toBe(true);

    const saveRes = await runTool("loom_save_library_asset", ctx, {
      path: "outputs/notes/brand-tone.md",
      name: "品牌语气卡",
      parent_id: childFolder.id,
      tags: ["品牌", "文案"],
    });
    expect(saveRes.ok).toBe(true);
    const savedAsset = saveRes.asset as {
      id: string;
      parentId: string | null;
      tags: string[];
    };
    expect(savedAsset.parentId).toBe(childFolder.id);
    expect(savedAsset.tags).toEqual(["品牌", "文案"]);

    const listedFolders = await runTool("loom_manage_library", ctx, {
      action: "list_folders",
    });
    expect(listedFolders.ok).toBe(true);
    const folders = listedFolders.folders as Array<{ id: string; childCount: number }>;
    expect(folders.find((f) => f.id === rootFolder.id)?.childCount).toBe(1);
    expect(folders.find((f) => f.id === childFolder.id)?.childCount).toBe(1);

    const cycleReject = await runTool("loom_manage_library", ctx, {
      action: "move_asset",
      asset_id: rootFolder.id,
      parent_id: childFolder.id,
    });
    expect(cycleReject.error).toContain("descendants");

    const moveToRoot = await runTool("loom_manage_library", ctx, {
      action: "move_asset",
      asset_id: savedAsset.id,
      parent_id: null,
    });
    expect(moveToRoot.ok).toBe(true);
    expect((moveToRoot.asset as { parentId: string | null }).parentId).toBeNull();

    const updatedRes = await runTool("loom_manage_library", ctx, {
      action: "update_asset",
      asset_id: savedAsset.id,
      style: "极简编辑室风格",
      usage: "所有海报与详情页主文案基调",
      favorite: true,
      rating: 5,
    });
    expect(updatedRes.ok).toBe(true);
    expect(updatedRes.asset).toMatchObject({
      id: savedAsset.id,
      style: "极简编辑室风格",
      favorite: true,
      rating: 5,
    });

    const deletedRes = await runTool("loom_manage_library", ctx, {
      action: "delete_asset",
      asset_id: savedAsset.id,
    });
    expect(deletedRes).toEqual({
      ok: true,
      deleted: true,
      removedIds: [savedAsset.id],
    });
  });

  it("keeps loom_manage_library deferred and discoverable via find_tool", () => {
    const { listed, deferred } = partitionTools(loomTools);
    expect(listed.some((tool) => tool.name === "loom_manage_library")).toBe(false);
    expect(deferred.some((tool) => tool.name === "loom_manage_library")).toBe(true);

    const hits = findBuiltinTools(deferred, { query: "library folder" });
    expect(hits.some((hit) => hit.name === "loom_manage_library")).toBe(true);
  });
});

describe("Loom tool safety classifications and destructive confirmation holds", () => {
  it("marks read-only Loom discovery tools as read-only", () => {
    expect(READ_ONLY_AGENT_TOOLS.has("loom_list_media_models")).toBe(true);
    expect(READ_ONLY_AGENT_TOOLS.has("loom_list_workflows")).toBe(true);
    expect(READ_ONLY_AGENT_TOOLS.has("loom_search_library_assets")).toBe(true);
  });

  it("holds destructive project and library deletions behind single-use confirmation cards", () => {
    const projectDeleteReq = {
      name: "loom_manage_project",
      args: { action: "delete", project_id: "proj-legacy" },
      heldForApproval: false,
      ignoresAllowRules: false,
      fleetSummary: undefined,
    } as unknown as ToolRequest;
    applyLoomDestructiveApprovalHold(projectDeleteReq);
    expect(projectDeleteReq.heldForApproval).toBe(true);
    expect(projectDeleteReq.ignoresAllowRules).toBe(true);
    expect(projectDeleteReq.fleetSummary).toMatchObject({
      title: "删除 Loom 画布项目",
      onceOnly: true,
    });

    const assetDeleteReq = {
      name: "loom_manage_library",
      args: { action: "delete_asset", asset_id: "pa_123" },
      heldForApproval: false,
      ignoresAllowRules: false,
      fleetSummary: undefined,
    } as unknown as ToolRequest;
    applyLoomDestructiveApprovalHold(assetDeleteReq);
    expect(assetDeleteReq.heldForApproval).toBe(true);
    expect(assetDeleteReq.ignoresAllowRules).toBe(true);
    expect(assetDeleteReq.fleetSummary).toMatchObject({
      title: "删除个人资料库素材",
      onceOnly: true,
    });

    const projectRenameReq = {
      name: "loom_manage_project",
      args: { action: "rename", project_id: "proj-1", title: "新名字" },
      heldForApproval: false,
      ignoresAllowRules: false,
      fleetSummary: undefined,
    } as unknown as ToolRequest;
    applyLoomDestructiveApprovalHold(projectRenameReq);
    expect(projectRenameReq.heldForApproval).toBe(false);
    expect(projectRenameReq.fleetSummary).toBeUndefined();

    const listFoldersReq = {
      name: "loom_manage_library",
      args: { action: "list_folders" },
      heldForApproval: false,
      ignoresAllowRules: false,
      fleetSummary: undefined,
    } as unknown as ToolRequest;
    applyLoomDestructiveApprovalHold(listFoldersReq);
    expect(listFoldersReq.heldForApproval).toBe(false);
    expect(listFoldersReq.fleetSummary).toBeUndefined();
  });
});
