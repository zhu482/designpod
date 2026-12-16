import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";
import {
  readConfirmedLoomBotHabitDefaults,
  readConfirmedLoomBotHabitsPrompt,
} from "@designpod/studio-engine/bot-habits";
import { LoomNotificationChannelStore } from "@designpod/studio-engine/notification-channels";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DESIGNPOD_TOOL_NAMES, loomTools } from "../../tools/builtin-loom.tool-definition.js";
import { BUILTIN_AGENT_SKILLS } from "../../tools/builtin-skills.prompt.js";
import {
  CORE_BUILTIN_TOOL_NAMES,
  findBuiltinTools,
  partitionTools,
} from "../../tools/builtin-tool-bridge.js";
import type { RunContext } from "../assembly/run-context.js";
import { DESIGNPOD_STUDIO_SYSTEM_PROMPT } from "../assembly/run-instructions.prompt.js";
import type { ToolCall } from "./run-tool-gate.js";
import { selectBuiltinToolsForRun } from "./run-tool-selection.js";
import { loomToolHandlers } from "./run-tools-loom.js";
import { createAesSecretCipher, getLoomServices } from "./run-tools-loom-shared.js";

const VALID_1X1_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+fX0AAAAASUVORK5CYII=",
  "base64",
);

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Builds a pure STORED ZIP archive (unpackable by fflate) without adding extra package deps. */
function buildStoredZip(entries: Record<string, Uint8Array | string>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  let count = 0;

  for (const [name, raw] of Object.entries(entries)) {
    const data = typeof raw === "string" ? Buffer.from(raw, "utf8") : Buffer.from(raw);
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // compression: store
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, data);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length + data.length;
    count += 1;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-m810-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient teardown locks.
    }
  }
});

function fakeContext(dataDir: string): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId: "space-m810", userId: "user-m810" },
    bot: { id: "bot-m810" },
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

describe("Module 8: Browser consolidation & skills", () => {
  it("exposes unified loom_browser on Tier-1, removes legacy split browser tools, and routes act correctly", async () => {
    expect(CORE_BUILTIN_TOOL_NAMES.has("loom_browser")).toBe(true);
    expect(CORE_BUILTIN_TOOL_NAMES.has("loom_user_chrome")).toBe(true);
    const ownerChat = selectBuiltinToolsForRun({
      graphicalToolsAllowed: false,
      groupId: null,
      trigger: "user",
      semanticMemoryEnabled: false,
      historyRetrievalEnabled: true,
      messagingChannelRun: false,
      fleetManagement: true,
      followUpFromUser: true,
    });
    const { listed, deferred } = partitionTools(ownerChat);
    const listedNames = new Set(listed.map((t) => t.name));
    const deferredNames = new Set(deferred.map((t) => t.name));
    expect(listedNames.has("loom_browser")).toBe(true);
    expect(listedNames.has("loom_browser_open")).toBe(false);
    expect(deferredNames.has("loom_browser_open")).toBe(false);

    // Verify loom_browser(action: 'act', ...) properly parses interaction steps rather than rejecting action='act'
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const missingTarget = await runTool("loom_browser", ctx, {
      action: "act",
      actions: [{ action: "click" }],
    });
    expect(String(missingTarget.error)).toContain("target");
    expect(String(missingTarget.error)).not.toContain("Unsupported browser interaction 'act'");

    const loomBrowserSkill = BUILTIN_AGENT_SKILLS.find((s) => s.name === "DesignPod Browser");
    const loomQaSkill = BUILTIN_AGENT_SKILLS.find((s) => s.name === "DesignPod Web QA");
    expect(loomBrowserSkill?.content).toContain("loom_browser(");
    expect(loomBrowserSkill?.content).toContain("loom_user_chrome");
    expect(loomQaSkill?.content).toContain("loom_browser(");
  });
});

