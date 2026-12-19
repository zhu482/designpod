import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoomMediaSecretCipher } from "@designpod/studio-engine/media/config-store";
import { LoomNotificationChannelStore } from "@designpod/studio-engine/notification-channels";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deliverRoutineNotificationChannel } from "../routines/routine-extras-store.js";
import { syncWarmAcpPoolWithConfigMtime } from "../runtime/acp/acp-runtime.js";
import { resolveInheritedMediaCredentials } from "./inherited-media-credentials.js";

function makeTempDir(label: string): string {
  const dir = join(
    tmpdir(),
    `loom-adapters-sync-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  mkdirSync(dir, { recursive: true });
  return dir;
}

function makeTestAesCipher(encryptionKey: string): LoomMediaSecretCipher {
  const key = createHash("sha256").update(encryptionKey).digest();
  return {
    canPersist: () => true,
    encrypt: (plaintext: string) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, encrypted]);
    },
    decrypt: (payload: Buffer) => {
      const iv = payload.subarray(0, 12);
      const tag = payload.subarray(12, 28);
      const data = payload.subarray(28);
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    },
  };
}

describe("P0-1 + P0-3: resolveInheritedMediaCredentials", () => {
  it("inherits active Chat API keys for matching media providers and skips disabled credentials", async () => {
    const dataDir = makeTempDir("inherited-creds");
    const engineDir = join(dataDir, "loom-engine");
    mkdirSync(engineDir, { recursive: true });
    writeFileSync(
      join(engineDir, "loom-cli-config.json"),
      JSON.stringify({ disabledCredentialIds: ["cred-disabled-openai"] }),
      "utf8",
    );

    const fakePrisma = {
      userModelCredential: {
        findMany: vi.fn(async () => [
          { id: "cred-disabled-openai", userId: "u1", provider: "openai", secretId: "sec-1" },
          { id: "cred-active-google", userId: "u1", provider: "google", secretId: "sec-2" },
          { id: "cred-active-xai", userId: "u1", provider: "xai", secretId: "sec-3" },
        ]),
      },
      secret: {
        findFirst: vi.fn(async ({ where }: { where: { id: string; userId: string } }) => {
          const map: Record<string, { id: string; ciphertext: string }> = {
            "sec-1": { id: "sec-1", ciphertext: "cipher-1" },
            "sec-2": { id: "sec-2", ciphertext: "cipher-2" },
            "sec-3": { id: "sec-3", ciphertext: "cipher-3" },
          };
          return map[where.id] ?? null;
        }),
      },
    };

    const fakeSecrets = {
      load: vi.fn(async (ref: string, _ctx: unknown) => {
        if (ref === "cipher-1") return JSON.stringify({ kind: "api_key", key: "sk-disabled" });
        if (ref === "cipher-2") return JSON.stringify({ kind: "api_key", key: "gemini-key-123" });
        if (ref === "cipher-3") return JSON.stringify({ kind: "api_key", key: "xai-key-456" });
        return "";
      }),
    };

    const inherited = await resolveInheritedMediaCredentials(
      fakePrisma as never,
      fakeSecrets as never,
      dataDir,
      "u1",
    );

    expect(inherited.openai).toBeUndefined();
    expect(inherited.nanobanana).toEqual({ apiKey: "gemini-key-123" });
    expect(inherited.grok).toEqual({ apiKey: "xai-key-456" });
  });
});

describe("P0-3: syncWarmAcpPoolWithConfigMtime", () => {
  it("invalidates warm ACP pool only when loom-cli-config.json mtime advances", () => {
    const first = syncWarmAcpPoolWithConfigMtime(1000);
    expect(typeof first).toBe("boolean");
    expect(syncWarmAcpPoolWithConfigMtime(1000)).toBe(false);
    expect(syncWarmAcpPoolWithConfigMtime(2000)).toBe(true);
    expect(syncWarmAcpPoolWithConfigMtime(2000)).toBe(false);
  });
});

describe("P0-4: deliverRoutineNotificationChannel", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("delivers routine output to a configured notification channel and rejects missing channels", async () => {
    const dataDir = makeTempDir("routine-notif");
    const engineDir = join(dataDir, "loom-engine");
    mkdirSync(engineDir, { recursive: true });
    const encKey = "test-routine-encryption-key-1234";
    const store = new LoomNotificationChannelStore(engineDir, makeTestAesCipher(encKey));
    const channel = store.create("space-1", {
      name: "Ops Webhook",
      provider: "webhook",
      webhookUrl: "https://hooks.example.test/ops",
    });

    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );

    const okResult = await deliverRoutineNotificationChannel({
      dataDir,
      encryptionKey: encKey,
      spaceId: "space-1",
      channelId: channel.id,
      title: "Morning Brief",
      message: "All systems green.",
      runId: "run-123",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(okResult).toEqual({ ok: true, channelName: "Ops Webhook" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://hooks.example.test/ops");

    const missingResult = await deliverRoutineNotificationChannel({
      dataDir,
      encryptionKey: encKey,
      spaceId: "space-1",
      channelId: "non-existent-id",
      title: "Morning Brief",
      message: "Hello",
      runId: "run-124",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(missingResult.ok).toBe(false);
  });
});
