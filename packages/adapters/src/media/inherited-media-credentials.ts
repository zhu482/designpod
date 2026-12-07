import type { LoomMediaProviderId } from "@loom/contracts/ipc";
import type { ExternalMediaProviderCredential } from "@loom/engine/media/config-store";
import { readDisabledCredentialIdsFromDisk } from "@loom/engine/workspace-settings-reader";
import type { SecretStore } from "@opendesignbot/adapter-kit";
import { canonicalPiProviderId } from "@opendesignbot/contracts";
import type { PrismaClient } from "@opendesignbot/db";
import { parseModelSecret } from "../models/model-secret.js";
import { loadStoredModelSecret } from "../models/model-selection.js";

/**
 * Maps Rakazo chat provider IDs (stored in Prisma `UserModelCredential`) to their matching Loom
 * media provider IDs so an API key entered once in Chat Providers is immediately usable by the
 * Image / Video / Music media engine without re-entering it.
 */
const CHAT_PROVIDER_TO_LOOM_MEDIA: Readonly<Record<string, LoomMediaProviderId>> = {
  openai: "openai",
  google: "nanobanana",
  gemini: "nanobanana",
  openrouter: "openrouter",
  minimax: "minimax",
  xai: "grok",
  grok: "grok",
  volcengine: "volcengine",
  ark: "volcengine",
  dashscope: "dashscope",
  siliconflow: "siliconflow",
};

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
    rows = await prisma.userModelCredential.findMany({
      ...(userId ? { where: { userId } } : {}),
      select: { id: true, userId: true, provider: true, secretId: true },
      orderBy: [{ updatedAt: "desc" }],
    });
  } catch {
    return {};
  }

  const out: Partial<Record<LoomMediaProviderId, ExternalMediaProviderCredential>> = {};
  for (const row of rows) {
    if (disabledIds.has(row.id)) continue;
    const rawProvider = row.provider.trim().toLowerCase();
    const canonical = canonicalPiProviderId(row.provider).toLowerCase();
    const mediaProvider =
      CHAT_PROVIDER_TO_LOOM_MEDIA[rawProvider] ?? CHAT_PROVIDER_TO_LOOM_MEDIA[canonical];
    if (!mediaProvider || out[mediaProvider]) continue;

    try {
      const loaded = await loadStoredModelSecret(prisma, secretStore, row.userId, row.secretId);
      if (loaded.status !== "loaded") continue;
      const parsed = parseModelSecret(loaded.plaintext);
      if (parsed.kind === "api_key" && parsed.key.trim()) {
        out[mediaProvider] = { apiKey: parsed.key.trim() };
      } else if (parsed.kind === "openai_compatible" && parsed.apiKey?.trim()) {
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
