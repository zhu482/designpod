import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RealtimeFanout } from "@designpod/adapter-kit";
import { LOOM_CANVAS_REVISION_TOPIC, WebSocket } from "@designpod/adapters";
import type { Actor } from "@designpod/contracts";
import type { ThreadEvents } from "@designpod/db";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountLoomCanvasArtifactJobRoutes } from "./loom-canvas-artifact-jobs.js";
import { mountLoomRoutes } from "./loom-routes.js";

describe("Loom HTTP routes (/api/loom/*)", () => {
  let tmpDir: string;
  let app: Hono;
  let closeLoom: () => void;
  let mediaService: ReturnType<typeof mountLoomRoutes>["mediaService"];
  let currentActor: Actor | null;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "odb-loom-test-"));
    currentActor = {
      userId: "user-1",
      spaceId: "space-a",
      email: "user1@example.com",
      isDeploymentOwner: true,
    };
    app = new Hono();
    const mounted = mountLoomRoutes(app, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async (_, spaceId) => {
        if (!currentActor) return null;
        if (spaceId && spaceId !== currentActor.spaceId) return null;
        return currentActor;
      },
    });
    closeLoom = mounted.close;
    mediaService = mounted.mediaService;
  });

  afterEach(() => {
    closeLoom();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("rejects unauthenticated requests with 401", async () => {
    currentActor = null;
    const res = await app.request("/api/loom/agents/bot-1/projects");
    expect(res.status).toBe(401);
  });

  it("scopes space-prefixed files, rewrites embedded HTML asset refs, and rejects foreign spaces", async () => {
    currentActor = {
      userId: "user-1",
      spaceId: "space-b",
      email: "user1@example.com",
      isDeploymentOwner: true,
    };
    const write = await app.request("/api/loom/agents/bot-1/files", {
      method: "POST",
      headers: { "content-type": "application/json", "x-odb-space-id": "space-b" },
      body: JSON.stringify({
        path: "outputs/pages/demo.html",
        text: '<img src="/api/loom/files/agent/bot-1/outputs/images/hero.png" />',
      }),
    });
    expect(write.status).toBe(200);

    expect(
      (await app.request("/api/loom/spaces/space-other/files/agent/bot-1/outputs/pages/demo.html"))
        .status,
    ).toBe(401);
    expect(
      (
        await app.request(
          "/api/loom/spaces/space-other/agents/bot-1/thumbnails/render?path=outputs/pages/demo.html",
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await app.request(
          "/api/loom/files/agent/bot-1/outputs/pages/demo.html?spaceId=space-other",
          {
            headers: { "x-odb-space-id": "space-b" },
          },
        )
      ).status,
    ).toBe(200);

    const head = await app.request(
      "/api/loom/spaces/space-b/files/agent/bot-1/outputs/pages/demo.html",
      { method: "HEAD" },
    );
    expect(head.status).toBe(200);

    const htmlRes = await app.request(
      "/api/loom/spaces/space-b/files/agent/bot-1/outputs/pages/demo.html",
    );
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain(
      'src="/api/loom/spaces/space-b/files/agent/bot-1/outputs/images/hero.png"',
    );
  });

  it("resolves mirrored gallery images through /api/loom/inspiration/image-data as well", async () => {
    const filename = "a1b2c3d4e5f60718293a.png";
    const image = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2MsAAAAASUVORK5CYII=",
      "base64",
    );
    const cache = join(tmpDir, "loom-engine", "loom-inspiration", "web-inspiration", "thumbs");
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, filename), image);

    const okRes = await app.request("/api/loom/inspiration/image-data", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: `/api/loom/inspiration/web/image/${filename}` }),
    });
    expect(okRes.status).toBe(200);
    const payload = (await okRes.json()) as { base64: string; contentType: string };
    expect(Buffer.from(payload.base64, "base64")).toEqual(image);

    const missingRes = await app.request("/api/loom/inspiration/image-data", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "/api/loom/inspiration/web/image/missing-file" }),
    });
    expect(missingRes.status).toBe(404);
  });

  it("imports a mirrored gallery image into the selected canvas and serves the saved file", async () => {
    const filename = "b3ef342f20f8d38e891c.png";
    const image = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2MsAAAAASUVORK5CYII=",
      "base64",
    );
    const cache = join(tmpDir, "loom-engine", "loom-inspiration", "web-inspiration", "thumbs");
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, filename), image);

    const projects = "/api/loom/agents/bot-1/projects";
    const created = await app.request(projects, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Gallery import" }),
    });
    const { id: projectId } = await created.json();
    const add = (file: string) =>
      app.request("/api/loom/inspiration/add-to-canvas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agentId: "bot-1",
          projectId,
          url: `/api/loom/inspiration/web/image/${file}`,
        }),
      });
    expect((await add("invalid-filename")).status).toBe(404);
    const imported = await add(filename);
    expect(imported.status).toBe(200);
    const { cardId, src } = await imported.json();
    const saved = await app.request(`/api/loom/agents/bot-1/canvas/state?projectId=${projectId}`);
    expect((await saved.json()).state.workbenchImages).toMatchObject([{ id: cardId, src }]);
    const file = await app.request(src);
    expect(file.status).toBe(200);
    expect(Buffer.from(await file.arrayBuffer())).toEqual(image);
  });

  it("supports project CRUD, canvas state merge, project meta, and GET/HEAD raw file serving", async () => {
    // 1. Default project exists on first list
    const list1 = await app.request("/api/loom/agents/bot-1/projects");
    expect(list1.status).toBe(200);
    const list1Body = (await list1.json()) as {
      activeProjectId: string;
      projects: Array<{ id: string; title: string }>;
    };
    expect(list1Body.activeProjectId).toBe("default");
    expect(list1Body.projects).toHaveLength(1);

    // 2. Create and rename a project
    const created = await app.request("/api/loom/agents/bot-1/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Q3 视觉方案" }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { id: string; title: string };
    expect(createdBody.title).toBe("Q3 视觉方案");

    const renamed = await app.request(`/api/loom/agents/bot-1/projects/${createdBody.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Q3 品牌升级" }),
    });
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as { title: string }).title).toBe("Q3 品牌升级");

    // 3. Patch canvas state and verify revision bump
    const patchRes = await app.request("/api/loom/agents/bot-1/canvas/state", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: createdBody.id,
        expectedRevision: 0,
        base: { workbenchBasicNodes: [] },
        changes: {
          workbenchBasicNodes: [
            {
              id: "node-1",
              kind: "text",
              title: "需求简报",
              text: "Hello DesignPod Loom",
              x: 100,
              y: 100,
            },
          ],
        },
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      revision: number;
      state: Record<string, unknown>;
    };
    expect(patchBody.revision).toBe(1);

    const revRes = await app.request(
      `/api/loom/agents/bot-1/canvas/revision?projectId=${encodeURIComponent(createdBody.id)}`,
    );
    expect(((await revRes.json()) as { revision: number }).revision).toBe(1);

    // 3b. Project list exposes latest output preview (doc first, then image when present)
    const listWithDoc = await app.request("/api/loom/agents/bot-1/projects");
    expect(listWithDoc.status).toBe(200);
    const listWithDocBody = (await listWithDoc.json()) as {
      projects: Array<{ id: string; coverPreview?: unknown }>;
    };
    expect(listWithDocBody.projects.find((p) => p.id === createdBody.id)?.coverPreview).toEqual({
      kind: "doc",
      title: "需求简报",
      excerpt: "Hello DesignPod Loom",
    });
    expect(listWithDocBody.projects.find((p) => p.id === "default")?.coverPreview).toBeUndefined();

    const patchImageRes = await app.request("/api/loom/agents/bot-1/canvas/state", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: createdBody.id,
        expectedRevision: 1,
        base: { workbenchImages: [] },
        changes: {
          workbenchImages: [
            { id: "img-1", path: "media/cover.png", name: "首图", status: "ready" },
          ],
        },
      }),
    });
    expect(patchImageRes.status).toBe(200);

    const listWithImg = await app.request("/api/loom/agents/bot-1/projects");
    expect(listWithImg.status).toBe(200);
    const listWithImgBody = (await listWithImg.json()) as {
      projects: Array<{ id: string; coverPreview?: unknown }>;
    };
    expect(listWithImgBody.projects.find((p) => p.id === createdBody.id)?.coverPreview).toEqual({
      kind: "image",
      imagePath: "media/cover.png",
      title: "首图",
    });

    // 4. Write workspace file and read back via text API + raw GET/HEAD file URL
    const writeRes = await app.request("/api/loom/agents/bot-1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "pages/demo.html",
        text: "<!doctype html><html><body><h1>Loom on DesignPod</h1></body></html>",
      }),
    });
    expect(writeRes.status).toBe(200);

    const headRes = await app.request("/api/loom/files/agent/bot-1/pages/demo.html", {
      method: "HEAD",
    });
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("content-type")).toContain("text/html");
    expect(headRes.headers.get("etag")).toBeTruthy();

    const getRes = await app.request("/api/loom/files/agent/bot-1/pages/demo.html");
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("content-security-policy")).toContain("allow-same-origin");
    expect(getRes.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    expect(await getRes.text()).toContain("Loom on DesignPod");

    // 5. Path traversal is blocked with 403
    const traversal = await app.request("/api/loom/agents/bot-1/files/text?path=../../etc/passwd");
    expect(traversal.status).toBe(403);

    // 6. Tenant isolation across Spaces
    currentActor = {
      userId: "user-2",
      spaceId: "space-b",
      email: "user2@example.com",
      isDeploymentOwner: false,
    };
    const otherSpaceFile = await app.request("/api/loom/files/agent/bot-1/pages/demo.html");
    expect(otherSpaceFile.status).toBe(404);
  });

  it("supports personal assets creation, listing, file serving, and workspace materialization", async () => {
    const createRes = await app.request("/api/loom/personal-assets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "品牌口号参考",
        kind: "text",
        content: "让每个创意都在无限画布上自然生长",
        tags: ["品牌", "文案"],
      }),
    });
    expect(createRes.status).toBe(201);
    const asset = (await createRes.json()) as { id: string; versions: Array<{ id: string }> };

    const rawRes = await app.request(`/api/loom/files/personal-asset/${asset.id}`);
    expect(rawRes.status).toBe(200);
    expect(await rawRes.text()).toContain("无限画布");

    const useRes = await app.request("/api/loom/personal-assets/use-in-workspace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assetId: asset.id, agentId: "bot-1" }),
    });
    expect(useRes.status).toBe(200);
    const used = (await useRes.json()) as { file: { path: string } };
    expect(used.file.path).toMatch(/^inputs\/assets\//);
  });

  it("supports per-bot skill assignment and disabling", async () => {
    const initialRes = await app.request("/api/loom/bot-skills");
    expect(initialRes.status).toBe(200);
    expect(await initialRes.json()).toEqual({ ok: true, disabledByBot: {} });

    const assignRes = await app.request("/api/loom/bot-skills/assign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        skillName: "competitor-audit",
        enabledBotIds: ["bot-1"],
        allBotIds: ["bot-1", "bot-2"],
      }),
    });
    expect(assignRes.status).toBe(200);
    expect(await assignRes.json()).toEqual({
      ok: true,
      disabledByBot: { "bot-2": ["competitor-audit"] },
    });

    const putRes = await app.request("/api/loom/bot-skills/bot-1", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ disabledSkillNames: ["brand-guidelines"] }),
    });
    expect(putRes.status).toBe(200);
    expect(await putRes.json()).toEqual({
      ok: true,
      botId: "bot-1",
      disabledSkillNames: ["brand-guidelines"],
    });

    const afterRes = await app.request("/api/loom/bot-skills");
    expect(await afterRes.json()).toEqual({
      ok: true,
      disabledByBot: {
        "bot-1": ["brand-guidelines"],
        "bot-2": ["competitor-audit"],
      },
    });
  });

  it.each([400, 408, 429, 503])("preserves media submission failure status %i", async (status) => {
    vi.spyOn(mediaService, "generate").mockRejectedValueOnce(
      Object.assign(new Error("rejected"), { status }),
    );
    const result = await app.request("/api/loom/media/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        agentId: "bot-1",
        prompt: "vase",
        surface: "image",
        clientRequestId: "one",
      }),
    });
    expect(result.status).toBe(status);
    expect(await result.json()).toMatchObject({ ok: false, error: "rejected" });
  });

  it("exposes POST /api/loom/media/test for provider connectivity diagnostics", async () => {
    const invalidRes = await app.request("/api/loom/media/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(invalidRes.status).toBe(400);

    const testRes = await app.request("/api/loom/media/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "codex" }),
    });
    expect(testRes.status).toBe(200);
    const body = (await testRes.json()) as { ok: boolean; message: string };
    expect(typeof body.ok).toBe("boolean");
    expect(typeof body.message).toBe("string");
    expect(body.message.length).toBeGreaterThan(0);

    const probeRes = await app.request("/api/loom/local-models/probe");
    expect(probeRes.status).toBe(200);
    const probeBody = (await probeRes.json()) as {
      scannedAt: string;
      servers: Array<{ id: string; baseUrl: string; reachable: boolean }>;
    };
    expect(probeBody.scannedAt).toBeTruthy();
    expect(probeBody.servers.map((s) => s.id)).toEqual(["ollama-local", "lm-studio", "vllm-local"]);

    const cliListRes = await app.request("/api/loom/cli-providers");
    expect(cliListRes.status).toBe(200);
    const cliList = (await cliListRes.json()) as {
      managementEnabled: boolean;
      providers: Array<{ id: string }>;
    };
    expect(cliList.providers.map((p) => p.id)).toEqual([
      "claude-code",
      "codex",
      "cursor-agent",
      "grok",
      "dreamina-cli",
      "kling-cli",
      "pixverse-cli",
      "minimax-cli",
      "ark-cli",
      "opencode",
      "antigravity",
      "kimi",
      "hermes",
      "deepseek-cli",
      "devin",
      "trae-cli",
    ]);

    const prewarmRes = await app.request("/api/loom/cli-providers/prewarm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "anthropic", botId: "bot-1" }),
    });
    expect(prewarmRes.status).toBe(200);
    expect(await prewarmRes.json()).toEqual({ ok: true, status: "not_acp" });

    const cliConfigRes = await app.request("/api/loom/cli-providers/claude-code/config", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        envVars: [
          { key: "ANTHROPIC_BASE_URL", value: "https://proxy.example.com" },
          { key: "ANTHROPIC_AUTH_TOKEN", value: "top-secret-token" },
        ],
        advanced: { promptCacheTtl: "1h", compactWindowTokens: 160000 },
      }),
    });
    expect(cliConfigRes.status).toBe(200);
    const cliSaved = (await cliConfigRes.json()) as {
      envVars: Array<{ key: string; value: string; sensitive: boolean; stored: boolean }>;
      advanced: { promptCacheTtl?: string; compactWindowTokens?: number };
    };
    expect(cliSaved.envVars).toEqual([
      {
        key: "ANTHROPIC_BASE_URL",
        value: "https://proxy.example.com",
        sensitive: false,
        stored: true,
      },
      { key: "ANTHROPIC_AUTH_TOKEN", value: "", sensitive: true, stored: true },
    ]);
    expect(cliSaved.advanced).toEqual({ promptCacheTtl: "1h", compactWindowTokens: 160000 });

    currentActor = {
      userId: "user-2",
      spaceId: "space-a",
      email: "member@example.com",
      isDeploymentOwner: false,
    };
    const forbiddenActionRes = await app.request("/api/loom/cli-providers/claude-code/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "login" }),
    });
    expect(forbiddenActionRes.status).toBe(403);
    const forbiddenConfigRes = await app.request("/api/loom/cli-providers/claude-code/config", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ advanced: { promptCacheTtl: "5m" } }),
    });
    expect(forbiddenConfigRes.status).toBe(403);
  });

  it("supports silent background canvas text and storyboard generation", async () => {
    const seenImagePaths: string[] = [];
    const mockRunPrompt = vi.fn(
      async (
        _scope: { userId: string; spaceId: string },
        prompt: string,
        imagePaths?: readonly string[],
      ) => {
        if (imagePaths?.length) {
          seenImagePaths.push(...imagePaths);
          expect(existsSync(imagePaths[0]!)).toBe(true);
        }
        return prompt.includes("Generate 4 storyboard shots")
          ? "Generated shots"
          : "Generated text";
      },
    );

    const localApp = new Hono();
    const mounted = mountLoomRoutes(localApp, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => currentActor,
      runPersonalAssetPrompt: mockRunPrompt,
    });

    try {
      const badRes = await localApp.request("/api/loom/agents/bot-1/canvas/generate-text", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: "   " }),
      });
      expect(badRes.status).toBe(400);

      const textRes = await localApp.request("/api/loom/agents/bot-1/canvas/generate-text", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: "Write brand intro", outputKind: "text" }),
      });
      expect(textRes.status).toBe(200);
      expect(await textRes.json()).toEqual({ content: "Generated text" });
      expect(mockRunPrompt).toHaveBeenLastCalledWith(
        { userId: "user-1", spaceId: "space-a" },
        expect.stringMatching(/\S[\s\S]*\n\nWrite brand intro$/),
        undefined,
        {
          agentId: "bot-1",
          executionMode: "agent",
          maxTokens: 4096,
        },
      );

      const tinyPngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
      const storyboardRes = await localApp.request(
        "/api/loom/agents/group-g1/canvas/generate-text",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            prompt: "Generate 4 storyboard shots",
            outputKind: "storyboard",
            images: [{ name: "ref.png", mimeType: "image/png", base64: tinyPngBase64 }],
          }),
        },
      );
      expect(storyboardRes.status).toBe(200);
      expect(await storyboardRes.json()).toEqual({ content: "Generated shots" });
      expect(mockRunPrompt).toHaveBeenLastCalledWith(
        { userId: "user-1", spaceId: "space-a" },
        expect.stringMatching(/\S[\s\S]*Generate 4 storyboard shots/),
        [expect.stringMatching(/img-0\.png$/)],
        {
          agentId: undefined,
          executionMode: "model",
          maxTokens: 6000,
        },
      );
      expect(seenImagePaths).toHaveLength(1);
      expect(existsSync(seenImagePaths[0]!)).toBe(false);
    } finally {
      mounted.close();
    }
  });

  it("localizes error responses and storage labels based on x-odb-locale / accept-language", async () => {
    // Default (omitted) -> zh-CN
    const genTextZh = await app.request("/api/loom/agents/bot-1/canvas/generate-text", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "hello" }),
    });
    expect(genTextZh.status).toBe(503);
    expect(await genTextZh.json()).toEqual({ error: "AI 后台生成能力暂不可用" });

    // Explicit x-odb-locale: en -> English
    const genTextEn = await app.request("/api/loom/agents/bot-1/canvas/generate-text", {
      method: "POST",
      headers: { "content-type": "application/json", "x-odb-locale": "en" },
      body: JSON.stringify({ prompt: "hello" }),
    });
    expect(genTextEn.status).toBe(503);
    expect(await genTextEn.json()).toEqual({
      error: "Background AI generation is unavailable",
    });

    const analyzeEn = await app.request("/api/loom/personal-assets/analyze-pending", {
      method: "POST",
      headers: { "x-odb-locale": "en" },
    });
    expect(analyzeEn.status).toBe(503);
    expect(await analyzeEn.json()).toEqual({
      ok: false,
      error: "AI analysis service is not enabled",
    });

    const prevGalleryFlag = process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED;
    process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED = "1";
    try {
      const inspEn = await app.request("/api/loom/inspiration/gallery/item/missing-item-id", {
        headers: { "x-odb-locale": "en" },
      });
      expect(inspEn.status).toBe(404);
      expect(await inspEn.json()).toEqual({
        ok: false,
        error: "Inspiration item not found",
      });
    } finally {
      if (prevGalleryFlag === undefined) {
        delete process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED;
      } else {
        process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED = prevGalleryFlag;
      }
    }

    const channelEn = await app.request("/api/loom/notification-channels/missing-chan/test", {
      method: "POST",
      headers: { "x-odb-locale": "en" },
    });
    expect(channelEn.status).toBe(404);
    expect(await channelEn.json()).toEqual({
      ok: false,
      error: "Notification channel not found",
    });

    const storageEn = await app.request("/api/loom/settings/storage", {
      headers: { "accept-language": "en-US,en;q=0.9" },
    });
    expect(storageEn.status).toBe(200);
    const storageBody = (await storageEn.json()) as {
      ok: boolean;
      snapshot: { categories: Array<{ key: string; label: string }> };
    };
    expect(storageBody.ok).toBe(true);
    expect(storageBody.snapshot.categories.find((c) => c.key === "workspaces")?.label).toBe(
      "Assistant workspaces & assets",
    );

    const modelsEn = await app.request("/api/loom/media/models", {
      headers: { "x-odb-locale": "en" },
    });
    expect(modelsEn.status).toBe(200);
    const modelsBody = (await modelsEn.json()) as {
      image: Array<{ hint?: string }>;
      providers: Array<{ hint?: string }>;
    };
    expect(modelsBody.image.length).toBeGreaterThan(0);
    expect(modelsBody.image.some((m) => m.hint && /[\u4e00-\u9fff]/.test(m.hint))).toBe(false);
    expect(modelsBody.providers.some((p) => p.hint && /[\u4e00-\u9fff]/.test(p.hint))).toBe(false);

    const cliEn = await app.request("/api/loom/cli-providers", {
      headers: { "x-odb-locale": "en" },
    });
    expect(cliEn.status).toBe(200);
    const cliBody = (await cliEn.json()) as {
      providers: Array<{ description?: string; authSummary?: string }>;
    };
    expect(cliBody.providers.length).toBeGreaterThan(0);
    expect(
      cliBody.providers.some((p) => p.description && /[\u4e00-\u9fff]/.test(p.description)),
    ).toBe(false);
  });

  it("publishes loomProjects space change signal on create, rename, meta patch, and delete (not select)", async () => {
    const publishSpaceChange = vi.fn(async () => undefined);
    const localApp = new Hono();
    const mounted = mountLoomRoutes(localApp, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => currentActor,
      events: { publishSpaceChange } as unknown as ThreadEvents,
    });
    try {
      const created = await localApp.request("/api/loom/agents/bot-1/projects", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Shared Moodboard" }),
      });
      expect(created.status).toBe(201);
      const createdBody = (await created.json()) as { id: string };
      expect(publishSpaceChange).toHaveBeenCalledTimes(1);
      expect(publishSpaceChange).toHaveBeenLastCalledWith("space-a", "loomProjects");

      const selected = await localApp.request("/api/loom/agents/bot-1/projects/select", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: createdBody.id }),
      });
      expect(selected.status).toBe(200);
      expect(publishSpaceChange).toHaveBeenCalledTimes(1);

      const renamed = await localApp.request(`/api/loom/agents/bot-1/projects/${createdBody.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Renamed Board" }),
      });
      expect(renamed.status).toBe(200);
      expect(publishSpaceChange).toHaveBeenCalledTimes(2);

      const metaUpdated = await localApp.request("/api/loom/agents/bot-1/project-meta", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: createdBody.id, brief: "Team brief" }),
      });
      expect(metaUpdated.status).toBe(200);
      expect(publishSpaceChange).toHaveBeenCalledTimes(3);

      const deleted = await localApp.request(`/api/loom/agents/bot-1/projects/${createdBody.id}`, {
        method: "DELETE",
      });
      expect(deleted.status).toBe(200);
      expect(publishSpaceChange).toHaveBeenCalledTimes(4);
      expect(publishSpaceChange).toHaveBeenLastCalledWith("space-a", "loomProjects");
    } finally {
      mounted.close();
    }
  });

  it("pushes cross-process worker revisions and shared artifact-job writes to Canvas WebSocket peers", async () => {
    const subscribers = new Map<string, Set<(payload: string) => void>>();
    const mockUnsub = vi.fn(async () => undefined);
    const realtime: Pick<RealtimeFanout, "publish" | "subscribe"> = {
      publish: async (topic, payload) => {
        for (const cb of subscribers.get(topic) ?? []) cb(payload);
      },
      subscribe: async (topic, cb) => {
        let set = subscribers.get(topic);
        if (!set) {
          set = new Set();
          subscribers.set(topic, set);
        }
        set.add(cb);
        return async () => {
          set?.delete(cb);
          await mockUnsub();
        };
      },
    };

    const localApp = new Hono();
    const mounted = mountLoomRoutes(localApp, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => currentActor,
      realtime,
    });
    mountLoomCanvasArtifactJobRoutes(localApp, {
      dataDir: tmpDir,
      sessionActor: async () => currentActor,
      canvasStore: mounted.canvasStore,
      runPersonalAssetPrompt: async () => "<!DOCTYPE html><html><body>Hero</body></html>",
    });

    const server = createServer((_req, res) => {
      res.statusCode = 404;
      res.end();
    });
    server.on("upgrade", (req, socket, head) => {
      if (!mounted.handleUpgrade(req, socket, head)) {
        socket.destroy();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/api/loom/canvas/collab/ws?agentId=bot-1&projectId=default&clientId=c-peer`,
    );

    const received: Array<{ type: string; revision?: number; projectId?: string }> = [];
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", (err: Error) => reject(err));
    });
    ws.on("message", (raw: string | Buffer) => {
      received.push(
        JSON.parse(typeof raw === "string" ? raw : raw.toString("utf8")) as {
          type: string;
          revision?: number;
          projectId?: string;
        },
      );
    });

    try {
      // 1. Worker process publishes a canvas revision over realtime topic
      await realtime.publish(LOOM_CANVAS_REVISION_TOPIC, "not-valid-json");
      await realtime.publish(
        LOOM_CANVAS_REVISION_TOPIC,
        JSON.stringify({ agentId: "space-a::bot-1", projectId: "default", revision: 7 }),
      );
      await vi.waitFor(() => {
        expect(received.some((e) => e.type === "revision" && e.revision === 7)).toBe(true);
      });

      // 2. Shared canvasStore mutation (same store used by artifact jobs) triggers revision push
      await mounted.canvasStore.patchCanvasState({
        agentId: "space-a::bot-1",
        projectId: "default",
        expectedRevision: 0,
        base: {},
        changes: { fromArtifactJob: true },
      });
      await vi.waitFor(() => {
        expect(received.some((e) => e.type === "revision" && e.revision === 1)).toBe(true);
      });
    } finally {
      ws.close();
      mounted.close();
      await vi.waitFor(() => {
        expect(subscribers.has(LOOM_CANVAS_REVISION_TOPIC)).toBe(true);
        expect(mockUnsub).toHaveBeenCalledTimes(subscribers.size);
        for (const listeners of subscribers.values()) expect(listeners.size).toBe(0);
      });
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
