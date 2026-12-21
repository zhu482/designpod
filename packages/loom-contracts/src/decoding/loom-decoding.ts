import type {
  LoomBrowserCaptureBridgeStatusResult,
  LoomCanvasChangedEvent,
  LoomCanvasFileEntry,
  LoomCanvasFileListResult,
  LoomCanvasFileStatResult,
  LoomCanvasJsonValue,
  LoomCanvasReadTextResult,
  LoomCanvasRecord,
  LoomCanvasRevisionResult,
  LoomCanvasStateResult,
  LoomCollectorBrowserCaptureResult,
  LoomCollectorBrowserEvent,
  LoomCollectorBrowserState,
  LoomExportFileResult,
  LoomFigmaFontSummary,
  LoomFigmaImportResult,
  LoomFigmaInventory,
  LoomMediaAudioMode,
  LoomMediaAudioRouteReason,
  LoomMediaAudioRouteSource,
  LoomMediaCliStatus,
  LoomMediaConfigSnapshot,
  LoomMediaModelSpec,
  LoomMediaModelsResult,
  LoomMediaProviderConfigView,
  LoomMediaProviderHealth,
  LoomMediaProviderId,
  LoomMediaProviderSpec,
  LoomMediaSpeechCapability,
  LoomMediaSpeechProviderOption,
  LoomMediaSpeechVoiceOption,
  LoomMediaTaskRecord,
  LoomMediaTasksResult,
  LoomMediaTestResult,
  LoomPersonalAsset,
  LoomPersonalAssetAnalysisJobStatus,
  LoomPersonalAssetAnalysisState,
  LoomPersonalAssetAnalyzeResult,
  LoomPersonalAssetDeleteResult,
  LoomPersonalAssetKind,
  LoomPersonalAssetListResult,
  LoomPersonalAssetPreviewAnalyzeResult,
  LoomPersonalAssetSettings,
  LoomPersonalAssetSingleResult,
  LoomPersonalAssetSpace,
  LoomPersonalAssetSpacesResult,
  LoomPersonalAssetsChangedEvent,
  LoomPersonalAssetVersion,
  LoomProjectBrief,
  LoomProjectCoverPreview,
  LoomProjectDecision,
  LoomProjectDecisionSource,
  LoomProjectDeliverable,
  LoomProjectDeliverableBreakdown,
  LoomProjectDeliverableKind,
  LoomProjectListResult,
  LoomProjectMeta,
  LoomProjectStage,
  LoomProjectSummary,
  LoomProjectTodo,
  LoomUsePersonalAssetResult,
} from "../ipc.js";
import { isDynamicCustomMediaProviderId } from "../ipc.js";
import type { DynamicRecord } from "./wire-primitives.js";
import {
  decodeRecord,
  isBoolean,
  isDynamicRecord,
  isNumber,
  isString,
  requiredBoolean,
  requiredNumber,
  requiredString,
} from "./wire-primitives.js";

const MAX_JSON_DEPTH = 32;

function decodeJsonValue(value: unknown, depth: number): LoomCanvasJsonValue {
  if (depth > MAX_JSON_DEPTH) throw new Error("Loom JSON nesting limit exceeded.");
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Loom JSON contains non-finite number.");
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => decodeJsonValue(item, depth + 1));
  }
  if (isDynamicRecord(value)) {
    const out: { [key: string]: LoomCanvasJsonValue } = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) out[key] = decodeJsonValue(item, depth + 1);
    }
    return out;
  }
  throw new Error("Invalid Loom JSON value.");
}

function decodeCanvasRecord(value: unknown, label: string): LoomCanvasRecord {
  const record = decodeRecord(value, label);
  const out: LoomCanvasRecord = {};
  for (const [key, item] of Object.entries(record)) {
    if (item !== undefined) out[key] = decodeJsonValue(item, 0);
  }
  return out;
}

export function decodeLoomCanvasState(value: unknown): LoomCanvasStateResult {
  const record = decodeRecord(value, "loom canvas state");
  return {
    state: decodeCanvasRecord(record.state, "loom canvas state.state"),
    revision: requiredNumber(record, "revision"),
  };
}

export function decodeLoomCanvasRevision(value: unknown): LoomCanvasRevisionResult {
  const record = decodeRecord(value, "loom canvas revision");
  return {
    revision: requiredNumber(record, "revision"),
  };
}

export function decodeLoomCanvasFileEntry(value: unknown): LoomCanvasFileEntry {
  const record = decodeRecord(value, "loom file entry");
  return {
    path: requiredString(record, "path"),
    size: requiredNumber(record, "size"),
    mtimeMs: requiredNumber(record, "mtimeMs"),
    mimeType: requiredString(record, "mimeType"),
  };
}

export function decodeLoomCanvasFileList(value: unknown): LoomCanvasFileListResult {
  const record = decodeRecord(value, "loom file list");
  if (!Array.isArray(record.files)) throw new Error("Invalid loom file list.");
  return {
    files: record.files.map((entry) => decodeLoomCanvasFileEntry(entry)),
  };
}

export function decodeLoomCanvasFileStat(value: unknown): LoomCanvasFileStatResult {
  const record = decodeRecord(value, "loom file stat");
  return {
    exists: requiredBoolean(record, "exists"),
    size: requiredNumber(record, "size"),
    mtimeMs: requiredNumber(record, "mtimeMs"),
  };
}

export function decodeLoomCanvasReadText(value: unknown): LoomCanvasReadTextResult {
  const record = decodeRecord(value, "loom read text");
  return {
    content: requiredString(record, "content"),
    size: requiredNumber(record, "size"),
  };
}

export function decodeLoomExportFileResult(value: unknown): LoomExportFileResult {
  const record = decodeRecord(value, "loom export file result");
  const saved = requiredBoolean(record, "saved");
  const filePath = typeof record.filePath === "string" ? record.filePath : undefined;
  return filePath !== undefined ? { saved, filePath } : { saved };
}

function decodeProjectStage(value: unknown): LoomProjectStage | undefined {
  if (
    value === "brief" ||
    value === "explore" ||
    value === "review" ||
    value === "deliver" ||
    value === "archived"
  ) {
    return value;
  }
  return undefined;
}

function decodeDeliverableKind(value: unknown): LoomProjectDeliverableKind {
  switch (value) {
    case "doc":
    case "page":
    case "presentation":
    case "image":
    case "video":
    case "storyboard":
    case "sketch":
    case "clip":
    case "other":
      return value;
    default:
      return "other";
  }
}

