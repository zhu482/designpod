import { emitLoomCanvasEvent } from "@loom/canvas-workbench";
import type {
  LoomCanvasBackend,
  LoomCanvasFileInfo,
  LoomCanvasFileStatInfo,
  LoomCanvasStateRecord,
  LoomPersonalAssetItem,
  LoomPersonalAssetKind,
  LoomPersonalAssetSpaceItem,
  LoomPresentationWorkspacePort,
  LoomReasoningWritePort,
  LoomVideoWorkspacePort,
  LoomWorkspaceFileSyncPort,
} from "@loom/canvas-host";
import type {
  DesignSystemAsset,
  DesignSystemExportBundle,
  DesignSystemExtractInput,
  DesignSystemImportInput,
  DesignSystemListResponse,
  DesignSystemPatchInput,
} from "@loom/contracts/design-system";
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
  NativeAiDailyDigestResponse,
  NewsFeedQueryInput,
  NewsFeedResponse,
  PromptGalleryCollectStatus,
  PromptGalleryFacetsInput,
  PromptGalleryFacetsResponse,
  PromptGalleryItem,
  PromptGallerySafetyResponse,
  PromptGallerySearchInput,
  PromptGallerySearchResponse,
  UpdatePromptGallerySafetyInput,
  WebInspirationQueryInput,
  WebInspirationResponse,
} from "@loom/contracts/inspiration";
import type {
  LoomCliActionKind,
  LoomCliCatalogSnapshot,
  LoomCliConfigSaveInput,
  LoomCliJobRecord,
  LoomCliProviderId,
  LoomCliProviderStatus,
  LoomFigmaImportResult,
  LoomLocalModelProbeResponse,
  LoomMediaConfigSaveInput,
  LoomMediaConfigSnapshot,
  LoomMediaModelsResult,
  LoomMediaTestInput,
  LoomMediaTestResult,
  LoomPersonalAsset,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetAnalysisState,
  LoomPersonalAssetCreateInput,
  LoomPersonalAssetListResult,
  LoomPersonalAssetPatchInput,
  LoomPersonalAssetSettings,
  LoomPersonalAssetSpace,
  LoomProjectListResult,
  LoomProjectMeta,
  LoomProjectMetaPatchInput,
  LoomProjectSummary,
} from "@loom/contracts/ipc";
import type { LibraryGraphLineageData } from "@loom/contracts/library";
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
} from "@loom/contracts/workflow-graph";
import { clearSpaceSelection, selectedSpaceId, withSpaceHeaders } from "../query/rpc";
import type { LoomCuratedSkill } from "./loom-marketplace-catalog";

const TRANSIENT_GATEWAY_STATUSES = new Set([502, 503, 504]);

async function waitMs(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function loomJsonFetch<T>(
  url: string,
  init?: RequestInit,
  options?: { retryTransientGateway?: boolean; retryDelayMs?: number },
): Promise<T> {
  const maxAttempts = options?.retryTransientGateway ? 2 : 1;
  const retryDelayMs = options?.retryDelayMs ?? 1_800;

  let retriedWithoutSpace = false;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const spaceId = retriedWithoutSpace ? null : selectedSpaceId();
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

    if (response.status === 401 && spaceId && !retriedWithoutSpace) {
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
      const msg = hasJsonError
        ? (parsed as { error: string }).error
        : TRANSIENT_GATEWAY_STATUSES.has(response.status)
          ? `服务连接暂时中断（${response.status}），请重试`
          : `Loom API ${response.status}`;
      throw new Error(msg);
    }
    return parsed as T;
  }

  throw new Error("服务连接暂时中断，请重试");
}

