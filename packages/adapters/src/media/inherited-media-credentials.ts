import type { SecretStore } from "@designpod/adapter-kit";
import type { LoomMediaProviderId } from "@designpod/canvas-contracts/ipc";
import { canonicalPiProviderId } from "@designpod/contracts";
import type { PrismaClient } from "@designpod/db";
import { runAsSystem } from "@designpod/db";
import type { ExternalMediaProviderCredential } from "@designpod/studio-engine/media/config-store";
import { readDisabledCredentialIdsFromDisk } from "@designpod/studio-engine/workspace-settings-reader";
import { parseModelSecret } from "../models/model-secret.js";
import { loadStoredModelSecret } from "../models/model-selection.js";

/**
 * Maps DesignPod chat provider IDs (stored in Prisma `UserModelCredential`) to their matching Loom
 * media provider IDs so an API key entered once in Chat Providers is immediately usable by the
 * Image / Video / Music media engine without re-entering it.
 */
const CHAT_PROVIDER_TO_LOOM_MEDIA: Readonly<Record<string, LoomMediaProviderId>> = {
  openai: "openai",
  google: "nanobanana",
  "google-ai": "nanobanana",
  "google-gemini": "nanobanana",
  gemini: "nanobanana",
  openrouter: "openrouter",
  minimax: "minimax",
  xai: "grok",
  grok: "grok",
  volcengine: "volcengine",
  "volcengine-ark": "volcengine",
  ark: "volcengine",
  bytedance: "volcengine",
  doubao: "volcengine",
  dashscope: "dashscope",
  bailian: "dashscope",
  qwen: "dashscope",
  alibaba: "dashscope",
  siliconflow: "siliconflow",
  fal: "fal",
  replicate: "replicate",
  bfl: "bfl",
  ideogram: "ideogram",
  recraft: "recraft",
  kling: "kling",
  runway: "runway",
  luma: "luma",
  vidu: "vidu",
  elevenlabs: "elevenlabs",
};

function inferMediaProviderFromBaseUrl(baseUrl?: string): LoomMediaProviderId | undefined {
  if (!baseUrl?.trim()) return undefined;
  let host = "";
  try {
    host = new URL(baseUrl.trim()).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  if (host === "api.openai.com" || host.endsWith(".openai.com")) return "openai";
  if (host === "openrouter.ai" || host.endsWith(".openrouter.ai")) return "openrouter";
  if (host.includes("volces.com") || host.includes("volcengine.com")) return "volcengine";
  if (host.includes("dashscope.aliyuncs.com") || host.includes("dashscope-intl.aliyuncs.com")) {
    return "dashscope";
  }
  if (host.includes("siliconflow.cn") || host.includes("siliconflow.com")) return "siliconflow";
  if (host === "api.x.ai" || host.endsWith(".x.ai")) return "grok";
  if (host.includes("minimax.io") || host.includes("minimaxi.com")) return "minimax";
  if (host.includes("generativelanguage.googleapis.com")) return "nanobanana";
  if (host.endsWith("fal.run") || host.endsWith("fal.ai")) return "fal";
  if (host.endsWith("replicate.com")) return "replicate";
  if (host.endsWith("bfl.ai") || host.endsWith("bfl.ml")) return "bfl";
  if (host.endsWith("ideogram.ai")) return "ideogram";
  if (host.endsWith("recraft.ai")) return "recraft";
  if (host.endsWith("runwayml.com")) return "runway";
  if (host.endsWith("lumalabs.ai")) return "luma";
  if (host.endsWith("vidu.cn") || host.endsWith("vidu.com")) return "vidu";
  if (host.endsWith("elevenlabs.io")) return "elevenlabs";
  return undefined;
}

export async function resolveInheritedMediaCredentials(
  prisma: Pick<PrismaClient, "userModelCredential" | "secret"> | undefined,
  secretStore: Pick<SecretStore, "load"> | undefined,
  dataDir?: string,
  userId?: string,
): Promise<Partial<Record<LoomMediaProviderId, ExternalMediaProviderCredential>>> {
  if (!prisma || !secretStore) return {};
  const disabledIds = readDisabledCredentialIdsFromDisk(dataDir);
  let rows: Array<{ id: string; userId: string; provider: string; secretId: string }>;
  try {
    rows = await runAsSystem("resolve inherited media credentials from user model keys", () =>
      prisma.userModelCredential.findMany({
        ...(userId ? { where: { userId } } : {}),
        select: { id: true, userId: true, provider: true, secretId: true },
        orderBy: [{ updatedAt: "desc" }],
      }),
    );
  } catch {
    return {};
  }

  const out: Partial<Record<LoomMediaProviderId, ExternalMediaProviderCredential>> = {};
  for (const row of rows) {
    if (disabledIds.has(row.id)) continue;
    const rawProvider = row.provider.trim().toLowerCase();
    const canonical = canonicalPiProviderId(row.provider).toLowerCase();
    const directMediaProvider =
      CHAT_PROVIDER_TO_LOOM_MEDIA[rawProvider] ?? CHAT_PROVIDER_TO_LOOM_MEDIA[canonical];
    const mayInferFromUrl =
      !directMediaProvider &&
      (rawProvider === "openai-compatible" ||
        rawProvider === "openai_compatible" ||
        rawProvider === "custom");
    if (!directMediaProvider && !mayInferFromUrl) continue;
    if (directMediaProvider && out[directMediaProvider]) continue;

    try {
      const loaded = await runAsSystem("load inherited media provider secret", () =>
        loadStoredModelSecret(prisma, secretStore, row.userId, row.secretId),
      );
      if (loaded.status !== "loaded") continue;
      const parsed = parseModelSecret(loaded.plaintext);
      if (parsed.kind === "api_key" && parsed.key.trim()) {
        if (!directMediaProvider) continue;
        out[directMediaProvider] = { apiKey: parsed.key.trim() };
      } else if (parsed.kind === "openai_compatible" && parsed.apiKey?.trim()) {
        const mediaProvider = directMediaProvider ?? inferMediaProviderFromBaseUrl(parsed.baseUrl);
        if (!mediaProvider || out[mediaProvider]) continue;
        out[mediaProvider] = {
          apiKey: parsed.apiKey.trim(),
          ...(parsed.baseUrl?.trim() ? { baseUrl: parsed.baseUrl.trim() } : {}),
        };
      }
    } catch {
      // Skip unreadable/corrupt secrets cleanly without blocking other providers.
    }
  }
  return out;
}