function decodeDecisionSource(value: unknown): LoomProjectDecisionSource | undefined {
  if (
    value === "conversation" ||
    value === "canvas" ||
    value === "doc" ||
    value === "feedback" ||
    value === "manual"
  ) {
    return value;
  }
  return undefined;
}

function decodeDeliverableBreakdown(value: unknown): LoomProjectDeliverableBreakdown | undefined {
  if (!isDynamicRecord(value)) return undefined;
  return {
    total: typeof value.total === "number" ? value.total : 0,
    doc: typeof value.doc === "number" ? value.doc : 0,
    page: typeof value.page === "number" ? value.page : 0,
    presentation: typeof value.presentation === "number" ? value.presentation : 0,
    image: typeof value.image === "number" ? value.image : 0,
    video: typeof value.video === "number" ? value.video : 0,
    storyboard: typeof value.storyboard === "number" ? value.storyboard : 0,
    ...(typeof value.sketch === "number" ? { sketch: value.sketch } : {}),
    ...(typeof value.clip === "number" ? { clip: value.clip } : {}),
    other: typeof value.other === "number" ? value.other : 0,
  };
}

function decodeCoverPreview(value: unknown): LoomProjectCoverPreview | undefined {
  if (!isDynamicRecord(value)) return undefined;
  const kind = value.kind;
  if (kind !== "image" && kind !== "video" && kind !== "html" && kind !== "doc") {
    return undefined;
  }
  const imagePath =
    typeof value.imagePath === "string" && value.imagePath ? value.imagePath : undefined;
  const imageUrl =
    typeof value.imageUrl === "string" && value.imageUrl ? value.imageUrl : undefined;
  const title = typeof value.title === "string" && value.title ? value.title : undefined;
  const excerpt = typeof value.excerpt === "string" && value.excerpt ? value.excerpt : undefined;
  return {
    kind,
    ...(imagePath !== undefined ? { imagePath } : {}),
    ...(imageUrl !== undefined ? { imageUrl } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(excerpt !== undefined ? { excerpt } : {}),
  };
}

export function decodeLoomProjectSummary(value: unknown): LoomProjectSummary {
  const record = decodeRecord(value, "loom project summary");
  const stage = decodeProjectStage(record.stage);
  const goal = typeof record.goal === "string" ? record.goal : undefined;
  const outputBreakdown = decodeDeliverableBreakdown(record.outputBreakdown);
  const deliverableCount =
    typeof record.deliverableCount === "number" ? record.deliverableCount : undefined;
  const targetDeliverableCount =
    typeof record.targetDeliverableCount === "number" ? record.targetDeliverableCount : undefined;
  const deliverableBreakdown = decodeDeliverableBreakdown(record.deliverableBreakdown);
  const openTodoCount = typeof record.openTodoCount === "number" ? record.openTodoCount : undefined;
  const decisionCount = typeof record.decisionCount === "number" ? record.decisionCount : undefined;
  const latestConclusion =
    typeof record.latestConclusion === "string" ? record.latestConclusion : undefined;
  const latestConclusionSource = decodeDecisionSource(record.latestConclusionSource);
  const coverPreview = decodeCoverPreview(record.coverPreview);
  return {
    id: requiredString(record, "id"),
    title: requiredString(record, "title"),
    createdAt: requiredString(record, "createdAt"),
    updatedAt: requiredString(record, "updatedAt"),
    cardCount: requiredNumber(record, "cardCount"),
    isDefault: requiredBoolean(record, "isDefault"),
    ...(stage !== undefined ? { stage } : {}),
    ...(goal !== undefined ? { goal } : {}),
    ...(outputBreakdown !== undefined ? { outputBreakdown } : {}),
    ...(deliverableCount !== undefined ? { deliverableCount } : {}),
    ...(targetDeliverableCount !== undefined ? { targetDeliverableCount } : {}),
    ...(deliverableBreakdown !== undefined ? { deliverableBreakdown } : {}),
    ...(openTodoCount !== undefined ? { openTodoCount } : {}),
    ...(decisionCount !== undefined ? { decisionCount } : {}),
    ...(latestConclusion !== undefined ? { latestConclusion } : {}),
    ...(latestConclusionSource !== undefined ? { latestConclusionSource } : {}),
    ...(coverPreview !== undefined ? { coverPreview } : {}),
  };
}

export function decodeLoomProjectMeta(value: unknown): LoomProjectMeta {
  const record = decodeRecord(value, "loom project meta");
  const briefRec = isDynamicRecord(record.brief) ? record.brief : {};
  const brief: LoomProjectBrief = {
    goal: typeof briefRec.goal === "string" ? briefRec.goal : "",
    audience: typeof briefRec.audience === "string" ? briefRec.audience : "",
    styleNotes: typeof briefRec.styleNotes === "string" ? briefRec.styleNotes : "",
    targetDeliverables: Array.isArray(briefRec.targetDeliverables)
      ? briefRec.targetDeliverables.filter(isString)
      : [],
  };
  const todos: LoomProjectTodo[] = Array.isArray(record.todos)
    ? record.todos.filter(isDynamicRecord).map((item) => ({
        id: requiredString(item, "id"),
        text: requiredString(item, "text"),
        done: requiredBoolean(item, "done"),
        ...(typeof item.cardId === "string" ? { cardId: item.cardId } : {}),
        createdAt: typeof item.createdAt === "string" ? item.createdAt : "",
        updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : "",
      }))
    : [];
  const deliverables: LoomProjectDeliverable[] = Array.isArray(record.deliverables)
    ? record.deliverables.filter(isDynamicRecord).map((item) => ({
        cardId: requiredString(item, "cardId"),
        title: requiredString(item, "title"),
        kind: decodeDeliverableKind(item.kind),
        ...(typeof item.filePath === "string" ? { filePath: item.filePath } : {}),
        markedAt: typeof item.markedAt === "string" ? item.markedAt : "",
        ...(typeof item.note === "string" ? { note: item.note } : {}),
      }))
    : [];
  const decisions: LoomProjectDecision[] = Array.isArray(record.decisions)
    ? record.decisions.filter(isDynamicRecord).map((item) => {
        const source = decodeDecisionSource(item.source);
        return {
          id: requiredString(item, "id"),
          summary: requiredString(item, "summary"),
          kind:
            item.kind === "conclusion" || item.kind === "avoid" || item.kind === "decision"
              ? item.kind
              : "decision",
          status: item.status === "deprecated" ? "deprecated" : "active",
          ...(source !== undefined ? { source } : {}),
          ...(typeof item.evidenceCardId === "string" && item.evidenceCardId
            ? { evidenceCardId: item.evidenceCardId }
            : {}),
          createdAt: typeof item.createdAt === "string" ? item.createdAt : "",
        };
      })
    : [];
  return {
    version: 1,
    projectId: requiredString(record, "projectId"),
    stage: decodeProjectStage(record.stage) ?? "brief",
    brief,
    todos,
    deliverables,
    decisions,
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : "",
  };
}

export function decodeLoomProjectListResult(value: unknown): LoomProjectListResult {
  const record = decodeRecord(value, "loom project list");
  if (!Array.isArray(record.projects)) throw new Error("Invalid loom project list.");
  return {
    projects: record.projects.map((item) => decodeLoomProjectSummary(item)),
    activeProjectId: requiredString(record, "activeProjectId"),
  };
}

function parseMediaProviderId(raw: string): LoomMediaProviderId {
  switch (raw) {
    case "codex":
    case "grok-cli":
    case "dreamina-cli":
    case "kling-cli":
    case "pixverse-cli":
    case "minimax-cli":
    case "ark-cli":
    case "fal":
    case "replicate":
    case "openrouter":
    case "volcengine":
    case "nanobanana":
    case "openai":
    case "grok":
    case "minimax":
    case "kling":
    case "dashscope":
    case "siliconflow":
    case "bfl":
    case "ideogram":
    case "recraft":
    case "runway":
    case "luma":
    case "vidu":
    case "elevenlabs":
    case "midjourney":
    case "suno":
    case "custom-image":
    case "custom-video":
    case "custom-music":
      return raw;
    default:
      if (isDynamicCustomMediaProviderId(raw)) {
        return raw;
      }
      throw new Error(`Invalid media provider: ${raw}`);
  }
}

function optionalString(record: DynamicRecord, field: string): string | undefined {
  const val = record[field];
  if (val === undefined) return undefined;
  if (!isString(val)) throw new Error(`Invalid ${field}.`);
  return val;
}

function optionalBooleanField(record: DynamicRecord, field: string): boolean | undefined {
  const val = record[field];
  if (val === undefined) return undefined;
  if (!isBoolean(val)) throw new Error(`Invalid ${field}.`);
  return val;
}

function optionalNumberField(record: DynamicRecord, field: string): number | undefined {
  const val = record[field];
  if (val === undefined) return undefined;
  if (!isNumber(val)) throw new Error(`Invalid ${field}.`);
  return val;
}

function stringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || !value.every(isString)) throw new Error(`Invalid ${label}.`);
  return [...value];
}

