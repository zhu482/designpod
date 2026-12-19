import type { SecretStore } from "@designpod/adapter-kit";
import type { LoomMediaProviderId } from "@designpod/canvas-contracts/ipc";
import { canonicalPiProviderId } from "@designpod/contracts";
import type { PrismaClient } from "@designpod/db";
import { currentDbContext, runAsSystem } from "@designpod/db";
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
  const matchesDomain = (domain: string): boolean => host === domain || host.endsWith(`.${domain}`);
  if (matchesDomain("openai.com")) return "openai";
  if (matchesDomain("openrouter.ai")) return "openrouter";
  if (matchesDomain("volces.com") || matchesDomain("volcengine.com")) return "volcengine";
  if (matchesDomain("dashscope.aliyuncs.com") || matchesDomain("dashscope-intl.aliyuncs.com")) {
    return "dashscope";
  }
  if (matchesDomain("siliconflow.cn") || matchesDomain("siliconflow.com")) return "siliconflow";
  if (matchesDomain("x.ai")) return "grok";
  if (matchesDomain("minimax.io") || matchesDomain("minimaxi.com")) return "minimax";
  if (matchesDomain("generativelanguage.googleapis.com")) return "nanobanana";
  if (matchesDomain("fal.run") || matchesDomain("fal.ai")) return "fal";
  if (matchesDomain("replicate.com")) return "replicate";
  if (matchesDomain("bfl.ai") || matchesDomain("bfl.ml")) return "bfl";
  if (matchesDomain("ideogram.ai")) return "ideogram";
  if (matchesDomain("recraft.ai")) return "recraft";
  if (matchesDomain("runwayml.com")) return "runway";
  if (matchesDomain("lumalabs.ai")) return "luma";
  if (matchesDomain("vidu.cn") || matchesDomain("vidu.com")) return "vidu";
  if (matchesDomain("elevenlabs.io")) return "elevenlabs";
  return undefined;
}

export async function resolveInheritedMediaCredentials(
  prisma: Pick<PrismaClient, "userModelCredential" | "secret"> | undefined,
  secretStore: Pick<SecretStore, "load"> | undefined,
  dataDir?: string,
  userId?: string,
): Promise<Partial<Record<LoomMediaProviderId, ExternalMediaProviderCredential>>> {
  if (!prisma || !secretStore) return {};
  const ctx = currentDbContext();
  const effectiveUserId = userId?.trim() || (ctx?.kind === "tenant" ? ctx.userId : undefined);
  if (!effectiveUserId) return {};
  const disabledIds = readDisabledCredentialIdsFromDisk(dataDir);
  let rows: Array<{ id: string; userId: string; provider: string; secretId: string }>;
  try {
    rows = await runAsSystem("resolve inherited media credentials from user model keys", () =>
      prisma.userModelCredential.findMany({
        where: { userId: effectiveUserId },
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
