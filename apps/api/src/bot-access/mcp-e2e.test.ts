import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import type { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import type { MountedLoomHandles } from "../loom/loom-routes.js";
import type { BotAccess } from "./bot-access.js";
import { ApiKeyRefusal } from "./bot-access.js";
import { mountMcpRoute } from "./mcp-route.js";

const ONE_PX_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const V6_SAMPLE = `---
schema: "loom.design-system/v6"
name: "Atelier Obsidian"
tone: "dark"
domain: "creative-studio"
style: "editorial-minimal"
---
# Atelier Obsidian

## 1. Visual Tokens
\`\`\`css
:root {
  --surface-base: #0E1014;
  --surface-elevated: #171A21;
  --ink-primary: #F4F5F7;
  --ink-muted: #9AA1AE;
  --accent-primary: #D9FF5B;
}
\`\`\`

## 2. Typography
- Display: Instrument Serif
- UI Sans: Inter
- Mono: JetBrains Mono
`;

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

/** Mounts a Hono app onto a real local ephemeral TCP port using Node's built-in HTTP server. */
async function startRealHttpServer(
  app: Hono,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) {
        for (const item of v) headers.append(k, item);
      } else if (v !== undefined) {
        headers.set(k, v);
      }
    }
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const url = `http://127.0.0.1:${port}${req.url ?? "/"}`;
    const body =
      chunks.length > 0 && req.method !== "GET" && req.method !== "HEAD"
        ? Buffer.concat(chunks)
        : undefined;
    const response = await app.fetch(
      new Request(url, {
        method: req.method,
        headers,
        body,
      }),
    );
    res.statusCode = response.status;
    response.headers.forEach((val, key) => {
      res.setHeader(key, val);
    });
    const out = Buffer.from(await response.arrayBuffer());
    res.end(out);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}/api/mcp`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe("Official MCP SDK Client E2E over live Streamable HTTP", () => {
  it("passes full protocol, 10 resource families, live canvas sync, security probes, and 20x concurrency", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "dp-strict-e2e-"));
    const workspacesRoot = join(dataDir, "loom-workspaces");
    const engineDataRoot = join(dataDir, "loom-engine");
    mkdirSync(workspacesRoot, { recursive: true });
    mkdirSync(engineDataRoot, { recursive: true });
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));

    let liveBroadcastCount = 0;
    const canvasStore = new LoomCanvasStore((compositeKey) => {
      const [sp, ag] = compositeKey.split("::");
      if (!sp || !ag) return null;
      const dir = join(workspacesRoot, sp, ag);
      mkdirSync(dir, { recursive: true });
      return dir;
    });
    canvasStore.onChanged(() => {
      liveBroadcastCount += 1;
    });

    await canvasStore.updateProjectMeta(
      "space-1::bot-main",
      "default",
      {
        brief: {
          goal: "Ship DesignPod MCP v2 commercial release",
          audience: "AI coding engineers using Claude Code & Cursor",
          styleNotes: "High-contrast obsidian editorial, zero rainbow gradients",
        },
        addDecision: {
          summary: "Standardize on Streamable HTTP /api/mcp with 10 resource families",
          kind: "decision",
          source: "manual",
        },
        addTodo: { text: "Run strict real-client E2E audit" },
      },
      "en",
    );

    const habitsDir = join(engineDataRoot, "bot-habits", "space-1");
    mkdirSync(habitsDir, { recursive: true });
    writeFileSync(
      join(habitsDir, "bot-main.json"),
      JSON.stringify(
        {
          version: 1,
          styleRules: [
            {
              id: "r1",
              type: "webpage",
              status: "confirmed",
              scene: "Landing Page",
              text: "Avoid generic purple-blue aurora gradients; prefer crisp neutral obsidian + lime accent.",
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
            {
              id: "r2",
              type: "image",
              status: "confirmed",
              scene: "Hero Shot",
              text: "Default 16:9 studio lighting with clean negative space.",
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
          visualBoards: [],
        },
        null,
        2,
      ),
    );

    const personalStore = new LoomPersonalAssetStore(
      join(engineDataRoot, "personal-assets", "space-1"),
    );
    const dsStore = new LoomDesignSystemStore(join(engineDataRoot, "design-systems", "space-1"));
    const wfStore = new LoomWorkflowStore(join(engineDataRoot, "workflows", "space-1"), {
      recoverOnOpen: false,
    });
    const inspService = new LoomInspirationService(engineDataRoot, {
      resourcesDir: join(process.cwd(), "resources"),
    });
    cleanups.push(() => {
      personalStore.close();
      wfStore.close();
      inspService.close();
    });

    const ds = dsStore.importMarkdown({ name: "Atelier Obsidian", markdown: V6_SAMPLE });
    await canvasStore.writeFile({
      agentId: "space-1::bot-main",
      path: "assets/brand-mark.png",
      base64: ONE_PX_PNG,
    });
    const savedImg = await personalStore.saveFromWorkspaceFile(canvasStore, {
      agentId: "space-1::bot-main",
      path: "assets/brand-mark.png",
      name: "Brand Mark PNG",
    });
    personalStore.upsertGraphLink({
      sourceAssetId: savedImg.id,
      targetAssetId: `design-system:${ds.id}`,
      kind: "canvas",
      label: "Brand palette anchor",
    });
    const wf = wfStore.create({
      name: "Brand Launch Kit",
      description: "Generate launch page + deck",
      nodes: [
        {
          id: "t1",
          kind: "trigger",
          title: "Brief",
          position: { x: 0, y: 0 },
          config: { triggerType: "manual" },
        },
      ],
      edges: [],
    });

    const fakeAccess = {
      authenticate: async (headers: Headers) => {
        if (headers.get("authorization") !== "Bearer rkz_valid_e2e_key") {
          throw new ApiKeyRefusal("UNAUTHORIZED", "Invalid API key");
        }
        return { userId: "u1", email: "zz@designpod.cc", keyId: "k-e2e" };
      },
      listSpaces: async () => [{ id: "space-1", name: "Main Studio" }],
      listBots: async () => [
        {
          id: "bot-main",
          name: "DesignPod Director",
          space: { id: "space-1", name: "Main Studio" },
        },
      ],
      assertCanFollow: () => undefined,
      createTask: async (_c: unknown, i: { bot: string; text: string }) => ({
        task: {
          id: "task-e2e-1",
          status: "completed",
          bot_id: i.bot,
          output: `Completed: ${i.text}`,
        },
      }),
      getTask: async (_c: unknown, id: string) => ({
        task: { id, status: "completed", bot_id: "bot-main", output: "Delivered on canvas" },
      }),
      sendToTask: async (_c: unknown, id: string, msg: string) => ({
        task: { id, status: "completed", bot_id: "bot-main", output: `Revised: ${msg}` },
      }),
      waitForTask: async (_c: unknown, started: { task: unknown }) => started.task,
    } as unknown as BotAccess;

    const sharedHandles = {
      close: () => undefined,
      engineDataRoot,
      canvasStore,
      handleUpgrade: () => false,
      mediaService: {
        getConfig: async () => ({ defaultImageModel: "nano-banana-2", providers: {} }),
        listTasks: async () => ({ tasks: [] }),
        generate: async () => {
          throw new Error("Offline E2E");
        },
      } as unknown as LoomMediaService,
      mediaReady: Promise.resolve(),
      inspirationService: inspService,
      getPersonalAssetStore: () => personalStore,
      getDesignSystemStore: () => dsStore,
      getWorkflowStore: () => wfStore,
      startWorkflowRun: () => ({ id: "run-e2e-1", workflowName: wf.name }),
      cancelWorkflowRun: () => ({
        id: "run-e2e-1",
        workflowId: wf.id,
        status: "cancelled" as const,
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        nodeRuns: {},
      }),
      extractDesignSystem: async () => {
        throw new Error("Offline E2E");
      },
      listScheduledWorkflows: () => [],
    } as unknown as MountedLoomHandles;

    const app = new Hono();
    mountMcpRoute(app, fakeAccess, undefined, { dataDir, loomHandles: sharedHandles });

    const httpSrv = await startRealHttpServer(app);
    cleanups.push(httpSrv.close);

    const client = new Client({ name: "strict-e2e-claude-sim", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(httpSrv.url), {
      requestInit: { headers: { Authorization: "Bearer rkz_valid_e2e_key" } },
    });
    await client.connect(transport);
    cleanups.push(async () => {
      try {
        await client.close();
      } catch {
        // Ignore close errors.
      }
    });

    const roClient = new Client({ name: "strict-e2e-readonly", version: "1.0.0" });
    const roTransport = new StreamableHTTPClientTransport(new URL(`${httpSrv.url}?mode=readonly`), {
      requestInit: { headers: { Authorization: "Bearer rkz_valid_e2e_key" } },
    });
    await roClient.connect(roTransport);
    cleanups.push(async () => {
      try {
        await roClient.close();
      } catch {
        // Ignore close errors.
      }
    });

    // 1. Protocol handshake & discovery
    expect(client.getServerVersion()).toMatchObject({ name: "designpod", version: "2.0.0" });
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(12);
    expect(tools.every((t) => Boolean(t.annotations))).toBe(true);

    const { resources } = await client.listResources();
    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resources.length).toBeGreaterThanOrEqual(14);
    expect(resourceTemplates.length).toBeGreaterThanOrEqual(11);

    const { prompts } = await client.listPrompts();
    expect(prompts).toHaveLength(5);

    // 2. All 10 Resource Families over real HTTP MCP Client
    const readText = async (uri: string) => {
      const res = await client.readResource({ uri });
      const first = res.contents[0];
      expect(first).toBeDefined();
      return {
        mimeType: first?.mimeType ?? "",
        text: first && "text" in first ? first.text : "",
      };
    };

    const dsMd = await readText(`designpod://design-systems/${ds.id}`);
    const dsCss = await readText(`designpod://design-systems/${ds.id}/tokens.css`);
    const dsJson = await readText(`designpod://design-systems/${ds.id}/tokens.json`);
    expect(dsMd.text).toContain("loom.design-system/v6");
    expect(dsCss.mimeType).toBe("text/css");
    expect(dsCss.text).toContain(":root");
    expect(() => JSON.parse(dsJson.text)).not.toThrow();

    const craftIndex = JSON.parse((await readText("designpod://craft/index")).text) as {
      totalSkills: number;
      totalReferences: number;
    };
    expect(craftIndex.totalSkills).toBeGreaterThanOrEqual(8);
    expect(craftIndex.totalReferences).toBeGreaterThanOrEqual(15);
    const floorMd = await readText("designpod://craft/dp-web-design/web-engineering-floor.md");
    expect(floorMd.text.length).toBeGreaterThan(1000);

    const primitives = await readText("designpod://ui-kit/primitives");
    expect(primitives.mimeType).toBe("text/css");
    expect(primitives.text.length).toBeGreaterThan(5000);

    const habits = await readText("designpod://habits");
    expect(habits.text).toContain("purple-blue aurora");
    expect(habits.text).toContain("16:9");

    const projectMeta = await readText("designpod://project/meta");
    expect(projectMeta.text).toContain("Ship DesignPod MCP v2");
    expect(projectMeta.text).toContain("10 resource families");

    const lineage = JSON.parse((await readText("designpod://library/lineage")).text) as {
      totalAssets: number;
      totalGraphLinks: number;
    };
    expect(lineage.totalAssets).toBeGreaterThanOrEqual(1);
    expect(lineage.totalGraphLinks).toBeGreaterThanOrEqual(1);

    const motionFacets = await readText("designpod://motion/facets");
    expect(motionFacets.text.length).toBeGreaterThan(20);
    const motionSearch = await client.callTool({
      name: "designpod_inspiration",
      arguments: { action: "search_motion", medium: "web", limit: 3 },
    });
    const motionSearchContent = Array.isArray(motionSearch.content)
      ? (motionSearch.content as Array<{ type: string; text?: string }>)
      : [];
    const motionSearchData = JSON.parse(
      motionSearchContent[0]?.type === "text" ? (motionSearchContent[0].text ?? "{}") : "{}",
    ) as { items?: Array<{ id: string }>; total?: number };
    if (motionSearchData.items?.[0]?.id) {
      const motionDetail = await readText(`designpod://motion/${motionSearchData.items[0].id}`);
      expect(motionDetail.text).toContain("templateHtml");
    }

    const daily = JSON.parse((await readText("designpod://daily-reports/latest")).text) as {
      design: { availableDates: string[] };
      ai: { availableDates: string[] };
    };
    expect(Array.isArray(daily.design.availableDates)).toBe(true);
    expect(Array.isArray(daily.ai.availableDates)).toBe(true);

    const blueprints = JSON.parse((await readText("designpod://workflows/blueprints")).text) as {
      patterns: unknown[];
      blueprints: Array<{ id: string }>;
    };
    expect(blueprints.patterns.length).toBeGreaterThanOrEqual(5);
    expect(blueprints.blueprints.length).toBeGreaterThanOrEqual(7);
    const bpDetail = await readText(
      `designpod://workflows/blueprints/${blueprints.blueprints[0]!.id}`,
    );
    expect(bpDetail.text).toContain("nodes");

    const guide = await readText("designpod://guide/coding-agent");
    expect(guide.text).toContain("DESIGN.md V6");

    // 3. Real coding-agent canvas write -> live broadcast -> read back -> visual ImageContent
    const beforeBroadcasts = liveBroadcastCount;
    const writeFileRes = await client.callTool({
      name: "designpod_canvas_write",
      arguments: {
        action: "write_file",
        path: "pages/e2e-demo.html",
        text: "<!doctype html><h1>Hello MCP v2</h1>",
      },
    });
    expect(writeFileRes.isError).toBeFalsy();
    const cardRes = await client.callTool({
      name: "designpod_canvas_write",
      arguments: {
        action: "upsert_card",
        title: "E2E Landing Page",
        kind: "webpage",
        file_path: "pages/e2e-demo.html",
      },
    });
    expect(cardRes.isError).toBeFalsy();
    expect(liveBroadcastCount).toBeGreaterThan(beforeBroadcasts);

    const libGet = await client.callTool({
      name: "designpod_library",
      arguments: { action: "get", asset_id: savedImg.id, include_preview_image: true },
    });
    const libGetContent = Array.isArray(libGet.content)
      ? (libGet.content as Array<{ type: string; mimeType?: string; data?: string }>)
      : [];
    expect(libGetContent.find((b) => b.type === "image")).toEqual({
      type: "image",
      mimeType: "image/png",
      data: ONE_PX_PNG,
    });

    // 4. Security & Readonly Enforcement
    const unauth = await fetch(httpSrv.url, { method: "POST", body: "{}" });
    const badKey = await fetch(httpSrv.url, {
      method: "POST",
      headers: { Authorization: "Bearer rkz_wrong" },
      body: "{}",
    });
    const getMethod = await fetch(httpSrv.url, {
      method: "GET",
      headers: { Authorization: "Bearer rkz_valid_e2e_key" },
    });
    expect([unauth.status, badKey.status, getMethod.status]).toEqual([401, 401, 405]);

    const { tools: roTools } = await roClient.listTools();
    expect(roTools).toHaveLength(5);
    const roWrite = await roClient.callTool({
      name: "designpod_canvas_write",
      arguments: { action: "write_file", path: "blocked.txt", text: "nope" },
    });
    expect(roWrite.isError).toBe(true);
    expect(JSON.stringify(roWrite.content)).toContain("not found");

    const badSpaceCall = await client.callTool({
      name: "designpod_workspace",
      arguments: { action: "list_projects", space_id: "space-victim-999" },
    });
    expect(badSpaceCall.isError).toBe(true);

    await expect(
      client.readResource({ uri: "designpod://craft/dp-web-design/..%2F..%2Fpackage.json" }),
    ).rejects.toThrow();
    await expect(
      client.readResource({ uri: "designpod://spaces/space-victim-999/habits" }),
    ).rejects.toThrow();
    const badCanvasPath = await client.callTool({
      name: "designpod_canvas_read",
      arguments: { action: "read_file", path: "../../../etc/passwd" },
    });
    expect(badCanvasPath.isError).toBe(true);

    // 5. 20x Concurrency Stress Test over live TCP HTTP
    const t0 = performance.now();
    const concurrentResults = await Promise.all(
      Array.from({ length: 20 }, (_, i) => {
        if (i % 4 === 0) return client.readResource({ uri: "designpod://craft/index" });
        if (i % 4 === 1) {
          return client.readResource({ uri: `designpod://design-systems/${ds.id}/tokens.css` });
        }
        if (i % 4 === 2) {
          return client.callTool({
            name: "designpod_canvas_read",
            arguments: { action: "overview" },
          });
        }
        return client.readResource({ uri: "designpod://workflows/blueprints" });
      }),
    );
    const elapsedMs = performance.now() - t0;
    expect(concurrentResults).toHaveLength(20);
    expect(elapsedMs).toBeLessThan(10_000);
  });
});
