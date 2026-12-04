import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { computeMoodboardPlacement } from "@loom/contracts/canvas-layout";
import type { DailyReportKind } from "@loom/contracts/inspiration";
import { isDailyReportKind } from "@loom/contracts/inspiration";
import type {
  LoomCanvasRecord,
  LoomCliActionKind,
  LoomCliConfigSaveInput,
  LoomMediaConfigSaveInput,
  LoomMediaGenerateInput,
  LoomMediaTestInput,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetCreateInput,
  LoomPersonalAssetPatchInput,
  LoomProjectMetaPatchInput,
} from "@loom/contracts/ipc";
import type { LibraryGraphCanvasLineage, LibraryGraphLineageData } from "@loom/contracts/library";
import type {
  LoomNotificationChannelCreateInput,
  LoomNotificationChannelUpdateInput,
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowCreateInput,
  LoomWorkflowRunStartInput,
  LoomWorkflowUpdateInput,
} from "@loom/contracts/workflow-graph";
import { getSharedLoomBrowserService } from "@loom/engine/browser/agent-browser-service";
import { listProjectSummaries } from "@loom/engine/canvas-context";
import { LoomCanvasStore, LoomPathForbiddenError } from "@loom/engine/canvas-store";
import { isLoomCliProviderId, LoomCliRuntimeManager } from "@loom/engine/cli-runtime-manager";
import { importFigmaFromBytes } from "@loom/engine/figma/figma-import";
import { imageSizeOfBytes } from "@loom/engine/image-size";
import { LoomInspirationService } from "@loom/engine/inspiration/inspiration-service";
import { probeLocalModelServers } from "@loom/engine/local-model-probe";
import type { LoomMediaSecretCipher } from "@loom/engine/media/config-store";
import { createLocalCliMediaAdapter } from "@loom/engine/media/local-cli-adapter";
import { LoomMediaService } from "@loom/engine/media/media-service";
import { LoomPersonalAssetAnalysisService } from "@loom/engine/personal-asset-analysis";
import { LoomPersonalAssetStore } from "@loom/engine/personal-assets-store";
import type { LoomWorkflowRunnerDeps } from "@loom/engine/workflows/workflow-runner";
import {
  collectWorkflowLineageFromStore,
  LoomWorkflowRunner,
} from "@loom/engine/workflows/workflow-runner";
import { getPdfInfo, renderPdfPage } from "./loom-pdf-renderer.js";
import { LoomWorkflowStore } from "@loom/engine/workflows/workflow-store";
import type { Actor } from "@opendesignbot/contracts";
import type { PrismaClient } from "@opendesignbot/db";
import { runAsTenant } from "@opendesignbot/db";
import type { Context, Hono } from "hono";
import { mountLoomBotHabitsRoutes } from "./loom-bot-habits-routes.js";
import { createPluginMarketplaceMirror } from "../integrations/plugin-marketplace-mirror.js";
import { createOfficialSkillsMirror } from "./loom-official-skills-mirror.js";
import { mountLoomBrowserRoutes } from "./loom-browser-routes.js";
import { mountLoomDesignSystemRoutes } from "./loom-design-system-routes.js";
import {
  deliverToNotificationChannel,
  LoomNotificationChannelStore,
} from "./loom-notification-channels.js";
import {
  collectWorkspaceStorageSnapshot,
  formatWorkspacePersonalityPrompt,
  LoomWorkspaceSettingsStore,
  mergePersonalityIntoInstructions,
} from "./loom-workspace-settings.js";

export interface MountLoomRoutesDeps {
  readonly dataDir: string;
  readonly encryptionKey: string;
  readonly sessionActor: (request: Request, spaceId?: string | null) => Promise<Actor | null>;
  /** Authorizes local CLI install/login/config mutations; defaults to deployment owners only. */
  readonly canManageLocalCli?: (actor: Actor) => boolean;
  readonly prisma?: PrismaClient;
  readonly cliManager?: LoomCliRuntimeManager;
  readonly stopBotRun?: (
    scope: { userId: string; spaceId: string },
    input: { runId?: string; botId?: string },
  ) => Promise<boolean>;
  readonly runPersonalAssetPrompt?: (
    scope: { userId: string; spaceId: string },
    prompt: string,
    imagePaths?: readonly string[],
    options?: {
      model?: string | undefined;
      agentId?: string | undefined;
      executionMode?: "model" | "agent" | undefined;
      reasoning?: "low" | "medium" | "high" | undefined;
      maxTokens?: number | undefined;
      timeoutMs?: number | undefined;
    },
  ) => Promise<string>;
  readonly generateWorkflowMedia?: LoomWorkflowRunnerDeps["generateMedia"];
  readonly deliverWorkflowChannelMessage?: LoomWorkflowRunnerDeps["deliverChannelMessage"];
  readonly sendWorkflowWebhook?: LoomWorkflowRunnerDeps["sendWebhook"];
  readonly notificationFetch?: typeof fetch;
}

export interface MountedLoomHandles {
  readonly close: () => void;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".pdf": "application/pdf",
};

function sanitizeSegment(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") return null;
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(trimmed)) return null;
  return trimmed;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function createAesSecretCipher(encryptionKey: string): LoomMediaSecretCipher {
  const key = createHash("sha256")
    .update(encryptionKey || "rakazo-loom-dev-key")
    .digest();
  return {
    canPersist: () => true,
    encrypt: (plaintext: string) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, encrypted]);
    },
    decrypt: (payload: Buffer) => {
      if (payload.length < 28) throw new Error("Invalid encrypted secret payload");
      const iv = payload.subarray(0, 12);
      const tag = payload.subarray(12, 28);
      const body = payload.subarray(28);
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
    },
  };
}

