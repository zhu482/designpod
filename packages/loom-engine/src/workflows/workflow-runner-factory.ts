import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { computeMoodboardPlacement } from "@designpod/canvas-contracts/canvas-layout";
import { getSharedLoomBrowserService } from "../browser/agent-browser-service.js";
import type { LoomCanvasStore } from "../canvas-store.js";
import { imageSizeOfBytes } from "../image-size.js";
import { assertOutboundHttpUrl } from "../inspiration/public-fetch.js";
import { readLoomBotDisabledSkillsSync } from "../lifecycle-cleanup.js";
import { pickLoomText } from "../locale-utils.js";
import { createLoomMcpServer } from "../mcp-server.js";
import type { LoomNotificationChannelStore } from "../notification-channels.js";
import { deliverToNotificationChannel } from "../notification-channels.js";
import type { LoomPersonalAssetStore } from "../personal-assets-store.js";
import { LoomWorkflowRunner } from "./runner/engine.js";
import type { LoomWorkflowRunnerDeps } from "./runner/types.js";
import type { LoomWorkflowStore } from "./workflow-store.js";

function sanitizeWorkflowSegment(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._-]+/g, "_");
  if (!cleaned || cleaned === "." || cleaned === "..") return null;
  return cleaned;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface LoomWorkflowMediaTaskLike {
  readonly taskId: string;
  readonly status: string;
  readonly error?: string | null;
  readonly file?: { readonly path?: string | null } | null;
}

export interface LoomWorkflowMediaServiceLike {
  generate(input: {
    agentId: string;
    surface: "image" | "video";
    prompt: string;
    aspect?: string;
    model?: string;
    resolution?: string;
    length?: number;
    images?: readonly string[];
    projectId?: string;
  }): Promise<LoomWorkflowMediaTaskLike>;
  waitForTask?(taskId: string, timeoutMs?: number): Promise<LoomWorkflowMediaTaskLike>;
  cancelTask?(agentId: string, taskId: string): Promise<unknown> | unknown;
  listTasks?(input: {
    agentId: string;
    taskIds?: readonly string[];
    includeDone?: boolean;
  }): Promise<{ readonly tasks: readonly LoomWorkflowMediaTaskLike[] }>;
}

export interface LoomWorkflowRuntimeHost {
  readonly dataDir: string;
  readonly engineDataRoot: string;
  readonly spaceId: string;
  readonly spaceKey: string;
  readonly defaultAgentId?: string | undefined;
  readonly store: LoomWorkflowStore;
  readonly assetStore: LoomPersonalAssetStore;
  readonly canvasStore: LoomCanvasStore;
  readonly notificationChannelStore: LoomNotificationChannelStore;
  readonly mediaService: LoomWorkflowMediaServiceLike;
  readonly mediaReady?: Promise<unknown> | undefined;
  readonly runLlmPrompt: LoomWorkflowRunnerDeps["runLlmPrompt"];
  readonly getLocale?: (() => string | null | undefined) | undefined;
  readonly readCanvasContext?: LoomWorkflowRunnerDeps["readCanvasContext"] | undefined;
  readonly generateMediaOverride?: LoomWorkflowRunnerDeps["generateMedia"] | undefined;
  readonly saveArtifactToCanvasOverride?:
    | LoomWorkflowRunnerDeps["saveArtifactToCanvas"]
    | undefined;
  readonly deliverChannelMessageOverride?:
    | LoomWorkflowRunnerDeps["deliverChannelMessage"]
    | undefined;
  readonly sendWebhookOverride?: LoomWorkflowRunnerDeps["sendWebhook"] | undefined;
  readonly executeCanvasOpOverride?: LoomWorkflowRunnerDeps["executeCanvasOp"] | undefined;
  readonly compileWhiteboardJson?: ((title: string, rawContent: string) => string) | undefined;
  readonly onAssetSaved?: ((asset: unknown) => void) | undefined;
  readonly notificationFetch?: typeof fetch | undefined;
  readonly onRunCancelled?: ((runId: string) => void) | undefined;
}