function decodeProviderSpec(value: unknown): LoomMediaProviderSpec {
  const record = decodeRecord(value, "loom media provider");
  const transport = requiredString(record, "transport");
  if (transport !== "cli" && transport !== "api") throw new Error("Invalid transport.");
  const capabilitiesRaw = stringList(record.capabilities, "capabilities");
  const capabilities = capabilitiesRaw.map((cap) => {
    if (cap !== "image" && cap !== "video" && cap !== "music" && cap !== "audio")
      throw new Error("Invalid capability.");
    return cap;
  });
  const authModeRaw = optionalString(record, "authMode");
  if (
    authModeRaw !== undefined &&
    authModeRaw !== "cli" &&
    authModeRaw !== "api_key" &&
    authModeRaw !== "ak_sk"
  ) {
    throw new Error("Invalid authMode.");
  }
  const defaultBaseUrl = optionalString(record, "defaultBaseUrl");
  const docsUrl = optionalString(record, "docsUrl");
  const supportsCustomModel = optionalBooleanField(record, "supportsCustomModel");
  const customModelPlaceholder = optionalString(record, "customModelPlaceholder");
  let cliGuide: LoomMediaProviderSpec["cliGuide"];
  if (record.cliGuide !== undefined) {
    const guide = decodeRecord(record.cliGuide, "cliGuide");
    const cliProviderId = optionalString(guide, "cliProviderId") as
      | NonNullable<LoomMediaProviderSpec["cliGuide"]>["cliProviderId"]
      | undefined;
    const note = optionalString(guide, "note");
    cliGuide = {
      binary: requiredString(guide, "binary"),
      installCommand: requiredString(guide, "installCommand"),
      loginCommand: requiredString(guide, "loginCommand"),
      ...(cliProviderId !== undefined ? { cliProviderId } : {}),
      ...(note !== undefined ? { note } : {}),
    };
  }
  return {
    id: parseMediaProviderId(requiredString(record, "id")),
    label: requiredString(record, "label"),
    hint: requiredString(record, "hint"),
    transport,
    integrated: requiredBoolean(record, "integrated"),
    capabilities,
    ...(authModeRaw !== undefined ? { authMode: authModeRaw } : {}),
    ...(defaultBaseUrl !== undefined ? { defaultBaseUrl } : {}),
    ...(docsUrl !== undefined ? { docsUrl } : {}),
    credentialsRequired: requiredBoolean(record, "credentialsRequired"),
    ...(supportsCustomModel !== undefined ? { supportsCustomModel } : {}),
    ...(customModelPlaceholder !== undefined ? { customModelPlaceholder } : {}),
    ...(cliGuide !== undefined ? { cliGuide } : {}),
  };
}

function decodeModelSpec(value: unknown): LoomMediaModelSpec {
  const record = decodeRecord(value, "loom media model");
  const transport = requiredString(record, "transport");
  if (transport !== "cli" && transport !== "api") throw new Error("Invalid transport.");
  let imageCapabilities: LoomMediaModelSpec["imageCapabilities"];
  if (record.imageCapabilities !== undefined) {
    const caps = decodeRecord(record.imageCapabilities, "imageCapabilities");
    imageCapabilities = {
      imageEdit: requiredBoolean(caps, "imageEdit"),
      transparentBackground: requiredBoolean(caps, "transparentBackground"),
    };
  }
  const isDefault = optionalBooleanField(record, "default");
  return {
    id: requiredString(record, "id"),
    label: requiredString(record, "label"),
    hint: requiredString(record, "hint"),
    provider: parseMediaProviderId(requiredString(record, "provider")),
    transport,
    caps: stringList(record.caps, "caps"),
    ...(imageCapabilities !== undefined ? { imageCapabilities } : {}),
    ...(isDefault !== undefined ? { default: isDefault } : {}),
  };
}