function inferMimeType(filePath: string): string {
  return MIME_BY_EXT[extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

function mapLoomErrorStatus(error: unknown): 400 | 403 | 404 | 500 {
  if (error instanceof LoomPathForbiddenError) return 403;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT") return 404;
  if (error instanceof Error) {
    if (/找不到|不存在/.test(error.message)) return 404;
    if (/不能为空|无效|不能删除|至少需要保留/.test(error.message)) return 400;
  }
  return 500;
}

function jsonError(c: Context, error: unknown, fallbackStatus?: 400 | 401 | 403 | 404 | 500) {
  const status = fallbackStatus ?? mapLoomErrorStatus(error);
  const message = error instanceof Error ? error.message : String(error);
  return c.json({ ok: false, error: message }, status);
}

export function createLoomCliRuntimeManager(options: {
  dataDir: string;
  encryptionKey: string;
}): LoomCliRuntimeManager {
  const engineDataRoot = resolve(options.dataDir, "loom-engine");
  mkdirSync(engineDataRoot, { recursive: true });
  return new LoomCliRuntimeManager({
    configFilePath: join(engineDataRoot, "loom-cli-config.json"),
    cipher: createAesSecretCipher(options.encryptionKey),
  });
}

export function mountLoomRoutes(app: Hono, deps: MountLoomRoutesDeps): MountedLoomHandles {
  const workspacesRoot = resolve(deps.dataDir, "loom-workspaces");
  const engineDataRoot = resolve(deps.dataDir, "loom-engine");
  mkdirSync(workspacesRoot, { recursive: true });
  mkdirSync(engineDataRoot, { recursive: true });

  const ensuredWorkspaceDirs = new Set<string>();
  const resolveCompositeWorkspace = (compositeKey: string): string | null => {
    const sep = compositeKey.indexOf("::");
    if (sep <= 0) return null;
    const spaceKey = sanitizeSegment(compositeKey.slice(0, sep));
    const agentKey = sanitizeSegment(compositeKey.slice(sep + 2));
    if (!spaceKey || !agentKey) return null;
    const dir = join(workspacesRoot, spaceKey, agentKey);
    if (!ensuredWorkspaceDirs.has(dir)) {
      mkdirSync(dir, { recursive: true });
      ensuredWorkspaceDirs.add(dir);
    }
    return dir;
  };

  // Lightweight slow-request telemetry for /api/loom/* (dev & non-test) so regressions surface immediately.
  if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
    const SLOW_LOOM_REQUEST_MS = 200;
    app.use("/api/loom/*", async (c, next) => {
      const start = performance.now();
      await next();
      const ct = c.res.headers.get("content-type") ?? "";
      if (ct.includes("text/event-stream")) return;
      const elapsed = performance.now() - start;
      if (elapsed >= SLOW_LOOM_REQUEST_MS) {
        console.warn(
          `[loom-slow] ${c.req.method} ${c.req.path} -> ${c.res.status} (${elapsed.toFixed(0)}ms)`,
        );
      }
    });
  }

  const canvasStore = new LoomCanvasStore(resolveCompositeWorkspace);
  const cipher = createAesSecretCipher(deps.encryptionKey);
  const notificationChannelStore = new LoomNotificationChannelStore(engineDataRoot, cipher);
  const cliManager =
    deps.cliManager ??
    new LoomCliRuntimeManager({
      configFilePath: join(engineDataRoot, "loom-cli-config.json"),
      cipher,
    });
  const mediaService = new LoomMediaService(engineDataRoot, cipher, canvasStore, {
    cliAdapter: createLocalCliMediaAdapter({
      resolveProviderEnv: async (providerId) =>
        providerId === "codex" ? cliManager.getResolvedEnvForProvider("codex") : {},
    }),
  });
  const mediaReady = mediaService.init().catch(() => undefined);

  const repoResourcesDir = resolve(import.meta.dirname, "../../../../resources");
  const cwdResourcesDir = resolve(process.cwd(), "resources");
  const resourcesDir = existsSync(join(repoResourcesDir, "inspiration"))
    ? repoResourcesDir
    : existsSync(join(cwdResourcesDir, "inspiration"))
      ? cwdResourcesDir
      : repoResourcesDir;
  const inspirationService = new LoomInspirationService(engineDataRoot, { resourcesDir });
  const pluginMarketplaceMirror = createPluginMarketplaceMirror({ dataDir: deps.dataDir });
  const officialSkillsMirror = createOfficialSkillsMirror({ dataDir: deps.dataDir });
  let latestDailyActor: { userId: string; spaceId: string } | null = null;
  if (deps.runPersonalAssetPrompt) {
    inspirationService.setLlmPrompt(async (prompt) => {
      if (!latestDailyActor) {
        throw new Error("Missing actor context for daily report LLM synthesis");
      }
      return deps.runPersonalAssetPrompt!(latestDailyActor, prompt, undefined, {
        maxTokens: 2048,
        timeoutMs: 45_000,
      });
    });
  }

  const personalAssetStores = new Map<string, LoomPersonalAssetStore>();
  const personalAssetAnalyzers = new Map<string, LoomPersonalAssetAnalysisService>();
  const latestSpaceActorUserId = new Map<string, string>();
  const getPersonalAssetStore = (spaceId: string): LoomPersonalAssetStore => {
    const key = sanitizeSegment(spaceId) ?? "default";
    let store = personalAssetStores.get(key);
    if (!store) {
      store = new LoomPersonalAssetStore(join(engineDataRoot, "personal-assets", key));
      personalAssetStores.set(key, store);
    }
    return store;
  };
  const getPersonalAssetAnalyzer = (spaceId: string): LoomPersonalAssetAnalysisService | null => {
    if (!deps.runPersonalAssetPrompt) return null;
    const key = sanitizeSegment(spaceId) ?? "default";
    let analyzer = personalAssetAnalyzers.get(key);
    if (!analyzer) {
      const store = getPersonalAssetStore(spaceId);
      analyzer = new LoomPersonalAssetAnalysisService({
        store,
        runPrompt: async (prompt, imagePaths) => {
          const userId = latestSpaceActorUserId.get(key);
          if (!userId) throw new Error("Missing actor userId for personal asset analysis");
          return deps.runPersonalAssetPrompt!({ userId, spaceId }, prompt, imagePaths);
        },
      });
      analyzer.start();
      personalAssetAnalyzers.set(key, analyzer);
    }
    return analyzer;
  };

  const workflowStores = new Map<string, LoomWorkflowStore>();
  const workflowRunners = new Map<string, LoomWorkflowRunner>();
  const getWorkflowStore = (spaceId: string): LoomWorkflowStore => {
    const key = sanitizeSegment(spaceId) ?? "default";
    let store = workflowStores.get(key);
    if (!store) {
      store = new LoomWorkflowStore(join(engineDataRoot, "workflows", key));
      workflowStores.set(key, store);
    }
    return store;
  };
  const getWorkflowRunner = (spaceId: string): LoomWorkflowRunner => {
    const key = sanitizeSegment(spaceId) ?? "default";
    let runner = workflowRunners.get(key);
    if (!runner) {
      const store = getWorkflowStore(spaceId);
      const assetStore = getPersonalAssetStore(spaceId);
      runner = new LoomWorkflowRunner({
        store,
        runLlmPrompt: async (prompt, imagePaths, options) => {
          const userId = latestSpaceActorUserId.get(key);
          if (!userId || !deps.runPersonalAssetPrompt) {
            throw new Error("未找到可用对话模型，请先在设置中连接模型。");
          }
          return deps.runPersonalAssetPrompt({ userId, spaceId }, prompt, imagePaths, options);
        },
        readCanvasContext: async (ctxInput) => {
          const cleanAgent = sanitizeSegment(ctxInput.agentId) ?? "default";
          const compositeKey = `${key}::${cleanAgent}`;
          const snap = await canvasStore
            .getCanvasState(compositeKey, ctxInput.projectId)
            .catch(() => null);
          const rawNodes = Array.isArray(snap?.state?.nodes) ? snap.state.nodes : [];
          const lines: string[] = [];
          for (const rawNode of rawNodes.slice(0, 15)) {
            if (!isPlainObject(rawNode)) continue;
            const data = isPlainObject(rawNode.data) ? rawNode.data : null;
            const label =
              (typeof data?.title === "string" && data.title.trim()) ||
              (typeof data?.label === "string" && data.label.trim()) ||
              (typeof rawNode.type === "string" ? rawNode.type : "画布卡片");
            const kindLabel =
              (typeof data?.kind === "string" && data.kind) ||
              (typeof rawNode.type === "string" && rawNode.type) ||
              "card";
            const snippet =
              typeof data?.text === "string" && data.text.trim()
                ? data.text.trim().slice(0, 140)
                : typeof data?.content === "string" && data.content.trim()
                  ? data.content.trim().slice(0, 140)
                  : typeof data?.path === "string" && data.path.trim()
                    ? `文件：${data.path.trim()}`
                    : "";
            lines.push(`- [${kindLabel}] ${label}${snippet ? `：${snippet}` : ""}`);
          }
          return lines.length > 0 ? lines.join("\n") : null;
        },
        readAsset: (assetId) => {
          try {
            const a = assetStore.read(assetId);
            if (a.deletedAt) return null;
            const latestVer = a.versions.at(-1);
            let textContent: string | undefined;
            let imagePath: string | undefined;
            const mime = (latestVer?.mime || "").toLowerCase();

            if (
              a.kind === "text" ||
              a.kind === "webpage" ||
              mime.startsWith("text/") ||
              mime === "application/json"
            ) {
              try {
                const { bytes } = assetStore.content(a.id, latestVer?.id);
                textContent = bytes.toString("utf8").slice(0, 4000);
              } catch {
                // Non-fatal if blob missing
              }
            } else if (a.kind === "image" && latestVer) {
              try {
                const cacheDir = join(engineDataRoot, "workflow-asset-cache", key);
                mkdirSync(cacheDir, { recursive: true });
                const ext =
                  extname(latestVer.filename || "") ||
                  (mime.includes("png")
                    ? ".png"
                    : mime.includes("webp")
                      ? ".webp"
                      : mime.includes("gif")
                        ? ".gif"
                        : ".jpg");
                const targetPath = join(cacheDir, `${a.id}-${latestVer.hash}${ext}`);
                if (!existsSync(targetPath)) {
                  const { bytes } = assetStore.content(a.id, latestVer.id);
                  writeFileSync(targetPath, bytes);
                }
                imagePath = targetPath;
              } catch {
                // Non-fatal if image blob missing
              }
            }

            return {
              id: a.id,
              name: a.name,
              kind: a.kind,
              description: a.description,
              ...(textContent ? { textContent } : {}),
              style: a.style,
              tags: [...a.tags, ...(a.aiTags ?? [])],
              ...(imagePath ? { imagePath } : {}),
            };
          } catch {
            return null;
          }
        },
        generateMedia:
          deps.generateWorkflowMedia ??
          (async (input) => {
            await mediaReady;
            const cleanAgent = sanitizeSegment(input.agentId) ?? "default";
            const compositeKey = `${key}::${cleanAgent}`;
            const task = await mediaService.generate({
              agentId: compositeKey,
              surface: input.surface,
              prompt: input.prompt,
              ...(input.aspect ? { aspect: input.aspect } : {}),
              ...(input.model ? { model: input.model } : {}),
              ...(input.resolution ? { resolution: input.resolution } : {}),
              ...(input.length ? { length: input.length } : {}),
              ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
              ...(input.projectId ? { projectId: input.projectId } : {}),
            });
            const deadline = Date.now() + 90_000;
            let finalTask = task;
            while (
              (finalTask.status === "queued" || finalTask.status === "running") &&
              Date.now() < deadline
            ) {
              await new Promise((r) => setTimeout(r, 800));
              const listed = await mediaService.listTasks({
                agentId: compositeKey,
                taskIds: [task.taskId],
                includeDone: true,
              });
              if (listed.tasks[0]) finalTask = listed.tasks[0];
            }
            if (finalTask.status === "failed" || finalTask.status === "interrupted") {
              throw new Error(finalTask.error || "媒体生成失败");
            }
            const outPath = finalTask.file?.path;
            return {
              id: finalTask.taskId,
              ...(outPath ? { outputPath: outPath } : {}),
              ...(outPath
                ? {
                    previewUrl: `/api/loom/agents/${encodeURIComponent(cleanAgent)}/files/raw?path=${encodeURIComponent(outPath)}`,
                  }
                : {}),
            };
          }),
        saveArtifactToCanvas: async (input) => {
          const cleanAgent = sanitizeSegment(input.agentId) ?? "default";
          const compositeKey = `${key}::${cleanAgent}`;
          const safeSlug =
            input.title.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "") ||
            "workflow-output";
          const ext = input.kind === "webpage" ? ".html" : ".md";
          const relPath =
            input.imagePath || `workflows/${safeSlug}-${Date.now().toString(36)}${ext}`;
          if (!input.imagePath && input.content !== undefined) {
            await canvasStore.writeFile({
              agentId: compositeKey,
              path: relPath,
              text: input.content,
            });
          }
          const savedLib = await assetStore
            .saveFromWorkspaceFile(canvasStore, {
              agentId: compositeKey,
              path: relPath,
              name: input.title,
            })
            .catch(() => null);
          if (input.deliverToCanvas !== false) {
            const snap = await canvasStore.getCanvasState(compositeKey, input.projectId);
            const rawNodes = Array.isArray(snap.state?.nodes)
              ? (snap.state.nodes as Array<Record<string, unknown>>)
              : [];
            let maxX = 120;
            for (const node of rawNodes) {
              const pos = node.position as { x?: unknown } | undefined;
              if (typeof pos?.x === "number" && pos.x >= maxX) maxX = pos.x + 380;
            }
            const canvasNodeType =
              input.kind === "image"
                ? "image"
                : input.kind === "video"
                  ? "video"
                  : input.kind === "webpage"
                    ? "webpage"
                    : "artifact";
            const newNode = {
              id: `wf-out-${Date.now().toString(36)}`,
              type: canvasNodeType,
              position: { x: maxX, y: 120 },
              style: {
                width: 360,
                height: input.kind === "image" || input.kind === "video" ? 320 : 260,
              },
              data: {
                title: input.title,
                label: input.title,
                kind: input.kind,
                path: relPath,
                filePath: relPath,
                ...(savedLib?.id ? { assetId: savedLib.id } : {}),
                ...(input.content ? { text: input.content, content: input.content } : {}),
                source: "工作流产物",
                updatedAt: new Date().toISOString(),
              },
            };
            await canvasStore.patchCanvasState({
              agentId: compositeKey,
              ...(input.projectId ? { projectId: input.projectId } : {}),
              changes: { nodes: [...rawNodes, newNode] as never },
              base: snap.state,
              expectedRevision: snap.revision,
            });
          }
          return { path: relPath, ...(savedLib?.id ? { assetId: savedLib.id } : {}) };
        },
        writeWorkspaceFile: async (input) => {
          const cleanAgent = sanitizeSegment(input.agentId) ?? "default";
          const compositeKey = `${key}::${cleanAgent}`;
          await canvasStore.writeFile({
            agentId: compositeKey,
            path: input.path,
            text: input.content,
          });
          const savedLib = await assetStore
            .saveFromWorkspaceFile(canvasStore, {
              agentId: compositeKey,
              path: input.path,
              name: input.title || basename(input.path),
            })
            .catch(() => null);
          return { path: input.path, ...(savedLib?.id ? { assetId: savedLib.id } : {}) };
        },
        deliverChannelMessage:
          deps.deliverWorkflowChannelMessage ??
          (async (input) => {
            const cleanAgent = sanitizeSegment(input.targetBotId) ?? "default";
            const compositeKey = `${key}::${cleanAgent}`;
            const logRel = `workflows/channel-inbox-${Date.now().toString(36)}.md`;
            await canvasStore.writeFile({
              agentId: compositeKey,
              path: logRel,
              text: `# 来自工作流「${input.workflowName}」的同步消息\n\n${input.message}`,
            });
            return {
              delivered: true,
              summary: `已同步发送给助手「${cleanAgent}」（留档：${logRel}）`,
            };
          }),
        deliverNotificationChannels: async (input) => {
          const summaries: string[] = [];
          const errors: string[] = [];
          for (const channelId of input.channelIds) {
            const channel = notificationChannelStore.getDecrypted(key, channelId);
            if (!channel) {
              errors.push(`找不到渠道 ${channelId}`);
              continue;
            }
            if (!channel.enabled) {
              errors.push(`渠道「${channel.name}」已停用`);
              continue;
            }
            try {
              const res = await deliverToNotificationChannel(
                channel,
                {
                  title: input.title,
                  message: input.message,
                  workflowName: input.workflowName,
                  runId: input.runId,
                },
                deps.notificationFetch,
              );
              summaries.push(res.summary);
            } catch (err) {
              errors.push(`${channel.name}：${err instanceof Error ? err.message : String(err)}`);
            }
          }
          const summaryParts = [...summaries];
          if (errors.length > 0 && summaries.length > 0) {
            summaryParts.push(`部分失败（${errors.join("；")}）`);
          }
          return {
            deliveredCount: summaries.length,
            summary: summaryParts.join("；") || errors.join("；") || "未发送任何消息",
            ...(errors.length > 0 ? { errors } : {}),
          };
        },
        ...(deps.sendWorkflowWebhook ? { sendWebhook: deps.sendWorkflowWebhook } : {}),
      });
      workflowRunners.set(key, runner);
    }
    return runner;
  };

  const requireActor = async (c: Context): Promise<Actor | null> => {
    const actor = await deps.sessionActor(c.req.raw);
    return actor;
  };

  const scopedAgentKey = (actor: Actor, rawAgentId: string): string | null => {
    const cleanAgent = sanitizeSegment(rawAgentId);
    const cleanSpace = sanitizeSegment(actor.spaceId);
    if (!cleanAgent || !cleanSpace) return null;
    return `${cleanSpace}::${cleanAgent}`;
  };

  // --- Projects ---
  app.get("/api/loom/agents/:agentId/projects", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const result = await canvasStore.listProjects(key);
      return c.json(result);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/agents/:agentId/projects", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = await c.req.json().catch(() => ({}));
      const title = isPlainObject(body) && typeof body.title === "string" ? body.title : undefined;
      const project = await canvasStore.createProject(key, title);
      return c.json(project, 201);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/agents/:agentId/projects/select", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = await c.req.json();
      const projectId =
        isPlainObject(body) && typeof body.projectId === "string" ? body.projectId : "";
      if (!projectId) return c.json({ ok: false, error: "projectId is required" }, 400);
      const result = await canvasStore.selectProject(key, projectId);
      return c.json(result);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.patch("/api/loom/agents/:agentId/projects/:projectId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = await c.req.json();
      const title = isPlainObject(body) && typeof body.title === "string" ? body.title : "";
      const project = await canvasStore.renameProject(key, c.req.param("projectId"), title);
      return c.json(project);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.delete("/api/loom/agents/:agentId/projects/:projectId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const result = await canvasStore.deleteProject(key, c.req.param("projectId"));
      return c.json(result);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  // --- Project Meta ---
  app.get("/api/loom/agents/:agentId/project-meta", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const projectId = c.req.query("projectId") || undefined;
      const meta = await canvasStore.getProjectMeta(key, projectId);
      return c.json(meta);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.patch("/api/loom/agents/:agentId/project-meta", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body)) return c.json({ ok: false, error: "Invalid body" }, 400);
      const { projectId, ...rest } = body;
      const patch = rest as Omit<LoomProjectMetaPatchInput, "serverId" | "agentId" | "projectId">;
      const meta = await canvasStore.updateProjectMeta(
        key,
        typeof projectId === "string" && projectId ? projectId : undefined,
        patch,
      );
      return c.json(meta);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  // --- Canvas State ---
  app.get("/api/loom/agents/:agentId/canvas/state", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const projectId = c.req.query("projectId") || undefined;
      const snapshot = await canvasStore.getCanvasState(key, projectId);
      return c.json(snapshot);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/agents/:agentId/canvas/revision", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const projectId = c.req.query("projectId") || undefined;
      const revision = await canvasStore.getCanvasRevision(key, projectId);
      return c.json({ revision });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/agents/:agentId/canvas/generate-text", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    if (!deps.runPersonalAssetPrompt) {
      return c.json({ error: "AI 后台生成能力暂不可用" }, 503);
    }

    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body) || typeof body.prompt !== "string" || !body.prompt.trim()) {
      return c.json({ error: "prompt is required" }, 400);
    }

    const prompt = body.prompt.trim();
    const outputKind = body.outputKind === "storyboard" ? "storyboard" : "text";
    const rawImages = Array.isArray(body.images) ? body.images.slice(0, 6) : [];
    const cleanAgent = sanitizeSegment(c.req.param("agentId")) ?? "default";
    const isBotAgent = cleanAgent !== "default" && !cleanAgent.startsWith("group-");
    const maxTokens = outputKind === "storyboard" ? 6000 : 4096;
    const timeoutMs = outputKind === "storyboard" ? 120_000 : 90_000;

    let tmpDir: string | null = null;
    const imagePaths: string[] = [];
    try {
      if (rawImages.length > 0) {
        tmpDir = join(engineDataRoot, "tmp-canvas-gen", randomUUID());
        mkdirSync(tmpDir, { recursive: true });
        for (let idx = 0; idx < rawImages.length; idx += 1) {
          const entry = rawImages[idx];
          if (!isPlainObject(entry) || typeof entry.base64 !== "string" || !entry.base64.trim()) {
            continue;
          }
          const rawB64 = entry.base64.includes(",") ? entry.base64.split(",").at(-1) ?? "" : entry.base64;
          const bytes = Buffer.from(rawB64, "base64");
          if (bytes.length === 0 || bytes.length > 6 * 1024 * 1024) continue;
          const mime = typeof entry.mimeType === "string" ? entry.mimeType.toLowerCase() : "";
          const nameExt =
            typeof entry.name === "string" ? extname(entry.name).toLowerCase() : "";
          const ext = mime.includes("jpeg") || mime.includes("jpg") || nameExt === ".jpg" || nameExt === ".jpeg"
            ? ".jpg"
            : mime.includes("webp") || nameExt === ".webp"
              ? ".webp"
              : mime.includes("gif") || nameExt === ".gif"
                ? ".gif"
                : ".png";
          const imgPath = join(tmpDir, `img-${idx}${ext}`);
          writeFileSync(imgPath, bytes);
          imagePaths.push(imgPath);
        }
      }

      const content = await deps.runPersonalAssetPrompt(
        { userId: actor.userId, spaceId: actor.spaceId },
        prompt,
        imagePaths.length > 0 ? imagePaths : undefined,
        {
          agentId: isBotAgent ? cleanAgent : undefined,
          executionMode: isBotAgent ? "agent" : "model",
          maxTokens,
          timeoutMs,
        },
      );
      return c.json({ content });
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : "生成失败" }, 500);
    } finally {
      if (tmpDir) {
        try {
          rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          // Ignore cleanup failure for temporary image files.
        }
      }
    }
  });

  app.patch("/api/loom/agents/:agentId/canvas/state", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body)) return c.json({ ok: false, error: "Invalid body" }, 400);
      const changes = (isPlainObject(body.changes) ? body.changes : {}) as LoomCanvasRecord;
      const base = (isPlainObject(body.base) ? body.base : {}) as LoomCanvasRecord;
      const expectedRevision =
        typeof body.expectedRevision === "number" ? body.expectedRevision : 0;
      const projectId =
        typeof body.projectId === "string" && body.projectId ? body.projectId : undefined;
      const result = await canvasStore.patchCanvasState({
        agentId: key,
        projectId,
        changes,
        base,
        expectedRevision,
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  // --- Workspace Files API ---
  const decodeJpegDataUrl = (raw: unknown): Buffer | null => {
    if (typeof raw !== "string") return null;
    const match = /^data:image\/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(raw.trim());
    if (!match?.[1]) return null;
    const buf = Buffer.from(match[1], "base64");
    if (buf.byteLength === 0 || buf.byteLength > 2 * 1024 * 1024) return null;
    return buf;
  };

  app.get("/api/loom/agents/:agentId/files", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawAgentId = c.req.param("agentId");
    const key = scopedAgentKey(actor, rawAgentId);
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const [files, thumbNames] = await Promise.all([
        canvasStore.listFiles(key),
        canvasStore.listThumbnailFileNames(key),
      ]);
      const encodedAgent = encodeURIComponent(rawAgentId);
      const enriched =
        thumbNames.size > 0
          ? files.map((file) => {
              const thumbFile = canvasStore.getThumbnailFileName(file.path, file.mtimeMs);
              if (!thumbNames.has(thumbFile)) return file;
              return {
                ...file,
                thumbnailUrl: `/api/loom/agents/${encodedAgent}/thumbnails/${thumbFile}`,
              };
            })
          : files;
      return c.json({ files: enriched });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/agents/:agentId/thumbnails/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.text("Unauthorized", 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.text("Invalid agentId", 400);
    const filename = c.req.param("filename") ?? "";
    try {
      const bytes = await canvasStore.readThumbnail(key, filename);
      if (!bytes) return c.text("Not Found", 404);
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          "content-type": "image/jpeg",
          "content-length": String(bytes.byteLength),
          "cache-control": "private, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return c.text(error instanceof Error ? error.message : "Error", mapLoomErrorStatus(error));
    }
  });

  app.put("/api/loom/agents/:agentId/thumbnails", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawAgentId = c.req.param("agentId");
    const key = scopedAgentKey(actor, rawAgentId);
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || typeof body.path !== "string") {
        return c.json({ ok: false, error: "path is required" }, 400);
      }
      const bytes = decodeJpegDataUrl(body.dataUrl);
      if (!bytes) return c.json({ ok: false, error: "Invalid thumbnail dataUrl" }, 400);
      let mtimeMs = typeof body.mtimeMs === "number" && Number.isFinite(body.mtimeMs) ? body.mtimeMs : 0;
      if (mtimeMs <= 0) {
        const info = await canvasStore.statFile(key, body.path);
        if (!info.exists) return c.json({ ok: false, error: "File not found" }, 404);
        mtimeMs = info.mtimeMs;
      }
      const fileName = await canvasStore.writeThumbnail(key, body.path, mtimeMs, bytes);
      const thumbnailUrl = `/api/loom/agents/${encodeURIComponent(rawAgentId)}/thumbnails/${fileName}`;
      return c.json({ ok: true, thumbnailUrl });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/agents/:agentId/files/stat", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const relPath = c.req.query("path") || "";
    try {
      const info = await canvasStore.statFile(key, relPath);
      return c.json(info);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/agents/:agentId/files/text", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const relPath = c.req.query("path") || "";
    try {
      const result = await canvasStore.readTextFile(key, relPath);
      return c.json(result);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/agents/:agentId/files", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || typeof body.path !== "string") {
        return c.json({ ok: false, error: "path is required" }, 400);
      }
      const saved = await canvasStore.writeFile({
        agentId: key,
        path: body.path,
        ...(typeof body.base64 === "string" ? { base64: body.base64 } : {}),
        ...(typeof body.text === "string" ? { text: body.text } : {}),
      });
      return c.json(saved);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.delete("/api/loom/agents/:agentId/files", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const relPath = c.req.query("path") || "";
    try {
      await canvasStore.deleteFile(key, relPath);
      return c.json({ ok: true });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  // --- Raw File Serving (GET & HEAD, replaces loom-file://agent/...) ---
  const serveAgentFile = async (c: Context, headOnly: boolean) => {
    const actor = await requireActor(c);
    if (!actor) return c.text("Unauthorized", 401);
    const agentId = c.req.param("agentId") ?? "";
    const key = scopedAgentKey(actor, agentId);
    if (!key) return c.text("Invalid agentId", 400);
    const prefix = `/api/loom/files/agent/${encodeURIComponent(agentId)}/`;
    const urlPath = new URL(c.req.url).pathname;
    const rawRel = urlPath.startsWith(prefix)
      ? urlPath
          .slice(prefix.length)
          .split("/")
          .map((seg) => decodeURIComponent(seg))
          .join("/")
      : "";
    if (!rawRel) return c.text("Not Found", 404);
    try {
      const absPath = await canvasStore.resolveSafeFilePath(key, rawRel);
      const info = await stat(absPath);
      if (!info.isFile()) return c.text("Not Found", 404);
      const pdfMode = !headOnly && absPath.toLowerCase().endsWith(".pdf") ? c.req.query("pdf") : undefined;
      if (pdfMode === "info") {
        const pdfInfo = await getPdfInfo(absPath, info, engineDataRoot);
        if (!pdfInfo) return c.json({ ok: false, error: "PDF rasterization unavailable" }, 501);
        return c.json({ ok: true, ...pdfInfo }, 200, {
          "cache-control": "private, max-age=3600",
        });
      }
      if (pdfMode === "page") {
        const page = Math.max(1, Number.parseInt(c.req.query("page") ?? "1", 10) || 1);
        const width = Number.parseInt(c.req.query("width") ?? "900", 10) || 900;
        const jpg = await renderPdfPage(absPath, info, engineDataRoot, page, width);
        if (!jpg) return c.text("PDF page render unavailable", 501);
        return new Response(new Uint8Array(jpg), {
          status: 200,
          headers: {
            "content-type": "image/jpeg",
            "content-length": String(jpg.byteLength),
            "cache-control": "private, max-age=86400, immutable",
          },
        });
      }
      const etag = `W/"${info.size}-${Math.trunc(info.mtimeMs)}"`;
      const headers = new Headers({
        "content-type": inferMimeType(absPath),
        "content-length": String(info.size),
        "last-modified": info.mtime.toUTCString(),
        etag,
        "cache-control": "no-cache",
      });
      if (headOnly) {
        return new Response(null, { status: 200, headers });
      }
      const ifNoneMatch = c.req.header("if-none-match");
      if (ifNoneMatch && (ifNoneMatch === "*" || ifNoneMatch.split(",").some((t) => t.trim() === etag))) {
        headers.delete("content-length");
        return new Response(null, { status: 304, headers });
      }
      const bytes = await readFile(absPath);
      return new Response(bytes, { status: 200, headers });
    } catch (error) {
      const status = mapLoomErrorStatus(error);
      return c.text(error instanceof Error ? error.message : "Error", status);
    }
  };

  app.get("/api/loom/files/agent/:agentId/*", (c) => serveAgentFile(c, false));
  app.on("HEAD", "/api/loom/files/agent/:agentId/*", (c) => serveAgentFile(c, true));

  // --- Personal Asset File Serving (replaces loom-file://personal-asset/...) ---
  const servePersonalAssetFile = async (c: Context) => {
    const actor = await requireActor(c);
    if (!actor) return c.text("Unauthorized", 401);
    const assetId = c.req.param("assetId") ?? "";
    const versionId = c.req.param("versionId");
    try {
      const store = getPersonalAssetStore(actor.spaceId);
      const { version, bytes } = store.content(assetId, versionId);
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          "content-type": version.mime || "application/octet-stream",
          "content-length": String(bytes.byteLength),
          "cache-control": "private, max-age=60",
        },
      });
    } catch (error) {
      return c.text(
        error instanceof Error ? error.message : "Not Found",
        mapLoomErrorStatus(error),
      );
    }
  };

  app.get("/api/loom/files/personal-asset/:assetId", servePersonalAssetFile);
  app.get("/api/loom/files/personal-asset/:assetId/:versionId", servePersonalAssetFile);


  // --- Media Generation & Config ---
  app.get("/api/loom/media/models", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    await mediaReady;
    return c.json(mediaService.getModels());
  });

  app.get("/api/loom/media/config", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    await mediaReady;
    try {
      const snapshot = await mediaService.getConfig(c.req.query("refresh") === "1");
      return c.json(snapshot);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/media/config", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    await mediaReady;
    try {
      const body = (await c.req.json()) as LoomMediaConfigSaveInput;
      const snapshot = await mediaService.saveConfig(body);
      return c.json(snapshot);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/media/test", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    await mediaReady;
    try {
      const body = (await c.req.json()) as LoomMediaTestInput;
      if (!body?.provider) {
        return c.json({ ok: false, message: "provider is required" }, 400);
      }
      const result = await mediaService.testProvider(body);
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/local-models/probe", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const result = await probeLocalModelServers();
    return c.json(result);
  });

  // --- CLI Provider Lifecycle Management ---
  const validCliActions = new Set<LoomCliActionKind>(["install", "update", "uninstall", "login"]);
  const canManageLocalCli = deps.canManageLocalCli ?? ((actor: Actor) => actor.isDeploymentOwner === true);

  app.get("/api/loom/cli-providers", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const checkUpdates = c.req.query("checkUpdates") === "1";
    const snapshot = await cliManager.listSnapshot({ checkUpdates });
    return c.json(snapshot);
  });

  app.post("/api/loom/cli-providers/:providerId/action", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!canManageLocalCli(actor)) {
      return c.json(
        { ok: false, error: "Only deployment owner can manage local CLI runtimes" },
        403,
      );
    }
    const providerId = c.req.param("providerId");
    if (!isLoomCliProviderId(providerId)) {
      return c.json({ ok: false, error: `Unknown CLI provider: ${providerId}` }, 400);
    }
    const body = await c.req.json().catch(() => null);
    const action = isPlainObject(body) && typeof body.action === "string" ? body.action.trim() : "";
    if (!validCliActions.has(action as LoomCliActionKind)) {
      return c.json(
        { ok: false, error: "action must be install, update, uninstall, or login" },
        400,
      );
    }
    try {
      const job = await cliManager.startAction(providerId, action as LoomCliActionKind);
      return c.json(job, 202);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/cli-providers/jobs/:jobId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const job = cliManager.getJob(c.req.param("jobId"));
    if (!job) return c.json({ ok: false, error: "CLI job not found" }, 404);
    return c.json(job);
  });

  app.post("/api/loom/cli-providers/jobs/:jobId/cancel", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!canManageLocalCli(actor)) {
      return c.json(
        { ok: false, error: "Only deployment owner can manage local CLI runtimes" },
        403,
      );
    }
    const job = cliManager.cancelJob(c.req.param("jobId"));
    if (!job) return c.json({ ok: false, error: "CLI job not found" }, 404);
    return c.json(job);
  });

  app.post("/api/loom/cli-providers/:providerId/config", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!canManageLocalCli(actor)) {
      return c.json(
        { ok: false, error: "Only deployment owner can manage local CLI runtimes" },
        403,
      );
    }
    const providerId = c.req.param("providerId");
    if (!isLoomCliProviderId(providerId)) {
      return c.json({ ok: false, error: `Unknown CLI provider: ${providerId}` }, 400);
    }
    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body)) {
      return c.json({ ok: false, error: "Invalid CLI config payload" }, 400);
    }
    try {
      const updated = await cliManager.saveConfig(providerId, body as LoomCliConfigSaveInput);
      return c.json(updated);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/cli-providers/credentials/:credentialId/enabled", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const credentialId = c.req.param("credentialId");
    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body) || typeof body.enabled !== "boolean") {
      return c.json({ ok: false, error: "enabled boolean is required" }, 400);
    }
    try {
      const result = await cliManager.setCredentialEnabled(credentialId, body.enabled);
      return c.json({ ok: true, ...result });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/media/generate", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    await mediaReady;
    try {
      const body = (await c.req.json()) as LoomMediaGenerateInput;
      const key = scopedAgentKey(actor, body.agentId || "");
      if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
      const task = await mediaService.generate({ ...body, agentId: key });
      return c.json({ ...task, agentId: body.agentId }, 202);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/media/tasks", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    await mediaReady;
    const rawAgentId = c.req.query("agentId") || "";
    const key = scopedAgentKey(actor, rawAgentId);
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const rawIds = c.req.query("taskIds") || "";
    const taskIds = rawIds
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const includeDone = c.req.query("includeDone") !== "0";
    try {
      const result = await mediaService.listTasks({
        agentId: key,
        ...(taskIds.length > 0 ? { taskIds } : {}),
        includeDone,
      });
      return c.json({
        tasks: result.tasks.map((task) => ({ ...task, agentId: rawAgentId })),
      });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  // --- Personal Assets ---
  const personalAssetThumbDir = (spaceId: string): string => {
    const safeSpace = sanitizeSegment(spaceId) ?? "default";
    return join(engineDataRoot, "personal-asset-thumbs", safeSpace);
  };
  const personalAssetThumbFileName = (assetId: string, revision: number): string | null => {
    const safeId = sanitizeSegment(assetId);
    if (!safeId) return null;
    const rev = Math.max(0, Math.floor(Number.isFinite(revision) ? revision : 0));
    return `${safeId}-r${rev}.jpg`;
  };

  app.get("/api/loom/personal-assets", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const store = getPersonalAssetStore(actor.spaceId);
      const analysisStates = store.listAnalysisStates();
      const thumbDir = personalAssetThumbDir(actor.spaceId);
      const thumbNames = await readdir(thumbDir).catch(() => [] as string[]);
      const existingThumbs = new Set<string>(thumbNames.filter((n) => n.endsWith(".jpg")));
      const rawAssets = store.list();
      const assets =
        existingThumbs.size > 0
          ? rawAssets.map((asset) => {
              const fileName = personalAssetThumbFileName(asset.id, asset.revision);
              if (!fileName || !existingThumbs.has(fileName)) return asset;
              return {
                ...asset,
                thumbnailUrl: `/api/loom/personal-assets/${encodeURIComponent(asset.id)}/thumbnail/${encodeURIComponent(fileName)}`,
              };
            })
          : rawAssets;
      return c.json({
        assets,
        spaces: store.listSpaces(),
        tags: store.listTags(rawAssets),
        settings: store.getSettings(),
        analysisStates,
        analysisByAssetId: analysisStates,
      });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/personal-assets/:id/thumbnail/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.text("Unauthorized", 401);
    const filename = c.req.param("filename") ?? "";
    if (!/^[a-zA-Z0-9._-]+-r\d+\.jpg$/.test(filename)) return c.text("Not Found", 404);
    const target = join(personalAssetThumbDir(actor.spaceId), filename);
    try {
      const bytes = await readFile(target);
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          "content-type": "image/jpeg",
          "content-length": String(bytes.byteLength),
          "cache-control": "private, max-age=31536000, immutable",
        },
      });
    } catch {
      return c.text("Not Found", 404);
    }
  });

  app.put("/api/loom/personal-assets/:id/thumbnail", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const assetId = c.req.param("id") ?? "";
    try {
      const body = await c.req.json();
      if (!isPlainObject(body)) return c.json({ ok: false, error: "Invalid body" }, 400);
      const bytes = decodeJpegDataUrl(body.dataUrl);
      if (!bytes) return c.json({ ok: false, error: "Invalid thumbnail dataUrl" }, 400);
      const revision =
        typeof body.revision === "number" && Number.isFinite(body.revision) ? body.revision : 1;
      const fileName = personalAssetThumbFileName(assetId, revision);
      if (!fileName) return c.json({ ok: false, error: "Invalid assetId" }, 400);
      const dir = personalAssetThumbDir(actor.spaceId);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, fileName), bytes);
      const prefix = `${sanitizeSegment(assetId)}-r`;
      for (const other of readdirSync(dir)) {
        if (other !== fileName && other.startsWith(prefix) && other.endsWith(".jpg")) {
          try {
            rmSync(join(dir, other), { force: true });
          } catch {
            // Ignore cleanup errors.
          }
        }
      }
      const thumbnailUrl = `/api/loom/personal-assets/${encodeURIComponent(assetId)}/thumbnail/${encodeURIComponent(fileName)}`;
      return c.json({ ok: true, thumbnailUrl });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const body = (await c.req.json()) as LoomPersonalAssetCreateInput;
      const store = getPersonalAssetStore(actor.spaceId);
      const asset = store.create(body);
      if (body.skipAutoAnalyze !== true) {
        getPersonalAssetAnalyzer(actor.spaceId)?.onAssetSaved(asset);
      }
      return c.json(asset, 201);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.patch("/api/loom/personal-assets/settings", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || typeof body.autoAnalyzeOnSave !== "boolean") {
        return c.json({ ok: false, error: "autoAnalyzeOnSave boolean is required" }, 400);
      }
      const store = getPersonalAssetStore(actor.spaceId);
      const settings = store.updateSettings({ autoAnalyzeOnSave: body.autoAnalyzeOnSave });
      return c.json({ settings });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.patch("/api/loom/personal-assets/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = (await c.req.json()) as LoomPersonalAssetPatchInput;
      const store = getPersonalAssetStore(actor.spaceId);
      const asset = store.patch(c.req.param("id"), body);
      return c.json(asset);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.delete("/api/loom/personal-assets", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      const ids =
        isPlainObject(body) && Array.isArray(body.ids)
          ? body.ids.filter((item): item is string => typeof item === "string")
          : [];
      const store = getPersonalAssetStore(actor.spaceId);
      const deleted = store.remove(ids);
      return c.json({ deleted });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets/save-from-workspace", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const body = await c.req.json();
      if (
        !isPlainObject(body) ||
        typeof body.agentId !== "string" ||
        typeof body.path !== "string"
      ) {
        return c.json({ ok: false, error: "agentId and path are required" }, 400);
      }
      const key = scopedAgentKey(actor, body.agentId);
      if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
      const store = getPersonalAssetStore(actor.spaceId);
      const asset = await store.saveFromWorkspaceFile(canvasStore, {
        agentId: key,
        path: body.path,
        ...(typeof body.name === "string" ? { name: body.name } : {}),
        ...(typeof body.spaceId === "string" ? { spaceId: body.spaceId } : {}),
        ...(typeof body.nodeId === "string" ? { nodeId: body.nodeId } : {}),
      });
      getPersonalAssetAnalyzer(actor.spaceId)?.onAssetSaved(asset);
      return c.json(asset);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets/use-in-workspace", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      if (
        !isPlainObject(body) ||
        typeof body.assetId !== "string" ||
        typeof body.agentId !== "string"
      ) {
        return c.json({ ok: false, error: "assetId and agentId are required" }, 400);
      }
      const key = scopedAgentKey(actor, body.agentId);
      if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
      const store = getPersonalAssetStore(actor.spaceId);
      const result = await store.useInWorkspace(canvasStore, {
        assetId: body.assetId,
        agentId: key,
        ...(typeof body.versionId === "string" ? { versionId: body.versionId } : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets/spaces", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || typeof body.name !== "string") {
        return c.json({ ok: false, error: "name is required" }, 400);
      }
      const store = getPersonalAssetStore(actor.spaceId);
      const spaces = store.saveSpace({
        ...(typeof body.id === "string" ? { id: body.id } : {}),
        name: body.name,
      });
      return c.json({ spaces });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.delete("/api/loom/personal-assets/spaces/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const store = getPersonalAssetStore(actor.spaceId);
      const spaces = store.deleteSpace(c.req.param("id"));
      return c.json({ spaces });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets/analyze-pending", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const analyzer = getPersonalAssetAnalyzer(actor.spaceId);
      if (!analyzer) {
        return c.json({ ok: false, error: "AI 分析服务未启用" }, 503);
      }
      const store = getPersonalAssetStore(actor.spaceId);
      let queued = 0;
      for (const asset of store.list()) {
        if (asset.deletedAt) continue;
        const hasSummary = Boolean(asset.description?.trim());
        const hasAiTags = Boolean(asset.aiTags && asset.aiTags.length > 0);
        if (!hasSummary && !hasAiTags) {
          analyzer.enqueue(asset.id, "metadata");
          queued += 1;
        }
      }
      return c.json({ ok: true, queued });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets/:id/analyze", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const analyzer = getPersonalAssetAnalyzer(actor.spaceId);
      if (!analyzer) {
        return c.json({ ok: false, error: "AI 分析服务未启用" }, 503);
      }
      const body = await c.req.json().catch(() => ({}));
      const kind: LoomPersonalAssetAnalysisKind =
        isPlainObject(body) && body.kind === "prompt" ? "prompt" : "metadata";
      const state = analyzer.enqueue(c.req.param("id"), kind);
      return c.json({ ok: true, state });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/personal-assets/lineage", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      const store = getPersonalAssetStore(actor.spaceId);
      const activeAssets = store
        .list()
        .filter((asset) => !asset.deletedAt && asset.kind !== "folder");
      const assetIdSet = new Set(activeAssets.map((a) => a.id));
      const assetByFilename = new Map<string, string>();
      for (const asset of activeAssets) {
        const latestName = asset.versions.at(-1)?.filename?.trim().toLowerCase();
        if (latestName && !assetByFilename.has(latestName)) {
          assetByFilename.set(latestName, asset.id);
        }
        const displayName = asset.name.trim().toLowerCase();
        if (displayName && !assetByFilename.has(displayName)) {
          assetByFilename.set(displayName, asset.id);
        }
      }

      const canvases: LibraryGraphCanvasLineage[] = [];
      const spaceDir = join(workspacesRoot, spaceKey);
      const entries = await readdir(spaceDir, { withFileTypes: true }).catch(() => []);
      const projectJobs: Array<{ agentKey: string; compositeKey: string; projId: string; projTitle: string }> = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const agentKey = sanitizeSegment(entry.name);
        if (!agentKey) continue;
        const compositeKey = `${spaceKey}::${agentKey}`;
        const summaries = listProjectSummaries(join(spaceDir, agentKey));
        for (const proj of summaries) {
          projectJobs.push({
            agentKey,
            compositeKey,
            projId: proj.id,
            projTitle: proj.title || proj.id,
          });
        }
      }

      const snapshots = await Promise.all(
        projectJobs.map(async (job) => ({
          job,
          snap: await canvasStore.getCanvasState(job.compositeKey, job.projId).catch(() => null),
        })),
      );

      for (const { job, snap } of snapshots) {
        const rawNodes = Array.isArray(snap?.state?.nodes) ? snap.state.nodes : [];
        const rawEdges = Array.isArray(snap?.state?.edges) ? snap.state.edges : [];
        const nodeToAssetId = new Map<string, string>();
        const fileIds = new Set<string>();

        for (const rawNode of rawNodes) {
          if (!isPlainObject(rawNode) || typeof rawNode.id !== "string") continue;
          const data = isPlainObject(rawNode.data) ? rawNode.data : null;
          if (!data) continue;
          let matchedId: string | undefined;
          if (typeof data.assetId === "string" && assetIdSet.has(data.assetId)) {
            matchedId = data.assetId;
          } else {
            const candidates = [
              typeof data.path === "string" ? basename(data.path) : "",
              typeof data.filePath === "string" ? basename(data.filePath) : "",
              typeof data.title === "string" ? data.title : "",
              typeof data.label === "string" ? data.label : "",
            ];
            for (const rawName of candidates) {
              const key = rawName.trim().toLowerCase();
              if (key && assetByFilename.has(key)) {
                matchedId = assetByFilename.get(key);
                break;
              }
            }
          }
          if (matchedId) {
            nodeToAssetId.set(rawNode.id, matchedId);
            fileIds.add(matchedId);
          }
        }

        const edges: Array<{ fromFileId: string; toFileId: string; label: string }> = [];
        for (const rawEdge of rawEdges) {
          if (!isPlainObject(rawEdge)) continue;
          const src =
            typeof rawEdge.source === "string" ? nodeToAssetId.get(rawEdge.source) : undefined;
          const dst =
            typeof rawEdge.target === "string" ? nodeToAssetId.get(rawEdge.target) : undefined;
          if (!src || !dst || src === dst) continue;
          const label =
            typeof rawEdge.label === "string" && rawEdge.label.trim()
              ? rawEdge.label.trim()
              : isPlainObject(rawEdge.data) &&
                  typeof rawEdge.data.label === "string" &&
                  rawEdge.data.label.trim()
                ? rawEdge.data.label.trim()
                : "画布关联";
          edges.push({ fromFileId: src, toFileId: dst, label });
        }

        if (fileIds.size >= 2 || edges.length > 0) {
          canvases.push({
            projectId: `${job.agentKey}:${job.projId}`,
            projectName: job.projTitle,
            fileIds: [...fileIds],
            edges,
          });
        }
      }

      const workflows = collectWorkflowLineageFromStore(getWorkflowStore(actor.spaceId));
      const lineage: LibraryGraphLineageData = { workflows, canvases };
      return c.json({ ok: true, lineage });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  // --- Figma Import ---
  app.post("/api/loom/figma/import-file", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      if (
        !isPlainObject(body) ||
        typeof body.agentId !== "string" ||
        typeof body.base64 !== "string"
      ) {
        return c.json({ ok: false, error: "agentId and base64 are required" }, 400);
      }
      const key = scopedAgentKey(actor, body.agentId);
      if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
      const workspaceRoot = canvasStore.getAgentWorkspaceRoot(key);
      const result = await importFigmaFromBytes(Buffer.from(body.base64, "base64"), {
        workspaceRoot,
        filename: typeof body.filename === "string" ? body.filename : "design.fig",
        ...(typeof body.notes === "string" ? { notes: body.notes } : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  // --- Inspiration Hub (Gallery & Daily Report) ---
  app.get("/api/loom/inspiration/gallery/search", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const q = c.req.query("q");
      const source = c.req.query("source");
      const model = c.req.query("model");
      const tag = c.req.query("tag");
      const purpose = c.req.query("purpose");
      const style = c.req.query("style");
      const aspect = c.req.query("aspect");
      const sortRaw = c.req.query("sort");
      const seedRaw = c.req.query("seed");
      const cursor = c.req.query("cursor");
      const limitRaw = c.req.query("limit");
      const seed = seedRaw !== undefined && seedRaw !== "" ? Number(seedRaw) : undefined;
      const limit = limitRaw !== undefined && limitRaw !== "" ? Number(limitRaw) : undefined;
      const result = await inspirationService.searchGallery({
        ...(q ? { q } : {}),
        ...(source ? { source } : {}),
        ...(model ? { model } : {}),
        ...(tag ? { tag } : {}),
        ...(purpose ? { purpose } : {}),
        ...(style ? { style } : {}),
        ...(aspect ? { aspect } : {}),
        ...(sortRaw === "random" || sortRaw === "latest" ? { sort: sortRaw } : {}),
        ...(seed !== undefined && Number.isInteger(seed) ? { seed } : {}),
        ...(cursor ? { cursor } : {}),
        ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/gallery/facets", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const q = c.req.query("q");
      const source = c.req.query("source");
      const model = c.req.query("model");
      const tag = c.req.query("tag");
      const purpose = c.req.query("purpose");
      const style = c.req.query("style");
      const aspect = c.req.query("aspect");
      const result = inspirationService.getGalleryFacets({
        ...(q ? { q } : {}),
        ...(source ? { source } : {}),
        ...(model ? { model } : {}),
        ...(tag ? { tag } : {}),
        ...(purpose ? { purpose } : {}),
        ...(style ? { style } : {}),
        ...(aspect ? { aspect } : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/gallery/item/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const rawId = decodeURIComponent(c.req.param("id"));
      if (rawId.startsWith("jimeng:")) {
        const detail = await inspirationService.getJimengDetail(rawId.slice("jimeng:".length));
        return c.json({ item: detail.item, origin: "jimeng" });
      }
      const item = inspirationService.getGalleryItem(rawId);
      if (!item) return c.json({ ok: false, error: "找不到该灵感条目" }, 404);
      return c.json({ item, origin: "local" });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/inspiration/gallery/collect/status", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    return c.json(inspirationService.getCollectStatus());
  });

  app.post("/api/loom/inspiration/gallery/collect/start", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    return c.json(inspirationService.startCollect());
  });

  app.post("/api/loom/inspiration/gallery/collect/pause", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    return c.json(inspirationService.pauseCollect());
  });

  app.post("/api/loom/inspiration/gallery/safety", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body)) return c.json({ ok: false, error: "Invalid body" }, 400);
      const result = inspirationService.updateSafety({
        ...(Array.isArray(body.hide)
          ? { hide: body.hide.filter((x): x is string => typeof x === "string") }
          : {}),
        ...(Array.isArray(body.unhide)
          ? { unhide: body.unhide.filter((x): x is string => typeof x === "string") }
          : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/image-data", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || typeof body.url !== "string" || !body.url.trim()) {
        return c.json({ ok: false, error: "url is required" }, 400);
      }
      const result = await inspirationService.fetchOriginalImage({
        url: body.url.trim(),
        ...(typeof body.itemId === "string" ? { itemId: body.itemId } : {}),
        ...(typeof body.itemType === "number" ? { itemType: body.itemType } : {}),
        ...(typeof body.index === "number" ? { index: body.index } : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/add-to-canvas", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body)) {
        return c.json({ ok: false, error: "Invalid JSON body" }, 400);
      }
      const rawAgentId = typeof body.agentId === "string" ? body.agentId.trim() : "";
      const key = scopedAgentKey(actor, rawAgentId);
      if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
      const projectId =
        typeof body.projectId === "string" && body.projectId.trim()
          ? body.projectId.trim()
          : undefined;
      const title =
        typeof body.title === "string" && body.title.trim() ? body.title.trim() : "灵感参考图";
      const promptText = typeof body.prompt === "string" ? body.prompt.trim() : "";
      const sourceLabel = typeof body.source === "string" ? body.source.trim() : "";
      const cardKind = body.cardKind === "browser" ? "browser" : "image";
      const browserUrl =
        typeof body.browserUrl === "string" && /^https?:\/\//i.test(body.browserUrl.trim())
          ? body.browserUrl.trim()
          : undefined;

      // Live website inspiration → create a real interactive Browser Canvas Card
      if (cardKind === "browser" && browserUrl) {
        const cardW = 640;
        const cardH = 460;
        const cardId = `insp-web-${randomUUID().slice(0, 8)}`;

        const patchBrowserCard = async (retry: boolean): Promise<void> => {
          const snap = await canvasStore.getCanvasState(key, projectId);
          const state = snap.state ?? {};
          const existingImages = Array.isArray(state.workbenchImages)
            ? (state.workbenchImages as Array<Record<string, unknown>>)
            : [];
          const existingBasicNodes = Array.isArray(state.workbenchBasicNodes)
            ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
            : [];

          const { x: posX, y: posY } = computeMoodboardPlacement(
            { images: existingImages, basicNodes: existingBasicNodes },
            { width: cardW, height: cardH },
          );

          const nextBasicNodes = [
            ...existingBasicNodes,
            {
              id: cardId,
              kind: "browser",
              x: posX,
              y: posY,
              width: cardW,
              height: cardH,
              title: title.slice(0, 64),
              browserUrl,
              browserTitle: title.slice(0, 64),
              browserMode: "desktop",
              ...(promptText ? { text: promptText } : {}),
              chatSyncZone: "moodboard",
            },
          ];

          try {
            await canvasStore.patchCanvasState({
              agentId: key,
              ...(projectId ? { projectId } : {}),
              changes: {
                workbenchBasicNodes:
                  nextBasicNodes as unknown as LoomCanvasRecord["workbenchBasicNodes"],
              },
              base: {
                ...(state.workbenchBasicNodes !== undefined
                  ? { workbenchBasicNodes: state.workbenchBasicNodes }
                  : {}),
              },
              expectedRevision: snap.revision,
            });
          } catch (err) {
            if (retry) {
              await patchBrowserCard(false);
              return;
            }
            throw err;
          }
        };

        await patchBrowserCard(true);
        return c.json({
          cardId,
          cardKind: "browser" as const,
          browserUrl,
        });
      }

      if (typeof body.url !== "string" || !body.url.trim()) {
        return c.json({ ok: false, error: "url is required" }, 400);
      }

      const imgBuf = await inspirationService.getOriginalImageBuffer({
        url: body.url.trim(),
        ...(typeof body.fallbackUrl === "string" && body.fallbackUrl.trim()
          ? { fallbackUrl: body.fallbackUrl.trim() }
          : {}),
        ...(typeof body.itemId === "string" ? { itemId: body.itemId } : {}),
        ...(typeof body.itemType === "number" ? { itemType: body.itemType } : {}),
        ...(typeof body.index === "number" ? { index: body.index } : {}),
      });
      const lowerMime = imgBuf.contentType.toLowerCase();
      const ext = lowerMime.includes("png")
        ? "png"
        : lowerMime.includes("webp")
          ? "webp"
          : lowerMime.includes("gif")
            ? "gif"
            : "jpg";
      const relPath = `assets/inspiration-${Date.now()}-${randomUUID().slice(0, 6)}.${ext}`;
      const workspaceRoot = canvasStore.getAgentWorkspaceRoot(key);
      const absTarget = resolve(workspaceRoot, relPath);
      mkdirSync(dirname(absTarget), { recursive: true });
      writeFileSync(absTarget, imgBuf.body);

      const dims = imageSizeOfBytes(imgBuf.body) ?? { width: 1024, height: 1024 };
      const ratioCandidates: Array<[number, string]> = [
        [1, "1:1"],
        [2 / 3, "2:3"],
        [3 / 2, "3:2"],
        [3 / 4, "3:4"],
        [4 / 3, "4:3"],
        [4 / 5, "4:5"],
        [5 / 4, "5:4"],
        [9 / 16, "9:16"],
        [16 / 9, "16:9"],
        [21 / 9, "21:9"],
      ];
      const aspectRatio = dims.width / dims.height;
      let ratio = "1:1";
      let minDiff = Infinity;
      for (const [val, label] of ratioCandidates) {
        const diff = Math.abs(aspectRatio - val);
        if (diff < minDiff) {
          minDiff = diff;
          ratio = label;
        }
      }

      const scale = Math.min(1, 462 / dims.width, 360 / dims.height);
      const cardW = Math.round(dims.width * scale);
      const cardH = Math.round(dims.height * scale);
      const cardId = `insp-img-${randomUUID().slice(0, 8)}`;
      const src = `/api/loom/files/agent/${encodeURIComponent(rawAgentId)}/${relPath
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`;

      const patchCard = async (retry: boolean): Promise<void> => {
        const snap = await canvasStore.getCanvasState(key, projectId);
        const state = snap.state ?? {};
        const existingImages = Array.isArray(state.workbenchImages)
          ? (state.workbenchImages as Array<Record<string, unknown>>)
          : [];
        const existingBasicNodes = Array.isArray(state.workbenchBasicNodes)
          ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
          : [];

        const { x: posX, y: posY } = computeMoodboardPlacement(
          { images: existingImages, basicNodes: existingBasicNodes },
          { width: cardW, height: cardH },
        );

        const nextImages = [
          ...existingImages,
          {
            id: cardId,
            name: title.slice(0, 64),
            path: relPath,
            src,
            x: posX,
            y: posY,
            naturalWidth: dims.width,
            naturalHeight: dims.height,
            ratio,
            status: "ready",
            chatSyncZone: "moodboard",
            ...(promptText
              ? {
                  prompt: promptText,
                  generationDraft: {
                    prompt: promptText,
                    models: [],
                    ratios: [ratio],
                    resolution: "2K",
                    count: 1,
                    references: [],
                  },
                }
              : {}),
            ...(sourceLabel ? { source: sourceLabel } : {}),
          },
        ];

        try {
          await canvasStore.patchCanvasState({
            agentId: key,
            ...(projectId ? { projectId } : {}),
            changes: {
              workbenchImages: nextImages as unknown as LoomCanvasRecord["workbenchImages"],
            },
            base: {
              ...(state.workbenchImages !== undefined
                ? { workbenchImages: state.workbenchImages }
                : {}),
            },
            expectedRevision: snap.revision,
          });
        } catch (err) {
          if (retry) {
            await patchCard(false);
            return;
          }
          throw err;
        }
      };

      await patchCard(true);
      return c.json({
        cardId,
        cardKind: "image" as const,
        relPath,
        src,
        width: dims.width,
        height: dims.height,
        contentType: imgBuf.contentType,
      });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/thumbs/gallery", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const targetUrl = c.req.query("url")?.trim();
    if (!targetUrl) return c.json({ ok: false, error: "url is required" }, 400);
    try {
      const resolved = await inspirationService.resolveThumb("gallery", targetUrl);
      if (!resolved) return c.json({ ok: false, error: "Thumbnail unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/inspiration/thumbs/:kind/:key", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const kind = c.req.param("kind");
    if (kind !== "gallery" && kind !== "jimeng" && kind !== "daily-report") {
      return c.json({ ok: false, error: "Invalid thumb kind" }, 400);
    }
    const key = decodeURIComponent(c.req.param("key"));
    try {
      const resolved = await inspirationService.resolveThumb(kind, key);
      if (!resolved) return c.json({ ok: false, error: "Thumbnail unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/inspiration/news/feed", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const catRaw = c.req.query("category");
      const category =
        catRaw === "design" || catRaw === "ai" || catRaw === "all" ? catRaw : undefined;
      const sourceId = c.req.query("sourceId")?.trim() || undefined;
      const q = c.req.query("q")?.trim() || undefined;
      const limitRaw = c.req.query("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      return c.json(
        inspirationService.getNewsFeed({
          ...(category ? { category } : {}),
          ...(sourceId ? { sourceId } : {}),
          ...(q ? { q } : {}),
          ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
        }),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/news/refresh", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json().catch(() => ({}));
      const catRaw = isPlainObject(body) ? body.category : undefined;
      const category =
        catRaw === "design" || catRaw === "ai" || catRaw === "all" ? catRaw : undefined;
      const sourceId =
        isPlainObject(body) && typeof body.sourceId === "string" && body.sourceId.trim()
          ? body.sourceId.trim()
          : undefined;
      const q =
        isPlainObject(body) && typeof body.q === "string" && body.q.trim()
          ? body.q.trim()
          : undefined;
      const limit =
        isPlainObject(body) && typeof body.limit === "number" && Number.isFinite(body.limit)
          ? body.limit
          : undefined;
      const result = await inspirationService.refreshNewsFeed({
        ...(category ? { category } : {}),
        ...(sourceId ? { sourceId } : {}),
        ...(q ? { q } : {}),
        ...(limit !== undefined ? { limit } : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/news/ai-digest", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const date = c.req.query("date")?.trim() || undefined;
      return c.json(inspirationService.getNativeAiDigest(date));
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/news/ai-digest/refresh", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json().catch(() => ({}));
      const date =
        isPlainObject(body) && typeof body.date === "string" && body.date.trim()
          ? body.date.trim()
          : undefined;
      return c.json(await inspirationService.refreshNativeAiDigest(date));
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/web/search", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const scopeRaw = c.req.query("scope");
      const scope =
        scopeRaw === "full-site" || scopeRaw === "module" || scopeRaw === "all"
          ? scopeRaw
          : undefined;
      const carrierRaw = c.req.query("carrier");
      const carrier =
        carrierRaw === "live-page" || carrierRaw === "screenshot" || carrierRaw === "all"
          ? carrierRaw
          : undefined;
      const category = c.req.query("category")?.trim() || undefined;
      const style = c.req.query("style")?.trim() || undefined;
      const sourceId = c.req.query("sourceId")?.trim() || undefined;
      const q = c.req.query("q")?.trim() || undefined;
      const sortRaw = c.req.query("sort");
      const sort = sortRaw === "random" ? "random" : sortRaw === "latest" ? "latest" : undefined;
      const seedRaw = c.req.query("seed");
      const seed = seedRaw ? Number(seedRaw) : undefined;
      const offsetRaw = c.req.query("offset");
      const offset = offsetRaw ? Number(offsetRaw) : undefined;
      const limitRaw = c.req.query("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      return c.json(
        inspirationService.searchWebInspiration({
          ...(scope ? { scope } : {}),
          ...(carrier ? { carrier } : {}),
          ...(category ? { category } : {}),
          ...(style ? { style } : {}),
          ...(sourceId ? { sourceId } : {}),
          ...(q ? { q } : {}),
          ...(sort ? { sort } : {}),
          ...(seed !== undefined && Number.isFinite(seed) ? { seed } : {}),
          ...(offset !== undefined && Number.isFinite(offset) ? { offset } : {}),
          ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
        }),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/web/refresh", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json().catch(() => ({}));
      const scopeRaw = isPlainObject(body) ? body.scope : undefined;
      const scope =
        scopeRaw === "full-site" || scopeRaw === "module" || scopeRaw === "all"
          ? scopeRaw
          : undefined;
      const carrierRaw = isPlainObject(body) ? body.carrier : undefined;
      const carrier =
        carrierRaw === "live-page" || carrierRaw === "screenshot" || carrierRaw === "all"
          ? carrierRaw
          : undefined;
      const category =
        isPlainObject(body) && typeof body.category === "string" && body.category.trim()
          ? body.category.trim()
          : undefined;
      const style =
        isPlainObject(body) && typeof body.style === "string" && body.style.trim()
          ? body.style.trim()
          : undefined;
      const sourceId =
        isPlainObject(body) && typeof body.sourceId === "string" && body.sourceId.trim()
          ? body.sourceId.trim()
          : undefined;
      const q =
        isPlainObject(body) && typeof body.q === "string" && body.q.trim()
          ? body.q.trim()
          : undefined;
      const sortRaw = isPlainObject(body) ? body.sort : undefined;
      const sort = sortRaw === "random" ? "random" : sortRaw === "latest" ? "latest" : undefined;
      const seed =
        isPlainObject(body) && typeof body.seed === "number" && Number.isFinite(body.seed)
          ? body.seed
          : undefined;
      const limit =
        isPlainObject(body) && typeof body.limit === "number" && Number.isFinite(body.limit)
          ? body.limit
          : undefined;
      return c.json(
        await inspirationService.refreshWebInspiration({
          ...(scope ? { scope } : {}),
          ...(carrier ? { carrier } : {}),
          ...(category ? { category } : {}),
          ...(style ? { style } : {}),
          ...(sourceId ? { sourceId } : {}),
          ...(q ? { q } : {}),
          ...(sort ? { sort } : {}),
          ...(seed !== undefined ? { seed } : {}),
          ...(limit !== undefined ? { limit } : {}),
        }),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/web/image/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const filename = decodeURIComponent(c.req.param("filename"));
    try {
      const resolved = await inspirationService.getWebInspirationImage(filename);
      if (!resolved) return c.json({ ok: false, error: "Web inspiration image unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/inspiration/brand/search", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const category = c.req.query("category")?.trim() || undefined;
      const style = c.req.query("style")?.trim() || undefined;
      const sourceId = c.req.query("sourceId")?.trim() || undefined;
      const q = c.req.query("q")?.trim() || undefined;
      const sortRaw = c.req.query("sort");
      const sort = sortRaw === "random" ? "random" : sortRaw === "latest" ? "latest" : undefined;
      const seedRaw = c.req.query("seed");
      const seed = seedRaw ? Number(seedRaw) : undefined;
      const offsetRaw = c.req.query("offset");
      const offset = offsetRaw ? Number(offsetRaw) : undefined;
      const limitRaw = c.req.query("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      return c.json(
        inspirationService.searchBrandInspiration({
          ...(category ? { category } : {}),
          ...(style ? { style } : {}),
          ...(sourceId ? { sourceId } : {}),
          ...(q ? { q } : {}),
          ...(sort ? { sort } : {}),
          ...(seed !== undefined && Number.isFinite(seed) ? { seed } : {}),
          ...(offset !== undefined && Number.isFinite(offset) ? { offset } : {}),
          ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
        }),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/brand/refresh", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json().catch(() => ({}));
      const category =
        isPlainObject(body) && typeof body.category === "string" && body.category.trim()
          ? body.category.trim()
          : undefined;
      const style =
        isPlainObject(body) && typeof body.style === "string" && body.style.trim()
          ? body.style.trim()
          : undefined;
      const sourceId =
        isPlainObject(body) && typeof body.sourceId === "string" && body.sourceId.trim()
          ? body.sourceId.trim()
          : undefined;
      const q =
        isPlainObject(body) && typeof body.q === "string" && body.q.trim()
          ? body.q.trim()
          : undefined;
      const sortRaw = isPlainObject(body) ? body.sort : undefined;
      const sort = sortRaw === "random" ? "random" : sortRaw === "latest" ? "latest" : undefined;
      const seed =
        isPlainObject(body) && typeof body.seed === "number" && Number.isFinite(body.seed)
          ? body.seed
          : undefined;
      const limit =
        isPlainObject(body) && typeof body.limit === "number" && Number.isFinite(body.limit)
          ? body.limit
          : undefined;
      return c.json(
        await inspirationService.refreshBrandInspiration({
          ...(category ? { category } : {}),
          ...(style ? { style } : {}),
          ...(sourceId ? { sourceId } : {}),
          ...(q ? { q } : {}),
          ...(sort ? { sort } : {}),
          ...(seed !== undefined ? { seed } : {}),
          ...(limit !== undefined ? { limit } : {}),
        }),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/brand/image/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const filename = decodeURIComponent(c.req.param("filename"));
    try {
      const resolved = await inspirationService.getBrandInspirationImage(filename);
      if (!resolved) return c.json({ ok: false, error: "Brand inspiration image unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/marketplace/icon/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const filename = decodeURIComponent(c.req.param("filename"));
    try {
      const resolved = await pluginMarketplaceMirror.loadIcon(filename);
      if (!resolved) return c.json({ ok: false, error: "Marketplace icon unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/official-skills/catalog", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const forceRefresh = c.req.query("refresh") === "1";
    try {
      const snapshot = await officialSkillsMirror.loadCatalog({ forceRefresh });
      if (!snapshot) {
        return c.json({ ok: false, error: "Official skills catalog unavailable" }, 503);
      }
      return c.json({
        ok: true,
        items: snapshot.items,
        totalCount: snapshot.items.length,
        updatedAt: snapshot.updatedAt,
        source: snapshot.source,
      });
    } catch (error) {
      return jsonError(c, error, 500);
    }
  });

  app.get("/api/loom/official-skills/preview/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const filename = decodeURIComponent(c.req.param("filename"));
    try {
      const resolved = await officialSkillsMirror.loadPreview(filename);
      if (!resolved) return c.json({ ok: false, error: "Official skill preview unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=86400",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/official-skills/md/:slug", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const slug = decodeURIComponent(c.req.param("slug"));
    try {
      const resolved = await officialSkillsMirror.loadMarkdown(slug);
      if (!resolved) return c.json({ ok: false, error: "Official skill markdown unavailable" }, 404);
      return new Response(resolved.content, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Loom-Skill-Source": resolved.source,
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  // Streaming Range + on-demand local disk-cache video proxy for curated inspiration MP4s.
  // Strips Referer (fixes 403 hotlink blocks on BunnyCDN/details.so) and caches viewed videos
  // locally so subsequent hover previews and detail playback start in 0ms.
  const ALLOWED_VIDEO_HOSTS = new Set([
    "posts.design",
    "www.posts.design",
    "inspiration-library.b-cdn.net",
    "pub-1e5b4001b36b47e28e6a2fb775966a79.r2.dev",
    "v.bentogrids.com",
  ]);
  const videoCacheDir = join(inspirationService.inspirationDir, "video-cache");
  const videoCacheInflight = new Set<string>();
  const VIDEO_PROXY_UA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  app.get("/api/loom/inspiration/media/video", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawUrl = c.req.query("url")?.trim() ?? "";
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return c.json({ ok: false, error: "Invalid video url" }, 400);
    }
    if (
      (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
      !ALLOWED_VIDEO_HOSTS.has(parsed.hostname.toLowerCase()) ||
      !/\.(?:mp4|webm)$/i.test(parsed.pathname)
    ) {
      return c.json({ ok: false, error: "Video host not allowed" }, 403);
    }

    const ext = parsed.pathname.toLowerCase().endsWith(".webm") ? "webm" : "mp4";
    const contentType = ext === "webm" ? "video/webm" : "video/mp4";
    const cacheKey = `${createHash("sha1").update(parsed.toString()).digest("hex").slice(0, 24)}.${ext}`;
    const diskPath = join(videoCacheDir, cacheKey);
    const rangeHeader = c.req.header("range");
    const MAX_VIDEO_CACHE_BYTES = 32 * 1024 * 1024;

    // 1. Fast path: serve directly from local disk cache with exact HTTP Range support (0ms SSD)
    try {
      const info = await stat(diskPath);
      if (info.isFile() && info.size > 0) {
        const size = info.size;
        if (rangeHeader) {
          const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
          if (m) {
            const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2] || 0));
            const end = m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
            if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && end < size) {
              const stream = Readable.toWeb(createReadStream(diskPath, { start, end })) as ReadableStream;
              return new Response(stream, {
                status: 206,
                headers: {
                  "Content-Type": contentType,
                  "Content-Length": String(end - start + 1),
                  "Content-Range": `bytes ${start}-${end}/${size}`,
                  "Accept-Ranges": "bytes",
                  "Cache-Control": "public, max-age=31536000, immutable",
                },
              });
            }
          }
        }
        const stream = Readable.toWeb(createReadStream(diskPath)) as ReadableStream;
        return new Response(stream, {
          status: 200,
          headers: {
            "Content-Type": contentType,
            "Content-Length": String(size),
            "Accept-Ranges": "bytes",
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        });
      }
    } catch {
      // disk miss — stream upstream once
    }

    const persistStreamToDisk = (stream: ReadableStream<Uint8Array>, expectedBytes?: number) => {
      if (videoCacheInflight.has(cacheKey)) {
        void stream.cancel().catch(() => {});
        return;
      }
      videoCacheInflight.add(cacheKey);
      void (async () => {
        const tmpPath = `${diskPath}.tmp.${Date.now()}`;
        try {
          const reader = stream.getReader();
          const chunks: Buffer[] = [];
          let total = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > MAX_VIDEO_CACHE_BYTES) {
              await reader.cancel();
              return;
            }
            chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
          }
          if (total === 0) return;
          if (expectedBytes && expectedBytes > 0 && total !== expectedBytes) return;
          await mkdir(videoCacheDir, { recursive: true });
          await writeFile(tmpPath, Buffer.concat(chunks, total));
          await rename(tmpPath, diskPath);
        } catch {
          await unlink(tmpPath).catch(() => {});
        } finally {
          videoCacheInflight.delete(cacheKey);
        }
      })();
    };

    const fillCacheAfterClient = () => {
      if (videoCacheInflight.has(cacheKey) || existsSync(diskPath)) return;
      videoCacheInflight.add(cacheKey);
      void (async () => {
        const tmpPath = `${diskPath}.tmp.${Date.now()}`;
        try {
          const fullRes = await fetch(parsed.toString(), {
            signal: AbortSignal.timeout(45_000),
            referrerPolicy: "no-referrer",
            headers: { "User-Agent": VIDEO_PROXY_UA },
          });
          if (!fullRes.ok) return;
          const cl = Number(fullRes.headers.get("content-length") || 0);
          if (cl > MAX_VIDEO_CACHE_BYTES) return;
          const buf = Buffer.from(await fullRes.arrayBuffer());
          if (buf.byteLength === 0 || buf.byteLength > MAX_VIDEO_CACHE_BYTES) return;
          await mkdir(videoCacheDir, { recursive: true });
          await writeFile(tmpPath, buf);
          await rename(tmpPath, diskPath);
        } catch {
          await unlink(tmpPath).catch(() => {});
        } finally {
          videoCacheInflight.delete(cacheKey);
        }
      })();
    };

    // 2. Single-stream upstream fetch (NO concurrent double-download starving first frame!)
    try {
      const upstream = await fetch(parsed.toString(), {
        signal: AbortSignal.timeout(25_000),
        referrerPolicy: "no-referrer",
        headers: {
          "User-Agent": VIDEO_PROXY_UA,
          ...(rangeHeader ? { Range: rangeHeader } : {}),
        },
      });
      if (!upstream.ok && upstream.status !== 206) {
        return c.json({ ok: false, error: `Upstream video error (${upstream.status})` }, 502);
      }

      const headers = new Headers();
      headers.set("Content-Type", upstream.headers.get("content-type") || contentType);
      headers.set("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
      const clRaw = upstream.headers.get("content-length");
      const clNum = clRaw ? Number(clRaw) : 0;
      if (clRaw) headers.set("Content-Length", clRaw);
      const cr = upstream.headers.get("content-range");
      if (cr) headers.set("Content-Range", cr);

      // Check if this single response already carries the entire file from byte 0 -> EOF
      const crFullMatch = cr ? /^bytes\s+0-(\d+)\/(\d+)$/i.exec(cr.trim()) : null;
      const isFullFromZero =
        upstream.status === 200 ||
        (crFullMatch !== null && Number(crFullMatch[1]) + 1 === Number(crFullMatch[2]));
      const expectedTotal = crFullMatch ? Number(crFullMatch[2]) : clNum;

      if (upstream.body && isFullFromZero && expectedTotal <= MAX_VIDEO_CACHE_BYTES && !videoCacheInflight.has(cacheKey)) {
        const [clientStream, diskStream] = upstream.body.tee();
        persistStreamToDisk(diskStream, expectedTotal || undefined);
        return new Response(clientStream, {
          status: upstream.status,
          headers,
        });
      }

      // Bounded Range probe: give 100% bandwidth to browser first, then gently cache after stream ends
      if (upstream.body && !videoCacheInflight.has(cacheKey)) {
        const reader = upstream.body.getReader();
        const passthrough = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const { done, value } = await reader.read();
              if (done) {
                controller.close();
                fillCacheAfterClient();
              } else {
                controller.enqueue(value);
              }
            } catch (err) {
              controller.error(err);
            }
          },
          cancel() {
            void reader.cancel().catch(() => {});
          },
        });
        return new Response(passthrough, {
          status: upstream.status,
          headers,
        });
      }

      return new Response(upstream.body, {
        status: upstream.status,
        headers,
      });
    } catch (error) {
      return jsonError(c, error, 500);
    }
  });

  app.get("/api/loom/inspiration/daily-report", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    latestDailyActor = { userId: actor.userId, spaceId: actor.spaceId };
    try {
      const kindRaw = c.req.query("kind");
      const kind: DailyReportKind | undefined = isDailyReportKind(kindRaw) ? kindRaw : undefined;
      const date = c.req.query("date");
      const version = c.req.query("version");
      return c.json(
        inspirationService.getDailyReport({
          ...(kind ? { kind } : {}),
          ...(date ? { date } : {}),
          ...(version ? { version } : {}),
        }),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.delete("/api/loom/inspiration/daily-report", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const date = c.req.query("date")?.trim();
      if (!date) return c.json({ ok: false, error: "date is required" }, 400);
      const kindRaw = c.req.query("kind");
      const kind: DailyReportKind | undefined = isDailyReportKind(kindRaw) ? kindRaw : undefined;
      const version = c.req.query("version")?.trim() || undefined;
      const deleted = inspirationService.deleteDailyReport({
        date,
        ...(kind ? { kind } : {}),
        ...(version ? { version } : {}),
      });
      if (!deleted) return c.json({ ok: false, error: "Report not found" }, 404);
      return c.json(deleted);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/daily-report/list", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const kindRaw = c.req.query("kind");
      const kind: DailyReportKind | undefined = isDailyReportKind(kindRaw) ? kindRaw : undefined;
      const limitRaw = c.req.query("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      return c.json(
        inspirationService.listDailyReports({
          ...(kind ? { kind } : {}),
          ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
        }),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/daily-report/generate", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    latestDailyActor = { userId: actor.userId, spaceId: actor.spaceId };
    try {
      const body = await c.req.json().catch(() => ({}));
      const kindRaw = isPlainObject(body) ? body.kind : undefined;
      const kind: DailyReportKind | undefined = isDailyReportKind(kindRaw) ? kindRaw : undefined;
      const date = isPlainObject(body) && typeof body.date === "string" ? body.date : undefined;
      const force = isPlainObject(body) && body.force === true;
      return c.json(
        inspirationService.generateDailyReport({
          ...(kind ? { kind } : {}),
          ...(date ? { date } : {}),
          force,
        }),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/daily-report/job/:jobId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const job = inspirationService.getDailyReportJobStatus(c.req.param("jobId"));
    if (!job) return c.json({ ok: false, error: "Job not found" }, 404);
    return c.json(job);
  });

  app.get("/api/loom/inspiration/daily-report/sources", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const kindRaw = c.req.query("kind");
    const kind: DailyReportKind = isDailyReportKind(kindRaw) ? kindRaw : "design";
    return c.json(inspirationService.getDailyReportSources(kind));
  });

  app.post("/api/loom/inspiration/daily-report/sources", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || !isDailyReportKind(body.kind)) {
        return c.json({ ok: false, error: "valid kind is required" }, 400);
      }
      const result = inspirationService.setDailyReportSources({
        kind: body.kind,
        ...(Array.isArray(body.disabled)
          ? { disabled: body.disabled.filter((x): x is string => typeof x === "string") }
          : {}),
        ...(Array.isArray(body.optedIn)
          ? { optedIn: body.optedIn.filter((x): x is string => typeof x === "string") }
          : {}),
        ...(isPlainObject(body.sources)
          ? { sources: body.sources as Record<string, boolean> }
          : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/daily-report/settings", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    return c.json(inspirationService.getDailyReportSettings());
  });

  app.post("/api/loom/inspiration/daily-report/settings", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || typeof body.enabled !== "boolean") {
        return c.json({ ok: false, error: "enabled boolean is required" }, 400);
      }
      const kind = isDailyReportKind(body.kind) ? body.kind : undefined;
      return c.json(
        inspirationService.updateDailyReportSettings({
          ...(kind ? { kind } : {}),
          enabled: body.enabled,
        }),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  // --- Workflows ---
  app.get("/api/loom/workflows", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const store = getWorkflowStore(actor.spaceId);
      return c.json({ workflows: store.listSummaries() });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/workflows", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = (await c.req.json()) as LoomWorkflowCreateInput;
      if (!isPlainObject(body) || typeof body.name !== "string") {
        return c.json({ ok: false, error: "name is required" }, 400);
      }
      const store = getWorkflowStore(actor.spaceId);
      const workflow = store.create(body);
      return c.json({ workflow }, 201);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/workflows/match", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json().catch(() => ({}));
      const message =
        isPlainObject(body) && typeof body.message === "string"
          ? body.message.trim().toLowerCase()
          : "";
      const store = getWorkflowStore(actor.spaceId);
      const matches: Array<{ workflowId: string; name: string; scenario: string; score: number }> =
        [];

      const tokenizeMatchTerms = (raw: string): Set<string> => {
        const lower = raw.toLowerCase();
        const terms = new Set<string>();
        for (const word of lower.split(/[\s,，。！？、；;:/()（）【】]+/)) {
          const w = word.trim();
          if (w.length >= 2) terms.add(w);
          // Generate 2-char shingles for CJK-heavy Chinese phrases without whitespace.
          if (w.length >= 2) {
            for (let i = 0; i <= w.length - 2; i++) {
              terms.add(w.slice(i, i + 2));
            }
          }
        }
        return terms;
      };

      if (message) {
        const msgTerms = tokenizeMatchTerms(message);
        for (const wf of store.list()) {
          const trigger = wf.nodes.find((n) => n.kind === "trigger");
          if (!trigger || trigger.config.triggerType !== "chat") continue;
          const scenario =
            typeof trigger.config.scenario === "string" ? trigger.config.scenario.trim() : "";
          if (!scenario) continue;
          const haystack = `${scenario} ${wf.name} ${wf.description}`.toLowerCase();
          let score = 0;
          if (haystack.includes(message)) score += 10;
          if (message.includes(wf.name.toLowerCase())) score += 8;
          const scenarioTerms = tokenizeMatchTerms(`${scenario} ${wf.name}`);
          let overlapCount = 0;
          for (const term of msgTerms) {
            if (scenarioTerms.has(term) || haystack.includes(term)) {
              overlapCount += 1;
            }
          }
          if (overlapCount >= 2) {
            score += overlapCount;
          }
          if (score > 0) {
            matches.push({ workflowId: wf.id, name: wf.name, scenario, score });
          }
        }
        matches.sort((a, b) => b.score - a.score);
      }
      return c.json({ ok: true, matches });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/workflows/runs/:runId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const store = getWorkflowStore(actor.spaceId);
      const run = store.getRun(c.req.param("runId"));
      if (!run) return c.json({ ok: false, error: "Workflow run not found" }, 404);
      return c.json({ run });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/workflows/runs/:runId/cancel", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const runner = getWorkflowRunner(actor.spaceId);
      const run = runner.cancelRun(c.req.param("runId"));
      return c.json({ run });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.post("/api/loom/workflows/runs/:runId/steps/:nodeId/rerun", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const body = await c.req.json().catch(() => ({}));
      const cascade = isPlainObject(body) && body.cascade === false ? false : true;
      const runner = getWorkflowRunner(actor.spaceId);
      const run = runner.rerunStep(c.req.param("runId"), c.req.param("nodeId"), cascade);
      return c.json({ run });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/workflows/runs/:runId/steps/:nodeId/approval", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const body = (await c.req.json().catch(() => ({}))) as LoomWorkflowApprovalSubmitInput;
      const runner = getWorkflowRunner(actor.spaceId);
      const run = runner.submitApproval(c.req.param("runId"), c.req.param("nodeId"), body);
      return c.json({ run });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/workflows/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const store = getWorkflowStore(actor.spaceId);
      const workflow = store.get(c.req.param("id"));
      if (!workflow) return c.json({ ok: false, error: "Workflow not found" }, 404);
      const runs = store.listRuns(workflow.id, 25);
      return c.json({ workflow, runs });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.patch("/api/loom/workflows/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = (await c.req.json()) as LoomWorkflowUpdateInput;
      const store = getWorkflowStore(actor.spaceId);
      const workflow = store.update(c.req.param("id"), body);
      return c.json({ workflow });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.delete("/api/loom/workflows/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const store = getWorkflowStore(actor.spaceId);
      const deleted = store.delete(c.req.param("id"));
      if (!deleted) return c.json({ ok: false, error: "Workflow not found" }, 404);
      return c.json({ ok: true, deleted: true });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/workflows/:id/runs", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const store = getWorkflowStore(actor.spaceId);
      return c.json({ runs: store.listRuns(c.req.param("id"), 25) });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/workflows/:id/runs", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const body = (await c.req.json().catch(() => ({}))) as LoomWorkflowRunStartInput;
      const runner = getWorkflowRunner(actor.spaceId);
      const run = runner.startRun(c.req.param("id"), body);
      return c.json({ run }, 201);
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.post("/api/loom/workflows/:id/webhook", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const store = getWorkflowStore(actor.spaceId);
      const workflow = store.get(c.req.param("id"));
      if (!workflow) return c.json({ ok: false, error: "Workflow not found" }, 404);

      const body = await c.req.json().catch(() => ({}));
      const triggerNode = workflow.nodes.find((n) => n.kind === "trigger");
      const expectedSecret =
        typeof triggerNode?.config.webhookSecret === "string"
          ? triggerNode.config.webhookSecret.trim()
          : "";
      if (expectedSecret) {
        const providedSecret =
          c.req.header("x-loom-webhook-secret")?.trim() ||
          (isPlainObject(body) && typeof body.secret === "string" ? body.secret.trim() : "");
        if (providedSecret !== expectedSecret) {
          return c.json({ ok: false, error: "Invalid webhook secret" }, 403);
        }
      }

      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const triggerInput =
        isPlainObject(body) && typeof body.input === "string"
          ? body.input
          : isPlainObject(body) && typeof body.message === "string"
            ? body.message
            : isPlainObject(body) && typeof body.text === "string"
              ? body.text
              : isPlainObject(body) && Object.keys(body).length > 0
                ? JSON.stringify(body)
                : undefined;

      const runner = getWorkflowRunner(actor.spaceId);
      const run = runner.startRun(workflow.id, {
        ...(triggerInput ? { triggerInput } : {}),
        agentId: isPlainObject(body) && typeof body.agentId === "string" ? body.agentId : "default",
        ...(isPlainObject(body) && typeof body.projectId === "string"
          ? { projectId: body.projectId }
          : {}),
      });
      return c.json({ ok: true, run }, 201);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  // --- Notification & Messaging Channels ---
  app.get("/api/loom/notification-channels", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
    return c.json({ channels: notificationChannelStore.list(spaceKey) });
  });

  app.post("/api/loom/notification-channels", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      const body = (await c.req.json()) as LoomNotificationChannelCreateInput;
      const channel = notificationChannelStore.create(spaceKey, body);
      return c.json({ channel }, 201);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.patch("/api/loom/notification-channels/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      const body = (await c.req.json()) as LoomNotificationChannelUpdateInput;
      const channel = notificationChannelStore.update(spaceKey, c.req.param("id"), body);
      return c.json({ channel });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.delete("/api/loom/notification-channels/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      notificationChannelStore.remove(spaceKey, c.req.param("id"));
      return c.json({ ok: true });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/notification-channels/:id/test", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
    const id = c.req.param("id");
    const decrypted = notificationChannelStore.getDecrypted(spaceKey, id);
    if (!decrypted) {
      return c.json({ ok: false, error: "找不到该消息渠道" }, 404);
    }
    try {
      const result = await deliverToNotificationChannel(
        decrypted,
        {
          title: "Loom 连通性测试",
          message: `你好！渠道「${decrypted.name}」已成功连接到 Loom 工作流，现在可以直接在通知节点中选择使用。`,
        },
        deps.notificationFetch,
      );
      const updated = notificationChannelStore.recordTestResult(spaceKey, id, "ok");
      return c.json({
        ok: true,
        summary: result.summary,
        channel: updated,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const updated = notificationChannelStore.recordTestResult(spaceKey, id, "error", message);
      return c.json({
        ok: false,
        error: message,
        channel: updated,
      });
    }
  });

  // --- Per-bot skill enable/disable map ---
  type BotSkillsStoreData = {
    spaces: Record<string, Record<string, string[]>>;
  };
  const botSkillsPath = join(deps.dataDir, "loom", "bot-skills.json");

  const sanitizeSkillNames = (names: unknown): string[] => {
    if (!Array.isArray(names)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of names) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
    return out;
  };

  const readBotSkillsStore = (): BotSkillsStoreData => {
    try {
      const raw = readFileSync(botSkillsPath, "utf8");
      const parsed = JSON.parse(raw) as { spaces?: unknown };
      if (!isPlainObject(parsed) || !isPlainObject(parsed.spaces)) {
        return { spaces: {} };
      }
      const spaces: Record<string, Record<string, string[]>> = {};
      for (const [spaceKey, spaceVal] of Object.entries(parsed.spaces)) {
        if (!isPlainObject(spaceVal)) continue;
        const botsMap: Record<string, string[]> = {};
        for (const [botId, skillList] of Object.entries(spaceVal)) {
          const cleanBot = sanitizeSegment(botId);
          if (!cleanBot) continue;
          const cleaned = sanitizeSkillNames(skillList);
          if (cleaned.length > 0) {
            botsMap[cleanBot] = cleaned;
          }
        }
        spaces[spaceKey] = botsMap;
      }
      return { spaces };
    } catch {
      return { spaces: {} };
    }
  };

  const writeBotSkillsStore = (store: BotSkillsStoreData): void => {
    mkdirSync(dirname(botSkillsPath), { recursive: true });
    writeFileSync(botSkillsPath, JSON.stringify(store, null, 2), "utf8");
  };

  app.get("/api/loom/bot-skills", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
    const store = readBotSkillsStore();
    return c.json({ ok: true, disabledByBot: store.spaces[spaceKey] ?? {} });
  });

  app.put("/api/loom/bot-skills/:botId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const botId = sanitizeSegment(c.req.param("botId"));
    if (!botId) return c.json({ ok: false, error: "Invalid botId" }, 400);
    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body) || !Array.isArray(body.disabledSkillNames)) {
      return c.json({ ok: false, error: "disabledSkillNames must be an array" }, 400);
    }
    const disabledSkillNames = sanitizeSkillNames(body.disabledSkillNames);
    const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
    const store = readBotSkillsStore();
    const spaceMap = { ...(store.spaces[spaceKey] ?? {}) };
    if (disabledSkillNames.length > 0) {
      spaceMap[botId] = disabledSkillNames;
    } else {
      delete spaceMap[botId];
    }
    store.spaces[spaceKey] = spaceMap;
    writeBotSkillsStore(store);
    return c.json({ ok: true, botId, disabledSkillNames });
  });

  app.post("/api/loom/bot-skills/assign", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => null);
    if (
      !isPlainObject(body) ||
      typeof body.skillName !== "string" ||
      !body.skillName.trim() ||
      !Array.isArray(body.enabledBotIds) ||
      !Array.isArray(body.allBotIds)
    ) {
      return c.json({ ok: false, error: "Invalid skill assignment payload" }, 400);
    }
    const skillName = body.skillName.trim();
    const enabledSet = new Set(
      body.enabledBotIds
        .map((id) => (typeof id === "string" ? sanitizeSegment(id) : null))
        .filter(Boolean),
    );
    const allBotIds = [
      ...new Set(
        body.allBotIds
          .map((id) => (typeof id === "string" ? sanitizeSegment(id) : null))
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
    const store = readBotSkillsStore();
    const spaceMap = { ...(store.spaces[spaceKey] ?? {}) };

    for (const botId of allBotIds) {
      const current = new Set(spaceMap[botId] ?? []);
      if (enabledSet.has(botId)) {
        current.delete(skillName);
      } else {
        current.add(skillName);
      }
      if (current.size > 0) {
        spaceMap[botId] = [...current];
      } else {
        delete spaceMap[botId];
      }
    }

    store.spaces[spaceKey] = spaceMap;
    writeBotSkillsStore(store);
    return c.json({ ok: true, disabledByBot: spaceMap });
  });

  const workspaceSettingsStore = new LoomWorkspaceSettingsStore(deps.dataDir);

  app.get("/api/loom/settings/workspace", async (c) => {
    const actor = await deps.sessionActor(c.req.raw, c.req.header("x-rakazo-space-id"));
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    return c.json({ ok: true, settings: workspaceSettingsStore.get(actor.spaceId) });
  });

  app.put("/api/loom/settings/workspace", async (c) => {
    const actor = await deps.sessionActor(c.req.raw, c.req.header("x-rakazo-space-id"));
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body)) {
      return c.json({ ok: false, error: "Invalid workspace settings payload" }, 400);
    }
    const settings = workspaceSettingsStore.update(actor.spaceId, {
      personality: isPlainObject(body.personality) ? body.personality : undefined,
      botDefaults: isPlainObject(body.botDefaults) ? body.botDefaults : undefined,
      browserProfiles: isPlainObject(body.browserProfiles) ? body.browserProfiles : undefined,
    });
    if (isPlainObject(body.browserProfiles)) {
      await getSharedLoomBrowserService(engineDataRoot).applySpacePolicy(
        actor.spaceId,
        settings.browserProfiles,
      );
    }
    return c.json({ ok: true, settings });
  });

  app.post("/api/loom/settings/workspace/apply-personality", async (c) => {
    const actor = await deps.sessionActor(c.req.raw, c.req.header("x-rakazo-space-id"));
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const settings = workspaceSettingsStore.get(actor.spaceId);
    const personalityPrompt = formatWorkspacePersonalityPrompt(settings.personality);
    if (!deps.prisma) {
      return c.json({ ok: true, updatedCount: 0 });
    }
    const prisma = deps.prisma;
    const updatedCount = await runAsTenant(
      { userId: actor.userId, spaceId: actor.spaceId },
      async () => {
        const spaceBots = await prisma.bot.findMany({
          where: { spaceId: actor.spaceId, archivedAt: null },
          select: { id: true, instructions: true },
        });
        let count = 0;
        for (const bot of spaceBots) {
          const merged = mergePersonalityIntoInstructions(
            bot.instructions ?? "",
            personalityPrompt,
          );
          if (merged !== (bot.instructions ?? "")) {
            await prisma.bot.update({
              where: { id: bot.id },
              data: { instructions: merged },
            });
            count += 1;
          }
        }
        return count;
      },
    );
    return c.json({ ok: true, updatedCount });
  });

  app.get("/api/loom/settings/storage", async (c) => {
    const actor = await deps.sessionActor(c.req.raw, c.req.header("x-rakazo-space-id"));
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const snapshot = await collectWorkspaceStorageSnapshot({
      dataDir: deps.dataDir,
      prisma: deps.prisma,
      userId: actor.userId,
      spaceId: actor.spaceId,
    });
    return c.json({ ok: true, snapshot });
  });

  app.post("/api/loom/settings/storage/stop-run", async (c) => {
    const actor = await deps.sessionActor(c.req.raw, c.req.header("x-rakazo-space-id"));
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => null);
    const runId = isPlainObject(body) && typeof body.runId === "string" ? body.runId : undefined;
    const botId = isPlainObject(body) && typeof body.botId === "string" ? body.botId : undefined;
    if (!runId && !botId) {
      return c.json({ ok: false, error: "runId or botId is required" }, 400);
    }
    if (deps.stopBotRun) {
      const stopped = await deps.stopBotRun(
        { userId: actor.userId, spaceId: actor.spaceId },
        { runId, botId },
      );
      return c.json({ ok: true, stopped });
    }
    if (deps.prisma) {
      await deps.prisma.run.updateMany({
        where: {
          spaceId: actor.spaceId,
          ...(runId ? { id: runId } : {}),
          ...(botId ? { botId } : {}),
          status: { in: ["queued", "running", "waiting"] },
        },
        data: { status: "cancelled", completedAt: new Date() },
      });
      return c.json({ ok: true, stopped: true });
    }
    return c.json({ ok: true, stopped: false });
  });

  const browserHandles = mountLoomBrowserRoutes(app, {
    engineDataRoot,
    canvasStore,
    getPersonalAssetStore,
    requireActor,
    scopedAgentKey,
    getBrowserPolicy: (spaceId) => workspaceSettingsStore.get(spaceId).browserProfiles,
  });

  const findDesignSystemCanvasReferences = (spaceId: string, designSystemId: string): string[] => {
    const spaceKey = sanitizeSegment(spaceId);
    if (!spaceKey || !designSystemId) return [];
    const spaceDir = join(workspacesRoot, spaceKey);
    if (!existsSync(spaceDir)) return [];
    const refs: string[] = [];
    const scanCanvasStateFile = (stateFile: string, prefix: string) => {
      if (!existsSync(stateFile)) return;
      try {
        const parsed = JSON.parse(readFileSync(stateFile, "utf8")) as {
          workbenchBasicNodes?: Array<{
            id?: string;
            kind?: string;
            title?: string;
            designSystemId?: string;
            webpageOptions?: { designSystemId?: string };
            presentationOptions?: { designSystemId?: string };
          }>;
        };
        const nodes = Array.isArray(parsed?.workbenchBasicNodes) ? parsed.workbenchBasicNodes : [];
        for (const node of nodes) {
          if (!node || typeof node !== "object") continue;
          const matches =
            node.designSystemId === designSystemId ||
            node.webpageOptions?.designSystemId === designSystemId ||
            node.presentationOptions?.designSystemId === designSystemId;
          if (matches) {
            refs.push(`${prefix}:${node.title || node.id || "card"}`);
          }
        }
      } catch {
        // Ignore malformed or unread canvas state file
      }
    };
    try {
      for (const agentEntry of readdirSync(spaceDir, { withFileTypes: true })) {
        if (!agentEntry.isDirectory()) continue;
        const agentDir = join(spaceDir, agentEntry.name);
        scanCanvasStateFile(join(agentDir, ".loom", "canvas-state.json"), agentEntry.name);
        const projectsDir = join(agentDir, ".loom", "projects");
        if (!existsSync(projectsDir)) continue;
        for (const projEntry of readdirSync(projectsDir, { withFileTypes: true })) {
          if (!projEntry.isDirectory()) continue;
          scanCanvasStateFile(
            join(projectsDir, projEntry.name, "canvas-state.json"),
            `${agentEntry.name}/${projEntry.name}`,
          );
        }
      }
    } catch {
      // Non-fatal
    }
    return refs;
  };

  mountLoomDesignSystemRoutes(app, {
    engineDataRoot,
    requireActor,
    findCanvasReferences: findDesignSystemCanvasReferences,
  });

  mountLoomBotHabitsRoutes(app, {
    engineDataRoot,
    requireActor,
    getPersonalAssetStore,
    getDisabledSkillsForBot: (spaceId, botId) => {
      const spaceKey = sanitizeSegment(spaceId) ?? "default";
      const cleanBot = sanitizeSegment(botId);
      if (!cleanBot) return [];
      return readBotSkillsStore().spaces[spaceKey]?.[cleanBot] ?? [];
    },
    prisma: deps.prisma,
    runPrompt: deps.runPersonalAssetPrompt,
  });

  return {
    close: () => {
      cliManager.dispose();
      browserHandles.close();
      inspirationService.close();
      for (const analyzer of personalAssetAnalyzers.values()) {
        analyzer.stop();
      }
      personalAssetAnalyzers.clear();
      for (const store of personalAssetStores.values()) {
        store.close();
      }
      personalAssetStores.clear();
      for (const wfStore of workflowStores.values()) {
        wfStore.close();
      }
      workflowStores.clear();
      workflowRunners.clear();
    },
  };
}
