import type { PersonalAssetTaxonomy } from "./asset-taxonomy.js";

/**
 * Loom desktop IPC contracts: canvas, projects, personal assets, media, Figma, and the collector browser.
 * The desktop IPC barrel re-exports this module so existing callers keep the same types.
 */

export type LoomJsonPrimitive = string | number | boolean | null;

export type LoomJsonValue = LoomJsonPrimitive | LoomJsonValue[] | { [key: string]: LoomJsonValue };

export type LoomCanvasJsonValue = LoomJsonValue;

export type LoomCanvasRecord = { [key: string]: LoomJsonValue };

export interface LoomCanvasAgentInput {
  readonly serverId?: string | undefined;
  readonly agentId: string;
  readonly projectId?: string | undefined;
}

export interface LoomCanvasStateResult {
  readonly state: LoomCanvasRecord;
  readonly revision: number;
}

export interface LoomCanvasRevisionResult {
  readonly revision: number;
}

export interface LoomCanvasPatchInput {
  readonly serverId?: string | undefined;
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly changes: LoomCanvasRecord;
  readonly base: LoomCanvasRecord;
  readonly expectedRevision: number;
}

export interface LoomCanvasFileEntry {
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly mimeType: string;
  readonly title?: string | undefined;
  readonly excerpt?: string | undefined;
  readonly isPresentation?: boolean | undefined;
  readonly thumbnailUrl?: string | undefined;
  readonly contentHash?: string | undefined;
  readonly dedupKey?: string | undefined;
}

export interface LoomCanvasFileListResult {
  readonly files: readonly LoomCanvasFileEntry[];
}

export interface LoomCanvasFileInput {
  readonly serverId?: string | undefined;
  readonly agentId: string;
  readonly path: string;
}

export interface LoomCanvasFileStatResult {
  readonly exists: boolean;
  readonly size: number;
  readonly mtimeMs: number;
}

export interface LoomCanvasReadTextInput {
  readonly serverId?: string | undefined;
  readonly agentId: string;
  readonly path: string;
}

export interface LoomCanvasReadTextResult {
  readonly content: string;
  readonly size: number;
}

export interface LoomCanvasWriteFileInput {
  readonly serverId?: string | undefined;
  readonly agentId: string;
  readonly path: string;
  readonly base64?: string | undefined;
  readonly text?: string | undefined;
}

export interface LoomExportHtmlPdfInput {
  readonly html: string;
  readonly defaultName: string;
}

export interface LoomSaveBinaryFileInput {
  readonly defaultName: string;
  readonly extension: string;
  readonly filterName: string;
  readonly base64: string;
}

export interface LoomExportFileResult {
  readonly saved: boolean;
  readonly filePath?: string | undefined;
}

export type LoomProjectStage = "brief" | "explore" | "review" | "deliver" | "archived";

export type LoomProjectDeliverableKind =
  | "doc"
  | "page"
  | "presentation"
  | "image"
  | "video"
  | "storyboard"
  | "sketch"
  | "clip"
  | "other";

export interface LoomProjectBrief {
  readonly goal: string;
  readonly audience: string;
  readonly styleNotes: string;
  readonly targetDeliverables: readonly string[];
}