function numberList(value: unknown, label: string): number[] {
  if (!Array.isArray(value) || !value.every(isNumber)) throw new Error(`Invalid ${label}.`);
  return [...value];
}

function decodeSpeechVoiceOption(value: unknown): LoomMediaSpeechVoiceOption {
  const record = decodeRecord(value, "speech voice option");
  const description = optionalString(record, "description");
  return {
    id: requiredString(record, "id"),
    label: requiredString(record, "label"),
    ...(description !== undefined ? { description } : {}),
  };
}

function decodeSpeechProviderOption(value: unknown): LoomMediaSpeechProviderOption {
  const record = decodeRecord(value, "speech provider option");
  const source = requiredString(record, "source");
  if (source !== "dedicated_voice" && source !== "llm_fallback") {
    throw new Error("Invalid speech provider source.");
  }
  const model = optionalString(record, "model");
  const defaultVoiceId = optionalString(record, "defaultVoiceId");
  const voices = Array.isArray(record.voices) ? record.voices.map(decodeSpeechVoiceOption) : [];
  return {
    id: requiredString(record, "id"),
    label: requiredString(record, "label"),
    source,
    ...(model !== undefined ? { model } : {}),
    ...(defaultVoiceId !== undefined ? { defaultVoiceId } : {}),
    voices,
  };
}

function decodeSpeechCapability(value: unknown): LoomMediaSpeechCapability {
  const record = decodeRecord(value, "speech capability");
  const source = requiredString(record, "source");
  if (source !== "dedicated_voice" && source !== "llm_fallback" && source !== "none") {
    throw new Error("Invalid speech capability source.");
  }
  const providerRaw = record.provider;
  const provider =
    providerRaw === null ? null : typeof providerRaw === "string" ? providerRaw : null;
  const providerLabel = optionalString(record, "providerLabel");
  const model = optionalString(record, "model");
  const defaultVoiceId = optionalString(record, "defaultVoiceId");
  const voices = Array.isArray(record.voices) ? record.voices.map(decodeSpeechVoiceOption) : [];
  const availableProviders = Array.isArray(record.availableProviders)
    ? record.availableProviders.map(decodeSpeechProviderOption)
    : undefined;
  return {
    ready: requiredBoolean(record, "ready"),
    provider,
    ...(providerLabel !== undefined ? { providerLabel } : {}),
    ...(model !== undefined ? { model } : {}),
    source,
    ...(defaultVoiceId !== undefined ? { defaultVoiceId } : {}),
    voices,
    ...(availableProviders !== undefined ? { availableProviders } : {}),
  };
}

export function decodeLoomMediaModels(value: unknown): LoomMediaModelsResult {
  const record = decodeRecord(value, "loom media models");
  if (
    !Array.isArray(record.image) ||
    !Array.isArray(record.video) ||
    !Array.isArray(record.providers)
  ) {
    throw new Error("Invalid loom media models.");
  }
  if (record.music !== undefined && !Array.isArray(record.music)) {
    throw new Error("Invalid loom media music models.");
  }
  const videoLengthsSec =
    record.videoLengthsSec !== undefined
      ? numberList(record.videoLengthsSec, "videoLengthsSec")
      : undefined;
  const musicLengthsSec =
    record.musicLengthsSec !== undefined
      ? numberList(record.musicLengthsSec, "musicLengthsSec")
      : undefined;
  const music = record.music !== undefined ? record.music.map(decodeModelSpec) : undefined;
  const speech = record.speech !== undefined ? decodeSpeechCapability(record.speech) : undefined;
  return {
    aspects: stringList(record.aspects, "aspects"),
    resolutions: stringList(record.resolutions, "resolutions"),
    ...(videoLengthsSec ? { videoLengthsSec } : {}),
    ...(musicLengthsSec ? { musicLengthsSec } : {}),
    image: record.image.map(decodeModelSpec),
    video: record.video.map(decodeModelSpec),
    ...(music ? { music } : {}),
    ...(speech ? { speech } : {}),
    providers: record.providers.map(decodeProviderSpec),
  };
}

function decodeProviderConfigView(value: unknown): LoomMediaProviderConfigView {
  const record = decodeRecord(value, "loom media provider config");
  const source = optionalString(record, "source");
  if (
    source !== undefined &&
    source !== "vault" &&
    source !== "env" &&
    source !== "cli" &&
    source !== "none"
  ) {
    throw new Error("Invalid source.");
  }
  const label = optionalString(record, "label");
  const maskedKey = optionalString(record, "maskedKey");
  const maskedSecretKey = optionalString(record, "maskedSecretKey");
  const baseUrl = optionalString(record, "baseUrl");
  const model = optionalString(record, "model");
  const cliVersion = optionalString(record, "cliVersion");
  const cliMessage = optionalString(record, "cliMessage");
  let health: LoomMediaProviderHealth | undefined;
  if (record.health !== undefined && record.health !== null) {
    const h = decodeRecord(record.health, "loom media provider health");
    const status = requiredString(h, "status");
    if (status !== "healthy" && status !== "degraded") {
      throw new Error("Invalid provider health status.");
    }
    const kind = optionalString(h, "kind");
    const validKind =
      kind === "auth" ||
      kind === "network" ||
      kind === "rate_limit" ||
      kind === "timeout" ||
      kind === "other"
        ? kind
        : undefined;
    const reason = optionalString(h, "reason");
    health = {
      status,
      ...(validKind !== undefined ? { kind: validKind } : {}),
      ...(reason !== undefined ? { reason } : {}),
      updatedAt: requiredString(h, "updatedAt"),
    };
  }
  return {
    configured: requiredBoolean(record, "configured"),
    ...(source !== undefined ? { source } : {}),
    ...(label !== undefined ? { label } : {}),
    ...(maskedKey !== undefined ? { maskedKey } : {}),
    ...(maskedSecretKey !== undefined ? { maskedSecretKey } : {}),
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(cliVersion !== undefined ? { cliVersion } : {}),
    ...(cliMessage !== undefined ? { cliMessage } : {}),
    ...(health !== undefined ? { health } : {}),
  };
}

function decodeCliStatus(value: unknown): LoomMediaCliStatus {
  const record = decodeRecord(value, "loom cli status");
  const version = optionalString(record, "version");
  const message = optionalString(record, "message");
  return {
    available: requiredBoolean(record, "available"),
    ...(version !== undefined ? { version } : {}),
    ...(message !== undefined ? { message } : {}),
  };
}