describe("Module 9: Figma offline .fig import via loom_canvas(import_figma) & Loom Figma skill", () => {
  it("supports loom_canvas(import_figma) as Tier-1, unpacks .fig archive into workspace, places cards on canvas, and provides Loom Figma skill", async () => {
    expect(DESIGNPOD_TOOL_NAMES).toContain("loom_canvas");
    expect(CORE_BUILTIN_TOOL_NAMES.has("loom_canvas")).toBe(true);
    expect(loomTools.some((t) => t.name === "loom_canvas")).toBe(true);

    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const services = getLoomServices(dataDir);
    const proj = await services.canvasStore.createProject("space-m810::bot-m810", "Figma 导入项目");
    const wsRoot = services.canvasStore.getAgentWorkspaceRoot("space-m810::bot-m810");
    mkdirSync(join(wsRoot, "inputs"), { recursive: true });

    const figZip = buildStoredZip({
      "meta.json": JSON.stringify({
        file_name: "Aurora Design",
        client_meta: { background_color: "#F7F6F2" },
      }),
      "thumbnail.png": VALID_1X1_PNG,
      "images/brandmark": Buffer.from(
        "<svg xmlns='http://www.w3.org/2000/svg'><rect width='10' height='10'/></svg>",
      ),
    });
    writeFileSync(join(wsRoot, "inputs", "aurora.fig"), figZip);

    // Invalid extension check
    writeFileSync(join(wsRoot, "inputs", "not-figma.txt"), "hello");
    const badExt = await runTool("loom_canvas", ctx, {
      action: "import_figma",
      file_path: "inputs/not-figma.txt",
    });
    expect(String(badExt.error)).toContain(".fig");

    // Valid import + canvas placement
    const imported = await runTool("loom_canvas", ctx, {
      action: "import_figma",
      file_path: "inputs/aurora.fig",
      notes: "重点参考首页渐变与圆角排版",
      project_id: proj.id,
      place_on_canvas: true,
    });
    expect(imported.ok).toBe(true);
    expect(imported.label).toBe("aurora");
    expect(String(imported.contextPath)).toContain("DESIGN-context.md");
    expect(String(imported.thumbnailPath)).toContain("thumbnail.png");
    expect(existsSync(join(wsRoot, String(imported.contextPath)))).toBe(true);
    expect(readFileSync(join(wsRoot, String(imported.contextPath)), "utf8")).toContain("aurora");

    const cards = imported.canvasCards as Array<{ kind: string; nodeId: string }>;
    expect(cards.some((c) => c.kind === "document")).toBe(true);
    expect(cards.some((c) => c.kind === "image")).toBe(true);

    const canvasState = await services.canvasStore.getCanvasState("space-m810::bot-m810", proj.id);
    const basicNodes = (canvasState.state.workbenchBasicNodes ?? []) as Array<{ id: string }>;
    const imgNodes = (canvasState.state.workbenchImages ?? []) as Array<{ id: string }>;
    expect(basicNodes.length).toBeGreaterThanOrEqual(1);
    expect(imgNodes.length).toBeGreaterThanOrEqual(1);

    const figmaSkill = BUILTIN_AGENT_SKILLS.find((s) => s.name === "DesignPod Figma");
    expect(figmaSkill).toBeTruthy();
    expect(figmaSkill?.content).toContain('loom_canvas(action: "import_figma")');
    expect(/[\u4e00-\u9fff]/.test(figmaSkill?.description ?? "")).toBe(true);
  });

  it("imports online Figma design URLs via stored PAT, reports FIGMA_TOKEN_REQUIRED when unconfigured, and handles URLs passed in file_path", async () => {
    const prevEnvKey = process.env.FIGMA_API_KEY;
    const prevEnvTok = process.env.FIGMA_TOKEN;
    delete process.env.FIGMA_API_KEY;
    delete process.env.FIGMA_TOKEN;

    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const services = getLoomServices(dataDir);
    const proj = await services.canvasStore.createProject("space-m810::bot-m810", "Figma URL 项目");
    const wsRoot = services.canvasStore.getAgentWorkspaceRoot("space-m810::bot-m810");

    try {
      // 1. Non-design FigJam link rejected cleanly
      const figJamRes = await runTool("loom_canvas", ctx, {
        action: "import_figma",
        url: "https://www.figma.com/board/AbCdEf123456/Team-Brainstorm",
      });
      expect(figJamRes.ok).toBe(false);
      expect(figJamRes.code).toBe("FIGMA_UNSUPPORTED_KIND");

      // 2. Design link without configured PAT -> FIGMA_TOKEN_REQUIRED + connect_app guidance
      const noTokenRes = await runTool("loom_canvas", ctx, {
        action: "import_figma",
        url: "https://www.figma.com/design/AbCdEf123456/Aurora-App?node-id=1-2",
      });
      expect(noTokenRes.ok).toBe(false);
      expect(noTokenRes.code).toBe("FIGMA_TOKEN_REQUIRED");
      expect(String(noTokenRes.error)).toContain("connect_app");

      // 3. Seed encrypted figma-tokens.json matching LoomFigmaTokenStore format
      const cipher = createAesSecretCipher(resolveEncryptionKey());
      const encrypted = cipher.encrypt("figd_test_online_import_token_123456").toString("base64");
      writeFileSync(
        join(services.engineDataRoot, "figma-tokens.json"),
        JSON.stringify({
          version: 1,
          users: {
            "user-m810": {
              ciphertext: encrypted,
              maskedToken: "figd_••••3456",
              configuredAt: new Date().toISOString(),
            },
          },
        }),
      );

      // Mock Figma REST API calls (nodes + images)
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr.includes("/v1/files/AbCdEf123456/nodes")) {
          return new Response(
            JSON.stringify({
              name: "Aurora Mobile App",
              nodes: {
                "1:2": {
                  document: {
                    id: "1:2",
                    name: "Hero Landing",
                    type: "FRAME",
                    absoluteBoundingBox: { x: 0, y: 0, width: 1440, height: 900 },
                    fills: [{ type: "SOLID", color: { r: 0.96, g: 0.95, b: 0.93, a: 1 } }],
                    children: [
                      {
                        id: "1:3",
                        name: "Headline",
                        type: "TEXT",
                        characters: "Design at Speed",
                        absoluteBoundingBox: { x: 80, y: 120, width: 600, height: 80 },
                        style: { fontFamily: "Inter", fontWeight: 700, fontSize: 56 },
                        fills: [{ type: "SOLID", color: { r: 0.1, g: 0.1, b: 0.12, a: 1 } }],
                      },
                    ],
                  },
                },
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (urlStr.includes("/v1/images/AbCdEf123456")) {
          return new Response(
            JSON.stringify({ err: null, images: { "1:2": "https://figma-cdn.example/hero-1-2.svg" } }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (urlStr === "https://figma-cdn.example/hero-1-2.svg") {
          return new Response(
            '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><rect width="1440" height="900" fill="#f5f2ed"/></svg>',
            { status: 200, headers: { "content-type": "image/svg+xml" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      });

      try {
        // Pass URL via url arg
        const imported = await runTool("loom_canvas", ctx, {
          action: "import_figma",
          url: "https://www.figma.com/design/AbCdEf123456/Aurora-App?node-id=1-2",
          notes: "还原首页视觉与字号体系",
          project_id: proj.id,
          place_on_canvas: true,
        });
        expect(imported.ok).toBe(true);
        expect(imported.source).toBe("figma-url");
        expect(String(imported.contextPath)).toContain("DESIGN-context.md");
        expect(existsSync(join(wsRoot, String(imported.contextPath)))).toBe(true);
        expect(readFileSync(join(wsRoot, String(imported.contextPath)), "utf8")).toContain("Hero Landing");
        const cards = imported.canvasCards as Array<{ kind: string; nodeId: string }>;
        expect(cards.some((c) => c.kind === "document")).toBe(true);

        // Also gracefully accept a Figma URL if passed in file_path
        const viaFilePath = await runTool("loom_canvas", ctx, {
          action: "import_figma",
          file_path: "https://www.figma.com/design/AbCdEf123456/Aurora-App?node-id=1-2",
          project_id: proj.id,
          place_on_canvas: false,
        });
        expect(viaFilePath.ok).toBe(true);
        expect(viaFilePath.source).toBe("figma-url");
      } finally {
        fetchSpy.mockRestore();
      }
    } finally {
      if (prevEnvKey !== undefined) process.env.FIGMA_API_KEY = prevEnvKey;
      if (prevEnvTok !== undefined) process.env.FIGMA_TOKEN = prevEnvTok;
    }
  });
});

describe("Module 10: Notifications, Creative Habits & Collaboration skills", () => {
  it("lists/tests/sends notifications with confirmation guard and manages Creative Habits lifecycle", async () => {
    expect(DESIGNPOD_TOOL_NAMES).toContain("loom_notification");
    expect(DESIGNPOD_TOOL_NAMES).toContain("loom_habits");
    expect(CORE_BUILTIN_TOOL_NAMES.has("loom_notification")).toBe(false);
    expect(CORE_BUILTIN_TOOL_NAMES.has("loom_habits")).toBe(false);

    const ownerChat = selectBuiltinToolsForRun({
      graphicalToolsAllowed: false,
      groupId: null,
      trigger: "user",
      semanticMemoryEnabled: false,
      historyRetrievalEnabled: true,
      messagingChannelRun: false,
      fleetManagement: true,
      followUpFromUser: true,
    });
    const { deferred } = partitionTools(ownerChat);
    expect(JSON.stringify(findBuiltinTools(deferred, { query: "通知渠道 feishu send" }))).toContain(
      "loom_notification",
    );
    expect(
      JSON.stringify(findBuiltinTools(deferred, { query: "创作习惯 habits preferences" })),
    ).toContain("loom_habits");

    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const services = getLoomServices(dataDir);

    // 1. loom_notification: list, confirmation guard, confirmed send, test_channel
    const cipher = createAesSecretCipher(resolveEncryptionKey(process.env));
    const channelStore = new LoomNotificationChannelStore(services.engineDataRoot, cipher);
    const feishu = channelStore.create("space-m810", {
      provider: "feishu",
      name: "设计团队飞书群",
      webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/secret-token-1234",
      secret: "signing-secret-xyz",
    });

    const listedCh = await runTool("loom_notification", ctx, { action: "list_channels" });
    expect(listedCh.ok).toBe(true);
    expect(listedCh.total).toBe(1);
    const listedStr = JSON.stringify(listedCh);
    expect(listedStr).toContain("设计团队飞书群");
    expect(listedStr).not.toContain("secret-token-1234");
    expect(listedStr).not.toContain("signing-secret-xyz");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ code: 0, msg: "success" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    // Confirmation guard
    const unconfirmedSend = await runTool("loom_notification", ctx, {
      action: "send",
      channel_id: feishu.id,
      title: "发布上线通知",
      message: "官网 v2 已就绪",
    });
    expect(unconfirmedSend.ok).toBe(false);
    expect(unconfirmedSend.requiresConfirmation).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Confirmed send
    const confirmedSend = await runTool("loom_notification", ctx, {
      action: "send",
      channel_id: feishu.id,
      title: "发布上线通知",
      message: "官网 v2 已就绪",
      confirm: true,
    });
    expect(confirmedSend.ok).toBe(true);
    expect(confirmedSend.deliveredCount).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Test channel records lastTestStatus
    const tested = await runTool("loom_notification", ctx, {
      action: "test_channel",
      channel_id: feishu.id,
    });
    expect(tested.ok).toBe(true);
    expect((tested.channel as { lastTestStatus: string }).lastTestStatus).toBe("ok");

    // 2. loom_habits: propose -> list(pending) -> confirm rule + defaults -> delete
    const proposed = await runTool("loom_habits", ctx, {
      action: "propose",
      type: "webpage",
      scene: "落地页字体",
      text: "中文主标题克制使用 400/500 字重，禁用紫色渐变文字。",
    });
    expect(proposed.ok).toBe(true);
    expect(proposed.createdRules as number).toBe(1);

    const pendingList = await runTool("loom_habits", ctx, {
      action: "list",
      status: "pending",
    });
    expect(pendingList.ok).toBe(true);
    const pendingRules = pendingList.styleRules as Array<{
      id: string;
      status: string;
      text: string;
    }>;
    expect(pendingRules).toHaveLength(1);
    expect(pendingRules[0]?.status).toBe("pending");

    const confirmed = await runTool("loom_habits", ctx, {
      action: "confirm",
      rule_id: pendingRules[0]!.id,
      image_ratio: "16:9",
      export_format: "pdf",
    });
    expect(confirmed.ok).toBe(true);
    expect(confirmed.defaults as { imageRatio: string; exportFormat: string }).toEqual({
      imageRatio: "16:9",
      exportFormat: "PDF",
    });

    const promptExcerpt = readConfirmedLoomBotHabitsPrompt(dataDir, "space-m810", "bot-m810");
    expect(promptExcerpt).toContain("400/500");
    const defaultsExcerpt = readConfirmedLoomBotHabitDefaults(dataDir, "space-m810", "bot-m810");
    expect(defaultsExcerpt.imageRatio).toBe("16:9");
    expect(defaultsExcerpt.exportFormat).toBe("PDF");

    const deleted = await runTool("loom_habits", ctx, {
      action: "delete",
      rule_id: pendingRules[0]!.id,
    });
    expect(deleted.ok).toBe(true);
    expect((deleted.styleRules as unknown[]).length).toBe(0);

    // 3. Skills & system prompt checks
    const wfSkill = BUILTIN_AGENT_SKILLS.find((s) => s.name === "DesignPod Workflow Creator");
    expect(wfSkill?.content).toContain("loom_notification");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("import_figma");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_notification");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_habits");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("schedule_create");
  });
});