export function encodeLoomAgentFileUrl(agentId: string, relPath: string): string {
  const trimmed = relPath.trim();
  if (/^(?:https?:|data:|\/api\/)/i.test(trimmed)) {
    return trimmed;
  }
  const encodedPath = trimmed
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/api/loom/files/agent/${encodeURIComponent(agentId)}/${encodedPath}`;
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
  getCanvasState(
    agentId: string,
    projectId?: string,
  ): Promise<{ revision: number; state: Record<string, unknown> }> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return loomJsonFetch(`/api/loom/agents/${encodeURIComponent(agentId)}/canvas/state${query}`);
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
    emitLoomCanvasEvent("loom:media-config-saved");
    return next;
  },
  testProvider(input: LoomMediaTestInput): Promise<LoomMediaTestResult> {
    return loomJsonFetch("/api/loom/media/test", {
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
  cancelJob(jobId: string): Promise<LoomCliJobRecord> {
    return loomJsonFetch(`/api/loom/cli-providers/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: "POST",
    });
  },
  saveConfig(
    providerId: LoomCliProviderId,
    input: LoomCliConfigSaveInput,
  ): Promise<LoomCliProviderStatus> {
    return loomJsonFetch(`/api/loom/cli-providers/${encodeURIComponent(providerId)}/config`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  setCredentialEnabled(
    credentialId: string,
    enabled: boolean,
  ): Promise<{
    ok: boolean;
    credentialId: string;
    enabled: boolean;
    disabledCredentialIds: readonly string[];
  }> {
    return loomJsonFetch(
      `/api/loom/cli-providers/credentials/${encodeURIComponent(credentialId)}/enabled`,
      {
        method: "POST",
        body: JSON.stringify({ enabled }),
      },
    );
  },
};

export const loomFigmaApi = {
  importFile(input: {
    agentId: string;
    filename: string;
    base64: string;
    notes?: string;
  }): Promise<LoomFigmaImportResult> {
    return loomJsonFetch("/api/loom/figma/import-file", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
};

export const loomPersonalAssetsApi = {
  list(): Promise<LoomPersonalAssetListResult> {
    return loomJsonFetch("/api/loom/personal-assets");
  },
  create(input: LoomPersonalAssetCreateInput): Promise<LoomPersonalAsset> {
    return loomJsonFetch("/api/loom/personal-assets", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  patch(id: string, patch: LoomPersonalAssetPatchInput): Promise<LoomPersonalAsset> {
    return loomJsonFetch(`/api/loom/personal-assets/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },
  remove(ids: readonly string[]): Promise<{ deleted: string[] }> {
    return loomJsonFetch("/api/loom/personal-assets", {
      method: "DELETE",
      body: JSON.stringify({ ids }),
    });
  },
  fileUrl(assetId: string, versionId?: string): string {
    const base = `/api/loom/files/personal-asset/${encodeURIComponent(assetId)}`;
    return versionId ? `${base}/${encodeURIComponent(versionId)}` : base;
  },
  saveThumbnail(input: {
    assetId: string;
    revision: number;
    dataUrl: string;
  }): Promise<{ ok: boolean; thumbnailUrl: string }> {
    return loomJsonFetch(`/api/loom/personal-assets/${encodeURIComponent(input.assetId)}/thumbnail`, {
      method: "PUT",
      body: JSON.stringify({ revision: input.revision, dataUrl: input.dataUrl }),
    });
  },
  updateSettings(patch: {
    autoAnalyzeOnSave: boolean;
  }): Promise<{ settings: LoomPersonalAssetSettings }> {
    return loomJsonFetch("/api/loom/personal-assets/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },
  saveSpace(input: {
    id?: string;
    name: string;
  }): Promise<{ spaces: readonly LoomPersonalAssetSpace[] }> {
    return loomJsonFetch("/api/loom/personal-assets/spaces", {
      method: "POST",
      body: JSON.stringify(input),
    });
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
  analyzePending(): Promise<{ ok: boolean; queued: number }> {
    return loomJsonFetch("/api/loom/personal-assets/analyze-pending", {
      method: "POST",
      body: JSON.stringify({}),
    });
  },
  lineage(): Promise<{ ok: boolean; lineage: LibraryGraphLineageData }> {
    return loomJsonFetch("/api/loom/personal-assets/lineage");
  },
  saveFromWorkspace(input: {
    agentId: string;
    path: string;
    name?: string | undefined;
  }): Promise<LoomPersonalAsset> {
    return loomJsonFetch("/api/loom/personal-assets/save-from-workspace", {
      method: "POST",
      body: JSON.stringify(input),
    });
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
      : lowerMime.startsWith("video/") || /\.(timeline|opencut)\.json$/i.test(lowerName)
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

export const loomDesignSystemsApi = {
  list(): Promise<DesignSystemListResponse> {
    return loomJsonFetch("/api/loom/design-systems");
  },
  get(id: string): Promise<{ ok: true; asset: DesignSystemAsset }> {
    return loomJsonFetch(`/api/loom/design-systems/${encodeURIComponent(id)}`);
  },
  extract(input: DesignSystemExtractInput): Promise<{ ok: true; asset: DesignSystemAsset }> {
    return loomJsonFetch("/api/loom/design-systems/extract", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  importMarkdown(input: DesignSystemImportInput): Promise<{ ok: true; asset: DesignSystemAsset }> {
    return loomJsonFetch("/api/loom/design-systems/import", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  patch(id: string, input: DesignSystemPatchInput): Promise<{ ok: true; asset: DesignSystemAsset }> {
    return loomJsonFetch(`/api/loom/design-systems/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },
  rollback(id: string, versionId: string): Promise<{ ok: true; asset: DesignSystemAsset }> {
    return loomJsonFetch(`/api/loom/design-systems/${encodeURIComponent(id)}/rollback`, {
      method: "POST",
      body: JSON.stringify({ versionId }),
    });
  },
  exportBundle(id: string): Promise<{ ok: true; bundle: DesignSystemExportBundle }> {
    return loomJsonFetch(`/api/loom/design-systems/${encodeURIComponent(id)}/export`);
  },
  remove(id: string, force = false): Promise<{ ok: true; deleted: boolean }> {
    const qs = force ? "?force=1" : "";
    return loomJsonFetch(`/api/loom/design-systems/${encodeURIComponent(id)}${qs}`, {
      method: "DELETE",
    });
  },
};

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
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return `/api/loom/inspiration/thumbs/gallery?url=${encodeURIComponent(trimmed)}`;
  }
  return trimmed;
}

export const loomInspirationApi = {
  searchGallery(input: PromptGallerySearchInput = {}): Promise<PromptGallerySearchResponse> {
    const params = new URLSearchParams();
    if (input.q) params.set("q", input.q);
    if (input.source) params.set("source", input.source);
    if (input.model) params.set("model", input.model);
    if (input.tag) params.set("tag", input.tag);
    if (input.purpose) params.set("purpose", input.purpose);
    if (input.style) params.set("style", input.style);
    if (input.aspect) params.set("aspect", input.aspect);
    if (input.sort) params.set("sort", input.sort);
    if (input.seed !== undefined) params.set("seed", String(input.seed));
    if (input.cursor) params.set("cursor", input.cursor);
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const qs = params.toString();
    return loomJsonFetch(`/api/loom/inspiration/gallery/search${qs ? `?${qs}` : ""}`);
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
  ): Promise<{ item: PromptGalleryItem | InspirationDetail["item"]; origin: "local" | "jimeng" }> {
    return loomJsonFetch(`/api/loom/inspiration/gallery/item/${encodeURIComponent(id)}`);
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
  searchBrandInspiration(input: WebInspirationQueryInput = {}): Promise<WebInspirationResponse> {
    const params = new URLSearchParams();
    if (input.category) params.set("category", input.category);
    if (input.style) params.set("style", input.style);
    if (input.sourceId) params.set("sourceId", input.sourceId);
    if (input.q) params.set("q", input.q);
    if (input.sort) params.set("sort", input.sort);
    if (input.seed !== undefined) params.set("seed", String(input.seed));
    if (input.offset !== undefined) params.set("offset", String(input.offset));
    if (input.limit !== undefined) params.set("limit", String(input.limit));
    const qs = params.toString();
    return loomJsonFetch(`/api/loom/inspiration/brand/search${qs ? `?${qs}` : ""}`);
  },
  refreshBrandInspiration(input: WebInspirationQueryInput = {}): Promise<WebInspirationResponse> {
    return loomJsonFetch("/api/loom/inspiration/brand/refresh", {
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
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface LoomCanvasTextJob {
  readonly id: string;
  readonly agentId: string;
  readonly outputKind: "text" | "storyboard";
  readonly status: "running" | "succeeded" | "failed";
  readonly content?: string;
  readonly error?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LoomCanvasTextGenerateInput {
  agentId: string;
  prompt: string;
  outputKind?: "text" | "storyboard";
  images?: Array<{ name?: string; mimeType?: string; base64: string }>;
}

export interface LoomCanvasArtifactJob {
  readonly id: string;
  readonly agentId: string;
  readonly format: "html" | "presentation";
  readonly outputPath: string;
  readonly status: "running" | "succeeded" | "failed";
  readonly phase?: "planning" | "generating" | "saving" | "done" | "failed";
  readonly detail?: string;
  readonly error?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LoomCanvasArtifactGenerateInput {
  agentId: string;
  prompt: string;
  format: "html" | "presentation";
  outputPath: string;
  sourcePath?: string;
  designSystemId?: string;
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
          outputKind: input.outputKind,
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
    },
  ): Promise<{ content: string }> => {
    const pollIntervalMs = options?.pollIntervalMs ?? 1_500;
    const maxWaitMs = options?.maxWaitMs ?? 210_000;
    const maxConsecutiveErrors = options?.maxConsecutiveErrors ?? 5;
    const deadline = Date.now() + maxWaitMs;
    let consecutiveErrors = 0;

    while (Date.now() < deadline) {
      if (options?.signal?.aborted) {
        throw new Error("已取消等待生成结果");
      }
      try {
        const { job } = await loomCanvasAiApi.getGenerateTextJob(agentId, jobId);
        consecutiveErrors = 0;
        if (job.status === "succeeded") {
          if (typeof job.content === "string" && job.content.trim()) {
            return { content: job.content };
          }
          throw new Error("AI 模型未返回有效内容");
        }
        if (job.status === "failed") {
          throw new Error(job.error || "生成失败，请重试");
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const isTerminal =
          /任务不存在|Unauthorized|Invalid agentId|生成失败|AI 模型未返回|后台服务已重启|请先在设置中|未登录/.test(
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

    throw new Error("服务响应超时，本次未扣除额度");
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
        throw new Error(job.error || "生成失败，请重试");
      }
      return await loomCanvasAiApi.pollGenerateTextJob(input.agentId, job.id, options);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/Loom API 404/.test(message)) {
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
          ...(input.designSystemId ? { designSystemId: input.designSystemId } : {}),
          images: input.images,
        }),
      },
      { retryTransientGateway: true },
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
  ): Promise<{ outputPath: string }> => {
    const pollIntervalMs = options?.pollIntervalMs ?? 1_500;
    const maxWaitMs = options?.maxWaitMs ?? 270_000;
    const maxConsecutiveErrors = options?.maxConsecutiveErrors ?? 5;
    const deadline = Date.now() + maxWaitMs;
    let consecutiveErrors = 0;
    let lastDetail: string | undefined;

    while (Date.now() < deadline) {
      if (options?.signal?.aborted) {
        throw new Error("已取消等待生成结果");
      }
      try {
        const { job } = await loomCanvasAiApi.getGenerateArtifactJob(agentId, jobId);
        consecutiveErrors = 0;
        if (job.status === "running") {
          if (job.detail && job.detail !== lastDetail) {
            lastDetail = job.detail;
            options?.onProgress?.(job);
          }
        } else if (job.status === "succeeded") {
          return { outputPath: job.outputPath };
        } else if (job.status === "failed") {
          throw new Error(job.error || "生成失败，请重试");
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const isTerminal =
          /任务不存在|Unauthorized|Invalid agentId|Invalid outputPath|Invalid sourcePath|生成失败|AI 未返回|AI 模型未返回|后台服务已重启|请先在设置中|未登录/.test(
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

    throw new Error("服务响应超时，本次未扣除额度");
  },
};

export function createRakazoLoomBackend(options: {
  getAgents: () => readonly { readonly id: string; readonly name: string }[];
}): LoomCanvasBackend {
  return {
    getCanvasState: (agentId, projectId) => {
      const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
      return loomJsonFetch(`/api/loom/agents/${encodeURIComponent(agentId)}/canvas/state${q}`);
    },
    getCanvasRevision: (agentId, projectId) => {
      const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
      return loomJsonFetch(`/api/loom/agents/${encodeURIComponent(agentId)}/canvas/revision${q}`);
    },
    patchCanvasState: (input) =>
      loomJsonFetch(`/api/loom/agents/${encodeURIComponent(input.agentId)}/canvas/state`, {
        method: "PATCH",
        body: JSON.stringify({
          ...(input.projectId ? { projectId: input.projectId } : {}),
          changes: input.changes,
          base: input.base,
          expectedRevision: input.expectedRevision,
        }),
      }),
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
    writeFile: (input) =>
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
      ),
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
            }),
          },
        );
        return res?.thumbnailUrl ? { thumbnailUrl: res.thumbnailUrl } : null;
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
    downloadFile: async ({ url, fileName }) => {
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error(`下载失败 (${res.status})`);
      const blob = await res.blob();
      triggerBrowserDownload(blob, fileName.split("/").at(-1) || "download");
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
    listPersonalAssets: async () => {
      const res = await loomJsonFetch<{
        assets: LoomPersonalAssetItem[];
        spaces: LoomPersonalAssetSpaceItem[];
      }>("/api/loom/personal-assets");
      return { assets: res.assets ?? [], spaces: res.spaces ?? [] };
    },
    createPersonalAsset: (input: {
      name: string;
      kind: LoomPersonalAssetKind;
      spaceId?: string;
      description?: string;
      style?: string;
      usage?: string;
      tags?: readonly string[];
      rating?: number;
      content?: string;
      base64?: string;
      filename?: string;
      mime?: string;
      source?: { url?: string; projectId?: string; filename?: string };
    }) =>
      loomJsonFetch<LoomPersonalAssetItem>("/api/loom/personal-assets", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    updatePersonalAsset: ({ id, patch }) =>
      loomJsonFetch<LoomPersonalAssetItem>(`/api/loom/personal-assets/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      }),
    deletePersonalAssets: async (ids) => {
      const res = await loomJsonFetch<{ deleted: string[] }>("/api/loom/personal-assets", {
        method: "DELETE",
        body: JSON.stringify({ ids }),
      });
      return { deletedIds: res.deleted ?? [] };
    },
    savePersonalAssetSpace: (input) =>
      loomJsonFetch<{ spaces: readonly LoomPersonalAssetSpaceItem[] }>(
        "/api/loom/personal-assets/spaces",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
      ),
    saveWorkspaceFileToPersonalAssets: (input) =>
      loomJsonFetch<LoomPersonalAssetItem>("/api/loom/personal-assets/save-from-workspace", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    usePersonalAssetInWorkspace: (input) =>
      loomJsonFetch<{ asset: LoomPersonalAssetItem; file: LoomCanvasFileInfo }>(
        "/api/loom/personal-assets/use-in-workspace",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
      ),
    collectorBrowserStreamUrl: "/api/loom/browser/sessions/collector/stream?mode=mobile",
    collectorBrowserGetState: () =>
      loomJsonFetch("/api/loom/browser/sessions/collector/state?mode=mobile"),
    collectorBrowserNavigate: (input) =>
      loomJsonFetch("/api/loom/browser/sessions/collector/navigate", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    collectorBrowserCapturePage: (input) =>
      loomJsonFetch("/api/loom/browser/sessions/collector/capture", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    collectorBrowserExtractPage: () =>
      loomJsonFetch("/api/loom/browser/sessions/collector/extract"),
    collectorBrowserSaveImage: (input) =>
      loomJsonFetch("/api/loom/browser/sessions/collector/save-image", {
        method: "POST",
        body: JSON.stringify(input),
      }),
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
}

export function createRakazoLoomPorts(backend: LoomCanvasBackend): {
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
    exportHtmlPdf: async ({ html }) => {
      const win = window.open("", "_blank");
      if (!win) return { saved: false };
      win.document.open();
      win.document.write(html);
      win.document.close();
      setTimeout(() => {
        win.focus();
        win.print();
      }, 300);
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
  };

  return { fileSyncPort, reasoningPort, presentationPort, videoPort };
}

export const loomWorkflowsApi = {
  list(): Promise<{ workflows: LoomWorkflowSummary[] }> {
    return loomJsonFetch("/api/loom/workflows");
  },
  get(id: string): Promise<{ workflow: LoomWorkflowDefinition; runs: LoomWorkflowRun[] }> {
    return loomJsonFetch(`/api/loom/workflows/${encodeURIComponent(id)}`);
  },
  create(input: LoomWorkflowCreateInput): Promise<{ workflow: LoomWorkflowDefinition }> {
    return loomJsonFetch("/api/loom/workflows", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  update(
    id: string,
    input: LoomWorkflowUpdateInput,
  ): Promise<{ workflow: LoomWorkflowDefinition }> {
    return loomJsonFetch(`/api/loom/workflows/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },
  remove(id: string): Promise<{ ok: boolean }> {
    return loomJsonFetch(`/api/loom/workflows/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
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
  return res.disabledByBot ?? {};
}

export const LOOM_NOTIFICATION_CHANNELS_QUERY_KEY = ["loom-notification-channels"] as const;

export const loomNotificationChannelsApi = {
  async list(): Promise<LoomNotificationChannel[]> {
    const res = await loomJsonFetch<{ channels: LoomNotificationChannel[] }>(
      "/api/loom/notification-channels",
    );
    return res.channels ?? [];
  },
  async create(input: LoomNotificationChannelCreateInput): Promise<LoomNotificationChannel> {
    const res = await loomJsonFetch<{ channel: LoomNotificationChannel }>(
      "/api/loom/notification-channels",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
    return res.channel;
  },
  async update(
    id: string,
    input: LoomNotificationChannelUpdateInput,
  ): Promise<LoomNotificationChannel> {
    const res = await loomJsonFetch<{ channel: LoomNotificationChannel }>(
      `/api/loom/notification-channels/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      },
    );
    return res.channel;
  },
  async remove(id: string): Promise<void> {
    await loomJsonFetch<{ ok: boolean }>(
      `/api/loom/notification-channels/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  },
  async test(id: string): Promise<LoomNotificationChannelTestResult> {
    return loomJsonFetch<LoomNotificationChannelTestResult>(
      `/api/loom/notification-channels/${encodeURIComponent(id)}/test`,
      { method: "POST" },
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

export interface LoomWorkspaceBrowserProfiles {
  isolationMode: "shared" | "per_bot";
  persistCookies: boolean;
  blockPopups: boolean;
}

export interface LoomWorkspaceSettings {
  personality: LoomWorkspacePersonality;
  botDefaults: LoomWorkspaceBotDefaults;
  browserProfiles: LoomWorkspaceBrowserProfiles;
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
  async getSettings(): Promise<LoomWorkspaceSettings> {
    const res = await loomJsonFetch<{ settings: LoomWorkspaceSettings }>(
      "/api/loom/settings/workspace",
    );
    return res.settings;
  },
  async saveSettings(patch: {
    personality?: Partial<LoomWorkspacePersonality>;
    botDefaults?: Partial<LoomWorkspaceBotDefaults>;
    browserProfiles?: Partial<LoomWorkspaceBrowserProfiles>;
  }): Promise<LoomWorkspaceSettings> {
    const res = await loomJsonFetch<{ settings: LoomWorkspaceSettings }>(
      "/api/loom/settings/workspace",
      {
        method: "PUT",
        body: JSON.stringify(patch),
      },
    );
    return res.settings;
  },
  async applyPersonality(): Promise<{ updatedCount: number }> {
    return loomJsonFetch<{ updatedCount: number }>(
      "/api/loom/settings/workspace/apply-personality",
      { method: "POST" },
    );
  },
  async getStorage(): Promise<LoomStorageSnapshot> {
    const res = await loomJsonFetch<{ snapshot: LoomStorageSnapshot }>(
      "/api/loom/settings/storage",
    );
    return res.snapshot;
  },
  async stopRun(input: { runId?: string; botId?: string }): Promise<{ stopped: boolean }> {
    return loomJsonFetch<{ stopped: boolean }>("/api/loom/settings/storage/stop-run", {
      method: "POST",
      body: JSON.stringify(input),
    });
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
  return loomJsonFetch<LoomOfficialSkillsCatalogResponse>(
    `/api/loom/official-skills/catalog${qs}`,
  );
}