export function decodeLoomMediaConfig(value: unknown): LoomMediaConfigSnapshot {
  const record = decodeRecord(value, "loom media config");
  const providersRaw = decodeRecord(record.providers, "loom media providers");
  const providers: Record<string, LoomMediaProviderConfigView> = {};
  for (const [key, item] of Object.entries(providersRaw)) {
    if (item !== undefined) providers[key] = decodeProviderConfigView(item);
  }
  const cliStatusRaw = decodeRecord(record.cliStatus, "loom cliStatus");
  const defaultImageModel = optionalString(record, "defaultImageModel");
  const defaultVideoModel = optionalString(record, "defaultVideoModel");
  const defaultMusicModel = optionalString(record, "defaultMusicModel");
  const fallbackImageModels =
    record.fallbackImageModels !== undefined
      ? stringList(record.fallbackImageModels, "fallbackImageModels")
      : undefined;
  const fallbackVideoModels =
    record.fallbackVideoModels !== undefined
      ? stringList(record.fallbackVideoModels, "fallbackVideoModels")
      : undefined;
  const fallbackMusicModels =
    record.fallbackMusicModels !== undefined
      ? stringList(record.fallbackMusicModels, "fallbackMusicModels")
      : undefined;
  let extraCliProviders: Record<string, LoomMediaCliStatus> | undefined;
  if (cliStatusRaw.providers !== undefined) {
    const extraRaw = decodeRecord(cliStatusRaw.providers, "loom cliStatus.providers");
    extraCliProviders = {};
    for (const [key, item] of Object.entries(extraRaw)) {
      if (item !== undefined) extraCliProviders[key] = decodeCliStatus(item);
    }
  }
  return {
    ...(defaultImageModel !== undefined ? { defaultImageModel } : {}),
    ...(defaultVideoModel !== undefined ? { defaultVideoModel } : {}),
    ...(defaultMusicModel !== undefined ? { defaultMusicModel } : {}),
    ...(fallbackImageModels !== undefined ? { fallbackImageModels } : {}),
    ...(fallbackVideoModels !== undefined ? { fallbackVideoModels } : {}),
    ...(fallbackMusicModels !== undefined ? { fallbackMusicModels } : {}),
    providers,
    cliStatus: {
      codex: decodeCliStatus(cliStatusRaw.codex),
      grok: decodeCliStatus(cliStatusRaw.grok),
      ...(extraCliProviders ? { providers: extraCliProviders } : {}),
    },
  };
}

export function decodeLoomMediaTestResult(value: unknown): LoomMediaTestResult {
  const record = decodeRecord(value, "loom media test result");
  const latencyMs = optionalNumberField(record, "latencyMs");
  return {
    ok: requiredBoolean(record, "ok"),
    message: requiredString(record, "message"),
    ...(latencyMs !== undefined ? { latencyMs } : {}),
  };
}

export function decodeLoomMediaTask(value: unknown): LoomMediaTaskRecord {
  const record = decodeRecord(value, "loom media task");
  const status = requiredString(record, "status");
  if (
    status !== "queued" &&
    status !== "running" &&
    status !== "done" &&
    status !== "failed" &&
    status !== "interrupted"
  ) {
    throw new Error("Invalid task status.");
  }
  let file: LoomMediaTaskRecord["file"];
  if (record.file !== undefined) {
    const fileRec = decodeRecord(record.file, "task file");
    const path = optionalString(fileRec, "path");
    const width = optionalNumberField(fileRec, "width");
    const height = optionalNumberField(fileRec, "height");
    const bytes = optionalNumberField(fileRec, "bytes");
    file = {
      name: requiredString(fileRec, "name"),
      ...(path !== undefined ? { path } : {}),
      mime: requiredString(fileRec, "mime"),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(bytes !== undefined ? { bytes } : {}),
    };
  }
  let canvasDelivery: LoomMediaTaskRecord["canvasDelivery"];
  if (record.canvasDelivery !== undefined) {
    const deliveryRec = decodeRecord(record.canvasDelivery, "canvasDelivery");
    const deliveryStatus = requiredString(deliveryRec, "status");
    if (deliveryStatus !== "pending" && deliveryStatus !== "done" && deliveryStatus !== "failed") {
      throw new Error("Invalid delivery status.");
    }
    const deliveryError = optionalString(deliveryRec, "error");
    canvasDelivery = {
      nodeId: requiredString(deliveryRec, "nodeId"),
      status: deliveryStatus,
      ...(deliveryError !== undefined ? { error: deliveryError } : {}),
    };
  }
  const rawSurface = optionalString(record, "surface");
  const surface =
    rawSurface === "image" || rawSurface === "video" || rawSurface === "music"
      ? rawSurface
      : undefined;
  const rawAudioMode = optionalString(record, "audioMode");
  const audioMode: LoomMediaAudioMode | undefined =
    rawAudioMode === "music" || rawAudioMode === "sfx" || rawAudioMode === "speech"
      ? rawAudioMode
      : undefined;
  const voiceId = optionalString(record, "voiceId");
  const rawRouteReason = optionalString(record, "routeReason");
  const routeReason: LoomMediaAudioRouteReason | undefined =
    rawRouteReason === "user_specified" ||
    rawRouteReason === "dedicated_music" ||
    rawRouteReason === "dedicated_voice" ||
    rawRouteReason === "llm_fallback" ||
    rawRouteReason === "fallback_chain"
      ? rawRouteReason
      : undefined;
  const rawRouteSource = optionalString(record, "routeSource");
  const routeSource: LoomMediaAudioRouteSource | undefined =
    rawRouteSource === "music" || rawRouteSource === "voice" || rawRouteSource === "llm"
      ? rawRouteSource
      : undefined;
  const progress =
    record.progress !== undefined ? stringList(record.progress, "progress") : undefined;
  const projectId = optionalString(record, "projectId");
  const prompt = optionalString(record, "prompt");
  const aspect = optionalString(record, "aspect");
  const resolution = optionalString(record, "resolution");
  const length = optionalNumberField(record, "length");
  const operation = optionalString(record, "operation");
  const providerNote = optionalString(record, "providerNote");
  const error = optionalString(record, "error");
  const canvasDeliveryOwned = optionalBooleanField(record, "canvasDeliveryOwned");
  return {
    taskId: requiredString(record, "taskId"),
    agentId: requiredString(record, "agentId"),
    ...(projectId !== undefined ? { projectId } : {}),
    ...(surface !== undefined ? { surface } : {}),
    ...(audioMode !== undefined ? { audioMode } : {}),
    ...(voiceId !== undefined ? { voiceId } : {}),
    ...(routeReason !== undefined ? { routeReason } : {}),
    ...(routeSource !== undefined ? { routeSource } : {}),
    status,
    model: requiredString(record, "model"),
    provider: requiredString(record, "provider"),
    ...(prompt !== undefined ? { prompt } : {}),
    ...(aspect !== undefined ? { aspect } : {}),
    ...(resolution !== undefined ? { resolution } : {}),
    ...(length !== undefined ? { length } : {}),
    ...(operation !== undefined ? { operation } : {}),
    createdAt: requiredString(record, "createdAt"),
    updatedAt: requiredString(record, "updatedAt"),
    ...(progress !== undefined ? { progress } : {}),
    ...(file !== undefined ? { file } : {}),
    ...(providerNote !== undefined ? { providerNote } : {}),
    ...(error !== undefined ? { error } : {}),
    ...(canvasDeliveryOwned !== undefined ? { canvasDeliveryOwned } : {}),
    ...(canvasDelivery !== undefined ? { canvasDelivery } : {}),
  };
}

