import { readFileSync } from "node:fs";
import type { AgentInputImage } from "@designpod/adapter-kit";
import type {
  LoomCanvasRecord,
  LoomMediaGenerateInput,
  LoomMediaVideoMode,
} from "@designpod/canvas-contracts/ipc";
import { pickLoomText } from "@designpod/studio-engine";
import type { SearchableLibraryAssetKind } from "@designpod/studio-engine/agent-tools/library-assets";
import {
  LIBRARY_ASSET_KINDS,
  openLibraryAsset,
  searchLibraryAssets,
} from "@designpod/studio-engine/agent-tools/library-assets";
import { readConfirmedLoomBotHabitDefaults } from "@designpod/studio-engine/bot-habits";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { getLoomMediaModelsCatalog } from "@designpod/studio-engine/media/models";
import { LoomNotificationChannelStore } from "@designpod/studio-engine/notification-channels";
import { parseReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import { hydrateLoomIconsInHtml } from "@designpod/studio-engine/web-design";
import {
  readWorkspaceBotDefaults,
  readWorkspaceBrowserProfiles,
  readWorkspaceMediaOverrides,
} from "@designpod/studio-engine/workspace-settings-reader";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";
import type { MultiToolImageInput } from "../../media/tool-result-image.js";
import { multiImageToolResult } from "../../media/tool-result-image.js";
import type { RunContext } from "../assembly/run-context.js";
import {
  enrichWebpageMediaPrompt,
  extractDesignSystemMediaDna,
} from "./loom-design/brand-media-director.js";
import { stageReferenceImageToWorkspace } from "./loom-design/design-packet.js";
import {
  directPosterPrompt,
  type DirectPosterPromptResult,
  type PosterEditMode,
  type PosterQaPlan,
} from "./loom-design/poster-director.js";
import {
  summarizePosterQuality,
  type PosterQualityOutcome,
} from "./loom-design/poster-quality-loop.js";
import { createPosterQualityRunner } from "./loom-design/poster-quality-runner.js";
import { loadPersonalAssetPreview } from "./loom-design/visual-tool-results.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import { loomAppCliToolHandlers } from "./run-tools-loom-app-cli.js";
import { loomArtifactToolHandlers } from "./run-tools-loom-artifact.js";
import { loomBrowserToolHandlers } from "./run-tools-loom-browser.js";
import { loomClipToolHandlers } from "./run-tools-loom-clip.js";
import { loomCollabToolHandlers } from "./run-tools-loom-collab.js";
import { loomDesignSystemToolHandlers } from "./run-tools-loom-design-systems.js";
import { loomEditToolHandlers } from "./run-tools-loom-edit.js";
import { loomExportToolHandlers } from "./run-tools-loom-export.js";
import { loomFigmaToolHandlers } from "./run-tools-loom-figma.js";
import { loomInspirationToolHandlers } from "./run-tools-loom-inspiration.js";
import { loomLibraryToolHandlers } from "./run-tools-loom-library.js";
import type { LoomCanvasDeltaPayload } from "./run-tools-loom-shared.js";
import {
  applyCanvasOpOnProject,
  claimPrecreatedCanvasCard,
  createAesSecretCipher,
  defaultGeneratingStatusText,
  discardSupersededPrecreatedCard,
  findExistingCardIdByPath,
  getLoomServices,
  inferArtifactKind,
  notifyLoomCanvasUpdated,
  resolveLoomWorkspacePathForRun,
  resolveRunLocale,
  resolveSmartCardTitle,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";
import { loomSkillsToolHandlers } from "./run-tools-loom-skills.js";
import { loomWebDesignToolHandlers } from "./run-tools-loom-web-design.js";
import { loomWhiteboardToolHandlers } from "./run-tools-loom-whiteboard.js";
import { loomWorkflowToolHandlers } from "./run-tools-loom-workflow.js";

export { resolveLoomWorkspacePathForRun };

async function loomListProjects(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  try {
    const result = await canvasStore.listProjects(scoped.key);
    return call.finish(result);
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomReadCanvas(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const projectId =
    typeof call.args.project_id === "string" && call.args.project_id.trim()
      ? call.args.project_id.trim()
      : undefined;
  const { canvasStore, mediaService, mediaReady } = getLoomServices(ctx.deps.dataDir);
  const activeCardIds = new Set(
    [...(ctx.state?.precreatedCanvasCards?.values() ?? [])].map((entry) => entry.cardId),
  );
  try {
    await mediaReady;
    await mediaService
      .reconcileCanvasGeneratingCards(scoped.key, projectId, {
        activeCardIds,
      })
      .catch(() => false);
    const [snapshot, meta, files] = await Promise.all([
      canvasStore.getCanvasState(scoped.key, projectId),
      canvasStore.getProjectMeta(scoped.key, projectId).catch(() => null),
      canvasStore.listFiles(scoped.key).catch(() => []),
    ]);
    return call.finish({
      revision: snapshot.revision,
      state: snapshot.state,
      meta,
      files: files.slice(0, 100),
      ...(activeCardIds.size > 0 ? { activeTurnPrecreatedCardIds: [...activeCardIds] } : {}),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomReadFile(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const relPath = typeof call.args.path === "string" ? call.args.path.trim() : "";
  if (!relPath) return call.finish({ error: "path is required." });
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  try {
    const file = await canvasStore.readTextFile(scoped.key, relPath);
    return call.finish({ path: relPath, content: file.content, size: file.size });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomWriteFile(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const relPath = typeof call.args.path === "string" ? call.args.path.trim() : "";
  const text = typeof call.args.text === "string" ? call.args.text : "";
  const pre = await claimPrecreatedCanvasCard(ctx, call.executionId);
  if (!relPath) {
    if (pre && !pre.existedBefore) {
      const { canvasStore } = getLoomServices(ctx.deps.dataDir);
      await applyCanvasOpOnProject(canvasStore, scoped.key, pre.projectId, {
        type: "delete",
        id: pre.cardId,
      }).catch(() => undefined);
    }
    return call.finish({ error: "path is required." });
  }
  const addToCanvas = call.args.add_to_canvas !== false;
  const projectId =
    typeof call.args.project_id === "string" && call.args.project_id.trim()
      ? call.args.project_id.trim()
      : pre?.projectId;
  const explicitCardId =
    typeof call.args.card_id === "string" && call.args.card_id.trim()
      ? call.args.card_id.trim()
      : undefined;
  const kind = inferArtifactKind(relPath, text);
  const locale = await resolveRunLocale(ctx);
  const cardTitle = resolveSmartCardTitle({
    explicitTitle: typeof call.args.card_title === "string" ? call.args.card_title : undefined,
    filePath: relPath,
    content: text,
    kind,
    locale,
  });

  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  let cardId = explicitCardId;
  if (!cardId) {
    const resolvedProject = await resolveTargetProjectId(canvasStore, scoped.key, projectId).catch(
      () => undefined,
    );
    if (resolvedProject) {
      const snap = await canvasStore.getCanvasState(scoped.key, resolvedProject).catch(() => null);
      if (snap?.state) {
        cardId = findExistingCardIdByPath(
          snap.state as LoomCanvasRecord,
          relPath,
          pre?.existedBefore ? undefined : pre?.cardId,
        );
      }
    }
  }
  if (!cardId) {
    cardId = pre?.cardId;
  }
  try {
    let finalText = text;
    if (/\.html?$/i.test(relPath) && /data-(?:loom-)?icon=/i.test(text)) {
      const hydrated = await hydrateLoomIconsInHtml(text);
      finalText = hydrated.html;
    }
    const saved = await canvasStore.writeFile({
      agentId: scoped.key,
      path: relPath,
      text: finalText,
    });
    let canvasCard:
      | {
          nodeId: string;
          revision: number;
          projectId: string;
          existedBefore?: boolean;
          delta?: LoomCanvasDeltaPayload;
        }
      | undefined;
    if (addToCanvas) {
      const passContentToCanvas =
        kind === "document" ||
        kind === "note" ||
        kind === "text" ||
        kind === "table" ||
        kind === "storyboard" ||
        kind === "clip";
      const resolvedPhase = pre || cardId ? "updated" : "creating";
      canvasCard = await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId,
        cardId,
        title: cardTitle,
        kind,
        ...(passContentToCanvas ? { content: text } : {}),
        filePath: relPath,
        status: "done",
        phase: resolvedPhase,
      });
      await notifyLoomCanvasUpdated(ctx, {
        projectId: canvasCard.projectId,
        revision: canvasCard.revision,
        nodeIds: [canvasCard.nodeId],
        phase: resolvedPhase,
        kind,
        title: cardTitle,
        ...(canvasCard.delta ? { delta: canvasCard.delta } : {}),
      });
      await discardSupersededPrecreatedCard(ctx, canvasStore, scoped.key, pre, canvasCard.nodeId);
    } else if (pre && !pre.existedBefore) {
      const removed = await applyCanvasOpOnProject(canvasStore, scoped.key, pre.projectId, {
        type: "delete",
        id: pre.cardId,
      }).catch(() => null);
      if (removed) {
        await notifyLoomCanvasUpdated(ctx, {
          projectId: removed.projectId,
          revision: removed.revision,
          nodeIds: [],
          phase: "updated",
        });
      }
    }
    return call.finish({
      ok: true,
      file: saved,
      ...(canvasCard ? { canvasCard } : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (pre) {
      await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId: pre.projectId,
        cardId: pre.cardId,
        title: cardTitle,
        kind: pre.kind,
        status: "failed",
        error: message,
        phase: "failed",
      })
        .then((failedCard) =>
          notifyLoomCanvasUpdated(ctx, {
            projectId: failedCard.projectId,
            revision: failedCard.revision,
            nodeIds: [failedCard.nodeId],
            phase: "failed",
            kind: pre.kind,
            title: cardTitle,
          }),
        )
        .catch(() => undefined);
    }
    return call.finish({ error: message });
  }
}

async function loomUpsertCanvasCard(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const pre = await claimPrecreatedCanvasCard(ctx, call.executionId);
  const filePath =
    typeof call.args.file_path === "string" && call.args.file_path.trim()
      ? call.args.file_path.trim()
      : undefined;
  const content = typeof call.args.content === "string" ? call.args.content : undefined;
  const rawTitle = typeof call.args.title === "string" ? call.args.title.trim() : "";
  if (!rawTitle && !filePath && !content) {
    if (pre && !pre.existedBefore) {
      const { canvasStore } = getLoomServices(ctx.deps.dataDir);
      await applyCanvasOpOnProject(canvasStore, scoped.key, pre.projectId, {
        type: "delete",
        id: pre.cardId,
      }).catch(() => undefined);
    }
    return call.finish({ error: "title is required." });
  }
  const kind =
    typeof call.args.kind === "string" && call.args.kind.trim()
      ? call.args.kind.trim()
      : filePath
        ? inferArtifactKind(filePath, content)
        : (pre?.kind ?? "note");
  const locale = await resolveRunLocale(ctx);
  const title = resolveSmartCardTitle({
    explicitTitle: rawTitle || undefined,
    filePath,
    content,
    kind,
    locale,
  });
  const projectId =
    typeof call.args.project_id === "string" && call.args.project_id.trim()
      ? call.args.project_id.trim()
      : pre?.projectId;
  const cardId =
    typeof call.args.card_id === "string" && call.args.card_id.trim()
      ? call.args.card_id.trim()
      : pre?.cardId;
  const rawStatus = typeof call.args.status === "string" ? call.args.status.trim() : "";
  const status: "generating" | "done" | "failed" =
    rawStatus === "generating" || rawStatus === "failed" || rawStatus === "done"
      ? rawStatus
      : "done";
  const statusText =
    typeof call.args.status_text === "string" && call.args.status_text.trim()
      ? call.args.status_text.trim()
      : status === "generating"
        ? defaultGeneratingStatusText(kind, locale)
        : undefined;
  const phase =
    status === "generating"
      ? "creating"
      : status === "failed"
        ? "failed"
        : pre
          ? "updated"
          : "creating";

  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  let resolvedUpsertCardId =
    typeof call.args.card_id === "string" && call.args.card_id.trim()
      ? call.args.card_id.trim()
      : undefined;
  if (!resolvedUpsertCardId && filePath) {
    const resolvedProject = await resolveTargetProjectId(canvasStore, scoped.key, projectId).catch(
      () => undefined,
    );
    if (resolvedProject) {
      const snap = await canvasStore.getCanvasState(scoped.key, resolvedProject).catch(() => null);
      if (snap?.state) {
        resolvedUpsertCardId = findExistingCardIdByPath(
          snap.state as LoomCanvasRecord,
          filePath,
          pre?.existedBefore ? undefined : pre?.cardId,
        );
      }
    }
  }
  const effectiveUpsertCardId = resolvedUpsertCardId ?? cardId;
  try {
    const result = await upsertNodeOnCanvas(canvasStore, scoped.key, {
      projectId,
      cardId: effectiveUpsertCardId,
      title,
      kind,
      content,
      filePath,
      status,
      statusText,
      phase,
      x: typeof call.args.x === "number" ? call.args.x : undefined,
      y: typeof call.args.y === "number" ? call.args.y : undefined,
      width: typeof call.args.width === "number" ? call.args.width : undefined,
      height: typeof call.args.height === "number" ? call.args.height : undefined,
    });
    await notifyLoomCanvasUpdated(ctx, {
      projectId: result.projectId,
      revision: result.revision,
      nodeIds: [result.nodeId],
      phase,
      kind,
      title,
      ...(result.delta ? { delta: result.delta } : {}),
    });
    await discardSupersededPrecreatedCard(ctx, canvasStore, scoped.key, pre, result.nodeId);
    return call.finish({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (pre) {
      await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId: pre.projectId,
        cardId: pre.cardId,
        title,
        kind,
        status: "failed",
        error: message,
        phase: "failed",
      })
        .then((failedCard) =>
          notifyLoomCanvasUpdated(ctx, {
            projectId: failedCard.projectId,
            revision: failedCard.revision,
            nodeIds: [failedCard.nodeId],
            phase: "failed",
            kind,
            title,
          }),
        )
        .catch(() => undefined);
    }
    return call.finish({ error: message });
  }
}

async function loomListMediaModels(ctx: RunContext, call: ToolCall) {
  if (!ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const surface =
    call.args.surface === "image" || call.args.surface === "video" || call.args.surface === "music"
      ? call.args.surface
      : "all";
  const { mediaService, mediaReady } = getLoomServices(ctx.deps.dataDir);
  await mediaReady;

  try {
    const [catalog, config] = await Promise.all([
      Promise.resolve(getLoomMediaModelsCatalog()),
      mediaService.getConfig(),
    ]);
    const isProviderReady = (providerId: string): boolean => {
      if (providerId === "codex" || providerId === "codex-cli") {
        return config.cliStatus.codex.available;
      }
      if (providerId === "grok-cli") {
        return config.cliStatus.grok.available;
      }
      return Boolean(config.providers[providerId]?.configured);
    };

    const availableImageModels =
      surface === "image" || surface === "all"
        ? catalog.image.filter((model) => isProviderReady(model.provider))
        : [];
    const availableVideoModels =
      surface === "video" || surface === "all"
        ? catalog.video.filter((model) => isProviderReady(model.provider))
        : [];
    const availableMusicModels =
      surface === "music" || surface === "all"
        ? (catalog.music ?? []).filter((model) => isProviderReady(model.provider))
        : [];
    const configuredProviders = Object.entries(config.providers)
      .filter(([, view]) => view.configured)
      .map(([id]) => id);
    const includeDiagnostics = call.args.include_diagnostics !== false;

    let workspaceDiagnostics: Record<string, unknown> | undefined;
    if (includeDiagnostics) {
      const services = getLoomServices(ctx.deps.dataDir);
      const spaceId = ctx.run.spaceId;
      const spaceKey = scopedKeyForRun(ctx)?.spaceKey ?? "default";
      const cipher = createAesSecretCipher(resolveEncryptionKey(process.env));
      const channelStore = new LoomNotificationChannelStore(services.engineDataRoot, cipher);
      const mediaOverrides = readWorkspaceMediaOverrides(ctx.deps.dataDir, spaceId);
      const browserPolicy = readWorkspaceBrowserProfiles(ctx.deps.dataDir, spaceId);
      const botDefaults = readWorkspaceBotDefaults(ctx.deps.dataDir, spaceId);

      const imageCatalogModels = catalog.image.filter((model) => isProviderReady(model.provider));
      const videoCatalogModels = catalog.video.filter((model) => isProviderReady(model.provider));
      const musicCatalogModels = (catalog.music ?? []).filter((model) =>
        isProviderReady(model.provider),
      );

      workspaceDiagnostics = {
        surfaceReadiness: {
          image: {
            ready: imageCatalogModels.length > 0,
            modelCount: imageCatalogModels.length,
            defaultModel: config.defaultImageModel ?? null,
          },
          video: {
            ready: videoCatalogModels.length > 0,
            modelCount: videoCatalogModels.length,
            defaultModel: config.defaultVideoModel ?? null,
          },
          music: {
            ready: musicCatalogModels.length > 0,
            modelCount: musicCatalogModels.length,
            defaultModel: config.defaultMusicModel ?? null,
          },
        },
        cliProviders: {
          codex: {
            available: Boolean(config.cliStatus.codex.available),
            ...(config.cliStatus.codex.version ? { version: config.cliStatus.codex.version } : {}),
            ...(config.cliStatus.codex.message ? { message: config.cliStatus.codex.message } : {}),
          },
          grok: {
            available: Boolean(config.cliStatus.grok.available),
            ...(config.cliStatus.grok.version ? { version: config.cliStatus.grok.version } : {}),
            ...(config.cliStatus.grok.message ? { message: config.cliStatus.grok.message } : {}),
          },
        },
        mediaOverrides,
        browserPolicy: {
          defaultBrowser: browserPolicy.defaultBrowser,
          isolationMode: browserPolicy.isolationMode,
          persistCookies: browserPolicy.persistCookies,
          blockPopups: browserPolicy.blockPopups,
          hasUserChromeCdp: Boolean(browserPolicy.userChromeCdp),
        },
        botDefaults: {
          replyMode: botDefaults.replyMode,
          computerMode: botDefaults.computerMode,
          notifyOnFinish: botDefaults.notifyOnFinish,
          dailyCheckIns: botDefaults.dailyCheckIns,
        },
        counts: {
          notificationChannels: channelStore.list(spaceKey).length,
          workflows: services.getWorkflowStore(spaceKey).list().length,
          designSystems: services.getDesignSystemStore(spaceKey).list().assets.length,
          personalAssets: services
            .getPersonalAssetStore(spaceKey)
            .list()
            .filter((item) => !item.deletedAt && item.kind !== "folder").length,
        },
      };
    }

    return call.finish({
      ok: true,
      defaultImageModel: config.defaultImageModel ?? null,
      fallbackImageModels: config.fallbackImageModels ?? [],
      defaultVideoModel: config.defaultVideoModel ?? null,
      fallbackVideoModels: config.fallbackVideoModels ?? [],
      defaultMusicModel: config.defaultMusicModel ?? null,
      fallbackMusicModels: config.fallbackMusicModels ?? [],
      availableImageModels: availableImageModels.map((m) => ({
        id: m.id,
        label: m.label,
        provider: m.provider,
        caps: m.caps,
        ...(m.imageCapabilities ? { imageCapabilities: m.imageCapabilities } : {}),
      })),
      availableVideoModels: availableVideoModels.map((m) => ({
        id: m.id,
        label: m.label,
        provider: m.provider,
        caps: m.caps,
      })),
      availableMusicModels: availableMusicModels.map((m) => ({
        id: m.id,
        label: m.label,
        provider: m.provider,
        caps: m.caps,
      })),
      aspects: catalog.aspects,
      resolutions: catalog.resolutions,
      videoLengthsSec: catalog.videoLengthsSec ?? [3, 5, 8, 10, 15],
      musicLengthsSec: catalog.musicLengthsSec ?? [15, 30, 60, 120, 180],
      configuredProviders,
      ...(workspaceDiagnostics ? { workspaceDiagnostics } : {}),
      ...(availableImageModels.length === 0 &&
      availableVideoModels.length === 0 &&
      availableMusicModels.length === 0
        ? {
            setupHint: pickLoomText(
              await resolveRunLocale(ctx),
              "未检测到可用的生图/视频/音乐生成引擎，请引导用户前往「设置 → 默认模型配置」或「设置 → 服务商」添加 API Key 或登录 CLI。",
              "No image/video/music generation engine is configured. Ask the user to add an API key or sign in to a CLI under Settings → Default Models or Settings → Providers.",
            ),
          }
        : {}),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function placeMediaResultOnCanvas(
  canvasStore: LoomCanvasStore,
  key: string,
  projectId: string,
  kind: "image" | "video" | "audio",
  filePath: string,
  title: string,
  options?: {
    cardId?: string;
    aspectRatio?: string;
    prompt?: string;
    taskId?: string;
    upstreamNodeId?: string;
    phase?: "creating" | "updated";
  },
) {
  return upsertNodeOnCanvas(canvasStore, key, {
    projectId,
    cardId: options?.cardId,
    title,
    kind,
    filePath,
    status: "done",
    aspectRatio: options?.aspectRatio,
    prompt: options?.prompt,
    taskId: options?.taskId,
    ...(options?.upstreamNodeId ? { upstreamNodeId: options.upstreamNodeId } : {}),
    phase: options?.phase ?? (options?.cardId ? "updated" : "creating"),
  });
}

const CHAT_MEDIA_GRACE_WAIT_MS = 45_000;
// Wait briefly in-chat so fast images return directly; slower ones flip to background canvas tracking.

function buildPosterDirectorSummary(
  posterDirectorResult: DirectPosterPromptResult | undefined,
  posterReferencePaths: readonly string[],
) {
  if (!posterDirectorResult || posterDirectorResult.lane === "none") return undefined;
  const firstRef = posterDirectorResult.references[0];
  const selectedRefOrigin =
    firstRef?.origin ??
    (firstRef
      ? firstRef.source === "personal-library"
        ? "personal-library"
        : "public-inspiration"
      : undefined);
  return {
    lane: posterDirectorResult.lane,
    track: posterDirectorResult.track,
    referenceStrategy: posterDirectorResult.referenceStrategy,
    archetype: posterDirectorResult.archetype,
    idea: posterDirectorResult.concept?.idea,
    device: posterDirectorResult.concept?.device,
    headline: posterDirectorResult.concept?.headline,
    candidateRefCount: posterDirectorResult.candidateRefCount,
    referenceCount: posterDirectorResult.references.length,
    selectedRefId: firstRef?.id,
    selectedRefSource: firstRef?.source,
    selectedRefOrigin,
    selectedRefTitle: firstRef?.title,
    selectedRefPath: posterReferencePaths[0],
    selectedRefReason: posterDirectorResult.concept?.selectedRefReason,
    usedIdeation: posterDirectorResult.usedIdeation,
    latencyMs: posterDirectorResult.latencyMs,
  };
}

function appendPosterReferenceNote(
  locale: Parameters<typeof pickLoomText>[0],
  summary: ReturnType<typeof buildPosterDirectorSummary>,
): string {
  if (!summary?.selectedRefTitle) return "";
  const isPersonal = summary.selectedRefOrigin === "personal-library";
  return pickLoomText(
    locale,
    isPersonal
      ? ` 本次海报已优先命中并绑定你个人资产库中的参考标杆「${summary.selectedRefTitle}」（候选 ${summary.candidateRefCount ?? 0} 张中选 1 张）；若用户询问参考图，请直接如实说明来自个人资产库。`
      : ` 本次海报已自动检索公共灵感库并绑定参考标杆「${summary.selectedRefTitle}」（来源：${summary.selectedRefSource ?? "gallery"}，候选 ${summary.candidateRefCount ?? 0} 张中选 1 张）；若用户询问参考图，请直接如实说明。`,
    isPersonal
      ? ` Built-in poster director matched and bound reference poster "${summary.selectedRefTitle}" from the user's Personal Asset Library (1 of ${summary.candidateRefCount ?? 0} candidates); report this origin accurately if asked.`
      : ` Built-in poster director retrieved ${summary.candidateRefCount ?? 0} gallery candidates and bound public inspiration reference "${summary.selectedRefTitle}" (source: ${summary.selectedRefSource ?? "gallery"}); report this reference accurately if asked.`,
  );
}

async function loomGenerateMedia(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const pre = await claimPrecreatedCanvasCard(ctx, call.executionId);
  const mediaKind: "image" | "video" | "music" =
    call.args.kind === "music" ? "music" : call.args.kind === "video" ? "video" : "image";
  const kind: "image" | "video" | "audio" =
    mediaKind === "video" ? "video" : mediaKind === "music" ? "audio" : "image";
  const prompt = typeof call.args.prompt === "string" ? call.args.prompt.trim() : "";
  if (!prompt) {
    if (pre && !pre.existedBefore) {
      const { canvasStore } = getLoomServices(ctx.deps.dataDir);
      await applyCanvasOpOnProject(canvasStore, scoped.key, pre.projectId, {
        type: "delete",
        id: pre.cardId,
      }).catch(() => undefined);
    }
    return call.finish({ error: "prompt is required." });
  }

  const {
    canvasStore,
    mediaService,
    mediaReady,
    getDesignSystemStore,
    getPersonalAssetStore,
    getInspirationService,
  } = getLoomServices(ctx.deps.dataDir);
  await mediaReady;

  const placeOnCanvas = call.args.place_on_canvas !== false;
  // Default to non-blocking parallel fire-and-track when placing on canvas so the loading card
  // appears immediately while chat continues writing copy; wait only when explicitly requested
  // or when not placing on canvas.
  const shouldWait = typeof call.args.wait === "boolean" ? call.args.wait : !placeOnCanvas;
  const requestedProjectId =
    typeof call.args.project_id === "string" && call.args.project_id.trim()
      ? call.args.project_id.trim()
      : pre?.projectId;
  const locale = await resolveRunLocale(ctx);
  const cardTitle = resolveSmartCardTitle({
    explicitTitle: typeof call.args.title === "string" ? call.args.title : undefined,
    prompt,
    kind,
    locale,
  });
  const explicitAspectRatio =
    typeof call.args.aspect_ratio === "string" && call.args.aspect_ratio.trim()
      ? call.args.aspect_ratio.trim()
      : undefined;
  const habitDefaults =
    mediaKind === "image" && !explicitAspectRatio
      ? readConfirmedLoomBotHabitDefaults(ctx.deps.dataDir, ctx.run.spaceId, ctx.bot.id)
      : null;
  const forWebpage = call.args.for_webpage === true;
  const explicitDesignSystemId =
    typeof call.args.design_system_id === "string" && call.args.design_system_id.trim()
      ? call.args.design_system_id.trim()
      : undefined;
  const aspectRatio =
    explicitAspectRatio ??
    habitDefaults?.imageRatio ??
    (forWebpage && mediaKind === "image" ? "16:9" : undefined);
  const videoModeRaw = typeof call.args.video_mode === "string" ? call.args.video_mode.trim() : "";
  const videoMode: LoomMediaVideoMode | undefined =
    videoModeRaw === "t2v" ||
    videoModeRaw === "i2v" ||
    videoModeRaw === "firstlast" ||
    videoModeRaw === "omni"
      ? videoModeRaw
      : undefined;

  let placeholderCardId: string | undefined = pre?.cardId;
  let resolvedProjectId = requestedProjectId;
  let effectiveAspectRatio = aspectRatio;
  let effectivePrompt = prompt;

  const markMediaCardFailed = async (errorMessage: string) => {
    if (!placeOnCanvas || !resolvedProjectId || !placeholderCardId) return;
    await upsertNodeOnCanvas(canvasStore, scoped.key, {
      projectId: resolvedProjectId,
      cardId: placeholderCardId,
      title: cardTitle,
      kind,
      status: "failed",
      error: errorMessage,
      aspectRatio: effectiveAspectRatio,
      prompt: effectivePrompt,
      phase: "failed",
    })
      .then((failedCard) =>
        notifyLoomCanvasUpdated(ctx, {
          projectId: failedCard.projectId,
          revision: failedCard.revision,
          nodeIds: [failedCard.nodeId],
          phase: "failed",
          kind,
          title: cardTitle,
        }),
      )
      .catch(() => undefined);
  };

  try {
    resolvedProjectId = placeOnCanvas
      ? await resolveTargetProjectId(canvasStore, scoped.key, requestedProjectId)
      : requestedProjectId;

    const rawReferenceInputs = Array.isArray(call.args.reference_images)
      ? call.args.reference_images.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
    const hasExplicitInspirationRef = rawReferenceInputs.some((item) =>
      item.trim().startsWith("inspiration:"),
    );
    const explicitReferenceStrategyArg =
      typeof call.args.reference_strategy === "string" && call.args.reference_strategy.trim()
        ? call.args.reference_strategy.trim()
        : undefined;
    const effectiveReferenceStrategy = explicitReferenceStrategyArg
      ? parseReferenceStrategy(explicitReferenceStrategyArg, "library_first")
      : hasExplicitInspirationRef
        ? "off"
        : "library_first";

    const resolvedReferenceImages: string[] = [];
    if (rawReferenceInputs.length > 0) {
      const personalAssetStore = getPersonalAssetStore(ctx.run.spaceId);
      const inspirationService = getInspirationService();
      for (const rawItem of rawReferenceInputs) {
        const item = rawItem.trim();
        if (!item) continue;
        const staged = await stageReferenceImageToWorkspace({
          rawRef: item,
          scopedKey: scoped.key,
          canvasStore,
          personalAssetStore,
          inspirationService,
        });
        if (staged) {
          resolvedReferenceImages.push(staged);
        }
      }
    }

    let posterDirectorResult: DirectPosterPromptResult | undefined;
    let posterQaPlan: PosterQaPlan | undefined;
    const posterReferencePaths: string[] = [];
    let boundDsMarkdown: string | undefined;
    if (mediaKind === "image" && explicitDesignSystemId) {
      try {
        const dsStore = getDesignSystemStore(scoped.spaceKey);
        const ds = await dsStore.getWithMirror(explicitDesignSystemId);
        const currentVer =
          ds?.versions.find((v) => v.versionId === ds.currentVersionId) ?? ds?.versions[0];
        boundDsMarkdown = currentVer?.markdown;
      } catch {
        // Non-blocking
      }
    }

    if (mediaKind === "image" && forWebpage) {
      try {
        const dna = extractDesignSystemMediaDna(boundDsMarkdown, prompt);
        effectivePrompt = enrichWebpageMediaPrompt(prompt, dna);
      } catch {
        // Non-blocking: fall back to raw prompt if design system lookup fails.
      }
    } else if (mediaKind === "image") {
      const posterModeRaw =
        typeof call.args.poster_mode === "string" ? call.args.poster_mode.trim() : "";
      const posterMode =
        posterModeRaw === "direct" ||
        posterModeRaw === "bypass" ||
        posterModeRaw === "layered" ||
        posterModeRaw === "auto"
          ? posterModeRaw
          : undefined;
      const posterTrackRaw =
        typeof call.args.poster_track === "string" ? call.args.poster_track.trim() : "";
      const posterTrack =
        posterTrackRaw === "commercial" ||
        posterTrackRaw === "concept" ||
        posterTrackRaw === "auto"
          ? posterTrackRaw
          : undefined;
      const editModeRaw =
        typeof call.args.edit_mode === "string" ? call.args.edit_mode.trim() : "";
      const editMode: PosterEditMode | undefined =
        editModeRaw === "refine" || editModeRaw === "extend" ? editModeRaw : undefined;

      // Load anchor poster image when refining or extending an existing approved poster
      let anchorImage: AgentInputImage | undefined;
      if ((editMode === "refine" || editMode === "extend") && resolvedReferenceImages[0]) {
        try {
          const anchorBytes = readFileSync(
            await canvasStore.resolveSafeFilePath(scoped.key, resolvedReferenceImages[0]),
          );
          anchorImage = {
            name: "anchor-poster.png",
            mimeType: "image/png",
            data: anchorBytes,
          };
        } catch {
          // Non-blocking
        }
      }

      try {
        posterDirectorResult = await directPosterPrompt({
          prompt,
          userTurnPrompt: ctx.task?.prompt,
          title: cardTitle,
          explicitAspectRatio: effectiveAspectRatio,
          posterMode,
          posterTrack,
          editMode,
          wantsCutout: call.args.operation === "cutout",
          designSystemMarkdown: boundDsMarkdown,
          userAssetCount: editMode ? 0 : resolvedReferenceImages.length,
          anchorImage,
          inspirationService: getInspirationService(),
          personalAssetStore: getPersonalAssetStore(ctx.run.spaceId),
          referenceStrategy: effectiveReferenceStrategy,
          runtime: ctx.deps.runtime,
          runModel: ctx.runModel,
          botId: ctx.bot.id,
          spaceId: ctx.run.spaceId,
          userId: ctx.run.userId,
          traceId: ctx.run.id,
          signal: ctx.deps.shutdownSignal,
        });
        if (
          posterDirectorResult.lane === "fast-director" ||
          posterDirectorResult.lane === "layered-pure"
        ) {
          effectivePrompt = posterDirectorResult.prompt;
          if (!effectiveAspectRatio && posterDirectorResult.aspectRatio) {
            effectiveAspectRatio = posterDirectorResult.aspectRatio;
          }
          // Searched reference posters travel to the image model (after any user assets).
          for (const ref of posterDirectorResult.references) {
            const relPath = `inputs/references/poster-ref-${ref.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24)}-${posterReferencePaths.length}.jpg`;
            try {
              await canvasStore.writeFile({
                agentId: scoped.key,
                path: relPath,
                base64: Buffer.from(ref.image.data).toString("base64"),
              });
              posterReferencePaths.push(relPath);
            } catch {
              // A reference that cannot be staged is simply skipped.
            }
          }
        } else if (boundDsMarkdown) {
          // Even in bypass/none mode, preserve explicit DESIGN.md palette DNA when user bound one
          const dna = extractDesignSystemMediaDna(boundDsMarkdown, prompt);
          effectivePrompt = enrichWebpageMediaPrompt(prompt, dna);
        }
        posterQaPlan = posterDirectorResult.qaPlan ?? undefined;
      } catch {
        // Non-blocking: fall back cleanly to raw prompt
      }
    }

    const input: LoomMediaGenerateInput = {
      agentId: scoped.key,
      surface: mediaKind,
      prompt: effectivePrompt,
      ...(effectiveAspectRatio ? { aspect: effectiveAspectRatio } : {}),
      ...(typeof call.args.resolution === "string" && call.args.resolution.trim()
        ? { resolution: call.args.resolution.trim() }
        : {}),
      ...(typeof call.args.length === "number" && call.args.length > 0
        ? { length: Math.trunc(call.args.length) }
        : {}),
      ...(call.args.operation === "cutout" ? { operation: "cutout" as const } : {}),
      ...(videoMode ? { videoMode } : {}),
      ...(typeof call.args.model_id === "string" && call.args.model_id.trim()
        ? { model: call.args.model_id.trim() }
        : {}),
      ...(resolvedReferenceImages.length + posterReferencePaths.length > 0
        ? { images: [...resolvedReferenceImages, ...posterReferencePaths] }
        : {}),
      ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
    };

    const posterDirectorSummary = buildPosterDirectorSummary(
      posterDirectorResult,
      posterReferencePaths,
    );

    // Independent poster QA (+ one anchored repair that never replaces the original).
    const posterQuality =
      posterQaPlan && ctx.deps.runtime && ctx.runModel && !process.env.VITEST
        ? createPosterQualityRunner({
            plan: posterQaPlan,
            userPrompt: posterDirectorResult?.brief || prompt,
            runtime: ctx.deps.runtime,
            runModel: ctx.runModel,
            botId: ctx.bot.id,
            spaceId: ctx.run.spaceId,
            userId: ctx.run.userId,
            traceId: ctx.run.id,
            signal: ctx.deps.shutdownSignal,
            readFile: async (relPath) => {
              try {
                return readFileSync(await canvasStore.resolveSafeFilePath(scoped.key, relPath));
              } catch {
                return null;
              }
            },
            generateRepair: async ({ prompt: repairPrompt, anchorPath }) => {
              const repairTask = await mediaService.generate({
                agentId: scoped.key,
                surface: "image",
                prompt: repairPrompt,
                ...(effectiveAspectRatio ? { aspect: effectiveAspectRatio } : {}),
                ...(typeof call.args.model_id === "string" && call.args.model_id.trim()
                  ? { model: call.args.model_id.trim() }
                  : {}),
                images: [anchorPath],
                ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
              });
              const repairDone = await mediaService.waitForTask(repairTask.taskId, 0);
              return repairDone.status === "done" && repairDone.file?.name
                ? { path: repairDone.file.name, taskId: repairTask.taskId }
                : null;
            },
          })
        : undefined;

    const runPosterQuality = async (originalPath: string): Promise<PosterQualityOutcome | undefined> => {
      if (!posterQuality) return undefined;
      const outcome = await posterQuality(originalPath);
      if (outcome.keepRepaired && outcome.repaired && placeOnCanvas && resolvedProjectId) {
        const repairedCard = await placeMediaResultOnCanvas(
          canvasStore,
          scoped.key,
          resolvedProjectId,
          "image",
          outcome.repaired.path,
          `${cardTitle} · ${pickLoomText(locale, "修正版", "Revised")}`,
          {
            aspectRatio: effectiveAspectRatio,
            prompt: effectivePrompt,
            taskId: outcome.repaired.taskId,
            ...(placeholderCardId ? { upstreamNodeId: placeholderCardId } : {}),
            phase: "creating",
          },
        ).catch(() => undefined);
        if (repairedCard) {
          await notifyLoomCanvasUpdated(ctx, {
            projectId: repairedCard.projectId,
            revision: repairedCard.revision,
            nodeIds: [repairedCard.nodeId],
            phase: "creating",
            kind,
            title: cardTitle,
            ...(repairedCard.delta ? { delta: repairedCard.delta } : {}),
          }).catch(() => undefined);
        }
      }
      return outcome;
    };

    const task = await mediaService.generate(input);

    if (placeOnCanvas && resolvedProjectId) {
      const placeholderPhase = pre ? "updated" : "creating";
      const placeholder = await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId: resolvedProjectId,
        cardId: placeholderCardId,
        title: cardTitle,
        kind,
        status: "generating",
        statusText: defaultGeneratingStatusText(kind, locale),
        aspectRatio: effectiveAspectRatio,
        prompt: effectivePrompt,
        taskId: task.taskId,
        phase: placeholderPhase,
      });
      placeholderCardId = placeholder.nodeId;
      resolvedProjectId = placeholder.projectId;
      await notifyLoomCanvasUpdated(ctx, {
        projectId: placeholder.projectId,
        revision: placeholder.revision,
        nodeIds: [placeholder.nodeId],
        phase: placeholderPhase,
        kind,
        title: cardTitle,
        ...(placeholder.delta ? { delta: placeholder.delta } : {}),
      });
    } else if (pre && !pre.existedBefore) {
      await applyCanvasOpOnProject(canvasStore, scoped.key, pre.projectId, {
        type: "delete",
        id: pre.cardId,
      }).catch(() => undefined);
      placeholderCardId = undefined;
    }

    const attachBackgroundMediaFinalizer = () => {
      if (!placeOnCanvas || !resolvedProjectId) return;
      void mediaService
        .waitForTask(task.taskId, 0)
        .then(async (done) => {
          if (done.status === "done" && done.file?.name) {
            const finalized = await placeMediaResultOnCanvas(
              canvasStore,
              scoped.key,
              resolvedProjectId!,
              kind,
              done.file.name,
              cardTitle,
              {
                cardId: placeholderCardId,
                aspectRatio: effectiveAspectRatio,
                prompt: effectivePrompt,
                taskId: task.taskId,
                phase: "updated",
              },
            );
            await notifyLoomCanvasUpdated(ctx, {
              projectId: finalized.projectId,
              revision: finalized.revision,
              nodeIds: [finalized.nodeId],
              phase: "updated",
              kind,
              title: cardTitle,
              ...(finalized.delta ? { delta: finalized.delta } : {}),
            });
            await runPosterQuality(done.file.name).catch(() => undefined);
          } else if (done.status === "failed" || done.status === "interrupted") {
            await markMediaCardFailed(done.error || "Media generation failed.");
          }
        })
        .catch(async (err) => {
          const settled = mediaService.getTaskSnapshot(task.taskId);
          if (settled?.status === "done" && settled.file?.name) {
            const finalized = await placeMediaResultOnCanvas(
              canvasStore,
              scoped.key,
              resolvedProjectId!,
              kind,
              settled.file.name,
              cardTitle,
              {
                cardId: placeholderCardId,
                aspectRatio: effectiveAspectRatio,
                prompt: effectivePrompt,
                taskId: task.taskId,
                phase: "updated",
              },
            ).catch(() => undefined);
            if (finalized) {
              await notifyLoomCanvasUpdated(ctx, {
                projectId: finalized.projectId,
                revision: finalized.revision,
                nodeIds: [finalized.nodeId],
                phase: "updated",
                kind,
                title: cardTitle,
              });
            }
            return;
          }
          await markMediaCardFailed(
            err instanceof Error
              ? err.message
              : pickLoomText(locale, "生成超时，请重试", "Generation timed out, please retry"),
          );
        });
    };

    if (shouldWait) {
      let finalTask: Awaited<ReturnType<typeof mediaService.waitForTask>>;
      try {
        finalTask = await mediaService.waitForTask(
          task.taskId,
          mediaKind === "music" ? 0 : CHAT_MEDIA_GRACE_WAIT_MS,
        );
      } catch (waitErr) {
        const liveTask = mediaService.getTaskSnapshot(task.taskId);
        if (liveTask && (liveTask.status === "queued" || liveTask.status === "running")) {
          attachBackgroundMediaFinalizer();
          return call.finish({
            ok: true,
            pending: true,
            task: { ...liveTask, agentId: scoped.agentId },
            ...(placeholderCardId && resolvedProjectId
              ? { canvasCard: { nodeId: placeholderCardId, projectId: resolvedProjectId } }
              : {}),
            ...(posterDirectorSummary ? { posterDirector: posterDirectorSummary } : {}),
            note:
              (placeOnCanvas
                ? pickLoomText(
                    locale,
                    "已在画布上创建卡片并在后台继续生成，完成后会自动填入这张卡片。请直接告知用户卡片正在画布生成中并附上卡片链接，不要重复调用生成工具，也不要等待。",
                    "A card has been created on the canvas and is generating in the background; it will update automatically once complete. Inform the user that the card is generating and share its link—do not re-call the tool or wait.",
                  )
                : pickLoomText(
                    locale,
                    "后台仍在生成中，稍后可通过任务状态查看生成结果。",
                    "Still generating in the background; check task status later for the result.",
                  )) + appendPosterReferenceNote(locale, posterDirectorSummary),
          });
        }
        throw waitErr;
      }
      if (finalTask.status === "failed" || finalTask.status === "interrupted") {
        const errMsg = finalTask.error || "Media generation failed.";
        await markMediaCardFailed(errMsg);
        return call.finish({
          error: errMsg,
          task: { ...finalTask, agentId: scoped.agentId },
        });
      }
      const filePath = finalTask.file?.name;
      const canvasCard =
        placeOnCanvas && filePath && resolvedProjectId && finalTask.status === "done"
          ? await placeMediaResultOnCanvas(
              canvasStore,
              scoped.key,
              resolvedProjectId,
              kind,
              filePath,
              cardTitle,
              {
                cardId: placeholderCardId,
                aspectRatio: effectiveAspectRatio,
                prompt: effectivePrompt,
                taskId: task.taskId,
                phase: placeholderCardId ? "updated" : "creating",
              },
            )
          : undefined;
      if (canvasCard) {
        await notifyLoomCanvasUpdated(ctx, {
          projectId: canvasCard.projectId,
          revision: canvasCard.revision,
          nodeIds: [canvasCard.nodeId],
          phase: "updated",
          kind,
          title: cardTitle,
          ...(canvasCard.delta ? { delta: canvasCard.delta } : {}),
        });
      }
      const qualityOutcome =
        filePath && finalTask.status === "done" ? await runPosterQuality(filePath) : undefined;
      return call.finish({
        ok: true,
        task: { ...finalTask, agentId: scoped.agentId },
        ...(filePath ? { path: filePath } : {}),
        ...(canvasCard ? { canvasCard } : {}),
        ...(posterDirectorSummary ? { posterDirector: posterDirectorSummary } : {}),
        ...(qualityOutcome ? { posterQuality: summarizePosterQuality(qualityOutcome) } : {}),
      });
    }

    attachBackgroundMediaFinalizer();

    return call.finish({
      ok: true,
      pending: true,
      status: "generating",
      task: { ...task, agentId: scoped.agentId },
      ...(placeholderCardId && resolvedProjectId
        ? { canvasCard: { nodeId: placeholderCardId, projectId: resolvedProjectId } }
        : {}),
      ...(posterDirectorSummary ? { posterDirector: posterDirectorSummary } : {}),
      note:
        pickLoomText(
          locale,
          "状态为 pending（后台生成中）：加载中的卡片已经立刻出现在画布上，后台正在独立生成媒体，完成后会自动填入这张卡片。重要：严禁在回复中声称「已生成完成」，请如实告诉用户「已在画布上创建加载中的卡片，后台正在生成中，稍后会自动呈现」，然后同步写出配套说明和卡片链接，不要等待也不要重复调用。",
          "Status is pending (generating in background): a loading card is now on the canvas and will populate automatically when media generation finishes. Important: do NOT claim generation is complete; tell the user the card is generating in the background and share its link without waiting or calling the tool again.",
        ) +
        appendPosterReferenceNote(locale, posterDirectorSummary) +
        (posterQuality
          ? pickLoomText(
              locale,
              "该海报已开启 P0 硬伤检查：仅在检测到错字、参考图商标/人物泄漏或严重画面崩坏时，才会在原图旁边连线生成「· 修正版」卡片，原图保留且不产生多余报告卡。",
              " Independent poster QA is on: after generation the image is checked for text and quality, and if it fails a '· Revised' card appears next to it while the original is kept. You may tell the user this, but never claim it already passed QA.",
            )
          : ""),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await markMediaCardFailed(message);
    return call.finish({ error: message });
  }
}

async function loomSearchLibraryAssets(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const services = getLoomServices(ctx.deps.dataDir);
  const store = services.getPersonalAssetStore(scoped.spaceKey);
  const workflowStore = services.getWorkflowStore(scoped.spaceKey);
  const rawKind = typeof call.args.kind === "string" ? call.args.kind.trim() : "";
  const kind = LIBRARY_ASSET_KINDS.includes(rawKind as SearchableLibraryAssetKind)
    ? (rawKind as SearchableLibraryAssetKind)
    : undefined;
  const tags = Array.isArray(call.args.tags)
    ? call.args.tags
        .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
        .map((t) => t.trim())
    : undefined;
  const folderId = typeof call.args.folder_id === "string" ? call.args.folder_id.trim() : "";
  const spaceId = typeof call.args.space_id === "string" ? call.args.space_id.trim() : "";
  const extraQueries = Array.isArray(call.args.queries)
    ? call.args.queries
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
    : [];
  const mergedLibraryQuery = [
    typeof call.args.query === "string" ? call.args.query.trim() : "",
    ...extraQueries,
  ]
    .filter(Boolean)
    .join(" ")
    .trim();
  try {
    const result = await searchLibraryAssets(
      scoped.agentId,
      {
        ...(mergedLibraryQuery ? { query: mergedLibraryQuery } : {}),
        ...(tags && tags.length > 0 ? { tags } : {}),
        ...(kind ? { kind } : {}),
        ...(folderId ? { folder_id: folderId } : {}),
        ...(spaceId ? { space_id: spaceId } : {}),
        only_current_agent: call.args.only_current_agent === true,
        ...(typeof call.args.limit === "number" ? { limit: call.args.limit } : {}),
      },
      {
        listAssets: () => store.list(),
        workflows: () => ({
          list: () => workflowStore.list(),
          get: (workflowId: string) => workflowStore.get(workflowId),
          runs: (input: { workflowId: string; limit: number }) =>
            workflowStore.listRuns(input.workflowId, input.limit),
        }),
      },
    );
    const modelSeesImages = Boolean(ctx.computer?.modelSeesImages);
    const previewImages: MultiToolImageInput[] = [];
    const enrichedHits = result.hits.map((hit) => {
      const preview = loadPersonalAssetPreview(store, hit.assetId);
      if (preview.bytes && previewImages.length < 3) {
        previewImages.push({
          label: `${hit.name} (personal-asset:${hit.assetId})`,
          bytes: preview.bytes,
        });
      }
      return {
        ...hit,
        assetRef: `personal-asset:${hit.assetId}`,
        previewUrl: `/api/loom/files/personal-asset/${encodeURIComponent(hit.assetId)}`,
        ...(preview.textExcerpt ? { contentExcerpt: preview.textExcerpt } : {}),
      };
    });
    const payload = await multiImageToolResult(
      previewImages,
      { ok: true, ...result, hits: enrichedHits },
      modelSeesImages,
      { maxImages: 3, maxEdge: 1024 },
    );
    return call.finish(payload);
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomUseLibraryAsset(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const assetId = typeof call.args.asset_id === "string" ? call.args.asset_id.trim() : "";
  if (!assetId) return call.finish({ error: "asset_id is required." });

  const services = getLoomServices(ctx.deps.dataDir);
  const store = services.getPersonalAssetStore(scoped.spaceKey);
  try {
    const result = await openLibraryAsset(
      scoped.agentId,
      {
        asset_id: assetId,
        ...(typeof call.args.stage_to_workspace === "boolean"
          ? { stage_to_workspace: call.args.stage_to_workspace }
          : {}),
        ...(typeof call.args.include_prompt === "boolean"
          ? { include_prompt: call.args.include_prompt }
          : {}),
      },
      {
        readAsset: (id) => store.read(id),
        useInWorkspace: async ({ assetId: id }) => {
          const used = await store.useInWorkspace(services.canvasStore, {
            assetId: id,
            agentId: scoped.key,
          });
          const asset = store.read(id);
          const latest = asset.versions.at(-1);
          return {
            stagedPath: used.file.path,
            mime: latest?.mime ?? "application/octet-stream",
            filename: latest?.filename ?? asset.name,
          };
        },
      },
    );
    const preview = loadPersonalAssetPreview(store, assetId);
    const enrichedDetails: Record<string, unknown> = {
      ok: true,
      ...result,
      assetRef: `personal-asset:${assetId}`,
      previewUrl: `/api/loom/files/personal-asset/${encodeURIComponent(assetId)}`,
      ...(preview.textExcerpt ? { contentExcerpt: preview.textExcerpt } : {}),
    };
    const payload = preview.bytes
      ? await multiImageToolResult(
          [{ label: `${result.name} (personal-asset:${assetId})`, bytes: preview.bytes }],
          enrichedDetails,
          Boolean(ctx.computer?.modelSeesImages),
          { maxImages: 1, maxEdge: 1280 },
        )
      : enrichedDetails;
    return call.finish(payload);
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomSaveLibraryAsset(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const relPath = typeof call.args.path === "string" ? call.args.path.trim() : "";
  if (!relPath) return call.finish({ error: "path is required." });

  const services = getLoomServices(ctx.deps.dataDir);
  const store = services.getPersonalAssetStore(scoped.spaceKey);
  const parentId =
    typeof call.args.parent_id === "string" && call.args.parent_id.trim()
      ? call.args.parent_id.trim()
      : undefined;
  const spaceId =
    typeof call.args.space_id === "string" && call.args.space_id.trim()
      ? call.args.space_id.trim()
      : undefined;
  try {
    if (parentId) {
      const parent = store.read(parentId);
      if (parent.kind !== "folder") {
        return call.finish({ error: `Target parent_id '${parentId}' is not a folder.` });
      }
    }
    const saved = await store.saveFromWorkspaceFile(services.canvasStore, {
      agentId: scoped.key,
      path: relPath,
      ...(typeof call.args.name === "string" && call.args.name.trim()
        ? { name: call.args.name.trim() }
        : {}),
      ...(spaceId ? { spaceId } : {}),
    });
    const description =
      typeof call.args.description === "string" && call.args.description.trim()
        ? call.args.description.trim()
        : undefined;
    const tags = Array.isArray(call.args.tags)
      ? call.args.tags
          .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
          .map((t) => t.trim())
      : undefined;
    const finalAsset =
      description !== undefined ||
      (tags && tags.length > 0) ||
      parentId !== undefined ||
      spaceId !== undefined
        ? store.patch(saved.id, {
            ...(description !== undefined ? { description } : {}),
            ...(tags && tags.length > 0 ? { tags } : {}),
            ...(parentId !== undefined ? { parentId } : {}),
            ...(spaceId !== undefined ? { spaceId } : {}),
          })
        : saved;
    return call.finish({
      ok: true,
      asset: {
        id: finalAsset.id,
        name: finalAsset.name,
        kind: finalAsset.kind,
        parentId: finalAsset.parentId,
        spaceId: finalAsset.spaceId,
        tags: [...finalAsset.tags],
      },
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomMediaTasks(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const { mediaService, mediaReady } = getLoomServices(ctx.deps.dataDir);
  await mediaReady;

  const taskId = typeof call.args.task_id === "string" ? call.args.task_id.trim() : "";
  const action = call.args.action === "get" || (!call.args.action && taskId) ? "get" : "list";

  try {
    if (action === "get") {
      if (!taskId) {
        return call.finish({ error: "task_id is required for action='get'." });
      }
      const listed = await mediaService.listTasks({
        agentId: scoped.key,
        taskIds: [taskId],
        includeDone: true,
      });
      const snap = mediaService.getTaskSnapshot(taskId);
      const task = listed.tasks[0] ?? (snap && snap.agentId === scoped.key ? snap : undefined);
      if (!task) {
        return call.finish({ error: `Media task "${taskId}" not found.` });
      }
      return call.finish({ ok: true, action, task });
    }

    const surface =
      call.args.surface === "image" ||
      call.args.surface === "video" ||
      call.args.surface === "music"
        ? call.args.surface
        : "all";
    const statusFilter =
      call.args.status === "running" || call.args.status === "done" || call.args.status === "failed"
        ? call.args.status
        : "all";
    const includeDone = call.args.include_done !== false && statusFilter !== "running";
    const limit =
      typeof call.args.limit === "number" && Number.isFinite(call.args.limit)
        ? Math.max(1, Math.min(50, Math.round(call.args.limit)))
        : 20;

    const { tasks } = await mediaService.listTasks({
      agentId: scoped.key,
      includeDone,
    });
    const filtered = tasks
      .filter((t) => {
        if (surface !== "all" && t.surface !== surface) return false;
        if (statusFilter === "running") return t.status === "queued" || t.status === "running";
        if (statusFilter === "done") return t.status === "done";
        if (statusFilter === "failed") return t.status === "failed" || t.status === "interrupted";
        return true;
      })
      .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));

    const runningCount = tasks.filter(
      (t) => t.status === "queued" || t.status === "running",
    ).length;

    return call.finish({
      ok: true,
      action: "list",
      total: filtered.length,
      runningCount,
      tasks: filtered.slice(0, limit).map((t) => ({
        taskId: t.taskId,
        surface: t.surface,
        status: t.status,
        model: t.model,
        provider: t.provider,
        ...(t.prompt ? { prompt: t.prompt } : {}),
        ...(t.file?.name ? { filePath: t.file.name } : {}),
        ...(t.error ? { error: t.error } : {}),
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      })),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomToolHandlers: ToolHandlers = {
  loom_list_projects: loomListProjects,
  loom_read_canvas: loomReadCanvas,
  loom_read_file: loomReadFile,
  loom_write_file: loomWriteFile,
  loom_upsert_canvas_card: loomUpsertCanvasCard,
  loom_list_media_models: loomListMediaModels,
  loom_media_tasks: loomMediaTasks,
  loom_generate_media: loomGenerateMedia,
  loom_search_library_assets: loomSearchLibraryAssets,
  loom_use_library_asset: loomUseLibraryAsset,
  loom_save_library_asset: loomSaveLibraryAsset,
  ...loomArtifactToolHandlers,
  ...loomAppCliToolHandlers,
  ...loomBrowserToolHandlers,
  ...loomClipToolHandlers,
  ...loomCollabToolHandlers,
  ...loomEditToolHandlers,
  ...loomExportToolHandlers,
  ...loomFigmaToolHandlers,
  ...loomLibraryToolHandlers,
  ...loomDesignSystemToolHandlers,
  ...loomInspirationToolHandlers,
  ...loomSkillsToolHandlers,
  ...loomWebDesignToolHandlers,
  ...loomWhiteboardToolHandlers,
  ...loomWorkflowToolHandlers,
};