export interface LoomProjectTodo {
  readonly id: string;
  readonly text: string;
  readonly done: boolean;
  readonly cardId?: string | undefined;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LoomProjectDeliverable {
  readonly cardId: string;
  readonly title: string;
  readonly kind: LoomProjectDeliverableKind;
  readonly filePath?: string | undefined;
  readonly markedAt: string;
  readonly note?: string | undefined;
}

export type LoomProjectDecisionSource = "conversation" | "canvas" | "doc" | "feedback" | "manual";

export interface LoomProjectDecision {
  readonly id: string;
  readonly summary: string;
  readonly kind: "decision" | "conclusion" | "avoid";
  readonly status: "active" | "deprecated";
  readonly source?: LoomProjectDecisionSource | undefined;
  readonly evidenceCardId?: string | undefined;
  readonly createdAt: string;
}

export interface LoomProjectMeta {
  readonly version: 1;
  readonly projectId: string;
  readonly stage: LoomProjectStage;
  readonly brief: LoomProjectBrief;
  readonly todos: readonly LoomProjectTodo[];
  readonly deliverables: readonly LoomProjectDeliverable[];
  readonly decisions: readonly LoomProjectDecision[];
  readonly updatedAt: string;
}

export interface LoomProjectDeliverableBreakdown {
  readonly total: number;
  readonly doc: number;
  readonly page: number;
  readonly presentation: number;
  readonly image: number;
  readonly video: number;
  readonly storyboard: number;
  readonly sketch?: number | undefined;
  readonly clip?: number | undefined;
  readonly other: number;
}

export interface LoomProjectCoverPreview {
  readonly kind: "image" | "video" | "html" | "doc";
  readonly imagePath?: string | undefined;
  readonly imageUrl?: string | undefined;
  readonly title?: string | undefined;
  readonly excerpt?: string | undefined;
}

export interface LoomProjectSummary {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly cardCount: number;
  readonly isDefault: boolean;
  readonly stage?: LoomProjectStage | undefined;
  readonly goal?: string | undefined;
  readonly outputBreakdown?: LoomProjectDeliverableBreakdown | undefined;
  readonly deliverableCount?: number | undefined;
  readonly targetDeliverableCount?: number | undefined;
  readonly deliverableBreakdown?: LoomProjectDeliverableBreakdown | undefined;
  readonly openTodoCount?: number | undefined;
  readonly decisionCount?: number | undefined;
  readonly latestConclusion?: string | undefined;
  readonly latestConclusionSource?: LoomProjectDecisionSource | undefined;
  readonly coverPreview?: LoomProjectCoverPreview | undefined;
}

export interface LoomProjectMetaQueryInput {
  readonly serverId?: string | undefined;
  readonly agentId: string;
  readonly projectId?: string | undefined;
}

export interface LoomProjectMetaPatchInput {
  readonly serverId?: string | undefined;
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly stage?: LoomProjectStage | undefined;
  readonly brief?: Partial<LoomProjectBrief> | undefined;
  readonly todos?: readonly LoomProjectTodo[] | undefined;
  readonly addTodo?: { readonly text: string; readonly cardId?: string | undefined } | undefined;
  readonly toggleTodoId?: string | undefined;
  readonly removeTodoId?: string | undefined;
  readonly deliverables?: readonly LoomProjectDeliverable[] | undefined;
  readonly upsertDeliverable?:
    | {
        readonly cardId: string;
        readonly title: string;
        readonly kind: LoomProjectDeliverableKind;
        readonly filePath?: string | undefined;
        readonly note?: string | undefined;
      }
    | undefined;
  readonly removeDeliverableCardId?: string | undefined;
  readonly decisions?: readonly LoomProjectDecision[] | undefined;
  readonly addDecision?:
    | {
        readonly summary: string;
        readonly kind?: "decision" | "conclusion" | "avoid" | undefined;
        readonly source?: LoomProjectDecisionSource | undefined;
        readonly evidenceCardId?: string | undefined;
      }
    | undefined;
  readonly updateDecisionStatus?:
    | {
        readonly id: string;
        readonly status: "active" | "deprecated";
      }
    | undefined;
}

export interface LoomProjectListResult {
  readonly projects: readonly LoomProjectSummary[];
  readonly activeProjectId: string;
}

export interface LoomProjectCreateInput {
  readonly serverId?: string | undefined;
  readonly agentId: string;
  readonly title?: string | undefined;
}

export interface LoomProjectRenameInput {
  readonly serverId?: string | undefined;
  readonly agentId: string;
  readonly projectId: string;
  readonly title: string;
}

export interface LoomProjectDeleteInput {
  readonly serverId?: string | undefined;
  readonly agentId: string;
  readonly projectId: string;
}

export interface LoomProjectSelectInput {
  readonly serverId?: string | undefined;
  readonly agentId: string;
  readonly projectId: string;
}

export interface LoomCanvasChangedEvent {
  readonly serverId: string;
  readonly agentId: string;
  readonly projectId?: string | undefined;
}

export type LoomCustomMediaModality = "image" | "video" | "music";

export type LoomBaseCustomMediaProviderId = "custom-image" | "custom-video" | "custom-music";

export type LoomDynamicCustomMediaProviderId =
  | `custom-image:${string}`
  | `custom-video:${string}`
  | `custom-music:${string}`;

export type LoomCustomMediaProviderId =
  | LoomBaseCustomMediaProviderId
  | LoomDynamicCustomMediaProviderId;

export type LoomMediaCliProviderId =
  | "codex"
  | "grok-cli"
  | "dreamina-cli"
  | "kling-cli"
  | "pixverse-cli"
  | "minimax-cli"
  | "ark-cli";

export const DESIGNPOD_MEDIA_CLI_PROVIDER_IDS: readonly LoomMediaCliProviderId[] = [
  "codex",
  "grok-cli",
  "dreamina-cli",
  "kling-cli",
  "pixverse-cli",
  "minimax-cli",
  "ark-cli",
];

const MEDIA_CLI_PROVIDER_ID_SET = new Set<string>(DESIGNPOD_MEDIA_CLI_PROVIDER_IDS);

export function isLoomMediaCliProviderId(id: string): id is LoomMediaCliProviderId {
  return MEDIA_CLI_PROVIDER_ID_SET.has(id);
}

export interface LoomMediaReadyConfigLike {
  readonly cliStatus?: {
    readonly codex?: { readonly available?: boolean };
    readonly grok?: { readonly available?: boolean };
    readonly providers?: Readonly<Record<string, { readonly available?: boolean } | undefined>>;
  };
  readonly providers?: Readonly<Record<string, { readonly configured?: boolean } | undefined>>;
}

export function isLoomMediaProviderReady(
  config: LoomMediaReadyConfigLike,
  providerId: string,
): boolean {
  if (providerId === "codex" || providerId === "codex-cli") {
    return Boolean(config.cliStatus?.codex?.available);
  }
  if (providerId === "grok-cli") {
    return Boolean(config.cliStatus?.grok?.available);
  }
  if (isLoomMediaCliProviderId(providerId)) {
    return Boolean(
      config.cliStatus?.providers?.[providerId]?.available ||
        config.providers?.[providerId]?.configured,
    );
  }
  return Boolean(config.providers?.[providerId]?.configured);
}

export type LoomBuiltInMediaProviderId =
  | LoomMediaCliProviderId
  | "fal"
  | "replicate"
  | "openrouter"
  | "volcengine"
  | "nanobanana"
  | "openai"
  | "grok"
  | "minimax"
  | "kling"
  | "dashscope"
  | "siliconflow"
  | "bfl"
  | "ideogram"
  | "recraft"
  | "runway"
  | "luma"
  | "vidu"
  | "elevenlabs"
  | "midjourney"
  | "suno"
  | LoomBaseCustomMediaProviderId;

export type LoomMediaProviderId = LoomBuiltInMediaProviderId | LoomDynamicCustomMediaProviderId;

const DYNAMIC_CUSTOM_MEDIA_PROVIDER_RE = /^custom-(image|video|music):[a-zA-Z0-9_-]{1,64}$/;

export function isDynamicCustomMediaProviderId(id: string): id is LoomDynamicCustomMediaProviderId {
  return DYNAMIC_CUSTOM_MEDIA_PROVIDER_RE.test(id);
}

export function isCustomMediaProviderId(id: string): id is LoomCustomMediaProviderId {
  return (
    id === "custom-image" ||
    id === "custom-video" ||
    id === "custom-music" ||
    isDynamicCustomMediaProviderId(id)
  );
}

export function getBaseCustomMediaProviderId(id: string): LoomBaseCustomMediaProviderId | null {
  if (id === "custom-image" || id.startsWith("custom-image:")) {
    return isCustomMediaProviderId(id) ? "custom-image" : null;
  }
  if (id === "custom-video" || id.startsWith("custom-video:")) {
    return isCustomMediaProviderId(id) ? "custom-video" : null;
  }
  if (id === "custom-music" || id.startsWith("custom-music:")) {
    return isCustomMediaProviderId(id) ? "custom-music" : null;
  }
  return null;
}

export function getCustomMediaProviderModality(id: string): LoomCustomMediaModality | null {
  const base = getBaseCustomMediaProviderId(id);
  if (base === "custom-image") return "image";
  if (base === "custom-video") return "video";
  if (base === "custom-music") return "music";
  return null;
}

export function createCustomMediaProviderId(
  modality: LoomCustomMediaModality,
  suffix?: string,
): LoomDynamicCustomMediaProviderId {
  const cleanSuffix =
    suffix?.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) ||
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `custom-${modality}:${cleanSuffix}`;
}