export function decodeLoomMediaTasksResult(value: unknown): LoomMediaTasksResult {
  const record = decodeRecord(value, "loom media tasks");
  if (!Array.isArray(record.tasks)) throw new Error("Invalid loom media tasks.");
  return {
    tasks: record.tasks.map(decodeLoomMediaTask),
  };
}

const PERSONAL_ASSET_KINDS = new Set<LoomPersonalAssetKind>([
  "folder",
  "text",
  "script",
  "image",
  "video",
  "audio",
  "slides",
  "webpage",
  "motion",
  "file",
]);

function decodePersonalAssetVersion(value: unknown): LoomPersonalAssetVersion {
  const record = decodeRecord(value, "loom personal asset version");
  let imageMetadata: LoomPersonalAssetVersion["imageMetadata"];
  if (record.imageMetadata !== undefined) {
    const meta = decodeRecord(record.imageMetadata, "imageMetadata");
    const status = meta.status === "ready" ? "ready" : "unsupported";
    const colorsRaw = Array.isArray(meta.colors) ? meta.colors : [];
    const colors = colorsRaw.map((entry) => {
      const c = decodeRecord(entry, "color");
      return { hex: requiredString(c, "hex"), weight: requiredNumber(c, "weight") };
    });
    const width = optionalNumberField(meta, "width");
    const height = optionalNumberField(meta, "height");
    const format = optionalString(meta, "format");
    imageMetadata = {
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(format !== undefined ? { format } : {}),
      colors,
      status,
    };
  }
  return {
    id: requiredString(record, "id"),
    hash: requiredString(record, "hash"),
    filename: requiredString(record, "filename"),
    mime: requiredString(record, "mime"),
    size: requiredNumber(record, "size"),
    createdAt: requiredNumber(record, "createdAt"),
    ...(imageMetadata ? { imageMetadata } : {}),
  };
}

export function decodeLoomPersonalAsset(value: unknown): LoomPersonalAsset {
  const record = decodeRecord(value, "loom personal asset");
  const rawKind = requiredString(record, "kind") as LoomPersonalAssetKind;
  const kind: LoomPersonalAssetKind = PERSONAL_ASSET_KINDS.has(rawKind) ? rawKind : "file";
  const parentId =
    record.parentId === null || record.parentId === undefined
      ? null
      : requiredString(record, "parentId");
  const deletedAt =
    record.deletedAt === null || record.deletedAt === undefined
      ? null
      : requiredNumber(record, "deletedAt");
  const sourceRec = isDynamicRecord(record.source) ? record.source : {};
  let prompt: LoomPersonalAsset["prompt"];
  if (isDynamicRecord(record.prompt)) {
    prompt = {
      text: requiredString(record.prompt, "text"),
      versionId: requiredString(record.prompt, "versionId"),
      generatedAt: requiredNumber(record.prompt, "generatedAt"),
    };
  }
  const spaceId = optionalString(record, "spaceId");
  const style = optionalString(record, "style");
  const usage = optionalString(record, "usage");
  const aiTags = Array.isArray(record.aiTags) ? stringList(record.aiTags, "aiTags") : undefined;
  const ocrText = optionalString(record, "ocrText");
  const rating = optionalNumberField(record, "rating");
  const sourceUrl = optionalString(sourceRec, "url");
  const sourceProjectId = optionalString(sourceRec, "projectId");
  const sourceFilename = optionalString(sourceRec, "filename");
  const sourceNodeId = optionalString(sourceRec, "nodeId");
  const sourceAttachmentId = optionalString(sourceRec, "attachmentId");
  return {
    id: requiredString(record, "id"),
    owner: "local-personal",
    kind,
    name: requiredString(record, "name"),
    parentId,
    ...(spaceId !== undefined ? { spaceId } : {}),
    description: typeof record.description === "string" ? record.description : "",
    ...(prompt ? { prompt } : {}),
    ...(style !== undefined ? { style } : {}),
    ...(usage !== undefined ? { usage } : {}),
    tags: Array.isArray(record.tags) ? stringList(record.tags, "tags") : [],
    ...(aiTags !== undefined ? { aiTags } : {}),
    ...(ocrText !== undefined ? { ocrText } : {}),
    favorite: Boolean(record.favorite),
    ...(rating !== undefined ? { rating } : {}),
    source: {
      ...(sourceUrl !== undefined ? { url: sourceUrl } : {}),
      ...(sourceProjectId !== undefined ? { projectId: sourceProjectId } : {}),
      ...(sourceFilename !== undefined ? { filename: sourceFilename } : {}),
      ...(sourceNodeId !== undefined ? { nodeId: sourceNodeId } : {}),
      ...(sourceAttachmentId !== undefined ? { attachmentId: sourceAttachmentId } : {}),
    },
    versions: Array.isArray(record.versions) ? record.versions.map(decodePersonalAssetVersion) : [],
    createdAt: requiredNumber(record, "createdAt"),
    updatedAt: requiredNumber(record, "updatedAt"),
    deletedAt,
    revision: requiredNumber(record, "revision"),
  };
}

