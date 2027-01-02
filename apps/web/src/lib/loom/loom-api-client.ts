import type {
  DesignSystemAsset,
  DesignSystemAssetSummary,
  DesignSystemExportBundle,
  DesignSystemExtractInput,
  DesignSystemImportInput,
  DesignSystemListResponse,
  DesignSystemPatchInput,
} from "@designpod/canvas-contracts/design-system";
import type { DesignSystemFilterCounts } from "@designpod/canvas-contracts/design-system-filters";
import type {
  DailyReportDeleteResult,
  DailyReportGenerateInput,
  DailyReportGetInput,
  DailyReportGetResult,
  DailyReportJobStatus,
  DailyReportKind,
  DailyReportKindSettings,
  DailyReportListInput,
  DailyReportListResult,
  DailyReportSettings,
  DailyReportSourcesResponse,
  DailyReportUpdateSettingsInput,
  DailyReportUpdateSourcesInput,
  InspirationDetail,
  LoomInspirationFetchImageInput,
  LoomInspirationImageDataResult,
  MotionInspirationItemDetail,
  MotionInspirationPreviewTheme,
  MotionInspirationSearchInput,
  MotionInspirationSearchResponse,
  NativeAiDailyDigestResponse,
  NewsFeedQueryInput,
  NewsFeedResponse,
  PromptGalleryCollectStatus,
  PromptGalleryFacetsInput,
  PromptGalleryFacetsResponse,
  PromptGalleryImageSearchInput,
  PromptGalleryImageSearchResponse,
  PromptGalleryItem,
  PromptGallerySafetyResponse,
  PromptGallerySearchInput,
  PromptGallerySearchResponse,
  PromptGallerySimilarInput,
  PromptGallerySimilarResponse,
  UpdatePromptGallerySafetyInput,
  WebInspirationItem,
  WebInspirationQueryInput,
  WebInspirationResponse,
} from "@designpod/canvas-contracts/inspiration";
import { serializeGalleryColors } from "@designpod/canvas-contracts/inspiration";
import type {
  LoomCliActionKind,
  LoomCliCatalogSnapshot,
  LoomCliConfigSaveInput,
  LoomCliJobRecord,
  LoomCliProviderId,
  LoomCliProviderStatus,
  LoomFigmaImportResult,
  LoomFigmaTokenStatus,
  LoomLocalModelProbeResponse,
  LoomMediaConfigSaveInput,
  LoomMediaConfigSnapshot,
  LoomMediaGenerateInput,
  LoomMediaModelsResult,
  LoomMediaTestInput,
  LoomMediaTestResult,
  LoomPersonalAsset,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetAnalysisState,
  LoomPersonalAssetCreateInput,
  LoomPersonalAssetGraphLink,
  LoomPersonalAssetGraphLinkKind,
  LoomPersonalAssetListResult,
  LoomPersonalAssetPatchInput,
  LoomPersonalAssetSettings,
  LoomPersonalAssetSpace,
  LoomProjectListResult,
  LoomProjectMeta,
  LoomProjectMetaPatchInput,
  LoomProjectSummary,
} from "@designpod/canvas-contracts/ipc";
import type { LibraryGraphLineageData } from "@designpod/canvas-contracts/library";
import type {
  LoomNotificationChannel,
  LoomNotificationChannelCreateInput,
  LoomNotificationChannelTestResult,
  LoomNotificationChannelUpdateInput,
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowCreateInput,
  LoomWorkflowDefinition,
  LoomWorkflowRun,
  LoomWorkflowRunStartInput,
  LoomWorkflowSummary,
  LoomWorkflowUpdateInput,
} from "@designpod/canvas-contracts/workflow-graph";
import type {
  LoomCanvasBackend,
  LoomCanvasFileInfo,
  LoomCanvasFileStatInfo,
  LoomCanvasStateRecord,
  LoomCollectorBrowserEvent,
  LoomCollectorBrowserState,
  LoomPersonalAssetItem,
  LoomPersonalAssetKind,
  LoomPersonalAssetSpaceItem,
  LoomPresentationWorkspacePort,
  LoomReasoningWritePort,
  LoomVideoExportJobStatus,
  LoomVideoWorkspacePort,
  LoomWorkspaceFileSyncPort,
} from "@designpod/canvas-host";
import { isLoomFileUrl, scopeLoomHttpUrl } from "@designpod/canvas-host/loom-file-url";
import { emitLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import type { Bot } from "@designpod/contracts";
import type { CuratedAppCatalogEntry } from "@designpod/core";
import { bestEffort } from "@designpod/logging/best-effort";
import { t } from "@lingui/core/macro";
import { recordStarNudgeMilestone } from "../../components/shell/star-nudge-state";
import { desktopBridge } from "../platform/desktop";
import { clearSpaceSelection, selectedSpaceId, withSpaceHeaders } from "../query/rpc";
import { subscribePersonalAssetsChanged as subscribePersonalAssetsSpaceSignal } from "../query/space-changes";
import type { LoomCuratedAssistant, LoomCuratedSkill } from "./loom-marketplace-catalog";
import { localizeLoomCuratedSkill } from "./loom-marketplace-catalog";
import { DESIGNPOD_QUERY_KEYS, invalidateLoomCache, syncCanvasStateCache } from "./loom-query-keys";

export const DESIGNPOD_PERSONAL_ASSETS_CHANGED_EVENT = "loom:personal-assets-changed";

export function emitPersonalAssetsChanged(): void {
  invalidateLoomCache("personalAssets");
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(DESIGNPOD_PERSONAL_ASSETS_CHANGED_EVENT));
  }
}

const TRANSIENT_GATEWAY_STATUSES = new Set([502, 503, 504]);

async function waitMs(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

let cachedLoomCollabClientId: string | null = null;

/** Stable per-tab client identifier used to suppress self-echo on real-time canvas sync. */
export function getLoomCollabClientId(): string {
  if (cachedLoomCollabClientId) return cachedLoomCollabClientId;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    cachedLoomCollabClientId = crypto.randomUUID();
  } else {
    cachedLoomCollabClientId = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
  return cachedLoomCollabClientId;
}

export function buildLoomCanvasCollabWsUrl(
  agentId: string,
  projectId: string | undefined,
  clientId: string = getLoomCollabClientId(),
): string {
  const params = new URLSearchParams();
  params.set("agentId", agentId);
  if (projectId) params.set("projectId", projectId);
  params.set("clientId", clientId);
  const spaceId = selectedSpaceId();
  if (spaceId) params.set("spaceId", spaceId);
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/api/loom/canvas/collab/ws?${params.toString()}`;
}

export type LoomLocalShareMode = "lan" | "tunnel";

export interface LoomLocalShareStatus {
  readonly enabled: boolean;
  readonly mode: LoomLocalShareMode;
  readonly activeOrigin: string;
  readonly lanOrigin: string | null;
  readonly tunnelOrigin: string | null;
  readonly tunnelStatus: "idle" | "starting" | "running" | "error";
  readonly tunnelAvailable: boolean;
  readonly tunnelError: string | null;
}

export async function fetchLoomLocalShareStatus(): Promise<LoomLocalShareStatus> {
  return loomJsonFetch<LoomLocalShareStatus>("/api/loom/local-share/status");
}

export async function setLoomLocalShareMode(
  mode: LoomLocalShareMode,
): Promise<LoomLocalShareStatus> {
  return loomJsonFetch<LoomLocalShareStatus>("/api/loom/local-share/mode", {
    method: "POST",
    body: JSON.stringify({ mode }),
  });
}

async function loomJsonFetch<T>(
  url: string,
  init?: RequestInit,
  options?: { retryTransientGateway?: boolean; retryDelayMs?: number; spaceId?: string | null },
): Promise<T> {
  const maxAttempts = options?.retryTransientGateway ? 2 : 1;
  const retryDelayMs = options?.retryDelayMs ?? 1_800;
  const explicitSpaceId = options?.spaceId?.trim() || null;

  let retriedWithoutSpace = false;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const spaceId = explicitSpaceId ?? (retriedWithoutSpace ? null : selectedSpaceId());
    const headers = withSpaceHeaders(init?.headers, spaceId);
    if (init?.body && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }

    let response: Response;
    try {
      response = await fetch(url, {
        credentials: "include",
        ...init,
        headers,
      });
    } catch (error) {
      if (attempt + 1 < maxAttempts && error instanceof TypeError) {
        await waitMs(retryDelayMs);
        continue;
      }
      throw error;
    }

    if (response.status === 401 && spaceId && !explicitSpaceId && !retriedWithoutSpace) {
      retriedWithoutSpace = true;
      clearSpaceSelection();
      attempt -= 1;
      continue;
    }

    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      if (attempt + 1 < maxAttempts && TRANSIENT_GATEWAY_STATUSES.has(response.status)) {
        await waitMs(retryDelayMs);
        continue;
      }
      const hasJsonError =
        parsed &&
        typeof parsed === "object" &&
        "error" in parsed &&
        typeof (parsed as { error?: unknown }).error === "string";
      const status = response.status;
      const msg = hasJsonError
        ? (parsed as { error: string }).error
        : TRANSIENT_GATEWAY_STATUSES.has(status)
          ? t`Service connection temporarily interrupted (${status}). Please try again.`
          : `DesignPod API ${status}`;
      const code =
        parsed &&
        typeof parsed === "object" &&
        typeof (parsed as { code?: unknown }).code === "string"
          ? (parsed as { code: string }).code
          : undefined;
      throw Object.assign(new Error(msg), { status, ...(code ? { code } : {}) });
    }
    return parsed as T;
  }

  throw new Error(t`Service connection temporarily interrupted. Please try again.`);
}

export function encodeLoomAgentFileUrl(agentId: string, relPath: string): string {
  const spaceId = selectedSpaceId();
  const trimmed = relPath.trim();
  if (/^(?:https?:|data:|blob:)/i.test(trimmed)) {
    return trimmed;
  }
  if (isLoomFileUrl(trimmed)) {
    return scopeLoomHttpUrl(trimmed, spaceId);
  }
  if (trimmed.startsWith("loom-file://")) {
    const qIdx = trimmed.indexOf("?");
    const bare = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
    const query = qIdx >= 0 ? trimmed.slice(qIdx) : "";
    const agentMatch = bare.match(/^loom-file:\/\/(?:remote\/[^/]+\/)?agent\/([^/]+)\/(.+)$/);
    if (agentMatch?.[1] && agentMatch[2]) {
      return scopeLoomHttpUrl(
        `/api/loom/files/agent/${agentMatch[1]}/${agentMatch[2]}${query}`,
        spaceId,
      );
    }
    const personalMatch = bare.match(/^loom-file:\/\/personal-asset\/(.+)$/);
    if (personalMatch?.[1]) {
      return scopeLoomHttpUrl(
        `/api/loom/files/personal-asset/${personalMatch[1]}${query}`,
        spaceId,
      );
    }
  }
  if (trimmed.startsWith("/api/")) {
    const legacyMatch = trimmed.match(
      /^\/api(?:\/projects\/[^/]+)?\/files(?:\?path=([^&]+)|\/([^?]+))/,
    );
    if (legacyMatch) {
      try {
        const extracted = decodeURIComponent(legacyMatch[1] || legacyMatch[2] || "")
          .replace(/\\/g, "/")
          .replace(/^\/+/, "");
        if (extracted) {
          const encodedLegacyPath = extracted
            .split("/")
            .filter(Boolean)
            .map((segment) => encodeURIComponent(segment))
            .join("/");
          return scopeLoomHttpUrl(
            `/api/loom/files/agent/${encodeURIComponent(agentId)}/${encodedLegacyPath}`,
            spaceId,
          );
        }
      } catch {
        // Fall through to raw URL if decoding fails.
      }
    }
    return scopeLoomHttpUrl(trimmed, spaceId);
  }
  const encodedPath = trimmed
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return scopeLoomHttpUrl(
    `/api/loom/files/agent/${encodeURIComponent(agentId)}/${encodedPath}`,
    spaceId,
  );
}

export async function listLoomAgentFiles(agentId: string): Promise<LoomCanvasFileInfo[]> {
  const res = await loomJsonFetch<{ files: LoomCanvasFileInfo[] }>(
    `/api/loom/agents/${encodeURIComponent(agentId)}/files`,
  );
  return res.files ?? [];
}

export const loomProjectsApi = {
  listProjects(agentId: string): Promise<LoomProjectListResult> {
    return loomJsonFetch(`/api/loom/agents/${encodeURIComponent(agentId)}/projects`);
  },
  createProject(agentId: string, title?: string): Promise<LoomProjectSummary> {
    return loomJsonFetch(`/api/loom/agents/${encodeURIComponent(agentId)}/projects`, {
      method: "POST",
      body: JSON.stringify(title ? { title } : {}),
    });
  },
  selectProject(agentId: string, projectId: string): Promise<LoomProjectListResult> {
    return loomJsonFetch(`/api/loom/agents/${encodeURIComponent(agentId)}/projects/select`, {
      method: "POST",
      body: JSON.stringify({ projectId }),
    });
  },
  renameProject(agentId: string, projectId: string, title: string): Promise<LoomProjectSummary> {
    return loomJsonFetch(
      `/api/loom/agents/${encodeURIComponent(agentId)}/projects/${encodeURIComponent(projectId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ title }),
      },
    );
  },
  deleteProject(agentId: string, projectId: string): Promise<LoomProjectListResult> {
    return loomJsonFetch(
      `/api/loom/agents/${encodeURIComponent(agentId)}/projects/${encodeURIComponent(projectId)}`,
      {
        method: "DELETE",
      },
    );
  },
  getProjectMeta(agentId: string, projectId?: string): Promise<LoomProjectMeta> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return loomJsonFetch(`/api/loom/agents/${encodeURIComponent(agentId)}/project-meta${query}`);
  },
  patchProjectMeta(
    agentId: string,
    projectId: string | undefined,
    patch: Omit<LoomProjectMetaPatchInput, "serverId" | "agentId" | "projectId">,
  ): Promise<LoomProjectMeta> {
    return loomJsonFetch(`/api/loom/agents/${encodeURIComponent(agentId)}/project-meta`, {
      method: "PATCH",
      body: JSON.stringify({ ...(projectId ? { projectId } : {}), ...patch }),
    });
  },
  async getCanvasState(
    agentId: string,
    projectId?: string,
  ): Promise<{ revision: number; state: Record<string, unknown> }> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    const result = await loomJsonFetch<{ revision: number; state: Record<string, unknown> }>(
      `/api/loom/agents/${encodeURIComponent(agentId)}/canvas/state${query}`,
    );
    if (!result?.state || typeof result.state !== "object" || Array.isArray(result.state)) {
      throw new Error("Invalid canvas state response");
    }
    return result;
  },
};

