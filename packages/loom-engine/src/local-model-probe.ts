import type {
  LoomLocalModelProbeResponse,
  LoomLocalModelServerId,
  LoomLocalModelServerProbeResult,
} from "@designpod/canvas-contracts/ipc";

interface LocalServerCandidate {
  readonly id: LoomLocalModelServerId;
  readonly name: string;
  readonly port: number;
  readonly supportsOllamaTags?: boolean;
}

const LOCAL_SERVER_CANDIDATES: readonly LocalServerCandidate[] = [
  { id: "ollama-local", name: "Ollama (本地)", port: 11434, supportsOllamaTags: true },
  { id: "lm-studio", name: "LM Studio (本地)", port: 1234 },
  { id: "vllm-local", name: "vLLM (本地)", port: 8000 },
];

const DEFAULT_TIMEOUT_MS = 1200;
const MAX_MODELS_PER_SERVER = 50;

function resolveProbeHost(): string {
  const override = process.env.DESIGNPOD_LOOPBACK_HOST?.trim();
  if (override && /^[a-zA-Z0-9._:-]+$/.test(override)) {
    return override;
  }
  return "127.0.0.1";
}

function parseOpenAiModelList(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const rows = (payload as { data?: unknown }).data;
  if (!Array.isArray(rows)) return [];
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const id = (row as { id?: unknown }).id;
    if (typeof id === "string" && id.trim()) {
      ids.add(id.trim());
    }
  }
  return [...ids].slice(0, MAX_MODELS_PER_SERVER);
}

function parseOllamaTags(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const rows = (payload as { models?: unknown }).models;
  if (!Array.isArray(rows)) return [];
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const name =
      (row as { name?: unknown; model?: unknown }).name ?? (row as { model?: unknown }).model;
    if (typeof name === "string" && name.trim()) {
      ids.add(name.trim());
    }
  }
  return [...ids].slice(0, MAX_MODELS_PER_SERVER);
}

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; json?: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, status: response.status };
    }
    const json: unknown = await response.json().catch(() => undefined);
    return { ok: true, status: response.status, json };
  } finally {
    clearTimeout(timer);
  }
}

async function probeSingleServer(
  candidate: LocalServerCandidate,
  probeHost: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<LoomLocalModelServerProbeResult> {
  const canonicalBaseUrl = `http://${probeHost}:${candidate.port}/v1`;
  const probeOrigin = `http://${probeHost}:${candidate.port}`;
  const startedAt = Date.now();

  try {
    const modelsRes = await fetchJsonWithTimeout(`${probeOrigin}/v1/models`, fetchImpl, timeoutMs);
    if (modelsRes.ok) {
      const models = parseOpenAiModelList(modelsRes.json);
      if (models.length > 0 || !candidate.supportsOllamaTags) {
        return {
          id: candidate.id,
          name: candidate.name,
          baseUrl: canonicalBaseUrl,
          reachable: true,
          models,
          latencyMs: Date.now() - startedAt,
        };
      }
    }

    if (candidate.supportsOllamaTags) {
      const tagsRes = await fetchJsonWithTimeout(`${probeOrigin}/api/tags`, fetchImpl, timeoutMs);
      if (tagsRes.ok) {
        return {
          id: candidate.id,
          name: candidate.name,
          baseUrl: canonicalBaseUrl,
          reachable: true,
          models: parseOllamaTags(tagsRes.json),
          latencyMs: Date.now() - startedAt,
        };
      }
    }

    return {
      id: candidate.id,
      name: candidate.name,
      baseUrl: canonicalBaseUrl,
      reachable: false,
      models: [],
      error: modelsRes.status ? `服务返回状态码 ${modelsRes.status}` : "未检测到运行中的本地服务",
    };
  } catch (error) {
    const isTimeout = error instanceof Error && error.name === "AbortError";
    return {
      id: candidate.id,
      name: candidate.name,
      baseUrl: canonicalBaseUrl,
      reachable: false,
      models: [],
      error: isTimeout ? "探测超时" : "未检测到运行中的本地服务",
    };
  }
}

/**
 * Probes standard local OpenAI-compatible inference endpoints (Ollama, LM Studio, vLLM)
 * on loopback without accepting arbitrary user URLs (SSRF-safe).
 */
export async function probeLocalModelServers(options?: {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<LoomLocalModelProbeResponse> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = Math.max(200, Math.min(5000, options?.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const probeHost = resolveProbeHost();
  const servers = await Promise.all(
    LOCAL_SERVER_CANDIDATES.map((candidate) =>
      probeSingleServer(candidate, probeHost, fetchImpl, timeoutMs),
    ),
  );
  return {
    scannedAt: new Date().toISOString(),
    servers,
  };
}