function decodePersonalAssetSpace(value: unknown): LoomPersonalAssetSpace {
  const record = decodeRecord(value, "loom personal asset space");
  return {
    id: requiredString(record, "id"),
    name: requiredString(record, "name"),
    createdAt: requiredNumber(record, "createdAt"),
  };
}

const VALID_ANALYSIS_STATUSES = new Set<LoomPersonalAssetAnalysisJobStatus>([
  "idle",
  "queued",
  "running",
  "ready",
  "failed",
]);

function decodePersonalAssetAnalysisStatus(value: unknown): LoomPersonalAssetAnalysisJobStatus {
  if (
    typeof value === "string" &&
    VALID_ANALYSIS_STATUSES.has(value as LoomPersonalAssetAnalysisJobStatus)
  ) {
    return value as LoomPersonalAssetAnalysisJobStatus;
  }
  return "idle";
}

function decodePersonalAssetAnalysisState(value: unknown): LoomPersonalAssetAnalysisState {
  const record = decodeRecord(value, "loom personal asset analysis state");
  return {
    assetId: requiredString(record, "assetId"),
    metadataStatus: decodePersonalAssetAnalysisStatus(record.metadataStatus),
    ...(isString(record.metadataError) ? { metadataError: record.metadataError } : {}),
    promptStatus: decodePersonalAssetAnalysisStatus(record.promptStatus),
    ...(isString(record.promptError) ? { promptError: record.promptError } : {}),
    ...(isNumber(record.updatedAt) ? { updatedAt: record.updatedAt } : {}),
  };
}

export function decodeLoomPersonalAssetSettings(value: unknown): LoomPersonalAssetSettings {
  const record = decodeRecord(value, "loom personal asset settings");
  return {
    autoAnalyzeOnSave: Boolean(record.autoAnalyzeOnSave),
  };
}

export function decodeLoomPersonalAssetAnalyzeResult(
  value: unknown,
): LoomPersonalAssetAnalyzeResult {
  const record = decodeRecord(value, "loom personal asset analyze result");
  return {
    analysis: decodePersonalAssetAnalysisState(record.analysis),
  };
}

export function decodeLoomPersonalAssetPreviewAnalyzeResult(
  value: unknown,
): LoomPersonalAssetPreviewAnalyzeResult {
  const record = decodeRecord(value, "loom personal asset preview analyze result");
  let metadata: LoomPersonalAssetPreviewAnalyzeResult["metadata"];
  if (isDynamicRecord(record.metadata)) {
    metadata = {
      ...(isString(record.metadata.description)
        ? { description: record.metadata.description }
        : {}),
      ...(isString(record.metadata.style) ? { style: record.metadata.style } : {}),
      ...(isString(record.metadata.usage) ? { usage: record.metadata.usage } : {}),
      ...(Array.isArray(record.metadata.aiTags)
        ? { aiTags: record.metadata.aiTags.filter((item): item is string => isString(item)) }
        : {}),
      ...(isString(record.metadata.ocrText) ? { ocrText: record.metadata.ocrText } : {}),
    };
  }
  return {
    ...(metadata ? { metadata } : {}),
    ...(isString(record.promptText) ? { promptText: record.promptText } : {}),
  };
}

export function decodeLoomPersonalAssetSingleResult(value: unknown): LoomPersonalAssetSingleResult {
  const record = decodeRecord(value, "loom personal asset single result");
  return {
    asset: decodeLoomPersonalAsset(record.asset),
  };
}

export function decodeLoomPersonalAssetListResult(value: unknown): LoomPersonalAssetListResult {
  const record = decodeRecord(value, "loom personal asset list");
  if (!Array.isArray(record.assets) || !Array.isArray(record.spaces)) {
    throw new Error("Invalid loom personal asset list.");
  }
  let analysisByAssetId: Record<string, LoomPersonalAssetAnalysisState> | undefined;
  if (isDynamicRecord(record.analysisByAssetId)) {
    analysisByAssetId = {};
    for (const [assetId, rawState] of Object.entries(record.analysisByAssetId)) {
      if (rawState !== undefined) {
        analysisByAssetId[assetId] = decodePersonalAssetAnalysisState(rawState);
      }
    }
  }
  const settings = isDynamicRecord(record.settings)
    ? decodeLoomPersonalAssetSettings(record.settings)
    : undefined;
  return {
    assets: record.assets.map(decodeLoomPersonalAsset),
    spaces: record.spaces.map(decodePersonalAssetSpace),
    ...(analysisByAssetId ? { analysisByAssetId } : {}),
    ...(settings ? { settings } : {}),
  };
}

export function decodeLoomPersonalAssetDeleteResult(value: unknown): LoomPersonalAssetDeleteResult {
  const record = decodeRecord(value, "loom personal asset delete result");
  return {
    deletedIds: stringList(record.deletedIds, "deletedIds"),
  };
}

export function decodeLoomPersonalAssetSpacesResult(value: unknown): LoomPersonalAssetSpacesResult {
  const record = decodeRecord(value, "loom personal asset spaces");
  if (!Array.isArray(record.spaces)) throw new Error("Invalid spaces.");
  return {
    spaces: record.spaces.map(decodePersonalAssetSpace),
  };
}

export function decodeLoomUsePersonalAssetResult(value: unknown): LoomUsePersonalAssetResult {
  const record = decodeRecord(value, "loom use personal asset result");
  return {
    asset: decodeLoomPersonalAsset(record.asset),
    file: decodeLoomCanvasFileEntry(record.file),
  };
}

export function decodeLoomBrowserCaptureBridgeStatus(
  value: unknown,
): LoomBrowserCaptureBridgeStatusResult {
  const record = decodeRecord(value, "loom browser capture status");
  const port =
    record.port === null || record.port === undefined ? null : requiredNumber(record, "port");
  const lastSeenAt =
    record.lastSeenAt === null || record.lastSeenAt === undefined
      ? null
      : requiredNumber(record, "lastSeenAt");
  return {
    running: requiredBoolean(record, "running"),
    port,
    extensionConnected: requiredBoolean(record, "extensionConnected"),
    lastSeenAt,
    extensionDistPath: requiredString(record, "extensionDistPath"),
  };
}

export function decodeLoomPersonalAssetsChanged(value: unknown): LoomPersonalAssetsChangedEvent {
  const record = decodeRecord(value, "loom personal assets changed");
  return {
    changedAt: requiredNumber(record, "changedAt"),
  };
}

export function decodeLoomBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("Expected boolean.");
  return value;
}