export interface LoomMediaCliGuide {
  readonly binary: string;
  readonly installCommand: string;
  readonly loginCommand: string;
  readonly cliProviderId?: LoomCliProviderId | undefined;
  readonly note?: string | undefined;
}

export interface LoomMediaProviderSpec {
  readonly id: LoomMediaProviderId;
  readonly label: string;
  readonly hint: string;
  readonly transport: "cli" | "api";
  readonly integrated: boolean;
  readonly capabilities: readonly ("image" | "video" | "music" | "audio")[];
  readonly authMode?: "cli" | "api_key" | "ak_sk" | undefined;
  readonly defaultBaseUrl?: string | undefined;
  readonly docsUrl?: string | undefined;
  readonly credentialsRequired: boolean;
  readonly supportsCustomModel?: boolean | undefined;
  readonly customModelPlaceholder?: string | undefined;
  readonly cliGuide?: LoomMediaCliGuide | undefined;
}

export interface LoomMediaImageCapabilities {
  readonly imageEdit: boolean;
  readonly transparentBackground: boolean;
}

export interface LoomMediaVideoCapabilities {
  readonly resolutions?: readonly string[] | undefined;
  readonly lengths?: readonly number[] | undefined;
  readonly aspects?: readonly string[] | undefined;
  readonly audio?: boolean | undefined;
}

export interface LoomMediaModelSpec {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly provider: LoomMediaProviderId;
  readonly transport: "cli" | "api";
  readonly caps: readonly string[];
  readonly imageCapabilities?: LoomMediaImageCapabilities | undefined;
  readonly videoCapabilities?: LoomMediaVideoCapabilities | undefined;
  readonly default?: boolean | undefined;
}

export interface LoomMediaProviderHealth {
  readonly status: "healthy" | "degraded";
  readonly kind?: "auth" | "network" | "rate_limit" | "timeout" | "other" | undefined;
  readonly reason?: string | undefined;
  readonly updatedAt: string;
}

export interface LoomMediaProviderConfigView {
  readonly configured: boolean;
  readonly source?: "vault" | "env" | "cli" | "none" | undefined;
  readonly label?: string | undefined;
  readonly maskedKey?: string | undefined;
  readonly maskedSecretKey?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly cliVersion?: string | undefined;
  readonly cliMessage?: string | undefined;
  readonly health?: LoomMediaProviderHealth | undefined;
}