export const loomMediaApi = {
  getModels(): Promise<LoomMediaModelsResult> {
    return loomJsonFetch("/api/loom/media/models");
  },
  getConfig(refresh = false): Promise<LoomMediaConfigSnapshot> {
    return loomJsonFetch(`/api/loom/media/config${refresh ? "?refresh=1" : ""}`);
  },
  async saveConfig(input: LoomMediaConfigSaveInput): Promise<LoomMediaConfigSnapshot> {
    const next = await loomJsonFetch<LoomMediaConfigSnapshot>("/api/loom/media/config", {
      method: "POST",
      body: JSON.stringify(input),
    });
    invalidateLoomCache("mediaCatalog");
    emitLoomCanvasEvent("loom:media-config-saved");
    return next;
  },
  async testProvider(input: LoomMediaTestInput): Promise<LoomMediaTestResult> {
    const result = await loomJsonFetch<LoomMediaTestResult>("/api/loom/media/test", {
      method: "POST",
      body: JSON.stringify(input),
    });
    if (result.ok) {
      invalidateLoomCache("mediaCatalog");
      emitLoomCanvasEvent("loom:media-config-saved");
    }
    return result;
  },
  generate(input: LoomMediaGenerateInput): Promise<{ taskId: string; status: string }> {
    return loomJsonFetch("/api/loom/media/generate", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
};

export const loomLocalModelsApi = {
  probe(): Promise<LoomLocalModelProbeResponse> {
    return loomJsonFetch("/api/loom/local-models/probe");
  },
};

export const loomCliProvidersApi = {
  list(checkUpdates = false): Promise<LoomCliCatalogSnapshot> {
    return loomJsonFetch(`/api/loom/cli-providers${checkUpdates ? "?checkUpdates=1" : ""}`);
  },
  startAction(providerId: LoomCliProviderId, action: LoomCliActionKind): Promise<LoomCliJobRecord> {
    return loomJsonFetch(`/api/loom/cli-providers/${encodeURIComponent(providerId)}/action`, {
      method: "POST",
      body: JSON.stringify({ action }),
    });
  },
  getJob(jobId: string): Promise<LoomCliJobRecord> {
    return loomJsonFetch(`/api/loom/cli-providers/jobs/${encodeURIComponent(jobId)}`);
  },
  submitJobInput(jobId: string, input: string): Promise<LoomCliJobRecord> {
    return loomJsonFetch(`/api/loom/cli-providers/jobs/${encodeURIComponent(jobId)}/input`, {
      method: "POST",
      body: JSON.stringify({ input }),
    });
  },
  cancelJob(jobId: string): Promise<LoomCliJobRecord> {
    return loomJsonFetch(`/api/loom/cli-providers/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: "POST",
    });
  },
  async saveConfig(
    providerId: LoomCliProviderId,
    input: LoomCliConfigSaveInput,
  ): Promise<LoomCliProviderStatus> {
    const res = await loomJsonFetch<LoomCliProviderStatus>(
      `/api/loom/cli-providers/${encodeURIComponent(providerId)}/config`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
    invalidateLoomCache("mediaCatalog");
    return res;
  },
  async setCredentialEnabled(
    credentialId: string,
    enabled: boolean,
  ): Promise<{
    ok: boolean;
    credentialId: string;
    enabled: boolean;
    disabledCredentialIds: readonly string[];
  }> {
    const res = await loomJsonFetch<{
      ok: boolean;
      credentialId: string;
      enabled: boolean;
      disabledCredentialIds: readonly string[];
    }>(`/api/loom/cli-providers/credentials/${encodeURIComponent(credentialId)}/enabled`, {
      method: "POST",
      body: JSON.stringify({ enabled }),
    });
    invalidateLoomCache("mediaCatalog");
    return res;
  },
  prewarm(input: {
    provider: string;
    botId: string;
    threadId?: string;
    thinkingLevel?: string;
  }): Promise<{ ok: boolean; status: string }> {
    return loomJsonFetch("/api/loom/cli-providers/prewarm", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
};

export const loomFigmaApi = {
  ensureMcp(): Promise<{
    ok: boolean;
    created: boolean;
    serverId: string | null;
    endpoint: string;
  }> {
    return loomJsonFetch("/api/loom/figma/ensure-mcp", {
      method: "POST",
    });
  },
  importFile(input: {
    agentId: string;
    filename: string;
    base64: string;
    source?: "offline-fig" | "clipboard";
    clipboardMeta?: Record<string, unknown>;
    fallbackThumbnailBase64?: string;
    notes?: string;
  }): Promise<LoomFigmaImportResult> {
    return loomJsonFetch("/api/loom/figma/import-file", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  async tokenStatus(): Promise<LoomFigmaTokenStatus> {
    const res = await loomJsonFetch<{ ok: boolean; status: LoomFigmaTokenStatus }>(
      "/api/loom/figma/token-status",
    );
    return res.status;
  },
  async saveToken(token: string): Promise<LoomFigmaTokenStatus> {
    const res = await loomJsonFetch<{ ok: boolean; status: LoomFigmaTokenStatus }>(
      "/api/loom/figma/token",
      { method: "POST", body: JSON.stringify({ token }) },
    );
    invalidateLoomCache("figmaToken", "appClis");
    return res.status;
  },
  async clearToken(): Promise<LoomFigmaTokenStatus> {
    const res = await loomJsonFetch<{ ok: boolean; status: LoomFigmaTokenStatus }>(
      "/api/loom/figma/token",
      { method: "DELETE" },
    );
    invalidateLoomCache("figmaToken", "appClis");
    return res.status;
  },
  /** Resolves `{ tokenRequired }` instead of throwing when Figma must be connected first. */
  async importUrl(input: {
    agentId: string;
    url: string;
    notes?: string;
    bypassCache?: boolean;
  }): Promise<LoomFigmaImportResult | { tokenRequired: true; reason: "missing" | "rejected" }> {
    try {
      return await loomJsonFetch<LoomFigmaImportResult>("/api/loom/figma/import-url", {
        method: "POST",
        body: JSON.stringify(input),
      });
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === "FIGMA_TOKEN_REQUIRED") return { tokenRequired: true, reason: "missing" };
      if (code === "FIGMA_TOKEN_REJECTED") return { tokenRequired: true, reason: "rejected" };
      throw error;
    }
  },
};

export const loomPersonalAssetsApi = {
  list(): Promise<LoomPersonalAssetListResult> {
    return loomJsonFetch("/api/loom/personal-assets");
  },
  async create(input: LoomPersonalAssetCreateInput): Promise<LoomPersonalAsset> {
    const asset = await loomJsonFetch<LoomPersonalAsset>("/api/loom/personal-assets", {
      method: "POST",
      body: JSON.stringify(input),
    });
    emitPersonalAssetsChanged();
    return asset;
  },
  async uploadFile(
    file: File,
    options?: {
      name?: string | undefined;
      kind?: LoomPersonalAssetKind | undefined;
      spaceId?: string | undefined;
      projectId?: string | undefined;
      description?: string | undefined;
      tags?: readonly string[] | undefined;
      skipAutoAnalyze?: boolean | undefined;
    },
  ): Promise<LoomPersonalAsset> {
    const form = new FormData();
    form.append("file", file, file.name);
    if (options?.name) form.append("name", options.name);
    if (options?.kind) form.append("kind", options.kind);
    if (options?.spaceId) form.append("spaceId", options.spaceId);
    if (options?.projectId) form.append("projectId", options.projectId);
    if (options?.description) form.append("description", options.description);
    if (options?.tags?.length) form.append("tags", JSON.stringify(options.tags));
    if (options?.skipAutoAnalyze) form.append("skipAutoAnalyze", "true");
    const response = await fetch(
      scopeLoomHttpUrl("/api/loom/personal-assets/upload", selectedSpaceId()),
      {
        method: "POST",
        credentials: "include",
        headers: withSpaceHeaders(),
        body: form,
      },
    );
    if (!response.ok) {
      let message = `Request failed (${response.status})`;
      try {
        const errBody = (await response.json()) as { error?: string };
        if (errBody?.error) message = errBody.error;
      } catch {
        // ignore non-JSON error body
      }
      throw new Error(message);
    }
    const asset = (await response.json()) as LoomPersonalAsset;
    emitPersonalAssetsChanged();
    return asset;
  },
  async patch(id: string, patch: LoomPersonalAssetPatchInput): Promise<LoomPersonalAsset> {
    const asset = await loomJsonFetch<LoomPersonalAsset>(
      `/api/loom/personal-assets/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
    emitPersonalAssetsChanged();
    return asset;
  },
  async remove(ids: readonly string[]): Promise<{ deleted: string[] }> {
    const res = await loomJsonFetch<{ deleted: string[] }>("/api/loom/personal-assets", {
      method: "DELETE",
      body: JSON.stringify({ ids }),
    });
    emitPersonalAssetsChanged();
    return res;
  },
  fileUrl(assetId: string, versionId?: string): string {
    const base = `/api/loom/files/personal-asset/${encodeURIComponent(assetId)}`;
    return scopeLoomHttpUrl(
      versionId ? `${base}/${encodeURIComponent(versionId)}` : base,
      selectedSpaceId(),
    );
  },
  saveThumbnail(input: {
    assetId: string;
    cacheKey?: string | undefined;
    revision?: number | undefined;
    dataUrl: string;
  }): Promise<{ ok: boolean; thumbnailUrl: string }> {
    return loomJsonFetch(
      `/api/loom/personal-assets/${encodeURIComponent(input.assetId)}/thumbnail`,
      {
        method: "PUT",
        body: JSON.stringify({
          ...(input.cacheKey ? { cacheKey: input.cacheKey } : {}),
          ...(typeof input.revision === "number" ? { revision: input.revision } : {}),
          dataUrl: input.dataUrl,
        }),
      },
    );
  },
  updateSettings(patch: {
    autoAnalyzeOnSave: boolean;
  }): Promise<{ settings: LoomPersonalAssetSettings }> {
    return loomJsonFetch("/api/loom/personal-assets/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },
  async saveSpace(input: {
    id?: string;
    name: string;
  }): Promise<{ spaces: readonly LoomPersonalAssetSpace[] }> {
    const res = await loomJsonFetch<{ spaces: readonly LoomPersonalAssetSpace[] }>(
      "/api/loom/personal-assets/spaces",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
    emitPersonalAssetsChanged();
    return res;
  },
  useInWorkspace(input: {
    assetId: string;
    agentId: string;
    versionId?: string;
  }): Promise<{ asset: LoomPersonalAsset; file: { path: string; size: number } }> {
    return loomJsonFetch("/api/loom/personal-assets/use-in-workspace", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  analyze(
    id: string,
    kind: LoomPersonalAssetAnalysisKind = "metadata",
  ): Promise<{ ok: boolean; state: LoomPersonalAssetAnalysisState }> {
    return loomJsonFetch(`/api/loom/personal-assets/${encodeURIComponent(id)}/analyze`, {
      method: "POST",
      body: JSON.stringify({ kind }),
    });
  },
  analyzePending(options?: {
    mode?: "pending" | "failed" | undefined;
  }): Promise<{ ok: boolean; queued: number }> {
    return loomJsonFetch("/api/loom/personal-assets/analyze-pending", {
      method: "POST",
      body: JSON.stringify(options?.mode ? { mode: options.mode } : {}),
    });
  },
  lineage(): Promise<{
    ok: boolean;
    lineage: LibraryGraphLineageData;
    manualLinks?: readonly LoomPersonalAssetGraphLink[] | undefined;
  }> {
    return loomJsonFetch("/api/loom/personal-assets/lineage");
  },
  listGraphLinks(
    kind?: LoomPersonalAssetGraphLinkKind,
  ): Promise<{ ok: boolean; links: readonly LoomPersonalAssetGraphLink[] }> {
    const qs = kind ? `?kind=${encodeURIComponent(kind)}` : "";
    return loomJsonFetch(`/api/loom/personal-assets/links${qs}`);
  },
  saveGraphLinks(
    links: ReadonlyArray<{
      id?: string | undefined;
      sourceAssetId: string;
      targetAssetId: string;
      kind?: LoomPersonalAssetGraphLinkKind | undefined;
      label?: string | undefined;
      createdAt?: number | undefined;
    }>,
  ): Promise<{ ok: boolean; links: readonly LoomPersonalAssetGraphLink[] }> {
    return loomJsonFetch("/api/loom/personal-assets/links", {
      method: "POST",
      body: JSON.stringify({ links }),
    });
  },
  deleteGraphLink(id: string): Promise<{ ok: boolean; deleted: boolean }> {
    return loomJsonFetch(`/api/loom/personal-assets/links/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },
  async saveFromWorkspace(input: {
    agentId: string;
    path: string;
    name?: string | undefined;
    spaceId?: string | undefined;
    nodeId?: string | undefined;
    skipAutoAnalyze?: boolean | undefined;
  }): Promise<LoomPersonalAsset> {
    const asset = await loomJsonFetch<LoomPersonalAsset>(
      "/api/loom/personal-assets/save-from-workspace",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
    emitPersonalAssetsChanged();
    return asset;
  },
  readWorkspaceTextFile(agentId: string, path: string): Promise<{ content: string; size: number }> {
    return loomJsonFetch<{ content: string; size: number }>(
      `/api/loom/agents/${encodeURIComponent(agentId)}/files/text?path=${encodeURIComponent(path)}`,
    );
  },
  createFromBytes(input: {
    name: string;
    mime: string;
    bytes: Uint8Array;
    description?: string | undefined;
  }): Promise<LoomPersonalAsset> {
    const lowerMime = input.mime.toLowerCase();
    const lowerName = input.name.toLowerCase();
    let kind: LoomPersonalAssetKind = lowerMime.startsWith("image/")
      ? "image"
      : lowerMime.startsWith("video/") || /\.(timeline|video-edit)\.json$/i.test(lowerName)
        ? "video"
        : lowerMime.startsWith("audio/")
          ? "audio"
          : /\.storyboard\.json$/i.test(lowerName)
            ? "script"
            : /\.(pptx?|key|odp|ppt\.html)$/i.test(lowerName) ||
                (/\.html?$/i.test(lowerName) && /(ppt|deck|slide|presentation)/i.test(lowerName))
              ? "slides"
              : lowerMime === "text/html" || /\.html?$/i.test(lowerName)
                ? "webpage"
                : lowerMime.startsWith("text/") ||
                    /\.(md|txt|json|csv|tsv|ts|tsx|js|py)$/i.test(lowerName)
                  ? "text"
                  : "file";
    if (kind === "webpage") {
      try {
        const head = new TextDecoder().decode(input.bytes.subarray(0, 3072));
        if (/data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(head)) {
          kind = "slides";
        }
      } catch {
        // Keep webpage
      }
    }
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < input.bytes.length; i += chunk) {
      binary += String.fromCharCode(...input.bytes.subarray(i, i + chunk));
    }
    return loomPersonalAssetsApi.create({
      name: input.name,
      kind,
      filename: input.name,
      mime: input.mime || "application/octet-stream",
      base64: btoa(binary),
      ...(input.description ? { description: input.description } : {}),
    });
  },
};

export interface DesignSystemSearchParams {
  readonly scope?: "market" | "library" | "all" | undefined;
  readonly granularity?: "site" | "section" | "all" | undefined;
  readonly q?: string | undefined;
  readonly tag?: string | undefined;
  readonly tone?: "all" | "light" | "dark" | undefined;
  readonly colorHue?: string | undefined;
  readonly domain?: string | undefined;
  readonly websiteCategory?: string | undefined;
  readonly style?: string | undefined;
  readonly layout?: string | undefined;
  readonly fontStyle?: string | undefined;
  readonly offset?: number | undefined;
  readonly limit?: number | undefined;
  readonly includeCounts?: boolean | undefined;
}

export interface DesignSystemSearchResponse {
  readonly ok: true;
  readonly items: readonly DesignSystemAssetSummary[];
  readonly total: number;
  readonly browsableTotal: number;
  readonly catalogTotal: number;
  readonly offset: number;
  readonly limit: number;
  readonly hasMore: boolean;
  readonly capped?: boolean | undefined;
  readonly counts?: DesignSystemFilterCounts | undefined;
}

export const loomDesignSystemsApi = {
  list(options?: {
    readonly scope?: "all" | "market" | "library" | undefined;
    readonly granularity?: "site" | "section" | "all" | undefined;
  }): Promise<DesignSystemListResponse> {
    const qs = new URLSearchParams();
    if (options?.scope) qs.set("scope", options.scope);
    if (options?.granularity) qs.set("granularity", options.granularity);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return loomJsonFetch(`/api/loom/design-systems${suffix}`);
  },
  search(params: DesignSystemSearchParams = {}): Promise<DesignSystemSearchResponse> {
    const qs = new URLSearchParams();
    if (params.scope) qs.set("scope", params.scope);
    if (params.granularity) qs.set("granularity", params.granularity);
    if (params.q?.trim()) qs.set("q", params.q.trim());
    if (params.tag?.trim()) qs.set("tag", params.tag.trim());
    if (params.tone && params.tone !== "all") qs.set("tone", params.tone);
    if (params.colorHue) qs.set("colorHue", params.colorHue);
    if (params.domain) qs.set("domain", params.domain);
    if (params.websiteCategory) qs.set("websiteCategory", params.websiteCategory);
    if (params.style) qs.set("style", params.style);
    if (params.layout) qs.set("layout", params.layout);
    if (params.fontStyle) qs.set("fontStyle", params.fontStyle);
    if (params.offset !== undefined)
      qs.set("offset", String(Math.max(0, Math.floor(params.offset))));
    if (params.limit !== undefined)
      qs.set("limit", String(Math.max(1, Math.min(60, Math.floor(params.limit)))));
    if (params.includeCounts === false) qs.set("includeCounts", "0");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return loomJsonFetch(`/api/loom/design-systems/search${suffix}`);
  },
  get(id: string): Promise<{ ok: true; asset: DesignSystemAsset }> {
    return loomJsonFetch(`/api/loom/design-systems/${encodeURIComponent(id)}`);
  },
  similar(
    id: string,
    limit = 12,
  ): Promise<{ ok: true; items: readonly DesignSystemAssetSummary[] }> {
    const qs = `?limit=${encodeURIComponent(String(limit))}`;
    return loomJsonFetch(`/api/loom/design-systems/${encodeURIComponent(id)}/similar${qs}`);
  },
  async extract(input: DesignSystemExtractInput): Promise<{
    ok: true;
    asset: DesignSystemAsset;
    extractedDepth?: "full" | "visual";
    fallbackReason?: string;
  }> {
    const res = await loomJsonFetch<{
      ok: true;
      asset: DesignSystemAsset;
      extractedDepth?: "full" | "visual";
      fallbackReason?: string;
    }>("/api/loom/design-systems/extract", {
      method: "POST",
      body: JSON.stringify(input),
    });
    invalidateLoomCache("designSystems");
    recordStarNudgeMilestone("design_system_extracted");
    return res;
  },
  async importMarkdown(
    input: DesignSystemImportInput,
  ): Promise<{ ok: true; asset: DesignSystemAsset }> {
    const res = await loomJsonFetch<{ ok: true; asset: DesignSystemAsset }>(
      "/api/loom/design-systems/import",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
    invalidateLoomCache("designSystems");
    return res;
  },
  async patch(
    id: string,
    input: DesignSystemPatchInput,
  ): Promise<{ ok: true; asset: DesignSystemAsset }> {
    const res = await loomJsonFetch<{ ok: true; asset: DesignSystemAsset }>(
      `/api/loom/design-systems/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      },
    );
    invalidateLoomCache("designSystems");
    return res;
  },
  async rollback(id: string, versionId: string): Promise<{ ok: true; asset: DesignSystemAsset }> {
    const res = await loomJsonFetch<{ ok: true; asset: DesignSystemAsset }>(
      `/api/loom/design-systems/${encodeURIComponent(id)}/rollback`,
      {
        method: "POST",
        body: JSON.stringify({ versionId }),
      },
    );
    invalidateLoomCache("designSystems");
    return res;
  },
  exportBundle(id: string): Promise<{ ok: true; bundle: DesignSystemExportBundle }> {
    return loomJsonFetch(`/api/loom/design-systems/${encodeURIComponent(id)}/export`);
  },
  async remove(id: string, force = false): Promise<{ ok: true; deleted: boolean }> {
    const qs = force ? "?force=1" : "";
    const res = await loomJsonFetch<{ ok: true; deleted: boolean }>(
      `/api/loom/design-systems/${encodeURIComponent(id)}${qs}`,
      {
        method: "DELETE",
      },
    );
    invalidateLoomCache("designSystems");
    return res;
  },
};

export { resolveGalleryImageSources } from "./gallery-image-url";

export function resolveInspirationImageUrl(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("loom-file://jimeng-thumb/")) {
    const key = trimmed.slice("loom-file://jimeng-thumb/".length);
    return `/api/loom/inspiration/thumbs/jimeng/${encodeURIComponent(decodeURIComponent(key))}`;
  }
  if (trimmed.startsWith("loom-file://gallery-thumb/")) {
    const key = trimmed.slice("loom-file://gallery-thumb/".length);
    return `/api/loom/inspiration/thumbs/gallery/${encodeURIComponent(decodeURIComponent(key))}`;
  }
  if (trimmed.startsWith("loom-file://daily-report-thumb/")) {
    const key = trimmed.slice("loom-file://daily-report-thumb/".length);
    return `/api/loom/inspiration/thumbs/daily-report/${encodeURIComponent(decodeURIComponent(key))}`;
  }
  if (trimmed.startsWith("https://assets.bezier.top/")) {
    return trimmed;
  }
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return `/api/loom/inspiration/thumbs/gallery?url=${encodeURIComponent(trimmed)}`;
  }
  return trimmed;
}

export const loomInspirationApi = {
  getCapabilities(): Promise<{ readonly ok: boolean; readonly visualGalleryEnabled: boolean }> {
    return loomJsonFetch("/api/loom/inspiration/capabilities", undefined, {
      retryTransientGateway: true,
      retryDelayMs: 1_200,
    });
  },
  getSchema(): Promise<{
    readonly ok: boolean;
    readonly version: string;
    readonly channels: ReadonlyArray<{
      readonly id: string;
      readonly total: number;
    }>;
  }> {
    return loomJsonFetch("/api/loom/inspiration/schema", undefined, {
      retryTransientGateway: true,
      retryDelayMs: 1_200,
    });
  },
  searchMotion(input: MotionInspirationSearchInput = {}): Promise<MotionInspirationSearchResponse> {
    const params = new URLSearchParams();
    if (input.q) params.set("q", input.q);
    if (input.category) params.set("category", input.category);
    if (input.contentShape) params.set("contentShape", input.contentShape);
    if (input.narrativeJob) params.set("narrativeJob", input.narrativeJob);
    if (input.energyRole) params.set("energyRole", input.energyRole);
    if (input.footprint) params.set("footprint", input.footprint);
    if (input.feel) params.set("feel", input.feel);
    if (input.driver) params.set("driver", input.driver);
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const qs = params.toString();
    return loomJsonFetch(`/api/loom/inspiration/motion/search${qs ? `?${qs}` : ""}`);
  },
  getMotionItem(
    id: string,
    target?: "html" | "react" | "vue",
  ): Promise<MotionInspirationItemDetail> {
    const qs = target ? `?target=${encodeURIComponent(target)}` : "";
    return loomJsonFetch(`/api/loom/inspiration/motion/item/${encodeURIComponent(id)}${qs}`);
  },
  getMotionPreviewUrl(
    id: string,
    options?: {
      readonly theme?: MotionInspirationPreviewTheme | undefined;
      readonly mode?: "card" | "inspect" | undefined;
      readonly autoplay?: boolean | undefined;
      readonly nonce?: number | undefined;
    },
  ): string {
    const params = new URLSearchParams();
    if (options?.theme) params.set("theme", options.theme);
    if (options?.mode) params.set("mode", options.mode);
    if (options?.autoplay === false) params.set("autoplay", "0");
    if (options?.nonce !== undefined) params.set("v", String(options.nonce));
    const qs = params.toString();
    return scopeLoomHttpUrl(
      `/api/loom/inspiration/motion/preview/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`,
      selectedSpaceId(),
    );
  },
  getMotionPosterUrl(id: string, theme: MotionInspirationPreviewTheme = "paper"): string {
    const normalized = theme === "obsidian" ? "obsidian" : "paper";
    return scopeLoomHttpUrl(
      `/api/loom/inspiration/motion/poster/${encodeURIComponent(id)}?theme=${normalized}`,
      selectedSpaceId(),
    );
  },
  searchGallery(input: PromptGallerySearchInput = {}): Promise<PromptGallerySearchResponse> {
    const params = new URLSearchParams();
    if (input.q) params.set("q", input.q);
    if (input.mode) params.set("mode", input.mode);
    if (input.source) params.set("source", input.source);
    if (input.model) params.set("model", input.model);
    if (input.tag) params.set("tag", input.tag);
    if (input.purpose) params.set("purpose", input.purpose);
    if (input.domain) params.set("domain", input.domain);
    if (input.style) params.set("style", input.style);
    if (input.aspect) params.set("aspect", input.aspect);
    if (input.tone) params.set("tone", input.tone);
    if (input.hue) params.set("hue", input.hue);
    if (input.density) params.set("density", input.density);
    if (input.skeleton) params.set("skeleton", input.skeleton);
    if (input.hasText) params.set("has_text", input.hasText);
    if (input.angle) params.set("angle", input.angle);
    if (input.subjectMode && input.subjectMode !== "all")
      params.set("subject_mode", input.subjectMode);
    if (input.excludeWords?.length) params.set("exclude_words", input.excludeWords.join(","));
    if (input.colors?.length) params.set("colors", serializeGalleryColors(input.colors));
    if (input.sort) params.set("sort", input.sort);
    if (input.seed !== undefined) params.set("seed", String(input.seed));
    if (input.cursor) params.set("cursor", input.cursor);
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const qs = params.toString();
    return loomJsonFetch(`/api/loom/inspiration/gallery/search${qs ? `?${qs}` : ""}`);
  },
  similarGallery(input: PromptGallerySimilarInput): Promise<PromptGallerySimilarResponse> {
    return loomJsonFetch("/api/loom/inspiration/gallery/similar", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  searchGalleryByImage(
    input: PromptGalleryImageSearchInput,
  ): Promise<PromptGalleryImageSearchResponse> {
    return loomJsonFetch("/api/loom/inspiration/gallery/search-by-image", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  similarChannel(input: {
    readonly channel: "web" | "slides" | "dataviz";
    readonly seedId: string;
    readonly q?: string | undefined;
    readonly mixAlpha?: number | undefined;
    readonly sameDomain?: boolean | undefined;
    readonly searchId?: string | undefined;
    readonly limit?: number | undefined;
  }): Promise<{
    readonly channel: string;
    readonly seedId: string;
    readonly items: readonly WebInspirationItem[];
    readonly latencyMs?: number | undefined;
  }> {
    return loomJsonFetch("/api/loom/inspiration/channel/similar", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  getGalleryFacets(input: PromptGalleryFacetsInput = {}): Promise<PromptGalleryFacetsResponse> {
    const params = new URLSearchParams();
    if (input.q) params.set("q", input.q);
    if (input.source) params.set("source", input.source);
    if (input.model) params.set("model", input.model);
    if (input.tag) params.set("tag", input.tag);
    if (input.purpose) params.set("purpose", input.purpose);
    if (input.style) params.set("style", input.style);
    if (input.aspect) params.set("aspect", input.aspect);
    const qs = params.toString();
    return loomJsonFetch(`/api/loom/inspiration/gallery/facets${qs ? `?${qs}` : ""}`);
  },
  getGalleryItem(
    id: string,
    searchId?: string,
  ): Promise<{
    item: PromptGalleryItem | InspirationDetail["item"];
    origin: "local" | "jimeng" | "cloud";
  }> {
    const qs = searchId ? `?searchId=${encodeURIComponent(searchId)}` : "";
    return loomJsonFetch(`/api/loom/inspiration/gallery/item/${encodeURIComponent(id)}${qs}`);
  },
  submitCopyrightReport(input: {
    readonly itemId: string;
    readonly reportType: "claim" | "takedown";
    readonly contact: string;
    readonly proofUrl?: string | undefined;
    readonly note?: string | undefined;
  }): Promise<{ ok: boolean; id: number; status: "pending" }> {
    return loomJsonFetch("/api/loom/inspiration/gallery/copyright-report", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  getCollectStatus(): Promise<PromptGalleryCollectStatus> {
    return loomJsonFetch("/api/loom/inspiration/gallery/collect/status");
  },
  startCollect(): Promise<PromptGalleryCollectStatus> {
    return loomJsonFetch("/api/loom/inspiration/gallery/collect/start", { method: "POST" });
  },
  pauseCollect(): Promise<PromptGalleryCollectStatus> {
    return loomJsonFetch("/api/loom/inspiration/gallery/collect/pause", { method: "POST" });
  },
  updateSafety(input: UpdatePromptGallerySafetyInput): Promise<PromptGallerySafetyResponse> {
    return loomJsonFetch("/api/loom/inspiration/gallery/safety", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  fetchOriginalImage(
    input: LoomInspirationFetchImageInput,
  ): Promise<LoomInspirationImageDataResult> {
    return loomJsonFetch("/api/loom/inspiration/image-data", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  addToCanvas(input: {
    readonly agentId: string;
    readonly projectId?: string | null | undefined;
    readonly url: string;
    readonly fallbackUrl?: string | undefined;
    readonly cardKind?: "image" | "browser" | undefined;
    readonly browserUrl?: string | undefined;
    readonly itemId?: string | undefined;
    readonly itemType?: number | undefined;
    readonly title: string;
    readonly prompt?: string | undefined;
    readonly source?: string | undefined;
    readonly x?: number | undefined;
    readonly y?: number | undefined;
  }): Promise<{
    readonly cardId: string;
    readonly cardKind?: "image" | "browser" | undefined;
    readonly browserUrl?: string | undefined;
    readonly relPath?: string | undefined;
    readonly src?: string | undefined;
    readonly width?: number | undefined;
    readonly height?: number | undefined;
    readonly contentType?: string | undefined;
  }> {
    return loomJsonFetch("/api/loom/inspiration/add-to-canvas", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  getNewsFeed(input: NewsFeedQueryInput = {}): Promise<NewsFeedResponse> {
    const params = new URLSearchParams();
    if (input.category) params.set("category", input.category);
    if (input.sourceId) params.set("sourceId", input.sourceId);
    if (input.q) params.set("q", input.q);
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const qs = params.toString();
    return loomJsonFetch(`/api/loom/inspiration/news/feed${qs ? `?${qs}` : ""}`);
  },
  refreshNewsFeed(input: NewsFeedQueryInput = {}): Promise<NewsFeedResponse> {
    return loomJsonFetch("/api/loom/inspiration/news/refresh", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  getNativeAiDigest(date?: string): Promise<NativeAiDailyDigestResponse> {
    const qs = date ? `?date=${encodeURIComponent(date)}` : "";
    return loomJsonFetch(`/api/loom/inspiration/news/ai-digest${qs}`);
  },
  refreshNativeAiDigest(date?: string): Promise<NativeAiDailyDigestResponse> {
    return loomJsonFetch("/api/loom/inspiration/news/ai-digest/refresh", {
      method: "POST",
      body: JSON.stringify(date ? { date } : {}),
    });
  },
  searchWebInspiration(input: WebInspirationQueryInput = {}): Promise<WebInspirationResponse> {
    const params = new URLSearchParams();
    if (input.scope) params.set("scope", input.scope);
    if (input.platform) params.set("platform", input.platform);
    if (input.webScope) params.set("webScope", input.webScope);
    if (input.tone) params.set("tone", input.tone);
    if (input.colorHue) params.set("colorHue", input.colorHue);
    if (input.industry) params.set("industry", input.industry);
    if (input.carrier) params.set("carrier", input.carrier);
    if (input.category) params.set("category", input.category);
    if (input.style) params.set("style", input.style);
    if (input.sourceId) params.set("sourceId", input.sourceId);
    if (input.q) params.set("q", input.q);
    if (input.sort) params.set("sort", input.sort);
    if (input.seed !== undefined) params.set("seed", String(input.seed));
    if (input.offset !== undefined) params.set("offset", String(input.offset));
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const qs = params.toString();
    return loomJsonFetch(`/api/loom/inspiration/web/search${qs ? `?${qs}` : ""}`);
  },
  refreshWebInspiration(input: WebInspirationQueryInput = {}): Promise<WebInspirationResponse> {
    return loomJsonFetch("/api/loom/inspiration/web/refresh", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  searchDatavizInspiration(input: WebInspirationQueryInput = {}): Promise<WebInspirationResponse> {
    const params = new URLSearchParams();
    if (input.tone && input.tone !== "all") params.set("tone", input.tone);
    if (input.category) params.set("category", input.category);
    if (input.style) params.set("style", input.style);
    if (input.sourceId) params.set("sourceId", input.sourceId);
    if (input.q) params.set("q", input.q);
    if (input.sort) params.set("sort", input.sort);
    if (input.seed !== undefined) params.set("seed", String(input.seed));
    if (input.offset !== undefined) params.set("offset", String(input.offset));
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const qs = params.toString();
    return loomJsonFetch(`/api/loom/inspiration/dataviz/search${qs ? `?${qs}` : ""}`);
  },
  refreshDatavizInspiration(input: WebInspirationQueryInput = {}): Promise<WebInspirationResponse> {
    return loomJsonFetch("/api/loom/inspiration/dataviz/refresh", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  searchSlidesInspiration(input: WebInspirationQueryInput = {}): Promise<WebInspirationResponse> {
    const params = new URLSearchParams();
    if (input.tone && input.tone !== "all") params.set("tone", input.tone);
    if (input.category) params.set("category", input.category);
    if (input.style) params.set("style", input.style);
    if (input.sourceId) params.set("sourceId", input.sourceId);
    if (input.q) params.set("q", input.q);
    if (input.sort) params.set("sort", input.sort);
    if (input.seed !== undefined) params.set("seed", String(input.seed));
    if (input.offset !== undefined) params.set("offset", String(input.offset));
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const qs = params.toString();
    return loomJsonFetch(`/api/loom/inspiration/slides/search${qs ? `?${qs}` : ""}`);
  },
  refreshSlidesInspiration(input: WebInspirationQueryInput = {}): Promise<WebInspirationResponse> {
    return loomJsonFetch("/api/loom/inspiration/slides/refresh", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  resolveInspirationVideoUrl(rawUrl?: string | null): string | undefined {
    const trimmed = rawUrl?.trim();
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) return undefined;
    return `/api/loom/inspiration/media/video?url=${encodeURIComponent(trimmed)}`;
  },
  getDailyReport(input: DailyReportGetInput = {}): Promise<DailyReportGetResult> {
    const params = new URLSearchParams();
    if (input.kind) params.set("kind", input.kind);
    if (input.date) params.set("date", input.date);
    if (input.version) params.set("version", input.version);
    const qs = params.toString();
    return loomJsonFetch(`/api/loom/inspiration/daily-report${qs ? `?${qs}` : ""}`);
  },
  deleteDailyReport(input: {
    date: string;
    kind?: DailyReportKind;
    version?: string;
  }): Promise<DailyReportDeleteResult> {
    const params = new URLSearchParams({ date: input.date });
    if (input.kind) params.set("kind", input.kind);
    if (input.version) params.set("version", input.version);
    return loomJsonFetch(`/api/loom/inspiration/daily-report?${params.toString()}`, {
      method: "DELETE",
    });
  },
  listDailyReports(input: DailyReportListInput = {}): Promise<DailyReportListResult> {
    const params = new URLSearchParams();
    if (input.kind) params.set("kind", input.kind);
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const qs = params.toString();
    return loomJsonFetch(`/api/loom/inspiration/daily-report/list${qs ? `?${qs}` : ""}`);
  },
  generateDailyReport(input: DailyReportGenerateInput = {}): Promise<DailyReportJobStatus> {
    return loomJsonFetch("/api/loom/inspiration/daily-report/generate", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  getDailyReportJobStatus(jobId: string): Promise<DailyReportJobStatus> {
    return loomJsonFetch(`/api/loom/inspiration/daily-report/job/${encodeURIComponent(jobId)}`);
  },
  getDailyReportSources(kind: DailyReportKind): Promise<DailyReportSourcesResponse> {
    return loomJsonFetch(
      `/api/loom/inspiration/daily-report/sources?kind=${encodeURIComponent(kind)}`,
    );
  },
  setDailyReportSources(input: DailyReportUpdateSourcesInput): Promise<DailyReportSourcesResponse> {
    return loomJsonFetch("/api/loom/inspiration/daily-report/sources", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  getDailyReportSettings(): Promise<DailyReportSettings> {
    return loomJsonFetch("/api/loom/inspiration/daily-report/settings");
  },
  updateDailyReportSettings(
    input: DailyReportUpdateSettingsInput,
  ): Promise<DailyReportSettings | DailyReportKindSettings> {
    return loomJsonFetch("/api/loom/inspiration/daily-report/settings", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
};

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function printHtmlViaHiddenIframe(html: string): Promise<boolean> {
  return new Promise((resolve) => {
    const iframe = document.createElement("iframe");
    iframe.style.cssText =
      "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;pointer-events:none;";
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument;
    if (!doc || !iframe.contentWindow) {
      iframe.remove();
      resolve(false);
      return;
    }
    doc.open();
    doc.write(html);
    doc.close();
    window.setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        resolve(true);
      } catch {
        resolve(false);
      } finally {
        window.setTimeout(() => iframe.remove(), 1500);
      }
    }, 300);
  });
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export type LoomCanvasTextTrack = "fast" | "surgical" | "deep";
export type LoomCanvasTextQaStatus = "passed" | "checking" | "repaired" | "issues";

export interface LoomCanvasTextJob {
  readonly id: string;
  readonly agentId: string;
  readonly outputKind: "text" | "storyboard";
  readonly status: "running" | "succeeded" | "failed";
  readonly track?: LoomCanvasTextTrack;
  readonly surgicalPatchCount?: number;
  readonly outlineSectionCount?: number;
  readonly qaStatus?: LoomCanvasTextQaStatus;
  readonly content?: string;
  readonly partialContent?: string;
  readonly streamRevision?: number;
  readonly outputPath?: string;
  readonly versionId?: string;
  readonly error?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LoomCanvasTextAttachment {
  readonly name: string;
  readonly content: string;
  readonly role?: "design-spec" | "upstream" | "reference";
}

export interface LoomCanvasTextGenerateInput {
  agentId: string;
  prompt: string;
  instruction?: string;
  currentText?: string;
  selectedExcerpt?: string;
  forceTrack?: LoomCanvasTextTrack;
  length?: "auto" | "short" | "medium" | "long";
  attachments?: readonly LoomCanvasTextAttachment[];
  cardId?: string;
  outputPath?: string;
  outputKind?: "text" | "storyboard";
  projectId?: string;
  images?: Array<{ name?: string; mimeType?: string; base64: string }>;
}

export interface LoomCanvasArtifactJob {
  readonly id: string;
  readonly agentId: string;
  readonly projectId?: string;
  readonly cardId?: string;
  readonly format: "html" | "presentation";
  readonly outputPath: string;
  readonly status: "running" | "succeeded" | "failed";
  readonly phase?:
    | "planning"
    | "awaiting_confirmation"
    | "generating"
    | "saving"
    | "done"
    | "failed";
  readonly detail?: string;
  readonly error?: string;
  readonly streamRevision?: number;
  readonly streamHtml?: string;
  readonly streamImageSlots?: Readonly<Record<string, string>>;
  readonly polishPhase?: "working" | "done" | "clear";
  readonly polishDetail?: string;
  readonly polishRevised?: boolean;
  readonly canvasSyncRevision?: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LoomCanvasArtifactGenerateInput {
  agentId: string;
  prompt: string;
  format: "html" | "presentation";
  outputPath: string;
  sourcePath?: string;
  targetSelector?: string;
  designSystemId?: string;
  projectId?: string;
  cardId?: string;
  upstreamCardIds?: readonly string[];
  title?: string;
  slides?: number;
  personalAssetIds?: readonly string[];
  spawnCanvasCard?: boolean;
  stopAfterPlan?: boolean;
  images?: Array<{ name?: string; mimeType?: string; base64: string }>;
}

async function generateTextSyncFallback(
  input: LoomCanvasTextGenerateInput,
): Promise<{ content: string }> {
  return loomJsonFetch<{ content: string }>(
    `/api/loom/agents/${encodeURIComponent(input.agentId)}/canvas/generate-text`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: input.prompt,
        outputKind: input.outputKind,
        images: input.images,
      }),
    },
    { retryTransientGateway: true },
  );
}

export const loomCanvasAiApi = {
  startGenerateTextJob: (input: LoomCanvasTextGenerateInput): Promise<{ job: LoomCanvasTextJob }> =>
    loomJsonFetch<{ job: LoomCanvasTextJob }>(
      `/api/loom/agents/${encodeURIComponent(input.agentId)}/canvas/generate-text/jobs`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: input.prompt,
          ...(input.instruction ? { instruction: input.instruction } : {}),
          ...(input.currentText !== undefined ? { currentText: input.currentText } : {}),
          ...(input.selectedExcerpt ? { selectedExcerpt: input.selectedExcerpt } : {}),
          ...(input.forceTrack ? { forceTrack: input.forceTrack } : {}),
          ...(input.length ? { length: input.length } : {}),
          ...(input.attachments?.length ? { attachments: input.attachments } : {}),
          ...(input.cardId ? { cardId: input.cardId } : {}),
          ...(input.outputPath ? { outputPath: input.outputPath } : {}),
          outputKind: input.outputKind,
          ...(input.projectId ? { projectId: input.projectId } : {}),
          images: input.images,
        }),
      },
      { retryTransientGateway: true },
    ),

  getGenerateTextJob: (agentId: string, jobId: string): Promise<{ job: LoomCanvasTextJob }> =>
    loomJsonFetch<{ job: LoomCanvasTextJob }>(
      `/api/loom/agents/${encodeURIComponent(agentId)}/canvas/generate-text/jobs/${encodeURIComponent(jobId)}`,
      undefined,
      { retryTransientGateway: true, retryDelayMs: 900 },
    ),

  pollGenerateTextJob: async (
    agentId: string,
    jobId: string,
    options?: {
      pollIntervalMs?: number;
      maxWaitMs?: number;
      maxConsecutiveErrors?: number;
      signal?: AbortSignal;
      onPartial?: (content: string) => void;
    },
  ): Promise<{
    content: string;
    outputPath?: string;
    versionId?: string;
    track?: LoomCanvasTextTrack;
    surgicalPatchCount?: number;
  }> => {
    const pollIntervalMs = options?.pollIntervalMs ?? 1_500;
    const maxWaitMs = options?.maxWaitMs ?? 210_000;
    const maxConsecutiveErrors = options?.maxConsecutiveErrors ?? 5;
    const deadline = Date.now() + maxWaitMs;
    let consecutiveErrors = 0;
    let lastPartial = "";

    while (Date.now() < deadline) {
      if (options?.signal?.aborted) {
        throw new Error(t`Cancelled waiting for generation result`);
      }
      try {
        const { job } = await loomCanvasAiApi.getGenerateTextJob(agentId, jobId);
        consecutiveErrors = 0;
        if (
          job.status === "running" &&
          typeof job.partialContent === "string" &&
          job.partialContent &&
          job.partialContent !== lastPartial
        ) {
          lastPartial = job.partialContent;
          options?.onPartial?.(lastPartial);
        }
        if (job.status === "succeeded") {
          if (typeof job.content === "string" && job.content.trim()) {
            return {
              content: job.content,
              ...(job.outputPath ? { outputPath: job.outputPath } : {}),
              ...(job.versionId ? { versionId: job.versionId } : {}),
              ...(job.track ? { track: job.track } : {}),
              ...(typeof job.surgicalPatchCount === "number"
                ? { surgicalPatchCount: job.surgicalPatchCount }
                : {}),
            };
          }
          throw new Error(t`AI model returned no valid content`);
        }
        if (job.status === "failed") {
          throw new Error(job.error || t`Generation failed. Try again.`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const isTerminal =
          /任务不存在|Unauthorized|Invalid agentId|生成失败|AI 模型未返回|后台服务已重启|请先在设置中|未登录|Generation failed|AI model returned no/.test(
            message,
          );
        if (isTerminal) throw error;
        consecutiveErrors += 1;
        if (consecutiveErrors >= maxConsecutiveErrors) {
          throw error;
        }
      }
      await waitMs(pollIntervalMs);
    }

    throw new Error(t`Service timed out. No quota was deducted.`);
  },

  streamGenerateTextJob: async (
    agentId: string,
    jobId: string,
    options?: {
      signal?: AbortSignal;
      onPartial?: (content: string) => void;
      onQaRepaired?: (repaired: {
        content: string;
        outputPath?: string;
        versionId?: string;
      }) => void;
    },
  ): Promise<{
    content: string;
    outputPath?: string;
    versionId?: string;
    track?: LoomCanvasTextTrack;
    surgicalPatchCount?: number;
    outlineSectionCount?: number;
    qaStatus?: LoomCanvasTextQaStatus;
  }> => {
    const streamUrl = `/api/loom/agents/${encodeURIComponent(agentId)}/canvas/generate-text/jobs/${encodeURIComponent(jobId)}/stream`;
    try {
      const response = await fetch(streamUrl, {
        method: "GET",
        credentials: "include",
        headers: withSpaceHeaders({ Accept: "text/event-stream" }),
        signal: options?.signal,
      });
      if (!response.ok || !response.body) {
        return await loomCanvasAiApi.pollGenerateTextJob(agentId, jobId, options);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let lastPartial = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sepIdx = buffer.indexOf("\n\n");
        while (sepIdx >= 0) {
          const rawBlock = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          sepIdx = buffer.indexOf("\n\n");
          const dataLines = rawBlock
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim());
          if (dataLines.length === 0) continue;
          let frame: {
            type?: string;
            content?: string;
            error?: string;
            job?: LoomCanvasTextJob;
          };
          try {
            frame = JSON.parse(dataLines.join("\n")) as typeof frame;
          } catch {
            continue;
          }
          if (frame.type === "delta" && typeof frame.content === "string" && frame.content) {
            if (frame.content !== lastPartial) {
              lastPartial = frame.content;
              options?.onPartial?.(lastPartial);
            }
          } else if (frame.type === "done" && frame.job) {
            if (typeof frame.job.content === "string" && frame.job.content.trim()) {
              const result = {
                content: frame.job.content,
                ...(frame.job.outputPath ? { outputPath: frame.job.outputPath } : {}),
                ...(frame.job.versionId ? { versionId: frame.job.versionId } : {}),
                ...(frame.job.track ? { track: frame.job.track } : {}),
                ...(typeof frame.job.surgicalPatchCount === "number"
                  ? { surgicalPatchCount: frame.job.surgicalPatchCount }
                  : {}),
                ...(typeof frame.job.outlineSectionCount === "number"
                  ? { outlineSectionCount: frame.job.outlineSectionCount }
                  : {}),
                ...(frame.job.qaStatus ? { qaStatus: frame.job.qaStatus } : {}),
              };
              if (frame.job.qaStatus === "checking" && options?.onQaRepaired) {
                const onQaRepaired = options.onQaRepaired;
                let qaBuffer = buffer;
                const consumeQaBuffer = (): boolean => {
                  let qaSep = qaBuffer.indexOf("\n\n");
                  while (qaSep >= 0) {
                    const qaBlock = qaBuffer.slice(0, qaSep);
                    qaBuffer = qaBuffer.slice(qaSep + 2);
                    qaSep = qaBuffer.indexOf("\n\n");
                    const qaLines = qaBlock
                      .split("\n")
                      .filter((line) => line.startsWith("data:"))
                      .map((line) => line.slice(5).trim());
                    if (qaLines.length === 0) continue;
                    try {
                      const qaFrame = JSON.parse(qaLines.join("\n")) as {
                        type?: string;
                        job?: LoomCanvasTextJob;
                      };
                      if (qaFrame.type === "qa-done" && qaFrame.job) {
                        if (
                          qaFrame.job.qaStatus === "repaired" &&
                          typeof qaFrame.job.content === "string" &&
                          qaFrame.job.content.trim()
                        ) {
                          onQaRepaired({
                            content: qaFrame.job.content,
                            ...(qaFrame.job.outputPath
                              ? { outputPath: qaFrame.job.outputPath }
                              : {}),
                            ...(qaFrame.job.versionId ? { versionId: qaFrame.job.versionId } : {}),
                          });
                        }
                        return true;
                      }
                    } catch {
                      // Ignore malformed SSE tail frame.
                    }
                  }
                  return false;
                };
                bestEffort(
                  "loom-text-qa-stream",
                  (async () => {
                    try {
                      if (consumeQaBuffer()) return;
                      while (true) {
                        const next = await reader.read();
                        if (next.done) break;
                        qaBuffer += decoder.decode(next.value, { stream: true });
                        if (consumeQaBuffer()) return;
                      }
                    } finally {
                      bestEffort("loom-text-qa-stream-cancel", reader.cancel());
                    }
                  })(),
                );
              } else {
                bestEffort("loom-text-stream-cancel", reader.cancel());
              }
              return result;
            }
            throw new Error(t`AI model returned no valid content`);
          } else if (frame.type === "error") {
            throw new Error(frame.error || frame.job?.error || t`Generation failed. Try again.`);
          }
        }
      }
      // Stream ended before terminal frame (e.g. proxy idle timeout); recover via status endpoint.
      return await loomCanvasAiApi.pollGenerateTextJob(agentId, jobId, options);
    } catch (error) {
      if (options?.signal?.aborted) {
        throw new Error(t`Cancelled waiting for generation result`);
      }
      const message = error instanceof Error ? error.message : String(error);
      const isTerminal =
        /任务不存在|Unauthorized|Invalid agentId|生成失败|AI 模型未返回|后台服务已重启|请先在设置中|未登录|Generation failed|AI model returned no/.test(
          message,
        );
      if (isTerminal) throw error;
      return await loomCanvasAiApi.pollGenerateTextJob(agentId, jobId, options);
    }
  },

  generateText: async (
    input: LoomCanvasTextGenerateInput,
    options?: { pollIntervalMs?: number; signal?: AbortSignal },
  ): Promise<{ content: string }> => {
    try {
      const { job } = await loomCanvasAiApi.startGenerateTextJob(input);
      if (job.status === "succeeded" && typeof job.content === "string") {
        return { content: job.content };
      }
      if (job.status === "failed") {
        throw new Error(job.error || t`Generation failed. Try again.`);
      }
      return await loomCanvasAiApi.pollGenerateTextJob(input.agentId, job.id, options);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/(?:DesignPod|ODB|Loom) API 404/.test(message)) {
        return generateTextSyncFallback(input);
      }
      throw error;
    }
  },

  startGenerateArtifactJob: (
    input: LoomCanvasArtifactGenerateInput,
  ): Promise<{ job: LoomCanvasArtifactJob }> =>
    loomJsonFetch<{ job: LoomCanvasArtifactJob }>(
      `/api/loom/agents/${encodeURIComponent(input.agentId)}/canvas/generate-artifact/jobs`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: input.prompt,
          format: input.format,
          outputPath: input.outputPath,
          ...(input.sourcePath ? { sourcePath: input.sourcePath } : {}),
          ...(input.targetSelector ? { targetSelector: input.targetSelector } : {}),
          ...(input.designSystemId ? { designSystemId: input.designSystemId } : {}),
          ...(input.projectId ? { projectId: input.projectId } : {}),
          ...(input.cardId ? { cardId: input.cardId } : {}),
          ...(input.upstreamCardIds?.length ? { upstreamCardIds: input.upstreamCardIds } : {}),
          ...(input.title ? { title: input.title } : {}),
          ...(input.slides ? { slides: input.slides } : {}),
          ...(input.personalAssetIds?.length ? { personalAssetIds: input.personalAssetIds } : {}),
          ...(input.spawnCanvasCard ? { spawnCanvasCard: true } : {}),
          ...(input.stopAfterPlan ? { stopAfterPlan: true } : {}),
          images: input.images,
        }),
      },
      { retryTransientGateway: true },
    ),

  pauseArtifactJobAfterPlan: (
    agentId: string,
    jobId: string,
  ): Promise<{ ok: boolean; stopAfterPlan?: boolean; reason?: string }> =>
    loomJsonFetch<{ ok: boolean; stopAfterPlan?: boolean; reason?: string }>(
      `/api/loom/agents/${encodeURIComponent(agentId)}/canvas/generate-artifact/jobs/${encodeURIComponent(jobId)}/pause-after-plan`,
      { method: "POST" },
    ),

  getGenerateArtifactJob: (
    agentId: string,
    jobId: string,
  ): Promise<{ job: LoomCanvasArtifactJob }> =>
    loomJsonFetch<{ job: LoomCanvasArtifactJob }>(
      `/api/loom/agents/${encodeURIComponent(agentId)}/canvas/generate-artifact/jobs/${encodeURIComponent(jobId)}`,
      undefined,
      { retryTransientGateway: true, retryDelayMs: 900 },
    ),

  pollGenerateArtifactJob: async (
    agentId: string,
    jobId: string,
    options?: {
      onProgress?: (job: LoomCanvasArtifactJob) => void;
      pollIntervalMs?: number;
      maxWaitMs?: number;
      maxConsecutiveErrors?: number;
      signal?: AbortSignal;
    },
  ): Promise<{ outputPath: string; job: LoomCanvasArtifactJob }> => {
    const pollIntervalMs = options?.pollIntervalMs ?? 450;
    const maxWaitMs = options?.maxWaitMs ?? 600_000;
    const maxConsecutiveErrors = options?.maxConsecutiveErrors ?? 5;
    const deadline = Date.now() + maxWaitMs;
    let consecutiveErrors = 0;
    let lastDetail: string | undefined;
    let lastStreamRevision: number | undefined;
    let lastCanvasSyncRevision: number | undefined;

    while (Date.now() < deadline) {
      if (options?.signal?.aborted) {
        throw new Error(t`Cancelled waiting for generation result`);
      }
      try {
        const { job } = await loomCanvasAiApi.getGenerateArtifactJob(agentId, jobId);
        consecutiveErrors = 0;
        if (job.status === "running") {
          const detailChanged = Boolean(job.detail && job.detail !== lastDetail);
          const streamChanged =
            job.streamRevision !== undefined && job.streamRevision !== lastStreamRevision;
          const canvasSyncChanged =
            job.canvasSyncRevision !== undefined &&
            job.canvasSyncRevision !== lastCanvasSyncRevision;
          if (detailChanged || streamChanged || canvasSyncChanged) {
            if (job.detail) lastDetail = job.detail;
            if (job.streamRevision !== undefined) lastStreamRevision = job.streamRevision;
            if (job.canvasSyncRevision !== undefined) {
              lastCanvasSyncRevision = job.canvasSyncRevision;
            }
            options?.onProgress?.(job);
          }
        } else if (job.status === "succeeded") {
          return { outputPath: job.outputPath, job };
        } else if (job.status === "failed") {
          throw new Error(job.error || t`Generation failed. Try again.`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const isTerminal =
          /任务不存在|Unauthorized|Invalid agentId|Invalid outputPath|Invalid sourcePath|生成失败|AI 未返回|AI 模型未返回|后台服务已重启|请先在设置中|未登录|Generation failed|AI model returned no/.test(
            message,
          );
        if (isTerminal) throw error;
        consecutiveErrors += 1;
        if (consecutiveErrors >= maxConsecutiveErrors) {
          throw error;
        }
      }
      await waitMs(pollIntervalMs);
    }

    throw new Error(t`Service timed out. No quota was deducted.`);
  },
};

export function createOdbLoomBackend(options: {
  getAgents: () => readonly { readonly id: string; readonly name: string }[];
}): LoomCanvasBackend {
  const nativeBrowser = desktopBridge()?.browser;
  const COLLECTOR_SESSION_ID = "collector";
  let collectorActiveAgentId = "";
  let collectorLastState: LoomCollectorBrowserState = {
    url: "",
    title: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    viewportMode: "mobile",
    loadError: null,
  };

  const toCollectorState = (
    raw: {
      url: string;
      title: string;
      loading: boolean;
      canGoBack: boolean;
      canGoForward: boolean;
      viewportMode?: "mobile" | "tablet" | "desktop";
      loadError: string | null;
    } | null,
  ): LoomCollectorBrowserState => {
    if (!raw) return collectorLastState;
    collectorLastState = {
      url: raw.url || "",
      title: raw.title || "",
      loading: Boolean(raw.loading),
      canGoBack: Boolean(raw.canGoBack),
      canGoForward: Boolean(raw.canGoForward),
      viewportMode:
        raw.viewportMode === "desktop"
          ? "desktop"
          : raw.viewportMode === "mobile"
            ? "mobile"
            : collectorLastState.viewportMode || "mobile",
      loadError: raw.loadError ?? null,
    };
    return collectorLastState;
  };

  const slugCollectorTitle = (raw: string, fallback: string): string => {
    const cleaned = raw
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36);
    return cleaned || fallback;
  };

  const writeAgentFile = (input: {
    agentId: string;
    path: string;
    base64?: string;
    text?: string;
  }) =>
    loomJsonFetch<LoomCanvasFileInfo>(
      `/api/loom/agents/${encodeURIComponent(input.agentId)}/files`,
      {
        method: "POST",
        body: JSON.stringify({
          path: input.path,
          ...(input.base64 !== undefined ? { base64: input.base64 } : {}),
          ...(input.text !== undefined ? { text: input.text } : {}),
        }),
      },
    );

  const saveWorkspaceFile = async (input: {
    agentId: string;
    path: string;
    name?: string | undefined;
    spaceId?: string | undefined;
    nodeId?: string | undefined;
  }): Promise<LoomPersonalAssetItem> => {
    const asset = await loomJsonFetch<LoomPersonalAssetItem>(
      "/api/loom/personal-assets/save-from-workspace",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
    emitPersonalAssetsChanged();
    return asset;
  };

  const createAsset = async (input: {
    name: string;
    kind: LoomPersonalAssetKind;
    spaceId?: string | undefined;
    description?: string | undefined;
    style?: string | undefined;
    usage?: string | undefined;
    tags?: readonly string[] | undefined;
    rating?: number | undefined;
    content?: string | undefined;
    base64?: string | undefined;
    filename?: string | undefined;
    mime?: string | undefined;
    source?: { url?: string; projectId?: string; filename?: string } | undefined;
  }): Promise<LoomPersonalAssetItem> => {
    const asset = await loomJsonFetch<LoomPersonalAssetItem>("/api/loom/personal-assets", {
      method: "POST",
      body: JSON.stringify(input),
    });
    emitPersonalAssetsChanged();
    return asset;
  };

  const collectorBridge: Partial<LoomCanvasBackend> = nativeBrowser
    ? {
        collectorBrowserSetBounds: async (input) => {
          if (input.agentId) collectorActiveAgentId = input.agentId;
          const next = await nativeBrowser.sync({
            sessionId: COLLECTOR_SESSION_ID,
            visible: input.visible,
            ...(input.visible &&
            input.x !== undefined &&
            input.y !== undefined &&
            input.width !== undefined &&
            input.height !== undefined
              ? {
                  bounds: {
                    x: input.x,
                    y: input.y,
                    width: input.width,
                    height: input.height,
                  },
                }
              : {}),
          });
          return toCollectorState(next);
        },
        collectorBrowserGetState: async () => {
          const next = nativeBrowser.getState
            ? await nativeBrowser.getState(COLLECTOR_SESSION_ID)
            : await nativeBrowser.sync({
                sessionId: COLLECTOR_SESSION_ID,
                visible: false,
              });
          return toCollectorState(next);
        },
        collectorBrowserNavigate: async (input) => {
          // Collector sidebar is strictly mobile-only to keep narrow drawer browsing crisp.
          const lockedMode = "mobile" as const;
          const next = await nativeBrowser.navigate({
            sessionId: COLLECTOR_SESSION_ID,
            action: input.action,
            ...(input.url ? { url: input.url } : {}),
            ...(input.action === "load" || input.action === "set-mode" ? { mode: lockedMode } : {}),
          });
          collectorLastState = { ...collectorLastState, viewportMode: lockedMode };
          return { ...toCollectorState(next), viewportMode: lockedMode };
        },
        collectorBrowserCapturePage: async (input) => {
          collectorActiveAgentId = input.agentId;
          const shot = await nativeBrowser.capture(COLLECTOR_SESSION_ID, input.fullPage);
          if (!shot?.base64) return { ok: false };
          const slug = slugCollectorTitle(shot.title || shot.url, "browser-capture");
          const relPath = `inputs/collected/${Date.now()}-${slug}.png`;
          const savedFile = await writeAgentFile({
            agentId: input.agentId,
            path: relPath,
            base64: shot.base64,
          });
          if (input.target === "personal-asset") {
            const asset = await saveWorkspaceFile({
              agentId: input.agentId,
              path: savedFile.path,
              name: shot.title || slug,
            });
            return { ok: true, filePath: savedFile.path, file: savedFile, asset };
          }
          return { ok: true, filePath: savedFile.path, file: savedFile };
        },
        collectorBrowserExtractPage: async () => {
          const res = await nativeBrowser.extract(COLLECTOR_SESSION_ID);
          if (!res) {
            return {
              url: collectorLastState.url,
              title: collectorLastState.title,
              description: "",
              text: "",
              images: [],
            };
          }
          return {
            url: res.url,
            title: res.title,
            description: res.description,
            text: res.text,
            images: res.images,
          };
        },
        collectorBrowserSaveImage: async (input) => {
          collectorActiveAgentId = input.agentId;
          const fetched = await nativeBrowser.fetchImage(COLLECTOR_SESSION_ID, input.imageUrl);
          if (!fetched?.base64) return { ok: false };
          const label = input.title?.trim() || collectorLastState.title || "web-image";
          const slug = slugCollectorTitle(label, "web-image");
          const ext = fetched.ext?.startsWith(".") ? fetched.ext : ".png";
          if (input.target === "personal-asset") {
            const asset = await createAsset({
              name: label,
              kind: "image",
              base64: fetched.base64,
              filename: `${slug}${ext}`,
              mime: fetched.mime || "image/png",
              source: {
                ...(collectorLastState.url ? { url: collectorLastState.url } : {}),
                projectId: input.agentId,
                filename: `${slug}${ext}`,
              },
            });
            return { ok: true, asset };
          }
          const relPath = `inputs/collected/${Date.now()}-${slug}${ext}`;
          const savedFile = await writeAgentFile({
            agentId: input.agentId,
            path: relPath,
            base64: fetched.base64,
          });
          return { ok: true, filePath: savedFile.path, file: savedFile };
        },
        subscribeCollectorBrowserEvent: (listener: (event: LoomCollectorBrowserEvent) => void) => {
          const offState = nativeBrowser.onState((state) => {
            if (state.sessionId !== COLLECTOR_SESSION_ID) return;
            listener({ type: "state", state: toCollectorState(state) });
          });
          const offCollect = nativeBrowser.onCollect((event) => {
            if (event.sessionId !== COLLECTOR_SESSION_ID) return;
            const targetAgentId = collectorActiveAgentId || options.getAgents()[0]?.id || "";
            void (async () => {
              try {
                if (event.kind === "image") {
                  let fetched = event.image;
                  if (!fetched?.base64 && event.imageUrl) {
                    fetched =
                      (await nativeBrowser.fetchImage(COLLECTOR_SESSION_ID, event.imageUrl)) ??
                      undefined;
                  }
                  if (!fetched?.base64) {
                    listener({
                      type: "error",
                      message: t`Could not capture this image. Try screenshot capture instead.`,
                    });
                    return;
                  }
                  const label = event.title?.trim() || event.pageTitle || "web-image";
                  const slug = slugCollectorTitle(label, "web-image");
                  const ext = fetched.ext?.startsWith(".") ? fetched.ext : ".png";
                  if (event.target === "library") {
                    const asset = await createAsset({
                      name: label,
                      kind: "image",
                      base64: fetched.base64,
                      filename: `${slug}${ext}`,
                      mime: fetched.mime || "image/png",
                      source: {
                        ...(event.pageUrl ? { url: event.pageUrl } : {}),
                        ...(targetAgentId ? { projectId: targetAgentId } : {}),
                        filename: `${slug}${ext}`,
                      },
                    });
                    listener({ type: "captured-to-library", assetId: asset.id, name: asset.name });
                    return;
                  }
                  if (!targetAgentId) return;
                  const relPath = `inputs/collected/${Date.now()}-${slug}${ext}`;
                  const savedFile = await writeAgentFile({
                    agentId: targetAgentId,
                    path: relPath,
                    base64: fetched.base64,
                  });
                  listener({ type: "captured-to-canvas", agentId: targetAgentId, file: savedFile });
                  return;
                }

                if (event.kind === "selection" && event.text?.trim()) {
                  const text = event.text.trim();
                  const label =
                    event.title?.trim() ||
                    event.pageTitle?.trim() ||
                    text.replace(/\s+/g, " ").slice(0, 28) ||
                    t`Web Excerpt`;
                  if (event.target === "library") {
                    const asset = await createAsset({
                      name: label,
                      kind: "text",
                      content: text,
                      source: {
                        ...(event.pageUrl ? { url: event.pageUrl } : {}),
                        ...(targetAgentId ? { projectId: targetAgentId } : {}),
                      },
                    });
                    listener({ type: "captured-to-library", assetId: asset.id, name: asset.name });
                    return;
                  }
                  if (!targetAgentId) return;
                  const slug = slugCollectorTitle(label, "web-note");
                  const relPath = `inputs/collected/${Date.now()}-${slug}.md`;
                  const pageUrl = event.pageUrl;
                  const body = pageUrl
                    ? `# ${label}\n\n> ${t`Source: ${pageUrl}`}\n\n${text}\n`
                    : `# ${label}\n\n${text}\n`;
                  const savedFile = await writeAgentFile({
                    agentId: targetAgentId,
                    path: relPath,
                    text: body,
                  });
                  listener({ type: "captured-to-canvas", agentId: targetAgentId, file: savedFile });
                }
              } catch (error) {
                listener({
                  type: "error",
                  message: error instanceof Error ? error.message : t`Web capture failed`,
                });
              }
            })();
          });
          return () => {
            offState();
            offCollect();
          };
        },
      }
    : {
        get collectorBrowserStreamUrl() {
          const sid = selectedSpaceId();
          return `/api/loom/browser/sessions/collector/stream?mode=mobile${sid ? `&spaceId=${encodeURIComponent(sid)}` : ""}`;
        },
        collectorBrowserGetState: () =>
          loomJsonFetch("/api/loom/browser/sessions/collector/state?mode=mobile"),
        collectorBrowserNavigate: (input) =>
          loomJsonFetch("/api/loom/browser/sessions/collector/navigate", {
            method: "POST",
            body: JSON.stringify({
              ...input,
              ...(input.action === "load" || input.action === "set-mode" ? { mode: "mobile" } : {}),
            }),
          }),
        collectorBrowserCapturePage: async (input) => {
          const res = await loomJsonFetch<{
            ok: boolean;
            filePath?: string;
            file?: LoomCanvasFileInfo;
            asset?: LoomPersonalAssetItem;
          }>("/api/loom/browser/sessions/collector/capture", {
            method: "POST",
            body: JSON.stringify(input),
          });
          if (res.ok && input.target === "personal-asset") emitPersonalAssetsChanged();
          return res;
        },
        collectorBrowserExtractPage: () =>
          loomJsonFetch("/api/loom/browser/sessions/collector/extract"),
        collectorBrowserSaveImage: async (input) => {
          const res = await loomJsonFetch<{
            ok: boolean;
            filePath?: string;
            file?: LoomCanvasFileInfo;
            asset?: LoomPersonalAssetItem;
          }>("/api/loom/browser/sessions/collector/save-image", {
            method: "POST",
            body: JSON.stringify(input),
          });
          if (res.ok && input.target === "personal-asset") emitPersonalAssetsChanged();
          return res;
        },
        collectorBrowserSendInput: async (event) => {
          const res = await loomJsonFetch<{ ok: boolean }>(
            "/api/loom/browser/sessions/collector/input",
            {
              method: "POST",
              body: JSON.stringify(event),
            },
          );
          return Boolean(res.ok);
        },
      };

  return {
    getCanvasState: async (agentId, projectId) => {
      const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
      const result = await loomJsonFetch<{ state: LoomCanvasStateRecord; revision: number }>(
        `/api/loom/agents/${encodeURIComponent(agentId)}/canvas/state${q}`,
      );
      syncCanvasStateCache(agentId, projectId, result, selectedSpaceId());
      return result;
    },
    getCanvasRevision: (agentId, projectId) => {
      const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
      return loomJsonFetch(`/api/loom/agents/${encodeURIComponent(agentId)}/canvas/revision${q}`);
    },
    patchCanvasState: async (input) => {
      const result = await loomJsonFetch<{ state: LoomCanvasStateRecord; revision: number }>(
        `/api/loom/agents/${encodeURIComponent(input.agentId)}/canvas/state`,
        {
          method: "PATCH",
          headers: {
            "x-loom-client-id": getLoomCollabClientId(),
          },
          body: JSON.stringify({
            ...(input.projectId ? { projectId: input.projectId } : {}),
            changes: input.changes,
            base: input.base,
            expectedRevision: input.expectedRevision,
          }),
        },
        { retryTransientGateway: true, retryDelayMs: 900 },
      );
      syncCanvasStateCache(input.agentId, input.projectId, result, selectedSpaceId());
      return result;
    },
    listFiles: async (agentId) => {
      const res = await loomJsonFetch<{ files: LoomCanvasFileInfo[] }>(
        `/api/loom/agents/${encodeURIComponent(agentId)}/files`,
      );
      return res.files ?? [];
    },
    listAgents: async () => options.getAgents(),
    statFile: (agentId, path) =>
      loomJsonFetch<LoomCanvasFileStatInfo>(
        `/api/loom/agents/${encodeURIComponent(agentId)}/files/stat?path=${encodeURIComponent(path)}`,
      ),
    readTextFile: (agentId, path) =>
      loomJsonFetch<{ content: string; size: number }>(
        `/api/loom/agents/${encodeURIComponent(agentId)}/files/text?path=${encodeURIComponent(path)}`,
      ),
    writeFile: writeAgentFile,
    deleteFile: async (agentId, path) => {
      await loomJsonFetch(
        `/api/loom/agents/${encodeURIComponent(agentId)}/files?path=${encodeURIComponent(path)}`,
        { method: "DELETE" },
      );
    },
    saveWorkspaceThumbnail: async (input) => {
      try {
        const res = await loomJsonFetch<{ ok: boolean; thumbnailUrl: string }>(
          `/api/loom/agents/${encodeURIComponent(input.agentId)}/thumbnails`,
          {
            method: "PUT",
            body: JSON.stringify({
              path: input.path,
              mtimeMs: input.mtimeMs,
              dataUrl: input.dataUrl,
              ...(input.variant ? { variant: input.variant } : {}),
            }),
          },
        );
        return res?.thumbnailUrl ? { thumbnailUrl: res.thumbnailUrl } : null;
      } catch {
        return null;
      }
    },
    prewarmWorkspaceThumbnails: async (input) => {
      try {
        const res = await loomJsonFetch<{
          ok?: boolean;
          ready?: Record<string, string>;
          queued?: string[];
        }>(`/api/loom/agents/${encodeURIComponent(input.agentId)}/thumbnails/prewarm`, {
          method: "POST",
          body: JSON.stringify({
            paths: input.paths,
            ...(input.checkOnly ? { checkOnly: true } : {}),
          }),
        });
        if (!res) return null;
        return {
          ready: res.ready ?? {},
          queued: Array.isArray(res.queued) ? res.queued : [],
        };
      } catch {
        return null;
      }
    },
    savePersonalAssetThumbnail: async (input) => {
      try {
        const res = await loomPersonalAssetsApi.saveThumbnail(input);
        return res?.thumbnailUrl ? { thumbnailUrl: res.thumbnailUrl } : null;
      } catch {
        return null;
      }
    },
    openExternalUrl: async (url) => {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    openInBuiltInBrowser: async (url) => {
      window.dispatchEvent(
        new CustomEvent("loom:create-browser-node", {
          detail: {
            url,
            title: collectorLastState.title || t`Browser`,
            mode: "desktop",
          },
        }),
      );
    },
    downloadFile: async ({ url, fileName }) => {
      let fetchUrl = scopeLoomHttpUrl(url, selectedSpaceId());
      const pathPart = fetchUrl.split(/[?#]/, 1)[0] ?? "";
      const isHtmlDownload = /\.html?$/i.test(fileName) || /\.html?$/i.test(pathPart);
      if (isLoomFileUrl(fetchUrl) && isHtmlDownload && !/[?&]standalone=1(?:&|$)/.test(fetchUrl)) {
        fetchUrl = `${fetchUrl}${fetchUrl.includes("?") ? "&" : "?"}standalone=1`;
      }
      const headers = fetchUrl.startsWith("/api/") ? withSpaceHeaders() : undefined;
      const res = await fetch(fetchUrl, {
        credentials: "include",
        ...(headers ? { headers } : {}),
      });
      if (!res.ok) {
        const status = res.status;
        throw new Error(t`Download failed (${status})`);
      }
      const blob = await res.blob();
      triggerBrowserDownload(blob, fileName.split("/").at(-1) || "download");
      recordStarNudgeMilestone("artifact_exported");
    },
    getMediaModels: () => loomJsonFetch<object>("/api/loom/media/models"),
    getMediaConfig: () => loomJsonFetch<object>("/api/loom/media/config"),
    generateMedia: (input: LoomCanvasStateRecord) =>
      loomJsonFetch<object>("/api/loom/media/generate", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    listMediaTasks: (query) => {
      const params = new URLSearchParams({
        agentId: query.agentId,
        includeDone: query.includeDone === false ? "0" : "1",
      });
      if (query.taskIds?.length) params.set("taskIds", query.taskIds.join(","));
      return loomJsonFetch<{ tasks: readonly object[] }>(
        `/api/loom/media/tasks?${params.toString()}`,
      );
    },
    cancelMediaTask: ({ agentId, taskId }) =>
      loomJsonFetch<object>(
        `/api/loom/media/tasks/${encodeURIComponent(taskId)}/cancel?agentId=${encodeURIComponent(agentId)}`,
        {
          method: "POST",
          body: JSON.stringify({ agentId }),
        },
      ),
    listPersonalAssets: async () => {
      const res = await loomJsonFetch<{
        assets: LoomPersonalAssetItem[];
        spaces: LoomPersonalAssetSpaceItem[];
      }>("/api/loom/personal-assets");
      return { assets: res.assets ?? [], spaces: res.spaces ?? [] };
    },
    listDesignSystems: async () => {
      const res = await loomDesignSystemsApi.list({ scope: "library" });
      return res.assets ?? [];
    },
    searchDesignSystems: (input) => loomDesignSystemsApi.search(input),
    getDesignSystem: async (id) => {
      const res = await loomDesignSystemsApi.get(id);
      return res.asset;
    },
    importFigmaFile: (input) => loomFigmaApi.importFile(input),
    importFigmaUrl: (input) => loomFigmaApi.importUrl(input),
    importDesignSystemMarkdown: async (input) => {
      const res = await loomDesignSystemsApi.importMarkdown(input);
      return { id: res.asset.id, name: res.asset.name };
    },
    getInspirationCapabilities: () => loomInspirationApi.getCapabilities(),
    searchInspirationGallery: (input) => loomInspirationApi.searchGallery(input),
    getInspirationGalleryFacets: (input) => loomInspirationApi.getGalleryFacets(input),
    searchWebInspiration: (input) => loomInspirationApi.searchWebInspiration(input),
    searchDatavizInspiration: (input) => loomInspirationApi.searchDatavizInspiration(input),
    searchSlidesInspiration: (input) => loomInspirationApi.searchSlidesInspiration(input),
    addInspirationToCanvas: (input) => loomInspirationApi.addToCanvas(input),
    getInspirationOriginalUrl: async (id) => {
      const { item } = await loomInspirationApi.getGalleryItem(id);
      return "imageUrls" in item ? item.imageUrls[0] : item.images[0]?.url;
    },
    fetchInspirationOriginalImage: (input) => loomInspirationApi.fetchOriginalImage(input),
    resolveInspirationImageUrl: (raw) => resolveInspirationImageUrl(raw),
    resolveInspirationVideoUrl: (rawUrl) => loomInspirationApi.resolveInspirationVideoUrl(rawUrl),
    createPersonalAsset: createAsset,
    uploadPersonalAssetFile: async (input) => {
      const asset = await loomPersonalAssetsApi.uploadFile(input.file, {
        name: input.name,
        kind: input.kind,
        spaceId: input.spaceId,
        projectId: input.projectId,
        skipAutoAnalyze: input.skipAutoAnalyze,
      });
      return asset as LoomPersonalAssetItem;
    },
    updatePersonalAsset: async ({ id, patch }) => {
      const asset = await loomJsonFetch<LoomPersonalAssetItem>(
        `/api/loom/personal-assets/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          body: JSON.stringify(patch),
        },
      );
      emitPersonalAssetsChanged();
      return asset;
    },
    deletePersonalAssets: async (ids) => {
      const res = await loomJsonFetch<{ deleted: string[] }>("/api/loom/personal-assets", {
        method: "DELETE",
        body: JSON.stringify({ ids }),
      });
      emitPersonalAssetsChanged();
      return { deletedIds: res.deleted ?? [] };
    },
    savePersonalAssetSpace: async (input) => {
      const res = await loomJsonFetch<{ spaces: readonly LoomPersonalAssetSpaceItem[] }>(
        "/api/loom/personal-assets/spaces",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
      );
      emitPersonalAssetsChanged();
      return res;
    },
    saveWorkspaceFileToPersonalAssets: saveWorkspaceFile,
    usePersonalAssetInWorkspace: (input) =>
      loomJsonFetch<{ asset: LoomPersonalAssetItem; file: LoomCanvasFileInfo }>(
        "/api/loom/personal-assets/use-in-workspace",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
      ),
    subscribePersonalAssetsChanged: (listener) => {
      const unsubscribeSpace = subscribePersonalAssetsSpaceSignal(listener);
      if (typeof window === "undefined") return unsubscribeSpace;
      window.addEventListener(DESIGNPOD_PERSONAL_ASSETS_CHANGED_EVENT, listener);
      return () => {
        unsubscribeSpace();
        window.removeEventListener(DESIGNPOD_PERSONAL_ASSETS_CHANGED_EVENT, listener);
      };
    },
    bakeHtmlVideo: (input) =>
      loomJsonFetch<{
        ok: true;
        outputPath: string;
        mimeType: string;
        durationSec: number;
        width: number;
        height: number;
        fps: number;
        cached: boolean;
        hash: string;
      }>(`/api/loom/agents/${encodeURIComponent(input.agentId)}/video/bake-html`, {
        method: "POST",
        body: JSON.stringify({
          htmlPath: input.htmlPath,
          ...(input.durationSec !== undefined ? { durationSec: input.durationSec } : {}),
          ...(input.fps !== undefined ? { fps: input.fps } : {}),
          ...(input.width !== undefined ? { width: input.width } : {}),
          ...(input.height !== undefined ? { height: input.height } : {}),
          ...(input.transparent !== undefined ? { transparent: input.transparent } : {}),
        }),
        ...(input.signal ? { signal: input.signal } : {}),
      }),
    ...collectorBridge,
  };
}

export function createOdbLoomPorts(backend: LoomCanvasBackend): {
  fileSyncPort: LoomWorkspaceFileSyncPort;
  reasoningPort: LoomReasoningWritePort;
  presentationPort: LoomPresentationWorkspacePort;
  videoPort: LoomVideoWorkspacePort;
} {
  const writeBase64File = ({
    agentId,
    path,
    base64,
  }: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
    base64: string;
  }) => backend.writeFile({ agentId, path, base64 });

  const fileSyncPort: LoomWorkspaceFileSyncPort = {
    statFile: ({ agentId, path }) => backend.statFile(agentId, path),
    readTextFile: ({ agentId, path }) => backend.readTextFile(agentId, path),
    writeFile: ({ agentId, path, text }) => backend.writeFile({ agentId, path, text }),
    writeBase64File,
  };

  const reasoningPort: LoomReasoningWritePort = {
    ...fileSyncPort,
    writeBase64File,
  };

  const presentationPort: LoomPresentationWorkspacePort = {
    ...fileSyncPort,
    writeBase64File,
    exportHtmlPdf: async ({ html, defaultName }) => {
      const cleanName = defaultName.replace(/\.[^.]+$/, "") || "presentation";
      try {
        const res = await fetch(scopeLoomHttpUrl("/api/loom/export/pdf", selectedSpaceId()), {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ html, title: cleanName, landscape: true }),
        });
        if (res.ok) {
          const blob = await res.blob();
          if (blob.size > 0) {
            triggerBrowserDownload(blob, `${cleanName}.pdf`);
            return { saved: true };
          }
        }
      } catch {
        // Fall back to hidden iframe print below if server PDF engine is unavailable.
      }
      const printed = await printHtmlViaHiddenIframe(html);
      if (!printed) {
        throw new Error("PDF export engine is unavailable");
      }
      return { saved: true };
    },
    saveBinaryFile: async ({ defaultName, extension, base64 }) => {
      const bytes = base64ToUint8Array(base64);
      const cleanName = defaultName.replace(/\.[^.]+$/, "") || "presentation";
      triggerBrowserDownload(
        new Blob([bytes], { type: "application/octet-stream" }),
        `${cleanName}.${extension}`,
      );
      return { saved: true };
    },
  };

  const videoPort: LoomVideoWorkspacePort = {
    ...fileSyncPort,
    writeBase64File,
    listFiles: async ({ agentId }) => {
      const files = await backend.listFiles(agentId);
      return { files: [...files] };
    },
    startVideoExport: async ({ agentId, project, outputPath, options, textOverlays }) => {
      return loomJsonFetch(`/api/loom/agents/${encodeURIComponent(agentId)}/video/export-jobs`, {
        method: "POST",
        body: JSON.stringify({ project, outputPath, options, textOverlays }),
      });
    },
    getVideoExportJob: async ({ agentId, jobId }) => {
      return loomJsonFetch(
        `/api/loom/agents/${encodeURIComponent(agentId)}/video/export-jobs/${encodeURIComponent(jobId)}`,
      );
    },
    subscribeVideoExportJob: async ({ agentId, jobId, signal, onUpdate }) => {
      const url = `/api/loom/agents/${encodeURIComponent(agentId)}/video/export-jobs/${encodeURIComponent(jobId)}/events`;
      const headers = withSpaceHeaders(undefined, selectedSpaceId());
      const response = await fetch(url, {
        credentials: "include",
        headers,
        ...(signal ? { signal } : {}),
      });
      if (!response.ok || !response.body) {
        return loomJsonFetch(
          `/api/loom/agents/${encodeURIComponent(agentId)}/video/export-jobs/${encodeURIComponent(jobId)}`,
        );
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let latest: LoomVideoExportJobStatus | null = null;
      let streamDone = false;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            streamDone = true;
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const dataLine = frame
              .split("\n")
              .find((line) => line.startsWith("data:"))
              ?.slice(5)
              .trim();
            if (!dataLine) continue;
            try {
              const parsed = JSON.parse(dataLine) as LoomVideoExportJobStatus;
              latest = parsed;
              onUpdate(parsed);
              if (
                parsed.status === "complete" ||
                parsed.status === "failed" ||
                parsed.status === "cancelled"
              ) {
                return parsed;
              }
            } catch {
              // Ignore malformed keepalive frames.
            }
          }
        }
      } catch (err) {
        if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
          return {
            ok: true,
            jobId,
            status: "cancelled",
            progress: latest?.progress ?? 0,
          };
        }
        throw err;
      } finally {
        if (!streamDone) {
          try {
            await reader.cancel();
          } catch {
            // Stream already closed.
          }
        }
        reader.releaseLock();
      }
      if (latest) return latest;
      return loomJsonFetch(
        `/api/loom/agents/${encodeURIComponent(agentId)}/video/export-jobs/${encodeURIComponent(jobId)}`,
      );
    },
    cancelVideoExportJob: async ({ agentId, jobId }) => {
      return loomJsonFetch(
        `/api/loom/agents/${encodeURIComponent(agentId)}/video/export-jobs/${encodeURIComponent(jobId)}`,
        { method: "DELETE" },
      );
    },
  };

  return { fileSyncPort, reasoningPort, presentationPort, videoPort };
}

export const loomWorkflowsApi = {
  ensureCopilot(input?: {
    sourceBotId?: string;
    preservePinned?: boolean;
  }): Promise<{ ok: boolean; bot: Bot; fallbackApplied?: boolean }> {
    return loomJsonFetch("/api/loom/workflows/copilot", {
      method: "POST",
      body: JSON.stringify(input ?? {}),
    });
  },
  list(): Promise<{ workflows: LoomWorkflowSummary[] }> {
    return loomJsonFetch("/api/loom/workflows");
  },
  get(id: string): Promise<{ workflow: LoomWorkflowDefinition; runs: LoomWorkflowRun[] }> {
    return loomJsonFetch(`/api/loom/workflows/${encodeURIComponent(id)}`);
  },
  async create(input: LoomWorkflowCreateInput): Promise<{ workflow: LoomWorkflowDefinition }> {
    const res = await loomJsonFetch<{ workflow: LoomWorkflowDefinition }>("/api/loom/workflows", {
      method: "POST",
      body: JSON.stringify(input),
    });
    invalidateLoomCache("workflows");
    return res;
  },
  async distill(input: {
    source: "canvas" | "chat";
    canvasState?: Record<string, unknown>;
    agentId?: string;
    projectId?: string;
    nodeIds?: string[];
    threadId?: string;
    name?: string;
    description?: string;
    goal?: string;
    parameterize?: boolean;
    includeApprovalGates?: boolean;
    save?: boolean;
  }): Promise<{
    ok: boolean;
    saved: boolean;
    source: "canvas" | "chat";
    parameterized: boolean;
    mappedCount: number;
    cardIdByNodeId?: Record<string, string>;
    workflow?: LoomWorkflowDefinition;
    draft?: {
      name: string;
      description: string;
      nodes: LoomWorkflowDefinition["nodes"];
      edges: LoomWorkflowDefinition["edges"];
    };
    warnings?: string[];
  }> {
    const res = await loomJsonFetch<{
      ok: boolean;
      saved: boolean;
      source: "canvas" | "chat";
      parameterized: boolean;
      mappedCount: number;
      cardIdByNodeId?: Record<string, string>;
      workflow?: LoomWorkflowDefinition;
      draft?: {
        name: string;
        description: string;
        nodes: LoomWorkflowDefinition["nodes"];
        edges: LoomWorkflowDefinition["edges"];
      };
      warnings?: string[];
    }>("/api/loom/workflows/distill", {
      method: "POST",
      body: JSON.stringify(input),
    });
    if (res.saved) invalidateLoomCache("workflows");
    return res;
  },
  async update(
    id: string,
    input: LoomWorkflowUpdateInput,
  ): Promise<{ workflow: LoomWorkflowDefinition }> {
    const res = await loomJsonFetch<{ workflow: LoomWorkflowDefinition }>(
      `/api/loom/workflows/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      },
    );
    invalidateLoomCache("workflows");
    return res;
  },
  async remove(id: string): Promise<{ ok: boolean }> {
    const res = await loomJsonFetch<{ ok: boolean }>(
      `/api/loom/workflows/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
      },
    );
    invalidateLoomCache("workflows", "scheduleExtras");
    return res;
  },
  listRuns(id: string): Promise<{ runs: LoomWorkflowRun[] }> {
    return loomJsonFetch(`/api/loom/workflows/${encodeURIComponent(id)}/runs`);
  },
  startRun(id: string, input?: LoomWorkflowRunStartInput): Promise<{ run: LoomWorkflowRun }> {
    return loomJsonFetch(`/api/loom/workflows/${encodeURIComponent(id)}/runs`, {
      method: "POST",
      body: JSON.stringify(input ?? {}),
    });
  },
  getRun(runId: string): Promise<{ run: LoomWorkflowRun }> {
    return loomJsonFetch(`/api/loom/workflows/runs/${encodeURIComponent(runId)}`);
  },
  cancelRun(runId: string): Promise<{ run: LoomWorkflowRun }> {
    return loomJsonFetch(`/api/loom/workflows/runs/${encodeURIComponent(runId)}/cancel`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  },
  rerunStep(runId: string, nodeId: string, cascade = true): Promise<{ run: LoomWorkflowRun }> {
    return loomJsonFetch(
      `/api/loom/workflows/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(nodeId)}/rerun`,
      {
        method: "POST",
        body: JSON.stringify({ cascade }),
      },
    );
  },
  submitApproval(
    runId: string,
    nodeId: string,
    input: LoomWorkflowApprovalSubmitInput,
  ): Promise<{ run: LoomWorkflowRun }> {
    return loomJsonFetch(
      `/api/loom/workflows/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(nodeId)}/approval`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
  },
};

export async function getLoomBotSkills(): Promise<Record<string, string[]>> {
  const res = await loomJsonFetch<{ ok: boolean; disabledByBot?: Record<string, string[]> }>(
    "/api/loom/bot-skills",
  );
  return res.disabledByBot ?? {};
}

export async function saveLoomBotDisabledSkills(
  botId: string,
  disabledSkillNames: string[],
): Promise<string[]> {
  const res = await loomJsonFetch<{ ok: boolean; disabledSkillNames?: string[] }>(
    `/api/loom/bot-skills/${encodeURIComponent(botId)}`,
    {
      method: "PUT",
      body: JSON.stringify({ disabledSkillNames }),
    },
  );
  invalidateLoomCache("botSkills");
  return res.disabledSkillNames ?? disabledSkillNames;
}

export async function assignLoomSkillToBots(input: {
  skillName: string;
  enabledBotIds: string[];
  allBotIds: string[];
}): Promise<Record<string, string[]>> {
  const res = await loomJsonFetch<{ ok: boolean; disabledByBot?: Record<string, string[]> }>(
    "/api/loom/bot-skills/assign",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  invalidateLoomCache("botSkills");
  return res.disabledByBot ?? {};
}

export const DESIGNPOD_NOTIFICATION_CHANNELS_QUERY_KEY = DESIGNPOD_QUERY_KEYS.notificationChannels;

export const loomNotificationChannelsApi = {
  async list(spaceId?: string | null): Promise<LoomNotificationChannel[]> {
    const res = await loomJsonFetch<{ channels: LoomNotificationChannel[] }>(
      "/api/loom/notification-channels",
      undefined,
      spaceId ? { spaceId } : undefined,
    );
    return res.channels ?? [];
  },
  async create(
    input: LoomNotificationChannelCreateInput,
    spaceId?: string | null,
  ): Promise<LoomNotificationChannel> {
    const res = await loomJsonFetch<{ channel: LoomNotificationChannel }>(
      "/api/loom/notification-channels",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
      spaceId ? { spaceId } : undefined,
    );
    invalidateLoomCache("notificationChannels");
    return res.channel;
  },
  async update(
    id: string,
    input: LoomNotificationChannelUpdateInput,
    spaceId?: string | null,
  ): Promise<LoomNotificationChannel> {
    const res = await loomJsonFetch<{ channel: LoomNotificationChannel }>(
      `/api/loom/notification-channels/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      },
      spaceId ? { spaceId } : undefined,
    );
    invalidateLoomCache("notificationChannels");
    return res.channel;
  },
  async remove(id: string, spaceId?: string | null): Promise<void> {
    await loomJsonFetch<{ ok: boolean }>(
      `/api/loom/notification-channels/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      spaceId ? { spaceId } : undefined,
    );
    invalidateLoomCache("notificationChannels", "scheduleExtras");
  },
  async test(id: string, spaceId?: string | null): Promise<LoomNotificationChannelTestResult> {
    return loomJsonFetch<LoomNotificationChannelTestResult>(
      `/api/loom/notification-channels/${encodeURIComponent(id)}/test`,
      { method: "POST" },
      spaceId ? { spaceId } : undefined,
    );
  },
};

export type LoomPersonalityTone = "balanced" | "concise" | "warm" | "direct" | "creative";
export type LoomPersonalityVerbosity = "short" | "balanced" | "detailed";
export type LoomPersonalityLanguage = "auto" | "zh-CN" | "en";

export interface LoomWorkspacePersonality {
  tone: LoomPersonalityTone;
  verbosity: LoomPersonalityVerbosity;
  language: LoomPersonalityLanguage;
  customInstructions: string;
}

export interface LoomWorkspaceBotDefaults {
  replyMode: "chat" | "messages";
  computerMode: "team" | "dedicated";
  notifyOnFinish: boolean;
  dailyCheckIns: boolean;
  defaultInstructions: string;
}

export type LoomDefaultBrowserMode = "builtin" | "user_chrome" | "auto";

export interface LoomWorkspaceBrowserProfiles {
  defaultBrowser?: LoomDefaultBrowserMode;
  userChromeCdp?: string;
  isolationMode: "shared" | "per_bot";
  persistCookies: boolean;
  blockPopups: boolean;
}

export interface LoomWorkspaceMediaOverrides {
  enabled: boolean;
  defaultImageModel?: string | null;
  defaultVideoModel?: string | null;
  defaultMusicModel?: string | null;
  fallbackImageModels?: string[];
  fallbackVideoModels?: string[];
  fallbackMusicModels?: string[];
}

export interface LoomWorkspaceSettings {
  personality: LoomWorkspacePersonality;
  botDefaults: LoomWorkspaceBotDefaults;
  browserProfiles: LoomWorkspaceBrowserProfiles;
  mediaOverrides?: LoomWorkspaceMediaOverrides;
  updatedAt: string;
}

export interface LoomStorageCategory {
  key: "workspaces" | "files" | "logs" | "appData";
  label: string;
  bytes: number;
  percent: number;
}

export interface LoomStorageActiveRun {
  runId: string;
  botId: string;
  botName: string;
  trigger: string;
  status: string;
  startedAt: string;
}

export interface LoomStorageBotUsage {
  botId: string;
  name: string;
  color: string;
  avatarSet: string | null;
  fileCount: number;
  threadCount: number;
  bytes: number;
  percent: number;
}

export interface LoomStorageThreadUsage {
  threadId: string;
  botId: string;
  botName: string;
  title: string;
  fileCount: number;
  messageCount: number;
  bytes: number;
}

export interface LoomStorageSnapshot {
  computedAt: string;
  diskFreeBytes: number | null;
  totalBytes: number;
  categories: LoomStorageCategory[];
  activeRuns: LoomStorageActiveRun[];
  bots: LoomStorageBotUsage[];
  largestThreads: LoomStorageThreadUsage[];
}

export const loomWorkspaceSettingsApi = {
  async getSettings(spaceId?: string | null): Promise<LoomWorkspaceSettings> {
    const res = await loomJsonFetch<{ settings: LoomWorkspaceSettings }>(
      "/api/loom/settings/workspace",
      undefined,
      spaceId ? { spaceId } : undefined,
    );
    return res.settings;
  },
  async saveSettings(
    patch: {
      personality?: Partial<LoomWorkspacePersonality>;
      botDefaults?: Partial<LoomWorkspaceBotDefaults>;
      browserProfiles?: Partial<LoomWorkspaceBrowserProfiles>;
      mediaOverrides?: Partial<LoomWorkspaceMediaOverrides>;
    },
    spaceId?: string | null,
  ): Promise<LoomWorkspaceSettings> {
    const res = await loomJsonFetch<{ settings: LoomWorkspaceSettings }>(
      "/api/loom/settings/workspace",
      {
        method: "PUT",
        body: JSON.stringify(patch),
      },
      spaceId ? { spaceId } : undefined,
    );
    invalidateLoomCache("mediaCatalog");
    return res.settings;
  },
  async applyPersonality(spaceId?: string | null): Promise<{ updatedCount: number }> {
    return loomJsonFetch<{ updatedCount: number }>(
      "/api/loom/settings/workspace/apply-personality",
      { method: "POST" },
      spaceId ? { spaceId } : undefined,
    );
  },
  async getStorage(
    spaceId?: string | null,
    options?: { refresh?: boolean },
  ): Promise<LoomStorageSnapshot> {
    const qs = options?.refresh ? "?refresh=1" : "";
    const res = await loomJsonFetch<{ snapshot: LoomStorageSnapshot }>(
      `/api/loom/settings/storage${qs}`,
      undefined,
      spaceId ? { spaceId } : undefined,
    );
    return res.snapshot;
  },
  async stopRun(
    input: { runId?: string; botId?: string },
    spaceId?: string | null,
  ): Promise<{ stopped: boolean }> {
    return loomJsonFetch<{ stopped: boolean }>(
      "/api/loom/settings/storage/stop-run",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
      spaceId ? { spaceId } : undefined,
    );
  },
};

export interface LoomOfficialSkillsCatalogResponse {
  readonly items: LoomCuratedSkill[];
  readonly totalCount: number;
  readonly updatedAt: string | null;
  readonly source: "cloud" | "cache";
}

export async function fetchOfficialSkillsCatalog(options?: {
  refresh?: boolean;
}): Promise<LoomOfficialSkillsCatalogResponse> {
  const qs = options?.refresh ? "?refresh=1" : "";
  const res = await loomJsonFetch<LoomOfficialSkillsCatalogResponse>(
    `/api/loom/official-skills/catalog${qs}`,
  );
  return {
    ...res,
    items: (res.items ?? []).map((item) => localizeLoomCuratedSkill(item)),
  };
}

export interface LoomAssistantsCatalogResponse {
  readonly items: LoomCuratedAssistant[];
  readonly totalCount: number;
  readonly updatedAt: string | null;
  readonly source: "cloud" | "cache";
}

export async function fetchAssistantsCatalog(options?: {
  refresh?: boolean;
}): Promise<LoomAssistantsCatalogResponse> {
  const qs = options?.refresh ? "?refresh=1" : "";
  return loomJsonFetch<LoomAssistantsCatalogResponse>(`/api/loom/assistants/catalog${qs}`);
}

export interface LoomCuratedAppsCatalogResponse {
  readonly items: CuratedAppCatalogEntry[];
  readonly totalCount: number;
  readonly updatedAt: string | null;
  readonly source: "cloud" | "cache";
}

export async function fetchCuratedAppsCatalog(options?: {
  refresh?: boolean;
}): Promise<LoomCuratedAppsCatalogResponse> {
  const qs = options?.refresh ? "?refresh=1" : "";
  return loomJsonFetch<LoomCuratedAppsCatalogResponse>(`/api/loom/curated-apps/catalog${qs}`);
}

export interface LoomAppCliInstallProgress {
  readonly stage: string;
  readonly percent: number;
  readonly detail: string;
}

export interface LoomAppCliStatus {
  readonly id: string;
  readonly name: string;
  readonly binary: string;
  readonly authMode: "browser_login" | "token" | "none";
  readonly installed: boolean;
  readonly authenticated: boolean;
  readonly accountLabel: string | null;
  readonly version: string | null;
  readonly configuredAt: string | null;
  readonly tokenHelpUrl: string | null;
  readonly busy: boolean;
  readonly lastError: string | null;
  readonly installProgress?: LoomAppCliInstallProgress | null;
}

export const DESIGNPOD_APP_CLIS_QUERY_KEY = DESIGNPOD_QUERY_KEYS.appClis;

export const loomAppClisApi = {
  async listStatus(options?: { refresh?: boolean }): Promise<LoomAppCliStatus[]> {
    const qs = options?.refresh ? "?refresh=1" : "";
    const res = await loomJsonFetch<{ ok: boolean; items: LoomAppCliStatus[] }>(
      `/api/loom/app-clis/status${qs}`,
    );
    return res.items ?? [];
  },
  async install(appId: string): Promise<LoomAppCliStatus> {
    const res = await loomJsonFetch<{ ok: boolean; status: LoomAppCliStatus }>(
      `/api/loom/app-clis/${encodeURIComponent(appId)}/install`,
      { method: "POST" },
    );
    invalidateLoomCache("appClis");
    return res.status;
  },
  async login(appId: string): Promise<{
    status: LoomAppCliStatus;
    authUrl?: string;
    deviceCode?: string;
    pending: boolean;
  }> {
    const res = await loomJsonFetch<{
      ok: boolean;
      status: LoomAppCliStatus;
      authUrl?: string;
      deviceCode?: string;
      pending: boolean;
    }>(`/api/loom/app-clis/${encodeURIComponent(appId)}/login`, {
      method: "POST",
    });
    invalidateLoomCache("appClis");
    return {
      status: res.status,
      pending: res.pending,
      ...(res.authUrl ? { authUrl: res.authUrl } : {}),
      ...(res.deviceCode ? { deviceCode: res.deviceCode } : {}),
    };
  },
  async configureToken(
    appId: string,
    input: {
      token: string;
      endpoint?: string;
      botId?: string;
      threadId?: string;
      messageId?: string;
    },
  ): Promise<{ ok: boolean; mcpRegistered: boolean; status?: LoomAppCliStatus }> {
    const res = await loomJsonFetch<{
      ok: boolean;
      mcpRegistered: boolean;
      status?: LoomAppCliStatus;
    }>(`/api/loom/app-clis/${encodeURIComponent(appId)}/configure-token`, {
      method: "POST",
      body: JSON.stringify(input),
    });
    invalidateLoomCache("appClis", "botSkills");
    return res;
  },
  async completeChatConnect(
    appId: string,
    input: { botId: string; threadId: string; messageId?: string; providerSlug?: string },
  ): Promise<LoomAppCliStatus> {
    const res = await loomJsonFetch<{ ok: boolean; status: LoomAppCliStatus }>(
      `/api/loom/app-clis/${encodeURIComponent(appId)}/complete-chat-connect`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
    invalidateLoomCache("appClis", "botSkills");
    return res.status;
  },
  async disconnect(appId: string): Promise<LoomAppCliStatus> {
    const res = await loomJsonFetch<{ ok: boolean; status: LoomAppCliStatus }>(
      `/api/loom/app-clis/${encodeURIComponent(appId)}/disconnect`,
      { method: "POST" },
    );
    invalidateLoomCache("appClis");
    return res.status;
  },
};

export interface LoomUserChromeStatus {
  ok: boolean;
  connected: boolean;
  readyToConnect?: boolean;
  detectedBrowser?: string;
  approvalPending: boolean;
  cdpTarget: string;
  browserName?: string;
  transport?: "cdp" | "cli";
  tabs: Array<{ index: number; title: string; url: string; active: boolean }>;
  message: string;
  setupGuide?: string;
}

export const loomUserChromeApi = {
  async status(cdp?: string): Promise<LoomUserChromeStatus> {
    const query = cdp?.trim() ? `?cdp=${encodeURIComponent(cdp.trim())}` : "";
    return loomJsonFetch<LoomUserChromeStatus>(`/api/loom/browser/user-chrome/status${query}`);
  },
  async connect(cdp?: string): Promise<LoomUserChromeStatus> {
    return loomJsonFetch<LoomUserChromeStatus>("/api/loom/browser/user-chrome/connect", {
      method: "POST",
      body: JSON.stringify(cdp?.trim() ? { cdp: cdp.trim() } : {}),
    });
  },
};

export interface LoomExternalDocLink {
  readonly app: "feishu";
  readonly docId?: string;
  readonly url?: string;
  readonly title?: string;
  readonly syncedAt: string;
}

export interface LoomExternalDocPublishResponse {
  readonly ok: boolean;
  readonly app: "feishu";
  readonly mode?: "create" | "update";
  readonly docId?: string;
  readonly url?: string;
  readonly title?: string;
  readonly embeddedImages?: number;
  readonly coverUpdated?: boolean;
  readonly link?: LoomExternalDocLink;
  readonly needsConnect?: boolean;
  readonly error?: string;
}

export interface LoomExternalDocImportResponse {
  readonly ok: boolean;
  readonly app: "feishu";
  readonly filePath?: string;
  readonly title?: string;
  readonly content?: string;
  readonly link?: LoomExternalDocLink;
  readonly needsConnect?: boolean;
  readonly error?: string;
}

export const loomExternalDocApi = {
  async getLink(
    agentId: string,
    filePath: string,
  ): Promise<{ ok: boolean; link: LoomExternalDocLink | null; feishuConnected: boolean }> {
    return loomJsonFetch(
      `/api/loom/agents/${encodeURIComponent(agentId)}/canvas/external-doc/link?path=${encodeURIComponent(filePath)}`,
    );
  },

  async importDoc(
    agentId: string,
    input: { app?: "feishu"; docUrl: string; targetPath?: string },
  ): Promise<LoomExternalDocImportResponse> {
    const res = await fetch(
      `/api/loom/agents/${encodeURIComponent(agentId)}/canvas/external-doc/import`,
      {
        method: "POST",
        credentials: "include",
        headers: withSpaceHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ app: input.app ?? "feishu", ...input }),
      },
    );
    return (await res.json()) as LoomExternalDocImportResponse;
  },

  async publishDoc(
    agentId: string,
    input: {
      app?: "feishu";
      filePath: string;
      title?: string;
      mode?: "create" | "update";
      targetDocUrl?: string;
      coverImagePath?: string;
      parentToken?: string;
    },
  ): Promise<LoomExternalDocPublishResponse> {
    const res = await fetch(
      `/api/loom/agents/${encodeURIComponent(agentId)}/canvas/external-doc/publish`,
      {
        method: "POST",
        credentials: "include",
        headers: withSpaceHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ app: input.app ?? "feishu", ...input }),
      },
    );
    return (await res.json()) as LoomExternalDocPublishResponse;
  },
};
