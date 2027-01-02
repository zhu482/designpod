import { readFileSync } from "node:fs";
import type { LoomMediaGenerateInput, LoomMediaVideoMode } from "@designpod/canvas-contracts/ipc";
import { isLoomMediaProviderReady } from "@designpod/canvas-contracts/ipc";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";
import { pickLoomText } from "@designpod/studio-engine";
import { readConfirmedLoomBotHabitDefaults } from "@designpod/studio-engine/bot-habits";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { getLoomMediaModelsCatalog } from "@designpod/studio-engine/media/models";
import { LoomNotificationChannelStore } from "@designpod/studio-engine/notification-channels";
import { isPostGenQaEnabled } from "@designpod/studio-engine/post-gen-qa-gates";
import { parseReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import {
  readWorkspaceBotDefaults,
  readWorkspaceBrowserProfiles,
  readWorkspaceMediaOverrides,
} from "@designpod/studio-engine/workspace-settings-reader";
import type { RunContext } from "../assembly/run-context.js";
import {
  enrichWebpageMediaPrompt,
  extractDesignSystemMediaDna,
} from "./loom-design/brand-media-director.js";
import { stageReferenceImageToWorkspace } from "./loom-design/design-packet.js";
import { attachmentRoles } from "./loom-design/poster-brief.prompt.js";
import type {
  DirectPosterPromptResult,
  PosterEditMode,
  PosterQaPlan,
} from "./loom-design/poster-director.js";
import { directPosterPrompt } from "./loom-design/poster-director.js";
import {
  parsePosterRoles,
  preparePosterInputs,
  stagePosterReference,
} from "./loom-design/poster-inputs.js";
import type { PosterQualityOutcome } from "./loom-design/poster-quality-loop.js";
import { summarizePosterQuality } from "./loom-design/poster-quality-loop.js";
import { createPosterQualityRunner } from "./loom-design/poster-quality-runner.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import { loomAppCliToolHandlers } from "./run-tools-loom-app-cli.js";
import { loomAppToolHandlers } from "./run-tools-loom-apps.js";
import { loomBrowserToolHandlers } from "./run-tools-loom-browser.js";
import { loomCanvasQueryToolHandlers } from "./run-tools-loom-canvas-query.js";
import { loomClipToolHandlers } from "./run-tools-loom-clip.js";
import { loomCollabToolHandlers } from "./run-tools-loom-collab.js";
import {
  loomEditToolHandlers,
  loomMediaEditImage,
  loomMediaUpdateVisual,
} from "./run-tools-loom-edit.js";
import { loomInspirationToolHandlers } from "./run-tools-loom-inspiration.js";
import { loomLibraryToolHandlers } from "./run-tools-loom-library.js";
import {
  applyCanvasOpOnProject,
  claimPrecreatedCanvasCard,
  createAesSecretCipher,
  defaultGeneratingStatusText,
  getLoomServices,
  mediaInvocationId,
  notifyLoomCanvasUpdated,
  resolveLoomWorkspacePathForRun,
  resolveRunLocale,
  resolveSmartCardTitle,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";
import { loomSkillsToolHandlers } from "./run-tools-loom-skills.js";
import { loomWhiteboardToolHandlers } from "./run-tools-loom-whiteboard.js";
import { loomWorkflowToolHandlers } from "./run-tools-loom-workflow.js";

export { resolveLoomWorkspacePathForRun };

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
    const [catalog, config, speech] = await Promise.all([
      Promise.resolve(getLoomMediaModelsCatalog()),
      mediaService.getConfig(),
      surface === "music" || surface === "all"
        ? mediaService.getSpeechCapabilities()
        : Promise.resolve(undefined),
    ]);
    const isProviderReady = (providerId: string): boolean =>
      isLoomMediaProviderReady(config, providerId);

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
          ...Object.fromEntries(
            Object.entries(config.cliStatus.providers ?? {})
              .filter(([id]) => id !== "codex" && id !== "grok-cli")
              .map(([id, status]) => [
                id,
                {
                  available: Boolean(status?.available),
                  ...(status?.version ? { version: status.version } : {}),
                  ...(status?.message ? { message: status.message } : {}),
                },
              ]),
          ),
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
      ...(speech ? { speech } : {}),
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
    expectedImageBase?: { path: string; version: string };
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
    expectedImageBase: options?.expectedImageBase,
    expectedImageTaskId: kind === "image" && options?.cardId ? options.taskId : undefined,
    ...(options?.upstreamNodeId ? { upstreamNodeId: options.upstreamNodeId } : {}),
    phase: options?.phase ?? (options?.cardId ? "updated" : "creating"),
  });
}