export interface LoomMediaCliStatus {
  readonly available: boolean;
  readonly version?: string | undefined;
  readonly message?: string | undefined;
}

export interface LoomMediaConfigSnapshot {
  readonly defaultImageModel?: string | undefined;
  readonly defaultVideoModel?: string | undefined;
  readonly defaultMusicModel?: string | undefined;
  readonly fallbackImageModels?: readonly string[] | undefined;
  readonly fallbackVideoModels?: readonly string[] | undefined;
  readonly fallbackMusicModels?: readonly string[] | undefined;
  readonly providers: { readonly [key: string]: LoomMediaProviderConfigView };
  readonly cliStatus: {
    readonly codex: LoomMediaCliStatus;
    readonly grok: LoomMediaCliStatus;
    readonly providers?: { readonly [key: string]: LoomMediaCliStatus } | undefined;
  };
}

export type LoomMediaAudioMode = "music" | "sfx" | "speech";

export type LoomMediaAudioRouteReason =
  | "user_specified"
  | "dedicated_music"
  | "dedicated_voice"
  | "llm_fallback"
  | "fallback_chain";

export type LoomMediaAudioRouteSource = "music" | "voice" | "llm";

export interface LoomMediaSpeechVoiceOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string | undefined;
}

export interface LoomMediaSpeechProviderOption {
  readonly id: string;
  readonly label: string;
  readonly source: "dedicated_voice" | "llm_fallback";
  readonly model?: string | undefined;
  readonly defaultVoiceId?: string | undefined;
  readonly voices: readonly LoomMediaSpeechVoiceOption[];
}

export interface LoomMediaSpeechCapability {
  readonly ready: boolean;
  readonly provider: string | null;
  readonly providerLabel?: string | undefined;
  readonly model?: string | undefined;
  readonly source: "dedicated_voice" | "llm_fallback" | "none";
  readonly defaultVoiceId?: string | undefined;
  readonly voices: readonly LoomMediaSpeechVoiceOption[];
  readonly availableProviders?: readonly LoomMediaSpeechProviderOption[] | undefined;
}

export interface LoomMediaModelsResult {
  readonly aspects: readonly string[];
  readonly resolutions: readonly string[];
  readonly videoLengthsSec?: readonly number[] | undefined;
  readonly musicLengthsSec?: readonly number[] | undefined;
  readonly image: readonly LoomMediaModelSpec[];
  readonly video: readonly LoomMediaModelSpec[];
  readonly music?: readonly LoomMediaModelSpec[] | undefined;
  readonly speech?: LoomMediaSpeechCapability | undefined;
  readonly providers: readonly LoomMediaProviderSpec[];
}

export interface LoomMediaProviderConfigPatch {
  readonly label?: string | null | undefined;
  readonly apiKey?: string | null | undefined;
  readonly secretKey?: string | null | undefined;
  readonly baseUrl?: string | null | undefined;
  readonly model?: string | null | undefined;
  readonly clearKey?: boolean | undefined;
  readonly clearSecretKey?: boolean | undefined;
  readonly delete?: boolean | undefined;
}

export interface LoomMediaConfigSaveInput {
  readonly defaultImageModel?: string | null | undefined;
  readonly defaultVideoModel?: string | null | undefined;
  readonly defaultMusicModel?: string | null | undefined;
  readonly fallbackImageModels?: readonly string[] | null | undefined;
  readonly fallbackVideoModels?: readonly string[] | null | undefined;
  readonly fallbackMusicModels?: readonly string[] | null | undefined;
  readonly providers?: { readonly [key: string]: LoomMediaProviderConfigPatch } | undefined;
}

export interface LoomMediaTestInput {
  readonly provider: LoomMediaProviderId;
  readonly apiKey?: string | undefined;
  readonly secretKey?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
}

export interface LoomMediaTestResult {
  readonly ok: boolean;
  readonly message: string;
  readonly latencyMs?: number | undefined;
}

export interface LoomMediaCanvasDeliveryTarget {
  readonly nodeId: string;
  readonly kind: "image" | "video" | "audio";
  readonly basePath: string;
  readonly baseVersion: string;
  readonly fileUrl: string;
}

export type LoomMediaVideoMode = "t2v" | "i2v" | "firstlast" | "omni";

export interface LoomMediaReferenceMediaItem {
  readonly kind: "video" | "audio";
  readonly url: string;
  readonly label?: string | undefined;
}