async function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  await new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Single authoritative factory for `LoomWorkflowRunner`, shared by API routes,
 * schedulers, webhooks, routines, and Copilot tools so runtime capabilities never drift.
 */
export function createLoomWorkflowRunner(host: LoomWorkflowRuntimeHost): LoomWorkflowRunner {
  const defaultAgent = sanitizeWorkflowSegment(host.defaultAgentId) ?? "default";
  const getLocale = () => host.getLocale?.();

  const defaultReadCanvasContext: NonNullable<LoomWorkflowRunnerDeps["readCanvasContext"]> = async (
    ctxInput,
  ) => {
    const cleanAgent = sanitizeWorkflowSegment(ctxInput.agentId) ?? defaultAgent;
    const compositeKey = `${host.spaceKey}::${cleanAgent}`;
    const snap = await host.canvasStore
      .getCanvasState(compositeKey, ctxInput.projectId)
      .catch(() => null);
    const state = snap?.state ?? {};
    const locale = getLocale();
    const lines: string[] = [];

    const basicNodes = Array.isArray(state.workbenchBasicNodes)
      ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
      : [];
    for (const node of basicNodes.slice(0, 12)) {
      if (!isPlainRecord(node)) continue;
      const kindLabel = typeof node.kind === "string" && node.kind ? node.kind : "card";
      const label =
        (typeof node.title === "string" && node.title.trim()) ||
        pickLoomText(locale, `画布${kindLabel}卡`, `Canvas ${kindLabel} card`);
      const snippet =
        typeof node.text === "string" && node.text.trim()
          ? node.text.trim().slice(0, 160)
          : typeof node.projectFilePath === "string" && node.projectFilePath.trim()
            ? pickLoomText(
                locale,
                `文件：${node.projectFilePath.trim()}`,
                `File: ${node.projectFilePath.trim()}`,
              )
            : "";
      lines.push(`- [${kindLabel}] ${label}${snippet ? `: ${snippet}` : ""}`);
    }

    const wbImages = Array.isArray(state.workbenchImages)
      ? (state.workbenchImages as Array<Record<string, unknown>>)
      : [];
    for (const img of wbImages.slice(0, 8)) {
      if (!isPlainRecord(img)) continue;
      const name =
        (typeof img.name === "string" && img.name.trim()) ||
        pickLoomText(locale, "画布图片", "Canvas image");
      const prompt = typeof img.prompt === "string" ? img.prompt.trim().slice(0, 120) : "";
      const filePath = typeof img.path === "string" ? img.path.trim() : "";
      const detail = [
        prompt,
        filePath ? pickLoomText(locale, `文件：${filePath}`, `File: ${filePath}`) : "",
      ]
        .filter(Boolean)
        .join(" · ");
      lines.push(`- [image] ${name}${detail ? `: ${detail}` : ""}`);
    }

    const rawNodes = lines.length === 0 && Array.isArray(state.nodes) ? state.nodes : [];
    for (const rawNode of rawNodes.slice(0, 15)) {
      if (!isPlainRecord(rawNode)) continue;
      const data = isPlainRecord(rawNode.data) ? rawNode.data : null;
      const label =
        (typeof data?.title === "string" && data.title.trim()) ||
        (typeof data?.label === "string" && data.label.trim()) ||
        (typeof rawNode.type === "string"
          ? rawNode.type
          : pickLoomText(locale, "画布卡片", "Canvas card"));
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
              ? pickLoomText(locale, `文件：${data.path.trim()}`, `File: ${data.path.trim()}`)
              : "";
      lines.push(`- [${kindLabel}] ${label}${snippet ? `: ${snippet}` : ""}`);
    }
    return lines.length > 0 ? lines.join("\n") : null;
  };

  const defaultGenerateMedia: NonNullable<LoomWorkflowRunnerDeps["generateMedia"]> = async (
    input,
  ) => {
    if (host.mediaReady) await host.mediaReady;
    const locale = getLocale();
    const cleanAgent = sanitizeWorkflowSegment(input.agentId) ?? defaultAgent;
    const compositeKey = `${host.spaceKey}::${cleanAgent}`;
    const task = await host.mediaService.generate({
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

    let finalTask = task;
    if (typeof host.mediaService.waitForTask === "function") {
      if (input.signal?.aborted) {
        void Promise.resolve(host.mediaService.cancelTask?.(compositeKey, task.taskId)).catch(
          () => undefined,
        );
        throw new Error(pickLoomText(locale, "媒体生成已取消", "Media generation cancelled"));
      }
      if (input.signal) {
        let onAbort: (() => void) | undefined;
        const abortPromise = new Promise<never>((_, reject) => {
          onAbort = () => {
            void Promise.resolve(host.mediaService.cancelTask?.(compositeKey, task.taskId)).catch(
              () => undefined,
            );
            reject(new Error(pickLoomText(locale, "媒体生成已取消", "Media generation cancelled")));
          };
          input.signal!.addEventListener("abort", onAbort, { once: true });
        });
        try {
          finalTask = await Promise.race([
            host.mediaService.waitForTask(task.taskId, 240_000),
            abortPromise,
          ]);
        } finally {
          if (onAbort) input.signal.removeEventListener("abort", onAbort);
        }
      } else {
        finalTask = await host.mediaService.waitForTask(task.taskId, 240_000);
      }
    } else if (typeof host.mediaService.listTasks === "function") {
      const deadline = Date.now() + 240_000;
      while (
        (finalTask.status === "queued" || finalTask.status === "running") &&
        Date.now() < deadline &&
        !input.signal?.aborted
      ) {
        await waitWithSignal(800, input.signal);
        if (input.signal?.aborted) break;
        const listed = await host.mediaService.listTasks({
          agentId: compositeKey,
          taskIds: [task.taskId],
          includeDone: true,
        });
        if (listed.tasks[0]) finalTask = listed.tasks[0];
      }
      if (input.signal?.aborted) {
        void Promise.resolve(host.mediaService.cancelTask?.(compositeKey, task.taskId)).catch(
          () => undefined,
        );
        throw new Error(pickLoomText(locale, "媒体生成已取消", "Media generation cancelled"));
      }
    }

    if (finalTask.status === "failed" || finalTask.status === "interrupted") {
      throw new Error(
        finalTask.error || pickLoomText(locale, "媒体生成失败", "Media generation failed"),
      );
    }
    if (finalTask.status !== "done") {
      throw new Error(
        finalTask.error ||
          pickLoomText(
            locale,
            "媒体生成超时，请重试或切换更快的模型",
            "Media generation timed out. Please retry or switch to a faster model.",
          ),
      );
    }
    const outPath = finalTask.file?.path;
    if (!outPath) {
      throw new Error(
        pickLoomText(
          locale,
          "媒体生成完成但未返回有效文件路径",
          "Media generation completed without returning a valid file path",
        ),
      );
    }
    return {
      id: finalTask.taskId,
      outputPath: outPath,
      previewUrl: `/api/loom/files/agent/${encodeURIComponent(cleanAgent)}/${outPath
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`,
    };
  };

  const defaultSaveArtifactToCanvas: NonNullable<
    LoomWorkflowRunnerDeps["saveArtifactToCanvas"]
  > = async (input) => {
    const cleanAgent = sanitizeWorkflowSegment(input.agentId) ?? defaultAgent;
    const compositeKey = `${host.spaceKey}::${cleanAgent}`;
    const isHtml = input.kind === "webpage";
    const isWhiteboard = input.kind === "whiteboard";
    const safeSlug =
      input.title
        .replace(/[^\p{L}\p{N}_-]+/gu, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "workflow-output";
    const relPath =
      input.imagePath?.trim() ||
      (isWhiteboard && host.compileWhiteboardJson
        ? `outputs/whiteboards/${Date.now().toString(36)}-${safeSlug}.reasoning.json`
        : `workflows/${safeSlug}-${Date.now().toString(36)}.${isHtml ? "html" : "md"}`);

    if (!input.imagePath && input.content !== undefined) {
      const textToWrite =
        isWhiteboard && host.compileWhiteboardJson
          ? host.compileWhiteboardJson(input.title, input.content)
          : input.content;
      await host.canvasStore.writeFile({
        agentId: compositeKey,
        path: relPath,
        text: textToWrite,
      });
    }
    const savedLib = await host.assetStore
      .saveFromWorkspaceFile(host.canvasStore, {
        agentId: compositeKey,
        path: relPath,
        name: input.title || basename(relPath),
      })
      .catch(() => null);
    if (savedLib) {
      host.onAssetSaved?.(savedLib);
    }

    let cardId: string | undefined;
    if (input.deliverToCanvas !== false) {
      cardId = `wf-card-${randomUUID().slice(0, 8)}`;
      const fileUrl = `/api/loom/files/agent/${encodeURIComponent(cleanAgent)}/${relPath
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`;

      let imgWidth = 1024;
      let imgHeight = 1024;
      if (input.kind === "image") {
        try {
          const absImgPath = await host.canvasStore.resolveSafeFilePath(compositeKey, relPath);
          const imgBytes = await readFile(absImgPath);
          const probed = imageSizeOfBytes(imgBytes);
          if (probed && probed.width > 0 && probed.height > 0) {
            imgWidth = probed.width;
            imgHeight = probed.height;
          }
        } catch {
          // Keep 1024x1024 fallback dimensions.
        }
      }

      const patchRealCanvasCard = async (retry: boolean): Promise<void> => {
        const snap = await host.canvasStore.getCanvasState(compositeKey, input.projectId);
        const state = snap.state ?? {};
        const existingImages = Array.isArray(state.workbenchImages)
          ? (state.workbenchImages as Array<Record<string, unknown>>)
          : [];
        const existingBasicNodes = Array.isArray(state.workbenchBasicNodes)
          ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
          : [];
        const existingFlows = Array.isArray(state.workbenchWorkflowFlows)
          ? (state.workbenchWorkflowFlows as Array<Record<string, unknown>>)
          : [];
        const existingForms = Array.isArray(state.workbenchCanvasForms)
          ? (state.workbenchCanvasForms as Array<Record<string, unknown>>)
          : [];
        const placementObstacles: Array<Record<string, unknown>> = [
          ...existingBasicNodes,
          ...existingFlows.map((flow) => ({
            x: typeof flow.x === "number" ? flow.x : 0,
            y: typeof flow.y === "number" ? flow.y : 0,
            width:
              typeof flow.w === "number"
                ? flow.w
                : typeof flow.width === "number"
                  ? flow.width
                  : 1200,
            height:
              typeof flow.h === "number"
                ? flow.h
                : typeof flow.height === "number"
                  ? flow.height
                  : 620,
          })),
          ...existingForms.map((form) => ({
            x: typeof form.x === "number" ? form.x : 0,
            y: typeof form.y === "number" ? form.y : 0,
            width: typeof form.width === "number" ? form.width : 340,
            height: typeof form.height === "number" ? form.height : 260,
          })),
        ];

        let changes: Record<string, unknown>;
        if (input.kind === "image") {
          const scale = Math.min(1, 462 / imgWidth, 360 / imgHeight);
          const cardW = Math.round(imgWidth * scale);
          const cardH = Math.round(imgHeight * scale);
          const { x: posX, y: posY } = computeMoodboardPlacement(
            { images: existingImages, basicNodes: placementObstacles },
            { width: cardW, height: cardH },
          );
          changes = {
            workbenchImages: [
              ...existingImages,
              {
                id: cardId,
                name: input.title.slice(0, 64),
                path: relPath,
                src: fileUrl,
                x: posX,
                y: posY,
                naturalWidth: imgWidth,
                naturalHeight: imgHeight,
                status: "ready",
                assetKind: "generated",
              },
            ],
          };
        } else {
          const isVideo = input.kind === "video";
          const isWebpage = input.kind === "webpage";
          const isSlides = input.kind === "slides";
          const width = isVideo ? 384 : isWebpage || isSlides ? 480 : 420;
          const height = isVideo ? 260 : isWebpage || isSlides ? 340 : 320;
          const { x: posX, y: posY } = computeMoodboardPlacement(
            { images: existingImages, basicNodes: placementObstacles },
            { width, height },
          );
          const basicCard: Record<string, unknown> = isVideo
            ? {
                id: cardId,
                kind: "video",
                title: input.title.slice(0, 64),
                x: posX,
                y: posY,
                width,
                height,
                projectFilePath: relPath,
                sourceMime: "video/mp4",
                activeVideoResultId: cardId,
                videoTask: {
                  id: cardId,
                  status: "done",
                  path: relPath,
                  createdAt: Date.now(),
                },
                videoResults: [
                  {
                    id: cardId,
                    path: relPath,
                    createdAt: Date.now(),
                    model: "workflow",
                    aspect: "16:9",
                    length: 5,
                    resolution: "720p",
                  },
                ],
              }
            : isWebpage || isSlides
              ? {
                  id: cardId,
                  kind: "page",
                  artifactFormat: isSlides ? "presentation" : "html",
                  title: input.title.slice(0, 64),
                  x: posX,
                  y: posY,
                  width,
                  height,
                  projectFilePath: relPath,
                  text: input.content ?? "",
                }
              : isWhiteboard
                ? {
                    id: cardId,
                    kind: "sketch",
                    title: input.title.slice(0, 64),
                    x: posX,
                    y: posY,
                    width,
                    height,
                    projectFilePath: relPath,
                    text: input.content ?? "",
                  }
                : {
                    id: cardId,
                    kind: "text",
                    title: input.title.slice(0, 64),
                    x: posX,
                    y: posY,
                    width,
                    height,
                    projectFilePath: relPath,
                    text: input.content ?? "",
                  };
          changes = { workbenchBasicNodes: [...existingBasicNodes, basicCard] };
        }

        try {
          await host.canvasStore.patchCanvasState({
            agentId: compositeKey,
            ...(input.projectId ? { projectId: input.projectId } : {}),
            changes: changes as never,
            base: state,
            expectedRevision: snap.revision,
          });
        } catch (err) {
          if (retry) {
            await patchRealCanvasCard(false);
          } else {
            throw err;
          }
        }
      };

      await patchRealCanvasCard(true);
    }

    return {
      path: relPath,
      ...(savedLib?.id ? { assetId: savedLib.id } : {}),
      ...(cardId ? { cardId } : {}),
    };
  };

  const defaultExecuteCanvasOp: NonNullable<LoomWorkflowRunnerDeps["executeCanvasOp"]> = async (
    input,
  ) => {
    const locale = getLocale();
    const cleanAgent = sanitizeWorkflowSegment(input.agentId) ?? defaultAgent;
    const compositeKey = `${host.spaceKey}::${cleanAgent}`;
    const snap = await host.canvasStore.getCanvasState(compositeKey, input.projectId);
    const state = snap.state ?? {};
    const existingBasic = Array.isArray(state.workbenchBasicNodes)
      ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
      : [];
    const targetId =
      (typeof input.args.cardId === "string" && input.args.cardId.trim()) ||
      `wf-card-${randomUUID().slice(0, 8)}`;
    const title =
      (typeof input.args.title === "string" && input.args.title.trim()) ||
      pickLoomText(locale, "工作流画布卡片", "Workflow canvas card");
    const content = typeof input.args.content === "string" ? input.args.content : "";
    const relPath =
      typeof input.args.filePath === "string" && input.args.filePath.trim()
        ? input.args.filePath.trim()
        : undefined;
    if (relPath && content) {
      await host.canvasStore.writeFile({ agentId: compositeKey, path: relPath, text: content });
    }
    const idx = existingBasic.findIndex((n) => isPlainRecord(n) && n.id === targetId);
    if (input.operation === "touch_card") {
      if (idx < 0) {
        throw new Error(
          pickLoomText(
            locale,
            `画布中未找到卡片：${targetId}`,
            `Canvas card not found: ${targetId}`,
          ),
        );
      }
      const nextNodes = existingBasic.map((n, i) =>
        i === idx ? { ...n, updatedAt: Date.now() } : n,
      );
      await host.canvasStore.patchCanvasState({
        agentId: compositeKey,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        changes: { workbenchBasicNodes: nextNodes } as never,
        base: state,
        expectedRevision: snap.revision,
      });
      return {
        text: pickLoomText(
          locale,
          `已刷新画布卡片 ${targetId}`,
          `Refreshed canvas card ${targetId}`,
        ),
        cardId: targetId,
      };
    }
    const nextCard: Record<string, unknown> =
      idx >= 0
        ? {
            ...existingBasic[idx],
            title: title.slice(0, 64),
            ...(content ? { text: content } : {}),
            ...(relPath ? { projectFilePath: relPath } : {}),
            updatedAt: Date.now(),
          }
        : {
            id: targetId,
            kind: typeof input.args.kind === "string" ? input.args.kind : "text",
            title: title.slice(0, 64),
            x: 160,
            y: 160,
            width: 420,
            height: 300,
            text: content,
            ...(relPath ? { projectFilePath: relPath } : {}),
          };
    const nextNodes =
      idx >= 0
        ? existingBasic.map((n, i) => (i === idx ? nextCard : n))
        : [...existingBasic, nextCard];
    await host.canvasStore.patchCanvasState({
      agentId: compositeKey,
      ...(input.projectId ? { projectId: input.projectId } : {}),
      changes: { workbenchBasicNodes: nextNodes } as never,
      base: state,
      expectedRevision: snap.revision,
    });
    return {
      text: pickLoomText(
        locale,
        `已写入画布卡片「${title}」(${targetId})`,
        `Wrote canvas card "${title}" (${targetId})`,
      ),
      cardId: targetId,
    };
  };

  return new LoomWorkflowRunner({
    store: host.store,
    runLlmPrompt: host.runLlmPrompt,
    readCanvasContext: host.readCanvasContext ?? defaultReadCanvasContext,
    readAsset: (assetId) => {
      try {
        const asset = host.assetStore.read(assetId);
        if (asset.deletedAt) return null;
        const latestVer = asset.versions.at(-1);
        let textContent: string | undefined;
        let imagePath: string | undefined;
        const mime = (latestVer?.mime || "").toLowerCase();

        if (
          asset.kind === "text" ||
          asset.kind === "webpage" ||
          mime.startsWith("text/") ||
          mime === "application/json"
        ) {
          try {
            textContent = host.assetStore
              .content(asset.id, latestVer?.id)
              .bytes.toString("utf8")
              .slice(0, 4000);
          } catch {
            // Non-fatal if blob missing
          }
        } else if (asset.kind === "image" && latestVer) {
          try {
            const cacheDir = join(host.engineDataRoot, "workflow-asset-cache", host.spaceKey);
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
            const targetPath = join(cacheDir, `${asset.id}-${latestVer.hash}${ext}`);
            if (!existsSync(targetPath)) {
              const { bytes } = host.assetStore.content(asset.id, latestVer.id);
              writeFileSync(targetPath, bytes);
            }
            imagePath = targetPath;
          } catch {
            // Non-fatal if image blob missing
          }
        }

        return {
          id: asset.id,
          name: asset.name,
          kind: asset.kind,
          description: asset.description,
          ...(textContent ? { textContent } : {}),
          style: asset.style,
          tags: [...asset.tags, ...(asset.aiTags ?? [])],
          ...(imagePath ? { imagePath } : {}),
        };
      } catch {
        return null;
      }
    },
    generateMedia: host.generateMediaOverride ?? defaultGenerateMedia,
    saveArtifactToCanvas: host.saveArtifactToCanvasOverride ?? defaultSaveArtifactToCanvas,
    writeWorkspaceFile: async (input) => {
      const cleanAgent = sanitizeWorkflowSegment(input.agentId) ?? defaultAgent;
      const compositeKey = `${host.spaceKey}::${cleanAgent}`;
      await host.canvasStore.writeFile({
        agentId: compositeKey,
        path: input.path,
        text: input.content,
      });
      const savedLib = await host.assetStore
        .saveFromWorkspaceFile(host.canvasStore, {
          agentId: compositeKey,
          path: input.path,
          name: input.title || basename(input.path),
        })
        .catch(() => null);
      if (savedLib) {
        host.onAssetSaved?.(savedLib);
      }
      return { path: input.path, ...(savedLib?.id ? { assetId: savedLib.id } : {}) };
    },
    deliverChannelMessage:
      host.deliverChannelMessageOverride ??
      (async (input) => {
        const locale = getLocale();
        const cleanAgent = sanitizeWorkflowSegment(input.targetBotId) ?? defaultAgent;
        const compositeKey = `${host.spaceKey}::${cleanAgent}`;
        const logRel = `workflows/channel-inbox-${Date.now().toString(36)}.md`;
        await host.canvasStore.writeFile({
          agentId: compositeKey,
          path: logRel,
          text: pickLoomText(
            locale,
            `# 来自工作流「${input.workflowName}」的同步消息\n\n${input.message}`,
            `# Synced message from workflow "${input.workflowName}"\n\n${input.message}`,
          ),
        });
        return {
          delivered: true,
          summary: pickLoomText(
            locale,
            `已同步发送给助手「${cleanAgent}」（留档：${logRel}）`,
            `Synced message sent to assistant "${cleanAgent}" (saved to ${logRel})`,
          ),
        };
      }),
    deliverNotificationChannels: async (input) => {
      const locale = getLocale();
      const summaries: string[] = [];
      const errors: string[] = [];
      for (const channelId of input.channelIds) {
        if (input.signal?.aborted) break;
        const channel = host.notificationChannelStore.getDecrypted(host.spaceKey, channelId);
        if (!channel) {
          errors.push(
            pickLoomText(locale, `找不到渠道 ${channelId}`, `Channel ${channelId} not found`),
          );
          continue;
        }
        if (!channel.enabled) {
          errors.push(
            pickLoomText(
              locale,
              `渠道「${channel.name}」已停用`,
              `Channel "${channel.name}" is disabled`,
            ),
          );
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
            host.notificationFetch,
            locale,
            input.signal,
          );
          summaries.push(res.summary);
        } catch (err) {
          const sep = pickLoomText(locale, "：", ": ");
          errors.push(`${channel.name}${sep}${err instanceof Error ? err.message : String(err)}`);
        }
      }
      const sep = pickLoomText(locale, "；", "; ");
      const summaryParts = [...summaries];
      if (errors.length > 0 && summaries.length > 0) {
        summaryParts.push(
          pickLoomText(
            locale,
            `部分失败（${errors.join(sep)}）`,
            `Partial failure (${errors.join(sep)})`,
          ),
        );
      }
      return {
        deliveredCount: summaries.length,
        summary:
          summaryParts.join(sep) ||
          errors.join(sep) ||
          pickLoomText(locale, "未发送任何消息", "No messages sent"),
        ...(errors.length > 0 ? { errors } : {}),
      };
    },
    getDisabledSkillsForAgent: (agentId) =>
      readLoomBotDisabledSkillsSync(host.dataDir, host.spaceId, agentId),
    runBrowserAction: async (input) => {
      const browserService = getSharedLoomBrowserService(host.engineDataRoot);
      const sessionId = `wf-browser-${randomUUID().slice(0, 8)}`;
      try {
        const locale = getLocale();
        if (input.url) {
          await browserService.navigate(
            sessionId,
            { action: "load", url: input.url },
            "desktop",
            host.spaceId,
            { actor: "ai", locale },
          );
        }
        const action = input.action ?? "extract";
        if (action === "snapshot") {
          const snap = await browserService.snapshot(sessionId, { actor: "ai", locale });
          return {
            text:
              snap.snapshot ||
              pickLoomText(
                locale,
                `已打开 ${snap.url} (${Object.keys(snap.refs).length} 个交互元素)`,
                `Opened ${snap.url} (${Object.keys(snap.refs).length} interactive elements)`,
              ),
            url: snap.url,
          };
        }
        if (action === "screenshot") {
          const shot = await browserService.captureScreenshot(sessionId, { actor: "ai", locale });
          const cleanAgent = sanitizeWorkflowSegment(input.agentId) ?? defaultAgent;
          const compositeKey = `${host.spaceKey}::${cleanAgent}`;
          const relPath = `workflows/screenshots/wf-shot-${Date.now().toString(36)}.png`;
          await host.canvasStore.writeFile({
            agentId: compositeKey,
            path: relPath,
            base64: shot.bytes.toString("base64"),
          });
          return {
            text: pickLoomText(
              locale,
              `已截取网页画面：${shot.title} (${shot.url})`,
              `Captured webpage screenshot: ${shot.title} (${shot.url})`,
            ),
            url: shot.url,
            screenshotPath: relPath,
          };
        }
        if (action === "open") {
          return {
            text: input.url
              ? pickLoomText(locale, `已打开网页：${input.url}`, `Opened webpage: ${input.url}`)
              : pickLoomText(locale, "浏览器会话已就绪", "Browser session ready"),
            ...(input.url ? { url: input.url } : {}),
          };
        }
        const page = await browserService.extractPageContent(sessionId, { actor: "ai", locale });
        return {
          text: `# ${page.title}\nURL: ${page.url}\n\n${page.text.slice(0, 4000)}`,
          url: page.url,
        };
      } finally {
        await browserService.closeSession(sessionId).catch(() => undefined);
      }
    },
    invokeTool: async (input) => {
      const locale = getLocale();
      if (input.toolName === "loom_workflow") {
        throw new Error(
          pickLoomText(
            locale,
            "工作流 tool 节点禁止调用 loom_workflow，请改用 subworkflow 节点。",
            "Workflow tool nodes cannot invoke loom_workflow; use a subworkflow node instead.",
          ),
        );
      }
      const mcp = createLoomMcpServer({
        dataDir: host.dataDir,
        spaceId: host.spaceId,
        agentId: sanitizeWorkflowSegment(input.agentId) ?? defaultAgent,
        ...(locale ? { locale } : {}),
      });
      try {
        const res = await mcp.callTool(input.toolName, input.args);
        const text = res.content
          .map((c) => c.text)
          .join("\n")
          .trim();
        if (res.isError) {
          throw new Error(
            text ||
              pickLoomText(
                locale,
                `工具 ${input.toolName} 执行失败`,
                `Tool ${input.toolName} failed`,
              ),
          );
        }
        return {
          text:
            text ||
            pickLoomText(
              locale,
              `工具 ${input.toolName} 执行完成`,
              `Tool ${input.toolName} completed`,
            ),
          data: res.structuredContent,
        };
      } finally {
        mcp.close();
      }
    },
    executeCanvasOp: host.executeCanvasOpOverride ?? defaultExecuteCanvasOp,
    ...(host.onRunCancelled ? { onRunCancelled: host.onRunCancelled } : {}),
    sendWebhook:
      host.sendWebhookOverride ??
      (async (input) => {
        const parsed = await assertOutboundHttpUrl(input.url);
        const signals = input.signal
          ? [input.signal, AbortSignal.timeout(15_000)]
          : [AbortSignal.timeout(15_000)];
        const res = await fetch(parsed.toString(), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input.payload),
          signal: AbortSignal.any(signals),
        });
        return { status: res.status };
      }),
    ...(host.getLocale ? { getLocale: host.getLocale } : {}),
  });
}