const CHAT_MEDIA_GRACE_WAIT_MS = 45_000;
// Wait briefly in-chat so fast images return directly; slower ones flip to background canvas tracking.

function buildPosterDirectorSummary(posterDirectorResult: DirectPosterPromptResult | undefined) {
  if (!posterDirectorResult || posterDirectorResult.lane === "none") return undefined;
  const firstRef = posterDirectorResult.references[0];
  const selectedRefOrigin = firstRef?.origin;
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
    selectedRefPath: firstRef?.path,
    references: posterDirectorResult.references.map(({ id, path, position, role, origin }) => ({
      id,
      path,
      position,
      role,
      origin,
    })),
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
  if (
    summary.selectedRefSource === "workspace" ||
    summary.references.length > 1 ||
    !summary.candidateRefCount
  ) {
    return pickLoomText(
      locale,
      ` 已按用途附上 ${summary.referenceCount} 张视觉参考。`,
      ` Attached ${summary.referenceCount} visual references by role.`,
    );
  }
  const isPersonal = summary.selectedRefOrigin === "personal-library";
  return pickLoomText(
    locale,
    isPersonal
      ? ` 本次海报已命中并绑定你个人资产库中的参考标杆「${summary.selectedRefTitle}」（候选 ${summary.candidateRefCount ?? 0} 张中选 1 张）；若用户询问参考图，请直接如实说明来自个人资产库。`
      : ` 本次海报已自动检索公共灵感库并绑定参考标杆「${summary.selectedRefTitle}」（来源：${summary.selectedRefSource ?? "gallery"}，候选 ${summary.candidateRefCount ?? 0} 张中选 1 张）；若用户询问参考图，请直接如实说明。`,
    isPersonal
      ? ` Built-in poster director matched and bound reference poster "${summary.selectedRefTitle}" from the user's Personal Asset Library (1 of ${summary.candidateRefCount ?? 0} candidates); report this origin accurately if asked.`
      : ` Built-in poster director retrieved ${summary.candidateRefCount ?? 0} gallery candidates and bound public inspiration reference "${summary.selectedRefTitle}" (source: ${summary.selectedRefSource ?? "gallery"}); report this reference accurately if asked.`,
  );
}