export interface LoomMediaGenerateInput {
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly surface?: "image" | "video" | "music" | undefined;
  readonly audioMode?: LoomMediaAudioMode | undefined;
  readonly voiceId?: string | undefined;
  readonly voiceInstruction?: string | undefined;
  readonly videoMode?: LoomMediaVideoMode | undefined;
  readonly model?: string | undefined;
  /** [] pins the selected image model. Omit for automatic CLI failover. */
  readonly fallbackModels?: readonly string[] | undefined;
  readonly prompt?: string | undefined;
  readonly aspect?: string | undefined;
  readonly resolution?: string | undefined;
  readonly length?: number | undefined;
  readonly generateAudio?: boolean | undefined;
  readonly quality?: string | undefined;
  readonly operation?: "cutout" | undefined;
  readonly image?: string | undefined;
  readonly images?: readonly string[] | undefined;
  readonly imageUrl?: string | undefined;
  readonly imageUrls?: readonly string[] | undefined;
  readonly referenceMedia?: readonly LoomMediaReferenceMediaItem[] | undefined;
  readonly output?: string | undefined;
  readonly resumeTaskId?: string | undefined;
  readonly clientRequestId?: string | undefined;
  readonly canvasDelivery?: LoomMediaCanvasDeliveryTarget | undefined;
  readonly slot?:
    | {
        readonly id: string;
        readonly kind?: string | undefined;
        readonly label?: string | undefined;
      }
    | undefined;
  readonly lineage?:
    | {
        readonly sourceNodeIds?: readonly string[] | undefined;
        readonly sourceTaskId?: string | undefined;
        readonly sourceAssetPath?: string | undefined;
        readonly sourceRevision?: string | number | undefined;
      }
    | undefined;
}

export interface LoomMediaTaskRecord {
  readonly requestDigest?: string | undefined;
  readonly taskId: string;
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly clientRequestId?: string | undefined;
  readonly surface?: "image" | "video" | "music" | undefined;
  readonly audioMode?: LoomMediaAudioMode | undefined;
  readonly voiceId?: string | undefined;
  readonly routeReason?: LoomMediaAudioRouteReason | undefined;
  readonly routeSource?: LoomMediaAudioRouteSource | undefined;
  readonly status: "queued" | "running" | "done" | "failed" | "interrupted" | "cancelled";
  readonly providerTaskId?: string | undefined;
  readonly model: string;
  readonly provider: string;
  readonly prompt?: string | undefined;
  readonly aspect?: string | undefined;
  readonly resolution?: string | undefined;
  readonly length?: number | undefined;
  readonly operation?: string | undefined;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly progress?: readonly string[] | undefined;
  readonly file?:
    | {
        readonly name: string;
        readonly path?: string | undefined;
        readonly mime: string;
        readonly width?: number | undefined;
        readonly height?: number | undefined;
        readonly bytes?: number | undefined;
      }
    | undefined;
  readonly providerNote?: string | undefined;
  readonly error?: string | undefined;
  readonly canvasDeliveryOwned?: boolean | undefined;
  readonly canvasDelivery?:
    | {
        readonly nodeId: string;
        readonly status: "pending" | "done" | "failed" | "skipped";
        readonly basePath?: string | undefined;
        readonly baseVersion?: string | undefined;
        readonly error?: string | undefined;
      }
    | undefined;
}

export interface LoomMediaTasksQueryInput {
  readonly agentId: string;
  readonly taskIds?: readonly string[] | undefined;
  readonly includeDone?: boolean | undefined;
}

export interface LoomMediaTasksResult {
  readonly tasks: readonly LoomMediaTaskRecord[];
}

export type LoomPersonalAssetKind =
  | "folder"
  | "text"
  | "script"
  | "image"
  | "video"
  | "audio"
  | "slides"
  | "webpage"
  | "motion"
  | "file";

export interface LoomPersonalAssetPrompt {
  readonly text: string;
  readonly versionId: string;
  readonly generatedAt: number;
}

export interface LoomPersonalAssetImageMetadata {
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly format?: string | undefined;
  readonly colors: readonly { readonly hex: string; readonly weight: number }[];
  readonly status: "ready" | "unsupported";
}

export interface LoomPersonalAssetVersion {
  readonly id: string;
  readonly hash: string;
  readonly filename: string;
  readonly mime: string;
  readonly size: number;
  readonly createdAt: number;
  readonly imageMetadata?: LoomPersonalAssetImageMetadata | undefined;
}

export type LoomPersonalAssetSourceOrigin =
  | "upload"
  | "canvas-output"
  | "inspiration"
  | "browser-capture";

export interface LoomPersonalAssetSource {
  readonly url?: string | undefined;
  readonly projectId?: string | undefined;
  readonly filename?: string | undefined;
  readonly nodeId?: string | undefined;
  readonly attachmentId?: string | undefined;
  /** Provenance hint so AI tagging & recall distinguish saved style benchmarks from raw uploads. */
  readonly origin?: LoomPersonalAssetSourceOrigin | undefined;
}

export type LoomPersonalAssetGraphLinkKind = "manual" | "canvas" | "workflow" | "chat";

export interface LoomPersonalAssetGraphLink {
  readonly id: string;
  readonly sourceAssetId: string;
  readonly targetAssetId: string;
  readonly kind: LoomPersonalAssetGraphLinkKind;
  readonly label: string;
  readonly strength: number;
  readonly createdAt: number;
}

