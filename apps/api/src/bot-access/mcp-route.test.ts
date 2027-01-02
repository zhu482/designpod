import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoomMediaTaskRecord } from "@designpod/canvas-contracts/ipc";
import { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import type { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MountedLoomHandles } from "../loom/loom-routes.js";
import type { BotAccess } from "./bot-access.js";
import { stageMcpReferenceImageUrl } from "./mcp/mcp-studio-handlers.js";
import { mountMcpRoute } from "./mcp-route.js";

const tempDirs: string[] = [];
const disposers: Array<() => void> = [];

/** Valid 1x1 transparent PNG bytes for ImageContent preview assertions. */
const ONE_PIXEL_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

afterEach(() => {
  for (const dispose of disposers.splice(0)) {
    dispose();
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createFakeAccess(): BotAccess {
  return {
    authenticate: async () => ({ userId: "u1", email: "u1@test.local", keyId: "k1" }),
    listSpaces: async () => [
      { id: "space-1", name: "Primary Space" },
      { id: "space-2", name: "Brand Space" },
    ],
    listBots: async () => [
      { id: "bot-main", name: "DesignPod", space: { id: "space-1", name: "Primary Space" } },
      { id: "bot-brand", name: "Brand Studio", space: { id: "space-2", name: "Brand Space" } },
    ],
    assertCanFollow: () => undefined,
    createTask: async (_c: unknown, input: { bot: string; text: string }) => ({
      task: {
        id: "t-delegated",
        status: "completed",
        bot_id: input.bot,
        output: `done:${input.text}`,
      },
    }),
    getTask: async (_c: unknown, id: string) => ({
      task: { id, status: "completed", bot_id: "bot-main", output: "checked" },
    }),
    sendToTask: async (_c: unknown, id: string, text: string) => ({
      task: { id, status: "completed", bot_id: "bot-main", output: `replied:${text}` },
    }),
    waitForTask: async (_c: unknown, started: { task: unknown }) => started.task,
  } as unknown as BotAccess;
}

describe("HTTP /api/mcp DesignPod v2 Server", () => {
  it("exposes 12 curated designpod_* tools with annotations, enforces readonly mode, and serves resources + prompts", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "dp-http-mcp-"));
    tempDirs.push(dataDir);

    const dsStore = new LoomDesignSystemStore(
      join(dataDir, "loom-engine", "design-systems", "space-1"),
    );
    const ds = dsStore.importMarkdown({
      name: "Obsidian Mist",
      markdown: "# Obsidian Mist\n\n- Ground: `#F5F6F8`",
    });

    const app = new Hono();
    const mounted = mountMcpRoute(app, createFakeAccess(), undefined, { dataDir });
    disposers.push(mounted.dispose);

    const rpc = async (
      id: number,
      method: string,
      params: Record<string, unknown> = {},
      query = "",
    ) => {
      const res = await app.request(`http://localhost/api/mcp${query}`, {
        method: "POST",
        headers: {
          authorization: "Bearer rkz_test_key",
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as { result: Record<string, unknown> };
    };

    // 1. Full mode exposes exactly 12 tools with explicit MCP annotations
    const toolsRes = await rpc(1, "tools/list");
    const tools = toolsRes.result.tools as Array<{
      name: string;
      annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
    }>;
    const toolNames = tools.map((t) => t.name);
    expect(toolNames).toHaveLength(12);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        "designpod_workspace",
        "designpod_canvas_read",
        "designpod_canvas_write",
        "designpod_inspiration",
        "designpod_design_system",
        "designpod_library",
        "designpod_media",
        "designpod_workflow_read",
        "designpod_workflow_run",
        "designpod_delegate_task",
        "designpod_get_task",
        "designpod_reply_task",
      ]),
    );
    const inspTool = tools.find((t) => t.name === "designpod_inspiration");
    expect(inspTool?.annotations?.readOnlyHint).toBe(true);
    const libTool = tools.find((t) => t.name === "designpod_library");
    expect(libTool?.annotations?.destructiveHint).toBe(true);

    // 2. Readonly mode exposes only the 5 read-only tools
    const roToolsRes = await rpc(2, "tools/list", {}, "?mode=readonly");
    const roNames = (roToolsRes.result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(roNames).toEqual([
      "designpod_workspace",
      "designpod_canvas_read",
      "designpod_inspiration",
      "designpod_workflow_read",
      "designpod_get_task",
    ]);

    // 3. Space authorization refuses inaccessible spaces with an actionable hint
    const denied = await rpc(3, "tools/call", {
      name: "designpod_workspace",
      arguments: { action: "list_projects", space_id: "space-unauthorized" },
    });
    expect(denied.result.isError).toBe(true);
    expect(JSON.stringify(denied.result)).toContain("designpod_workspace");

    // 4. Design system list + get + save
    const dsList = await rpc(4, "tools/call", {
      name: "designpod_design_system",
      arguments: { action: "list", scope: "personal", query: "Obsidian" },
    });
    expect((dsList.result.content as Array<{ text: string }>)[0]?.text).toContain("Obsidian Mist");

    // 5. Motion library search & facets
    const motionFacets = await rpc(5, "tools/call", {
      name: "designpod_inspiration",
      arguments: { action: "get_motion_facets" },
    });
    expect((motionFacets.result.structuredContent as { ok?: boolean }).ok).toBe(true);

    // 6. Personal library supports parent_id: null (move back to root) and ImageContent previews
    const folder = await rpc(6, "tools/call", {
      name: "designpod_library",
      arguments: { action: "create_folder", name: "Logos" },
    });
    const folderId = (folder.result.structuredContent as { folder: { id: string } }).folder.id;
    const subFolder = await rpc(7, "tools/call", {
      name: "designpod_library",
      arguments: { action: "create_folder", name: "Icons", parent_id: folderId },
    });
    const subFolderId = (subFolder.result.structuredContent as { folder: { id: string } }).folder
      .id;
    const movedToRoot = await rpc(8, "tools/call", {
      name: "designpod_library",
      arguments: { action: "move_asset", asset_id: subFolderId, parent_id: null },
    });
    expect(movedToRoot.result.isError).toBeFalsy();
    expect(
      (movedToRoot.result.structuredContent as { asset: { parentId: string | null } }).asset
        .parentId,
    ).toBeNull();

    // 7. Resources & Prompts (all 10 resource families + V6 tokens + craft handbooks + primitives)
    const resourcesRes = await rpc(9, "resources/list");
    const resUris = (resourcesRes.result.resources as Array<{ uri: string }>).map((r) => r.uri);
    expect(resUris).toEqual(
      expect.arrayContaining([
        "designpod://guide/coding-agent",
        "designpod://spaces",
        "designpod://canvas/active",
        "designpod://design-systems/index",
        "designpod://craft/index",
        "designpod://ui-kit/primitives",
        "designpod://habits",
        "designpod://project/meta",
        "designpod://library/lineage",
        "designpod://motion/facets",
        "designpod://daily-reports/latest",
        "designpod://workflows/blueprints",
        "designpod://workflows/index",
        "designpod://diagnostics",
      ]),
    );

    const templatesRes = await rpc(91, "resources/templates/list");
    const templateUris = (
      templatesRes.result.resourceTemplates as Array<{ uriTemplate: string }>
    ).map((t) => t.uriTemplate);
    expect(templateUris).toEqual(
      expect.arrayContaining([
        "designpod://design-systems/{id}",
        "designpod://design-systems/{id}/tokens.css",
        "designpod://design-systems/{id}/tokens.json",
        "designpod://craft/{skill}",
        "designpod://craft/{skill}/{ref}",
        "designpod://spaces/{spaceId}/habits",
        "designpod://spaces/{spaceId}/projects/{projectId}/meta",
        "designpod://spaces/{spaceId}/library/lineage",
        "designpod://motion/{id}",
        "designpod://daily-reports/{kind}/{date}",
        "designpod://workflows/blueprints/{id}",
      ]),
    );

    const dsRead = await rpc(10, "resources/read", {
      uri: `designpod://design-systems/${ds.id}`,
    });
    expect((dsRead.result.contents as Array<{ text: string }>)[0]?.text).toContain("#F5F6F8");

    const tokensCss = await rpc(92, "resources/read", {
      uri: `designpod://design-systems/${ds.id}/tokens.css`,
    });
    expect(
      (tokensCss.result.contents as Array<{ mimeType: string; text: string }>)[0],
    ).toMatchObject({
      mimeType: "text/css",
    });
    expect((tokensCss.result.contents as Array<{ text: string }>)[0]?.text).toContain(":root");

    const tokensJson = await rpc(93, "resources/read", {
      uri: `designpod://design-systems/${ds.id}/tokens.json`,
    });
    expect(() =>
      JSON.parse((tokensJson.result.contents as Array<{ text: string }>)[0]?.text ?? ""),
    ).not.toThrow();

    const craftIdx = await rpc(94, "resources/read", { uri: "designpod://craft/index" });
    const craftData = JSON.parse(
      (craftIdx.result.contents as Array<{ text: string }>)[0]?.text ?? "{}",
    ) as { totalSkills: number; totalReferences: number };
    expect(craftData.totalSkills).toBeGreaterThanOrEqual(8);
    expect(craftData.totalReferences).toBeGreaterThanOrEqual(15);

    const craftRef = await rpc(95, "resources/read", {
      uri: "designpod://craft/dp-web-design/web-engineering-floor.md",
    });
    expect((craftRef.result.contents as Array<{ text: string }>)[0]?.text.length).toBeGreaterThan(
      500,
    );

    const primitivesRes = await rpc(96, "resources/read", {
      uri: "designpod://ui-kit/primitives",
    });
    expect(
      (primitivesRes.result.contents as Array<{ mimeType: string; text: string }>)[0],
    ).toMatchObject({ mimeType: "text/css" });
    expect(
      (primitivesRes.result.contents as Array<{ text: string }>)[0]?.text.length,
    ).toBeGreaterThan(1000);

    const blueprintsRes = await rpc(97, "resources/read", {
      uri: "designpod://workflows/blueprints",
    });
    const bpData = JSON.parse(
      (blueprintsRes.result.contents as Array<{ text: string }>)[0]?.text ?? "{}",
    ) as { patterns: unknown[]; blueprints: Array<{ id: string }> };
    expect(bpData.patterns.length).toBeGreaterThanOrEqual(5);
    expect(bpData.blueprints.length).toBeGreaterThanOrEqual(7);

    const bpDetail = await rpc(98, "resources/read", {
      uri: `designpod://workflows/blueprints/${bpData.blueprints[0]!.id}`,
    });
    expect((bpDetail.result.contents as Array<{ text: string }>)[0]?.text).toContain("nodes");

    // Path traversal & unauthorized Space resource probes MUST fail cleanly
    const traversalRes = await app.request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        authorization: "Bearer rkz_test_key",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 99,
        method: "resources/read",
        params: { uri: "designpod://craft/dp-web-design/..%2F..%2Fpackage.json" },
      }),
    });
    const traversalJson = (await traversalRes.json()) as { error?: { message: string } };
    expect(traversalJson.error?.message).toContain("Craft reference not found");

    const unauthSpaceResource = await app.request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        authorization: "Bearer rkz_test_key",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 100,
        method: "resources/read",
        params: { uri: "designpod://spaces/space-other-tenant/habits" },
      }),
    });
    const unauthJson = (await unauthSpaceResource.json()) as { error?: { message: string } };
    expect(unauthJson.error?.message).toContain("not accessible");

    const guideRead = await rpc(11, "resources/read", {
      uri: "designpod://guide/coding-agent",
    });
    expect((guideRead.result.contents as Array<{ text: string }>)[0]?.text).toContain(
      "designpod://craft/index",
    );

    const promptsRes = await rpc(12, "prompts/list");
    const promptNames = (promptsRes.result.prompts as Array<{ name: string }>).map((p) => p.name);
    expect(promptNames).toEqual(
      expect.arrayContaining([
        "designpod-build-with-spec",
        "designpod-extract-brand-spec",
        "designpod-generate-visuals",
        "designpod-delegate-deliverable",
        "designpod-workspace-brief",
      ]),
    );

    // 8. Bot delegation tools work end-to-end
    const delegated = await rpc(13, "tools/call", {
      name: "designpod_delegate_task",
      arguments: { bot: "bot-main", message: "Design a hero banner" },
    });
    expect((delegated.result.structuredContent as { output?: string }).output).toBe(
      "done:Design a hero banner",
    );
  });

  it("reuses shared MountedLoomHandles for live canvas events, image generation previews, and workflow runs", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "dp-http-mcp-shared-"));
    tempDirs.push(dataDir);
    const workspacesRoot = join(dataDir, "loom-workspaces");
    const engineDataRoot = join(dataDir, "loom-engine");
    mkdirSync(workspacesRoot, { recursive: true });
    mkdirSync(engineDataRoot, { recursive: true });

    const canvasStore = new LoomCanvasStore((compositeKey: string) => {
      const [sp, ag] = compositeKey.split("::");
      if (!sp || !ag) return null;
      const dir = join(workspacesRoot, sp, ag);
      mkdirSync(dir, { recursive: true });
      return dir;
    });
    const canvasChangeSpy = vi.fn();
    canvasStore.onChanged(canvasChangeSpy);

    const personalStore = new LoomPersonalAssetStore(
      join(engineDataRoot, "personal-assets", "space-1"),
    );
    const dsStore = new LoomDesignSystemStore(join(engineDataRoot, "design-systems", "space-1"));
    const wfStore = new LoomWorkflowStore(join(engineDataRoot, "workflows", "space-1"), {
      recoverOnOpen: false,
    });
    const inspService = new LoomInspirationService(engineDataRoot);
    disposers.push(() => {
      personalStore.close();
      wfStore.close();
      inspService.close();
    });

    const wf = wfStore.create({
      name: "Landing Page Pipeline",
      description: "Build landing page assets",
      nodes: [
        {
          id: "t1",
          kind: "trigger",
          title: "Trigger",
          position: { x: 0, y: 0 },
          config: { triggerType: "manual" },
        },
      ],
      edges: [],
    });

    const generatedTasks: LoomMediaTaskRecord[] = [];
    const fakeMediaService = {
      getConfig: async () => ({
        defaultImageModel: "mock-image",
        providers: {},
      }),
      listTasks: async () => ({ tasks: generatedTasks }),
      generate: vi.fn(async (input: { agentId: string; prompt?: string }) => {
        await canvasStore.writeFile({
          agentId: input.agentId,
          path: "generated/hero.png",
          base64: ONE_PIXEL_PNG_BASE64,
        });
        const record: LoomMediaTaskRecord = {
          taskId: "media-task-1",
          agentId: input.agentId,
          surface: "image",
          status: "done",
          model: "mock-image",
          provider: "mock",
          prompt: input.prompt,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          file: {
            name: "hero.png",
            path: "generated/hero.png",
            mime: "image/png",
            bytes: Buffer.from(ONE_PIXEL_PNG_BASE64, "base64").byteLength,
          },
        };
        generatedTasks.push(record);
        return record;
      }),
    } as unknown as LoomMediaService;

    const startWorkflowRunSpy = vi.fn(() => ({ id: "wf-run-99", workflowName: wf.name }));
    const cancelWorkflowRunSpy = vi.fn(() => ({
      id: "wf-run-99",
      workflowId: wf.id,
      status: "cancelled" as const,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      nodeRuns: {},
    }));

    const sharedHandles = {
      close: () => undefined,
      engineDataRoot,
      canvasStore,
      handleUpgrade: () => false,
      mediaService: fakeMediaService,
      mediaReady: Promise.resolve(),
      inspirationService: inspService,
      getPersonalAssetStore: () => personalStore,
      getDesignSystemStore: () => dsStore,
      getWorkflowStore: () => wfStore,
      startWorkflowRun: startWorkflowRunSpy,
      cancelWorkflowRun: cancelWorkflowRunSpy,
      extractDesignSystem: vi.fn(),
      listScheduledWorkflows: () => [],
    } as unknown as MountedLoomHandles;

    const app = new Hono();
    mountMcpRoute(app, createFakeAccess(), undefined, { dataDir, loomHandles: sharedHandles });

    const call = async (id: number, name: string, args: Record<string, unknown>) => {
      const res = await app.request("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          authorization: "Bearer rkz_test_key",
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as {
        result: {
          content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
          structuredContent?: Record<string, unknown>;
          isError?: boolean;
        };
      };
    };

    // 1. Canvas write fires live onChanged broadcast on the shared CanvasStore
    const cardRes = await call(1, "designpod_canvas_write", {
      action: "upsert_card",
      title: "Live MCP Card",
      kind: "note",
      content: "Real-time sync check",
    });
    expect(cardRes.result.isError).toBeFalsy();
    expect(canvasChangeSpy).toHaveBeenCalled();

    // 2. Image generation returns both structured task metadata AND an inline ImageContent preview
    const mediaRes = await call(2, "designpod_media", {
      action: "generate_image",
      prompt: "Minimalist studio hero shot",
      aspect: "16:9",
      wait_seconds: 5,
      include_preview_image: true,
    });
    expect(mediaRes.result.isError).toBeFalsy();
    const imgBlock = mediaRes.result.content.find((b) => b.type === "image");
    expect(imgBlock).toEqual({
      type: "image",
      mimeType: "image/png",
      data: ONE_PIXEL_PNG_BASE64,
    });

    // 3. Workflow run and cancel delegate directly to shared MountedLoomHandles
    const runRes = await call(3, "designpod_workflow_run", {
      action: "run",
      workflow_id: wf.id,
      trigger_input: "Launch v2",
    });
    expect(runRes.result.isError).toBeFalsy();
    expect(startWorkflowRunSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceId: "space-1",
        workflowId: wf.id,
        triggerInput: "Launch v2",
      }),
    );

    const cancelRes = await call(4, "designpod_workflow_run", {
      action: "cancel",
      run_id: "wf-run-99",
    });
    expect(cancelRes.result.isError).toBeFalsy();
    expect(cancelWorkflowRunSpy).toHaveBeenCalledWith("space-1", "wf-run-99");

    // 4. URL references in edit_image are SSRF-guarded and staged into workspace files instead of imageUrl
    const ssrfRes = await call(5, "designpod_media", {
      action: "edit_image",
      prompt: "Change background",
      reference_image: "http://127.0.0.1/private.png",
    });
    expect(ssrfRes.result.isError).toBe(true);
    expect(JSON.stringify(ssrfRes.result)).toMatch(/non-public host/i);

    const pngBytes = Buffer.from(ONE_PIXEL_PNG_BASE64, "base64");
    const stagedRel = await stageMcpReferenceImageUrl(
      {
        runtime: { canvasStore } as never,
        signal: new AbortController().signal,
      },
      "space-1::bot-main",
      "https://cdn.example/reference.png",
      vi.fn(async () => new Response(pngBytes, { status: 200 })) as unknown as typeof fetch,
    );
    expect(stagedRel).toMatch(/^inputs\/references\/mcp-[a-f0-9]{16}\.png$/);
    const stat = await canvasStore.statFile("space-1::bot-main", stagedRel);
    expect(stat.exists).toBe(true);

    // Non-image content returned from a URL is rejected instead of saved as a broken PNG.
    await expect(
      stageMcpReferenceImageUrl(
        {
          runtime: { canvasStore } as never,
          signal: new AbortController().signal,
        },
        "space-1::bot-main",
        "https://cdn.example/not-an-image.html",
        vi.fn(
          async () => new Response("<html>forbidden</html>", { status: 200 }),
        ) as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/supported PNG, JPEG, WEBP, or GIF/i);
  });
});