export async function loomGenerateMedia(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const pre = await claimPrecreatedCanvasCard(ctx, call.executionId);
  const mediaKind: "image" | "video" | "music" =
    call.args.kind === "music" || call.args.kind === "audio"
      ? "music"
      : call.args.kind === "video"
        ? "video"
        : "image";
  const audioMode =
    mediaKind === "music"
      ? call.args.audio_mode === "sfx" || call.args.audio_mode === "speech"
        ? call.args.audio_mode
        : "music"
      : undefined;
  const voiceId =
    mediaKind === "music" && typeof call.args.voice_id === "string" && call.args.voice_id.trim()
      ? call.args.voice_id.trim()
      : undefined;
  const voiceInstruction =
    mediaKind === "music" &&
    typeof call.args.voice_instruction === "string" &&
    call.args.voice_instruction.trim()
      ? call.args.voice_instruction.trim()
      : undefined;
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

  const explicitCardId =
    typeof call.args.card_id === "string" && call.args.card_id.trim()
      ? call.args.card_id.trim()
      : undefined;
  const waitTimeoutMs =
    typeof call.args.wait_timeout_ms === "number" && Number.isFinite(call.args.wait_timeout_ms)
      ? Math.min(240_000, Math.max(5_000, Math.round(call.args.wait_timeout_ms)))
      : CHAT_MEDIA_GRACE_WAIT_MS;
  let placeholderCardId: string | undefined = pre?.cardId ?? explicitCardId;
  let resolvedProjectId = requestedProjectId;
  let effectiveAspectRatio = aspectRatio;
  let effectivePrompt = prompt;
  const requestId = mediaInvocationId(ctx, call.executionId);
  let imageOwner: string | undefined;
  let expectedImageBase: { path: string; version: string } | undefined;

  const markMediaCardFailed = async (errorMessage: string) => {
    if (!placeOnCanvas || !resolvedProjectId || !placeholderCardId) return;
    await upsertNodeOnCanvas(canvasStore, scoped.key, {
      projectId: resolvedProjectId,
      cardId: placeholderCardId,
      title: cardTitle,
      kind,
      status: "failed",
      expectedImageTaskId: imageOwner,
      expectedImageBase,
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

    // Spawn the single authoritative generating card before prompt direction/reference staging
    // so users get instant visual feedback without speculative streaming preview races.
    if (placeOnCanvas && resolvedProjectId) {
      const earlyPhase = pre ? "updated" : "creating";
      const earlyPlaceholder = await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId: resolvedProjectId,
        cardId: placeholderCardId,
        title: cardTitle,
        kind,
        status: "generating",
        statusText: defaultGeneratingStatusText(kind, locale),
        aspectRatio: effectiveAspectRatio,
        prompt: effectivePrompt,
        phase: earlyPhase,
        ...(kind === "image" ? { taskId: `canvas-${requestId}` } : {}),
      });
      if (kind === "image") {
        imageOwner = `canvas-${requestId}`;
        const original = earlyPlaceholder.delta?.images?.[0];
        expectedImageBase = {
          path: String(original?.path ?? ""),
          version: String(original?.replacementRequestId ?? ""),
        };
      }
      placeholderCardId = earlyPlaceholder.nodeId;
      resolvedProjectId = earlyPlaceholder.projectId;
      await notifyLoomCanvasUpdated(ctx, {
        projectId: earlyPlaceholder.projectId,
        revision: earlyPlaceholder.revision,
        nodeIds: [earlyPlaceholder.nodeId],
        phase: earlyPhase,
        kind,
        title: cardTitle,
        ...(earlyPlaceholder.delta ? { delta: earlyPlaceholder.delta } : {}),
      });
    }

    const rawReferenceInputs = Array.isArray(call.args.reference_images)
      ? call.args.reference_images.filter(
          (item): item is string => typeof item === "string" && item.trim().length > 0,
        )
      : [];
    const editMode: PosterEditMode | undefined =
      call.args.edit_mode === "refine" || call.args.edit_mode === "extend"
        ? call.args.edit_mode
        : undefined;
    const resolvedReferenceImages: string[] = [];
    const roles =
      mediaKind === "image"
        ? parsePosterRoles(call.args.reference_roles, rawReferenceInputs.length)
        : [];
    if (
      roles.length &&
      Array.isArray(call.args.reference_images) &&
      rawReferenceInputs.length !== call.args.reference_images.length
    ) {
      throw new Error("Each reference role requires a non-empty image.");
    }
    let prepared: Awaited<ReturnType<typeof preparePosterInputs>>;
    if (rawReferenceInputs.length) {
      const staging = {
        scopedKey: scoped.key,
        canvasStore,
        personalAssetStore: getPersonalAssetStore(ctx.run.spaceId),
        inspirationService: getInspirationService(),
      };
      if (mediaKind === "image") {
        prepared = await preparePosterInputs(
          staging,
          rawReferenceInputs,
          roles,
          Boolean(editMode),
        ).catch(() => undefined);
        if (!prepared)
          throw new Error(
            pickLoomText(
              locale,
              "无法读取所选参考图，请重新选择。",
              "The selected reference image could not be loaded. Please choose it again.",
            ),
          );
        resolvedReferenceImages.push(...prepared.paths);
      } else {
        for (const rawRef of rawReferenceInputs) {
          const path = await stageReferenceImageToWorkspace({ ...staging, rawRef });
          if (path) resolvedReferenceImages.push(path);
        }
      }
    }
    const anchored =
      !roles.length &&
      !prepared?.styles.length &&
      rawReferenceInputs.some((item) => !item.trim().startsWith("personal-asset:"));
    const effectiveReferenceStrategy = prepared?.styles.length
      ? "off"
      : parseReferenceStrategy(call.args.reference_strategy, anchored ? "off" : "auto");

    let posterDirectorResult: DirectPosterPromptResult | undefined;
    let posterQaPlan: PosterQaPlan | undefined;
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
        if (prepared?.styles.length)
          effectivePrompt += `\n${attachmentRoles({ products: prepared.products, references: prepared.styles })}`;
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
        posterTrackRaw === "commercial" || posterTrackRaw === "concept" || posterTrackRaw === "auto"
          ? posterTrackRaw
          : undefined;
      const effectivePosterMode = posterMode ?? (anchored && !editMode ? "bypass" : undefined);

      try {
        posterDirectorResult = await directPosterPrompt({
          prompt,
          userTurnPrompt: ctx.task?.prompt,
          title: cardTitle,
          explicitAspectRatio: effectiveAspectRatio,
          posterMode: effectivePosterMode,
          posterTrack,
          editMode,
          wantsCutout: call.args.operation === "cutout",
          designSystemMarkdown: boundDsMarkdown,
          products: prepared?.products,
          selectedStyles: prepared?.styles,
          stageReference: (ref) => stagePosterReference(canvasStore, scoped.key, ref),
          anchorImage: editMode ? prepared?.products[0]?.image : undefined,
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
          for (const ref of posterDirectorResult.references) {
            if (ref.path && !resolvedReferenceImages.includes(ref.path))
              resolvedReferenceImages.push(ref.path);
          }
        } else if (boundDsMarkdown) {
          // Even in bypass/none mode, preserve explicit DESIGN.md palette DNA when user bound one
          const dna = extractDesignSystemMediaDna(boundDsMarkdown, prompt);
          effectivePrompt = enrichWebpageMediaPrompt(prompt, dna);
        }
        posterQaPlan = posterDirectorResult.qaPlan ?? undefined;
      } catch {
        // A caller-selected style must not silently become a product on fallback.
        if (prepared?.styles.length)
          effectivePrompt =
            prompt +
            "\n" +
            attachmentRoles({ products: prepared.products, references: prepared.styles });
      }
    }

    const input: LoomMediaGenerateInput = {
      agentId: scoped.key,
      surface: mediaKind,
      ...(mediaKind === "image" ? { clientRequestId: requestId } : {}),
      ...(audioMode ? { audioMode } : {}),
      ...(voiceId ? { voiceId } : {}),
      ...(voiceInstruction ? { voiceInstruction } : {}),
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
        ? {
            model: call.args.model_id.trim(),
            ...(mediaKind === "image" ? { fallbackModels: [] } : {}),
          }
        : {}),
      ...(resolvedReferenceImages.length > 0 ? { images: resolvedReferenceImages } : {}),
      ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
    };

    const posterDirectorSummary = buildPosterDirectorSummary(posterDirectorResult);
    const adoptedIds =
      posterDirectorResult?.references
        .filter(
          (ref) =>
            ref.origin === "public-inspiration" &&
            ref.path &&
            resolvedReferenceImages.includes(ref.path),
        )
        .map((ref) => ref.id) ?? [];
    let adoptionRecorded = false;
    const recordAdoption = () => {
      if (adoptionRecorded || !adoptedIds.length) return;
      adoptionRecorded = true;
      try {
        getInspirationService().recordRecentVisualPicks(adoptedIds);
      } catch {
        // A history write must never invalidate a completed media task.
      }
    };

    // Independent poster QA (+ one anchored repair that never replaces the original).
    const posterQuality =
      isPostGenQaEnabled("posterQuality") &&
      posterQaPlan &&
      ctx.deps.runtime &&
      ctx.runModel &&
      !process.env.VITEST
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
              const requestedRepairModel =
                typeof call.args.model_id === "string" && call.args.model_id.trim()
                  ? call.args.model_id.trim()
                  : undefined;
              // Repair attaches the original poster as a reference image; only keep the caller's
              // model_id when it actually supports image editing, otherwise let the engine route
              // to a ready image-edit model instead of rejecting with a t2i-only error.
              const repairModelSpec = requestedRepairModel
                ? mediaService
                    .getModels(locale)
                    .image.find((spec) => spec.id === requestedRepairModel)
                : undefined;
              const repairSupportsRef = Boolean(
                repairModelSpec &&
                  (repairModelSpec.imageCapabilities?.imageEdit === true ||
                    repairModelSpec.caps.includes("i2i")),
              );
              const repairTask = await mediaService.generate({
                agentId: scoped.key,
                surface: "image",
                clientRequestId: `${requestId}-repair`,
                prompt: repairPrompt,
                ...(effectiveAspectRatio ? { aspect: effectiveAspectRatio } : {}),
                ...(requestedRepairModel && repairSupportsRef
                  ? {
                      model: requestedRepairModel,
                      fallbackModels: [],
                    }
                  : {}),
                images: [anchorPath],
                ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
              });
              const repairDone = await mediaService.waitForTask(repairTask.taskId, 120_000);
              return repairDone.status === "done" && repairDone.file?.name
                ? { path: repairDone.file.name, taskId: repairTask.taskId }
                : null;
            },
          })
        : undefined;

    const runPosterQuality = async (
      originalPath: string,
    ): Promise<PosterQualityOutcome | undefined> => {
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
      const placeholderPhase = "updated";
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
        expectedImageTaskId: imageOwner,
        expectedImageBase,
      });
      if (kind === "image") imageOwner = task.taskId;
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
      if ((!placeOnCanvas || !resolvedProjectId) && !adoptedIds.length) return;
      void mediaService
        .waitForTask(task.taskId, kind === "image" ? 0 : 300_000)
        .then(async (done) => {
          if (done.status === "done" && done.file?.name) {
            recordAdoption();
            if (!placeOnCanvas || !resolvedProjectId) return;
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
                expectedImageBase,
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
          } else if (
            done.status === "failed" ||
            done.status === "interrupted" ||
            done.status === "cancelled"
          ) {
            await markMediaCardFailed(done.error || "Media generation failed.");
          }
        })
        .catch(async (err) => {
          const settled = mediaService.getTaskSnapshot(task.taskId);
          if (settled?.status === "done" && settled.file?.name) {
            recordAdoption();
            if (!placeOnCanvas || !resolvedProjectId) return;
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
                expectedImageBase,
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
          mediaKind === "music" ? 300_000 : waitTimeoutMs,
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
      if (
        finalTask.status === "failed" ||
        finalTask.status === "interrupted" ||
        finalTask.status === "cancelled"
      ) {
        const errMsg = finalTask.error || "Media generation failed.";
        await markMediaCardFailed(errMsg);
        return call.finish({
          error: errMsg,
          task: { ...finalTask, agentId: scoped.agentId },
        });
      }
      const filePath = finalTask.file?.name;
      if (filePath && finalTask.status === "done") recordAdoption();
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
                expectedImageBase,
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
        ...(finalTask.routeReason ? { routeReason: finalTask.routeReason } : {}),
        ...(finalTask.routeSource ? { routeSource: finalTask.routeSource } : {}),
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
      ...(task.routeReason ? { routeReason: task.routeReason } : {}),
      ...(task.routeSource ? { routeSource: task.routeSource } : {}),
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
    return call.finish({
      error: message,
      ...(error instanceof Error && "code" in error && error.code === "MEDIA_MODEL_REMOVED"
        ? {
            code: error.code,
            ...(placeholderCardId ? { cardId: placeholderCardId } : {}),
          }
        : {}),
    });
  }
}

async function loomMediaTasks(ctx: RunContext, call: ToolCall, mode: "list" | "get") {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const { mediaService, mediaReady } = getLoomServices(ctx.deps.dataDir);
  await mediaReady;

  const taskId = typeof call.args.task_id === "string" ? call.args.task_id.trim() : "";

  try {
    if (mode === "get") {
      if (!taskId) {
        return call.finish({ error: "task_id is required for action='get_task'." });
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
      return call.finish({ ok: true, action: "get_task", task });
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
      action: "list_tasks",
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

async function loomMedia(ctx: RunContext, call: ToolCall) {
  const action =
    typeof call.args.action === "string" && call.args.action.trim() ? call.args.action.trim() : "";
  switch (action) {
    case "generate":
      return loomGenerateMedia(ctx, call);
    case "edit_image":
      return loomMediaEditImage(ctx, call);
    case "update_visual":
      return loomMediaUpdateVisual(ctx, call);
    case "list_models":
      return loomListMediaModels(ctx, call);
    case "list_tasks":
      return loomMediaTasks(ctx, call, "list");
    case "get_task":
      return loomMediaTasks(ctx, call, "get");
    default:
      return call.finish({
        error: `Unsupported loom_media action: "${action || "(empty)"}". Use generate, edit_image, update_visual, list_models, list_tasks, or get_task.`,
      });
  }
}

export const loomToolHandlers: ToolHandlers = {
  ...loomCanvasQueryToolHandlers,
  loom_media: loomMedia,
  ...loomAppToolHandlers,
  ...loomAppCliToolHandlers,
  ...loomBrowserToolHandlers,
  ...loomClipToolHandlers,
  ...loomCollabToolHandlers,
  ...loomEditToolHandlers,
  ...loomLibraryToolHandlers,
  ...loomInspirationToolHandlers,
  ...loomSkillsToolHandlers,
  ...loomWhiteboardToolHandlers,
  ...loomWorkflowToolHandlers,
};