export interface LoomPersonalAsset {
  readonly id: string;
  readonly owner: "local-personal";
  readonly kind: LoomPersonalAssetKind;
  readonly name: string;
  readonly parentId: string | null;
  readonly spaceId?: string | undefined;
  readonly description: string;
  readonly prompt?: LoomPersonalAssetPrompt | undefined;
  readonly style?: string | undefined;
  readonly usage?: string | undefined;
  readonly tags: readonly string[];
  readonly aiTags?: readonly string[] | undefined;
  readonly ocrText?: string | undefined;
  readonly taxonomy?: PersonalAssetTaxonomy | undefined;
  readonly favorite: boolean;
  readonly rating?: number | undefined;
  readonly source: LoomPersonalAssetSource;
  readonly versions: readonly LoomPersonalAssetVersion[];
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly deletedAt: number | null;
  readonly revision: number;
  readonly thumbnailUrl?: string | undefined;
}

export type LoomPersonalAssetAnalysisJobStatus = "idle" | "queued" | "running" | "ready" | "failed";

export type LoomPersonalAssetAnalysisKind = "metadata" | "prompt";

export interface LoomPersonalAssetAnalysisState {
  readonly assetId: string;
  readonly metadataStatus: LoomPersonalAssetAnalysisJobStatus;
  readonly metadataError?: string | undefined;
  readonly promptStatus: LoomPersonalAssetAnalysisJobStatus;
  readonly promptError?: string | undefined;
  readonly updatedAt?: number | undefined;
}

export interface LoomPersonalAssetSettings {
  readonly autoAnalyzeOnSave: boolean;
}

export interface LoomPersonalAssetSpace {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
}

export interface LoomPersonalAssetListResult {
  readonly assets: readonly LoomPersonalAsset[];
  readonly spaces: readonly LoomPersonalAssetSpace[];
  readonly analysisByAssetId?: Readonly<Record<string, LoomPersonalAssetAnalysisState>> | undefined;
  readonly settings?: LoomPersonalAssetSettings | undefined;
}

export interface LoomPersonalAssetCreateInput {
  readonly name: string;
  readonly kind: LoomPersonalAssetKind;
  readonly spaceId?: string | undefined;
  readonly parentId?: string | null | undefined;
  readonly description?: string | undefined;
  readonly style?: string | undefined;
  readonly usage?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly taxonomy?: PersonalAssetTaxonomy | undefined;
  readonly rating?: number | undefined;
  readonly content?: string | undefined;
  readonly base64?: string | undefined;
  readonly filename?: string | undefined;
  readonly mime?: string | undefined;
  readonly source?: LoomPersonalAssetSource | undefined;
  readonly skipAutoAnalyze?: boolean | undefined;
}

export interface LoomPersonalAssetPatchInput {
  readonly name?: string | undefined;
  readonly parentId?: string | null | undefined;
  readonly spaceId?: string | undefined;
  readonly agentId?: string | null | undefined;
  readonly description?: string | undefined;
  readonly style?: string | undefined;
  readonly usage?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly aiTags?: readonly string[] | undefined;
  readonly ocrText?: string | undefined;
  readonly favorite?: boolean | undefined;
  readonly rating?: number | undefined;
  readonly prompt?: LoomPersonalAssetPrompt | undefined;
  readonly revision?: number | undefined;
}

export interface LoomPersonalAssetUpdateInput {
  readonly id: string;
  readonly patch: LoomPersonalAssetPatchInput;
}

export interface LoomPersonalAssetDeleteInput {
  readonly ids: readonly string[];
}

export interface LoomPersonalAssetDeleteResult {
  readonly deletedIds: readonly string[];
}

export interface LoomPersonalAssetSpaceSaveInput {
  readonly id?: string | undefined;
  readonly name: string;
}

export interface LoomPersonalAssetSpaceDeleteInput {
  readonly id: string;
}

export interface LoomPersonalAssetSpacesResult {
  readonly spaces: readonly LoomPersonalAssetSpace[];
}

export interface LoomSaveWorkspaceFileToPersonalAssetsInput {
  readonly agentId: string;
  readonly path: string;
  readonly name?: string | undefined;
  readonly spaceId?: string | undefined;
  readonly nodeId?: string | undefined;
  readonly skipAutoAnalyze?: boolean | undefined;
}

export interface LoomPersonalAssetPreviewAnalyzeInput {
  readonly name: string;
  readonly kind: LoomPersonalAssetKind;
  readonly filename: string;
  readonly mime: string;
  readonly analysisKind?: LoomPersonalAssetAnalysisKind | undefined;
  readonly agentId?: string | undefined;
  readonly sourcePath?: string | undefined;
  readonly text?: string | undefined;
  readonly base64?: string | undefined;
  readonly url?: string | undefined;
  readonly description?: string | undefined;
  readonly style?: string | undefined;
  readonly tags?: readonly string[] | undefined;
}