export function decodeLoomCollectorBrowserState(value: unknown): LoomCollectorBrowserState {
  const record = decodeRecord(value, "loom collector browser state");
  const mode = record.viewportMode === "desktop" ? "desktop" : "mobile";
  const loadError =
    record.loadError === null || record.loadError === undefined
      ? null
      : typeof record.loadError === "string"
        ? record.loadError
        : null;
  return {
    url: typeof record.url === "string" ? record.url : "",
    title: typeof record.title === "string" ? record.title : "",
    loading: requiredBoolean(record, "loading"),
    canGoBack: requiredBoolean(record, "canGoBack"),
    canGoForward: requiredBoolean(record, "canGoForward"),
    viewportMode: mode,
    loadError,
  };
}

export function decodeLoomCollectorBrowserCaptureResult(
  value: unknown,
): LoomCollectorBrowserCaptureResult {
  const record = decodeRecord(value, "loom collector browser capture result");
  const filePath = optionalString(record, "filePath");
  return {
    ok: requiredBoolean(record, "ok"),
    ...(filePath !== undefined ? { filePath } : {}),
    ...(record.asset !== undefined ? { asset: decodeLoomPersonalAsset(record.asset) } : {}),
  };
}

export function decodeLoomCollectorBrowserEvent(value: unknown): LoomCollectorBrowserEvent {
  const record = decodeRecord(value, "loom collector browser event");
  const type = requiredString(record, "type");
  if (type === "state") {
    return { type: "state", state: decodeLoomCollectorBrowserState(record.state) };
  }
  if (type === "captured-to-canvas") {
    return {
      type: "captured-to-canvas",
      agentId: requiredString(record, "agentId"),
      file: decodeLoomCanvasFileEntry(record.file),
    };
  }
  if (type === "captured-to-library") {
    return {
      type: "captured-to-library",
      assetId: requiredString(record, "assetId"),
      name: requiredString(record, "name"),
    };
  }
  if (type === "error") {
    return { type: "error", message: requiredString(record, "message") };
  }
  throw new Error(`Invalid collector browser event type: ${type}`);
}

function decodeLoomFigmaFontSummary(raw: unknown): LoomFigmaFontSummary {
  const record = decodeRecord(raw, "LoomFigmaFontSummary");
  return {
    family: requiredString(record, "family"),
    styles: Array.isArray(record.styles) ? record.styles.filter(isString) : [],
  };
}

function decodeLoomFigmaInventory(raw: unknown): LoomFigmaInventory {
  const record = decodeRecord(raw, "LoomFigmaInventory");
  const format = record.format;
  if (format !== "fig" && format !== "jam" && format !== "deck" && format !== "unknown") {
    throw new Error(`Invalid Figma format: ${String(format)}`);
  }
  return {
    decoded: requiredBoolean(record, "decoded"),
    format,
    nodeCount: requiredNumber(record, "nodeCount"),
    pageCount: requiredNumber(record, "pageCount"),
    frameCount: requiredNumber(record, "frameCount"),
    componentCount: requiredNumber(record, "componentCount"),
    colors: Array.isArray(record.colors) ? record.colors.filter(isString) : [],
    fonts: Array.isArray(record.fonts) ? record.fonts.map(decodeLoomFigmaFontSummary) : [],
    assetCount: requiredNumber(record, "assetCount"),
    hasThumbnail: requiredBoolean(record, "hasThumbnail"),
    warnings: Array.isArray(record.warnings) ? record.warnings.filter(isString) : [],
  };
}

export function decodeLoomCanvasChangedEvent(raw: unknown): LoomCanvasChangedEvent {
  const record = decodeRecord(raw, "LoomCanvasChangedEvent");
  return {
    serverId: requiredString(record, "serverId"),
    agentId: requiredString(record, "agentId"),
    ...(isString(record.projectId) && record.projectId ? { projectId: record.projectId } : {}),
  };
}

export function decodeLoomFigmaImportResult(raw: unknown): LoomFigmaImportResult {
  const record = decodeRecord(raw, "LoomFigmaImportResult");
  const rawFrameSize =
    record.frameSize && typeof record.frameSize === "object" && !Array.isArray(record.frameSize)
      ? (record.frameSize as Record<string, unknown>)
      : null;
  const frameSize =
    rawFrameSize &&
    typeof rawFrameSize.width === "number" &&
    Number.isFinite(rawFrameSize.width) &&
    rawFrameSize.width > 0 &&
    typeof rawFrameSize.height === "number" &&
    Number.isFinite(rawFrameSize.height) &&
    rawFrameSize.height > 0
      ? { width: rawFrameSize.width, height: rawFrameSize.height }
      : undefined;
  return {
    snapshotDir: requiredString(record, "snapshotDir"),
    contextPath: requiredString(record, "contextPath"),
    ...(isString(record.designSystemPath) ? { designSystemPath: record.designSystemPath } : {}),
    ...(isString(record.previewHtmlPath) ? { previewHtmlPath: record.previewHtmlPath } : {}),
    ...(frameSize ? { frameSize } : {}),
    ...(isString(record.designSystemMarkdown)
      ? { designSystemMarkdown: record.designSystemMarkdown }
      : {}),
    ...(record.source === "clipboard" ||
    record.source === "offline-fig" ||
    record.source === "figma-url"
      ? { source: record.source }
      : {}),
    ...(isString(record.thumbnailPath) ? { thumbnailPath: record.thumbnailPath } : {}),
    ...(isString(record.thumbnailBase64) ? { thumbnailBase64: record.thumbnailBase64 } : {}),
    label: requiredString(record, "label"),
    files: Array.isArray(record.files) ? record.files.filter(isString) : [],
    inventory: decodeLoomFigmaInventory(record.inventory),
    suggestedPrompt: requiredString(record, "suggestedPrompt"),
    ...(record.renderMode === "official-rest-svg" || record.renderMode === "offline-kiwi"
      ? { renderMode: record.renderMode }
      : {}),
    ...(isString(record.fallbackReason) ? { fallbackReason: record.fallbackReason } : {}),
    ...(isString(record.figmaFileKey) ? { figmaFileKey: record.figmaFileKey } : {}),
    ...(isString(record.figmaNodeId) ? { figmaNodeId: record.figmaNodeId } : {}),
    ...(isString(record.figmaLastModified) ? { figmaLastModified: record.figmaLastModified } : {}),
    ...(isString(record.figmaUrl) ? { figmaUrl: record.figmaUrl } : {}),
  };
}
