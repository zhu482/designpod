import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative } from "node:path";
import { computeMoodboardPlacement } from "@designpod/canvas-contracts/canvas-layout";
import { findCanvasWorkflowMappedCardId } from "@designpod/canvas-contracts/workflow-graph";
import type { LoomCanvasStore } from "../canvas-store.js";
import { imageSizeOfBytes } from "../image-size.js";
import { assertOutboundHttpUrl } from "../inspiration/public-fetch.js";
import { readLoomBotDisabledSkillsSync } from "../lifecycle-cleanup.js";
import { pickLoomText, resolveLoomLocale } from "../locale-utils.js";
import { createLoomMcpServer } from "../mcp-server.js";
import type { LoomNotificationChannelStore } from "../notification-channels.js";
import { deliverToNotificationChannel } from "../notification-channels.js";
import type { LoomPersonalAssetStore } from "../personal-assets-store.js";
import { runWorkflowBrowserAction } from "./runner/browser-action.js";
import { readWorkflowCanvasCards, readWorkflowCanvasContext } from "./runner/canvas-readers.js";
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
    clientRequestId?: string;
    fallbackModels?: readonly string[];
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
  readonly generateCanonicalArtifact?:
    | LoomWorkflowRunnerDeps["generateCanonicalArtifact"]
    | undefined;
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
  readonly onRunUpdated?: LoomWorkflowRunnerDeps["onRunUpdated"] | undefined;
  readonly onRunEvent?: LoomWorkflowRunnerDeps["onRunEvent"] | undefined;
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

  const defaultReadCanvasContext: NonNullable<LoomWorkflowRunnerDeps["readCanvasContext"]> = (
    ctxInput,
  ) =>
    readWorkflowCanvasContext({
      canvasStore: host.canvasStore,
      compositeKey: `${host.spaceKey}::${sanitizeWorkflowSegment(ctxInput.agentId) ?? defaultAgent}`,
      projectId: ctxInput.projectId,
      locale: getLocale(),
    });

  const defaultReadCanvasCards: NonNullable<LoomWorkflowRunnerDeps["readCanvasCards"]> = (
    ctxInput,
  ) =>
    readWorkflowCanvasCards({
      canvasStore: host.canvasStore,
      compositeKey: `${host.spaceKey}::${sanitizeWorkflowSegment(ctxInput.agentId) ?? defaultAgent}`,
      projectId: ctxInput.projectId,
      cardIds: ctxInput.cardIds,
    });

  const resolveMediaReferencePaths = async (
    compositeKey: string,
    rawPaths: readonly string[] | undefined,
    required = false,
  ): Promise<string[]> => {
    if (!rawPaths || rawPaths.length === 0) return [];
    const wsRoot = host.canvasStore.getAgentWorkspaceRoot(compositeKey);
    const out: string[] = [];
    for (const raw of rawPaths) {
      const trimmed = typeof raw === "string" ? raw.trim() : "";
      const missing = () =>
        new Error(
          pickLoomText(
            getLocale(),
            "工作流参考图不可用，请重新选择。",
            "Workflow reference image unavailable. Select it again.",
          ),
        );
      if (!trimmed) continue;
      if (!isAbsolute(trimmed)) {
        try {
          const abs = await host.canvasStore.resolveSafeFilePath(compositeKey, trimmed);
          if (!existsSync(abs) && required) throw missing();
          if (existsSync(abs) && !out.includes(trimmed)) out.push(trimmed);
        } catch {
          if (required) throw missing();
        }
        continue;
      }
      if (!existsSync(trimmed)) {
        if (required) throw missing();
        continue;
      }
      const rel = relative(wsRoot, trimmed).replace(/\\/g, "/");
      if (rel && !rel.startsWith("..") && !isAbsolute(rel)) {
        if (!out.includes(rel)) out.push(rel);
        continue;
      }
      // Absolute reference image from asset cache or external temp dir: mirror into workspace refs.
      try {
        const safeName = basename(trimmed).replace(/[^a-zA-Z0-9._-]+/g, "_") || "ref.png";
        const bytes = await readFile(trimmed);
        const refRel = `workflows/refs/${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}-${safeName}`;
        const refAbs = await host.canvasStore.resolveSafeFilePath(compositeKey, refRel);
        if (!existsSync(refAbs)) {
          mkdirSync(join(refAbs, ".."), { recursive: true });
          writeFileSync(refAbs, bytes);
        }
        if (!out.includes(refRel)) out.push(refRel);
      } catch {
        if (required) throw missing();
      }
    }
    return out;
  };

  const defaultGenerateMedia: NonNullable<LoomWorkflowRunnerDeps["generateMedia"]> = async (
    input,
  ) => {
    if (host.mediaReady) await host.mediaReady;
    const locale = getLocale();
    const cleanAgent = sanitizeWorkflowSegment(input.agentId) ?? defaultAgent;
    const compositeKey = `${host.spaceKey}::${cleanAgent}`;
    const safeRefImages = await resolveMediaReferencePaths(
      compositeKey,
      input.images,
      input.surface === "image",
    );
    const baseMediaReq = {
      agentId: compositeKey,
      surface: input.surface,
      ...(input.clientRequestId ? { clientRequestId: input.clientRequestId } : {}),
      prompt: input.prompt,
      ...(input.aspect ? { aspect: input.aspect } : {}),
      ...(input.resolution ? { resolution: input.resolution } : {}),
      ...(input.length ? { length: input.length } : {}),
      ...(safeRefImages.length > 0 ? { images: safeRefImages } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
    };
    let task: Awaited<ReturnType<typeof host.mediaService.generate>>;
    if (input.model) {
      try {
        task = await host.mediaService.generate({
          ...baseMediaReq,
          model: input.model,
          ...(input.surface === "image" ? { fallbackModels: [] } : {}),
        });
      } catch (err) {
        if (
          input.signal?.aborted ||
          !(err instanceof Error && "code" in err && err.code === "MEDIA_MODEL_REMOVED")
        )
          throw err;
        // If a card's remembered media model or provider key was removed/disabled, fall back
        // transparently to the user's current default ready image/video model.
        task = await host.mediaService.generate(baseMediaReq);
      }
    } else {
      task = await host.mediaService.generate(baseMediaReq);
    }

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
    const isHtml = input.kind === "webpage" || input.kind === "slides";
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
        : input.kind === "slides"
          ? `outputs/presentations/${Date.now().toString(36)}-${safeSlug}.html`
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
        const existingFlowCardId = !input.batchIndex
          ? findCanvasWorkflowMappedCardId(state, {
              workflowId: input.workflowId,
              runId: input.runId,
              nodeId: input.nodeId,
            })
          : null;
        if (existingFlowCardId) {
          cardId = existingFlowCardId;
          return;
        }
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
                  text: relPath ? "" : (input.content ?? ""),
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

  const resolveReadableImagePaths = async (
    agentId: string | undefined,
    rawPaths: readonly string[] | undefined,
  ): Promise<string[] | undefined> => {
    if (!rawPaths || rawPaths.length === 0) return undefined;
    const cleanAgent = sanitizeWorkflowSegment(agentId) ?? defaultAgent;
    const candidateKeys = Array.from(
      new Set([`${host.spaceKey}::${cleanAgent}`, `${host.spaceKey}::${defaultAgent}`]),
    );
    const resolved: string[] = [];
    for (const raw of rawPaths) {
      const trimmed = typeof raw === "string" ? raw.trim() : "";
      if (!trimmed) continue;
      if (isAbsolute(trimmed)) {
        if (existsSync(trimmed) && !resolved.includes(trimmed)) {
          resolved.push(trimmed);
        }
        continue;
      }
      for (const compositeKey of candidateKeys) {
        try {
          const abs = await host.canvasStore.resolveSafeFilePath(compositeKey, trimmed);
          if (existsSync(abs)) {
            if (!resolved.includes(abs)) resolved.push(abs);
            break;
          }
        } catch {
          // Try next candidate scope or skip unreadable path gracefully.
        }
      }
    }
    return resolved.length > 0 ? resolved : undefined;
  };

  const wrappedRunLlmPrompt: LoomWorkflowRunnerDeps["runLlmPrompt"] = async (
    prompt,
    imagePaths,
    options,
  ) => {
    const resolvedImages = await resolveReadableImagePaths(options?.agentId, imagePaths);
    try {
      return await host.runLlmPrompt(prompt, resolvedImages, options);
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code?: unknown }).code)
          : "";
      const message = err instanceof Error ? err.message : String(err);
      if (
        resolvedImages &&
        resolvedImages.length > 0 &&
        (code === "vision_unsupported" || /vision_unsupported|不支持识图/i.test(message))
      ) {
        // Text-only models (e.g. DeepSeek) can still complete downstream layout/copy nodes
        // using the structured text & real media URL manifest without binary image attachments.
        return host.runLlmPrompt(prompt, undefined, options);
      }
      throw err;
    }
  };

  return new LoomWorkflowRunner({
    store: host.store,
    runLlmPrompt: wrappedRunLlmPrompt,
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
    ...(host.generateCanonicalArtifact
      ? {
          generateCanonicalArtifact: async (input) => {
            const cleanAgent = sanitizeWorkflowSegment(input.agentId) ?? defaultAgent;
            const compositeKey = `${host.spaceKey}::${cleanAgent}`;
            const safeUpstreamImages = await resolveMediaReferencePaths(
              compositeKey,
              input.upstreamImagePaths,
              input.modality === "image",
            );
            let mappedCanvasCardId = input.mappedCanvasCardId;
            if (input.deliverToCanvas && !mappedCanvasCardId && !input.batchIndex) {
              const targetProjectId = input.projectId || "default";
              const existingSnap = await host.canvasStore
                .getCanvasState(compositeKey, targetProjectId)
                .catch(() => null);
              mappedCanvasCardId =
                findCanvasWorkflowMappedCardId(existingSnap?.state, {
                  workflowId: input.workflowId,
                  runId: input.runId,
                  nodeId: input.nodeId,
                }) ?? undefined;
            }
            const res = await host.generateCanonicalArtifact!({
              ...input,
              agentId: cleanAgent,
              ...(safeUpstreamImages.length > 0 ? { upstreamImagePaths: safeUpstreamImages } : {}),
              ...(mappedCanvasCardId ? { mappedCanvasCardId } : {}),
            });
            let assetId = res.assetId;
            if (res.outputPath && !assetId) {
              const savedLib = await host.assetStore
                .saveFromWorkspaceFile(host.canvasStore, {
                  agentId: compositeKey,
                  path: res.outputPath,
                  name: input.title || basename(res.outputPath),
                })
                .catch(() => null);
              if (savedLib) {
                host.onAssetSaved?.(savedLib);
                assetId = savedLib.id;
              }
            }
            const previewUrl =
              res.previewUrl ||
              (res.outputPath && (input.modality === "image" || input.modality === "video")
                ? `/api/loom/files/agent/${encodeURIComponent(cleanAgent)}/${res.outputPath
                    .split("/")
                    .map((seg) => encodeURIComponent(seg))
                    .join("/")}`
                : undefined);
            return {
              ...res,
              ...(assetId ? { assetId } : {}),
              ...(previewUrl ? { previewUrl } : {}),
            };
          },
        }
      : {}),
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
    runBrowserAction: (input) =>
      runWorkflowBrowserAction(
        {
          engineDataRoot: host.engineDataRoot,
          spaceId: host.spaceId,
          spaceKey: host.spaceKey,
          defaultAgent,
          canvasStore: host.canvasStore,
          getLocale: () => resolveLoomLocale(getLocale()),
          sanitizeSegment: sanitizeWorkflowSegment,
          runLlmPrompt: host.runLlmPrompt,
        },
        input,
      ),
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
    readCanvasCards: defaultReadCanvasCards,
    ...(host.onRunCancelled ? { onRunCancelled: host.onRunCancelled } : {}),
    ...(host.onRunUpdated ? { onRunUpdated: host.onRunUpdated } : {}),
    ...(host.onRunEvent ? { onRunEvent: host.onRunEvent } : {}),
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