export interface LoomPersonalAssetPreviewAnalyzeMetadata {
  readonly description?: string | undefined;
  readonly style?: string | undefined;
  readonly usage?: string | undefined;
  readonly aiTags?: readonly string[] | undefined;
  readonly ocrText?: string | undefined;
  readonly taxonomy?: PersonalAssetTaxonomy | undefined;
}

export interface LoomPersonalAssetPreviewAnalyzeResult {
  readonly metadata?: LoomPersonalAssetPreviewAnalyzeMetadata | undefined;
  readonly promptText?: string | undefined;
}

export interface LoomSaveAttachmentToPersonalAssetsInput {
  readonly attachmentId: string;
  readonly agentId?: string | undefined;
  readonly spaceId?: string | undefined;
  readonly name?: string | undefined;
  readonly tags?: readonly string[] | undefined;
}

export interface LoomPersonalAssetAnalyzeInput {
  readonly assetId: string;
  readonly kind?: LoomPersonalAssetAnalysisKind | undefined;
}

export interface LoomPersonalAssetAnalyzeResult {
  readonly analysis: LoomPersonalAssetAnalysisState;
}

export interface LoomPersonalAssetReplaceContentInput {
  readonly assetId: string;
  readonly filename?: string | undefined;
  readonly mimeType: string;
  readonly contentBase64: string;
}

export interface LoomPersonalAssetSingleResult {
  readonly asset: LoomPersonalAsset;
}

export interface LoomUsePersonalAssetInput {
  readonly assetId: string;
  readonly agentId: string;
  readonly versionId?: string | undefined;
}

export interface LoomUsePersonalAssetResult {
  readonly asset: LoomPersonalAsset;
  readonly file: LoomCanvasFileEntry;
}

export interface LoomBrowserCaptureBridgeStatusResult {
  readonly running: boolean;
  readonly port: number | null;
  readonly extensionConnected: boolean;
  readonly lastSeenAt: number | null;
  readonly extensionDistPath: string;
}

export interface LoomPersonalAssetsChangedEvent {
  readonly changedAt: number;
}

export interface LoomCollectorBrowserState {
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly viewportMode: "mobile" | "desktop";
  readonly loadError?: string | null | undefined;
}

export interface LoomCollectorBrowserCaptureResult {
  readonly ok: boolean;
  readonly filePath?: string | undefined;
  readonly asset?: LoomPersonalAsset | undefined;
}

export type LoomCollectorBrowserEvent =
  | { readonly type: "state"; readonly state: LoomCollectorBrowserState }
  | {
      readonly type: "captured-to-canvas";
      readonly agentId: string;
      readonly file: LoomCanvasFileEntry;
    }
  | { readonly type: "captured-to-library"; readonly assetId: string; readonly name: string }
  | { readonly type: "error"; readonly message: string };

export interface LoomFigmaFontSummary {
  readonly family: string;
  readonly styles: readonly string[];
}

export interface LoomFigmaInventory {
  readonly decoded: boolean;
  readonly format: "fig" | "jam" | "deck" | "unknown";
  readonly nodeCount: number;
  readonly pageCount: number;
  readonly frameCount: number;
  readonly componentCount: number;
  readonly colors: readonly string[];
  readonly fonts: readonly LoomFigmaFontSummary[];
  readonly assetCount: number;
  readonly hasThumbnail: boolean;
  readonly warnings: readonly string[];
}

export interface LoomFigmaImportInput {
  readonly serverId?: string | undefined;
  readonly agentId: string;
  readonly filename: string;
  readonly base64: string;
  readonly notes?: string | undefined;
  readonly source?: "offline-fig" | "clipboard" | undefined;
  readonly clipboardMeta?: Record<string, unknown> | undefined;
  readonly fallbackThumbnailBase64?: string | undefined;
}

export interface LoomFigmaImportResult {
  readonly snapshotDir: string;
  readonly contextPath: string;
  readonly designSystemPath?: string | undefined;
  readonly previewHtmlPath?: string | undefined;
  readonly frameSize?: { readonly width: number; readonly height: number } | undefined;
  readonly designSystemMarkdown?: string | undefined;
  readonly source?: "offline-fig" | "clipboard" | "figma-url" | undefined;
  readonly thumbnailPath?: string | undefined;
  readonly thumbnailBase64?: string | undefined;
  readonly label: string;
  readonly files: readonly string[];
  readonly inventory: LoomFigmaInventory;
  readonly suggestedPrompt: string;
  /** `official-rest-svg`: rendered by Figma's REST API; `offline-kiwi`: decoded locally. */
  readonly renderMode?: LoomFigmaRenderMode | undefined;
  /** Why an official render was skipped and the local decoder was used instead. */
  readonly fallbackReason?: string | undefined;
  /** Figma source identifiers persisted so cards can re-sync latest edits in place. */
  readonly figmaFileKey?: string | undefined;
  readonly figmaNodeId?: string | undefined;
  readonly figmaLastModified?: string | undefined;
  readonly figmaUrl?: string | undefined;
}

export type LoomFigmaRenderMode = "official-rest-svg" | "offline-kiwi";

export interface LoomFigmaTokenStatus {
  readonly configured: boolean;
  /**
   * `user`: this member's own token.
   * `space`: inherited from a Space owner on the team host (read-only for other members).
   * `env`: from the server's FIGMA_API_KEY / FIGMA_TOKEN environment variable.
   */
  readonly origin?: "user" | "space" | "env" | undefined;
  readonly accountLabel?: string | undefined;
  readonly maskedToken?: string | undefined;
  readonly configuredAt?: string | undefined;
}

export interface LoomFigmaUrlImportInput {
  readonly agentId: string;
  readonly url: string;
  readonly notes?: string | undefined;
  /** When true, skips the local render cache and fetches the freshest render from Figma. */
  readonly bypassCache?: boolean | undefined;
}

export type LoomLocalModelServerId = "ollama-local" | "lm-studio" | "vllm-local";

export interface LoomLocalModelServerProbeResult {
  readonly id: LoomLocalModelServerId;
  readonly name: string;
  readonly baseUrl: string;
  readonly reachable: boolean;
  readonly models: readonly string[];
  readonly latencyMs?: number | undefined;
  readonly error?: string | undefined;
}

export interface LoomLocalModelProbeResponse {
  readonly scannedAt: string;
  readonly servers: readonly LoomLocalModelServerProbeResult[];
}

export type LoomCliProviderId =
  | "claude-code"
  | "codex"
  | "cursor-agent"
  | "grok"
  | "dreamina-cli"
  | "kling-cli"
  | "pixverse-cli"
  | "minimax-cli"
  | "ark-cli"
  | "gemini-cli"
  | "opencode"
  | "antigravity"
  | "kimi"
  | "hermes"
  | "deepseek-cli"
  | "devin"
  | "pi"
  | "trae-cli";

export type LoomCliProviderCategory = "chat" | "media" | "both";

export type LoomCliActionKind = "install" | "update" | "uninstall" | "login";

export type LoomCliJobStatus = "running" | "succeeded" | "failed" | "cancelled";

export type LoomCliPromptCacheTtl = "default" | "5m" | "1h";

export interface LoomCliEnvVarView {
  readonly key: string;
  readonly value: string;
  readonly sensitive: boolean;
  readonly stored: boolean;
}

export interface LoomCliEnvVarInput {
  readonly key: string;
  readonly value: string | null;
  readonly sensitive?: boolean | undefined;
}

export interface LoomCliAdvancedSettings {
  readonly promptCacheTtl?: LoomCliPromptCacheTtl | undefined;
  readonly compactWindowTokens?: number | null | undefined;
}

export interface LoomCliModelOption {
  readonly id: string;
  readonly label: string;
  readonly images?: boolean | undefined;
  readonly contextWindow?: number | undefined;
  readonly thinkingLevels?: readonly string[] | undefined;
}

export interface LoomCliConfigSaveInput {
  readonly enabled?: boolean | undefined;
  readonly envVars?: readonly LoomCliEnvVarInput[] | undefined;
  readonly advanced?: LoomCliAdvancedSettings | undefined;
}

export interface LoomCliProviderStatus {
  readonly id: LoomCliProviderId;
  readonly name: string;
  readonly binary: string;
  readonly category: LoomCliProviderCategory;
  readonly description: string;
  readonly installed: boolean;
  readonly enabled: boolean;
  readonly runtimeSupported: boolean;
  readonly authOptional?: boolean | undefined;
  readonly loginSupported?: boolean | undefined;
  readonly adapterProviderId?: string | undefined;
  readonly models: readonly LoomCliModelOption[];
  readonly version?: string | undefined;
  readonly latestVersion?: string | undefined;
  readonly updateAvailable?: boolean | undefined;
  readonly loggedIn: boolean;
  readonly authSummary: string;
  readonly installCommand: string;
  readonly updateCommand?: string | undefined;
  readonly uninstallCommand?: string | undefined;
  readonly loginCommand: string;
  readonly docsUrl: string;
  readonly managedInstallSupported: boolean;
  readonly supportsPromptCache?: boolean | undefined;
  readonly supportsCompactWindow?: boolean | undefined;
  readonly envVars: readonly LoomCliEnvVarView[];
  readonly advanced: LoomCliAdvancedSettings;
}

export interface LoomCliJobRecord {
  readonly jobId: string;
  readonly providerId: LoomCliProviderId;
  readonly action: LoomCliActionKind;
  readonly status: LoomCliJobStatus;
  readonly commandLabel: string;
  readonly logs: readonly string[];
  readonly verificationUrl?: string | undefined;
  readonly deviceCode?: string | undefined;
  readonly awaitingInput?: boolean | undefined;
  readonly inputPrompt?: string | undefined;
  readonly error?: string | undefined;
  readonly startedAt: string;
  readonly finishedAt?: string | undefined;
}

export interface LoomCliCatalogSnapshot {
  readonly managementEnabled: boolean;
  readonly providers: readonly LoomCliProviderStatus[];
  readonly activeJobs: readonly LoomCliJobRecord[];
  readonly disabledCredentialIds?: readonly string[] | undefined;
}
