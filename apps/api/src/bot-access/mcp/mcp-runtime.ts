import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  LoomWorkflowRun,
  LoomWorkflowRunOrigin,
} from "@designpod/canvas-contracts/workflow-graph";
import type { LoomLocale } from "@designpod/studio-engine";
import { sanitizeLoomSegment } from "@designpod/studio-engine/atomic-fs";
import { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import type { ExtractDesignSystemResult } from "@designpod/studio-engine/design-system";
import {
  extractDesignSystemAsset,
  LoomDesignSystemStore,
} from "@designpod/studio-engine/design-system";
import { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import type { LoomMediaSecretCipher } from "@designpod/studio-engine/media/config-store";
import { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";
import type { MountedLoomHandles } from "../../loom/loom-routes.js";

export interface DesignPodMcpRuntime {
  readonly dataDir: string;
  readonly engineDataRoot: string;
  readonly canvasStore: LoomCanvasStore;
  readonly mediaService: LoomMediaService;
  readonly ensureMediaReady: () => Promise<void>;
  readonly inspirationService: LoomInspirationService;
  readonly getPersonalAssetStore: (spaceId: string) => LoomPersonalAssetStore;
  readonly getDesignSystemStore: (spaceId: string) => LoomDesignSystemStore;
  readonly getWorkflowStore: (spaceId: string) => LoomWorkflowStore;
  readonly startWorkflowRun?: (input: {
    spaceId: string;
    userId: string;
    workflowId: string;
    triggerInput?: string;
    agentId?: string;
    origin?: LoomWorkflowRunOrigin;
    locale?: LoomLocale;
  }) => { id: string; workflowName: string } | null;
  readonly cancelWorkflowRun?: (spaceId: string, runId: string) => LoomWorkflowRun | null;
  readonly extractDesignSystem: (input: {
    spaceId: string;
    userId: string;
    url: string;
    name?: string | undefined;
    captureMode?: "quick" | "deep" | undefined;
    locale?: LoomLocale | undefined;
  }) => Promise<ExtractDesignSystemResult>;
  readonly dispose?: () => void;
}

function createFallbackCipher(seed: string): LoomMediaSecretCipher {
  const key = createHash("sha256")
    .update(seed || "designpod-mcp-fallback-key")
    .digest();
  return {
    canPersist: () => true,
    encrypt: (plaintext: string) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, enc]);
    },
    decrypt: (payload: Buffer) => {
      if (payload.length < 28) throw new Error("Invalid encrypted secret payload");
      const iv = payload.subarray(0, 12);
      const tag = payload.subarray(12, 28);
      const body = payload.subarray(28);
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
    },
  };
}

function sanitizeSpaceKey(spaceId: string): string {
  return sanitizeLoomSegment(spaceId) || "default";
}

/**
 * Wraps the process-wide `MountedLoomHandles` so HTTP MCP requests reuse the exact same
 * CanvasStore (live WebSocket revision pushes), MediaService (inherited credentials),
 * InspirationService, and cached SQLite stores with zero per-request handle leaks.
 */
export function createMcpRuntimeFromHandles(
  dataDir: string,
  handles: MountedLoomHandles,
): DesignPodMcpRuntime {
  return {
    dataDir: resolve(dataDir),
    engineDataRoot: handles.engineDataRoot,
    canvasStore: handles.canvasStore,
    mediaService: handles.mediaService,
    ensureMediaReady: () => handles.mediaReady,
    inspirationService: handles.inspirationService,
    getPersonalAssetStore: handles.getPersonalAssetStore,
    getDesignSystemStore: handles.getDesignSystemStore,
    getWorkflowStore: handles.getWorkflowStore,
    startWorkflowRun: handles.startWorkflowRun,
    cancelWorkflowRun: handles.cancelWorkflowRun,
    extractDesignSystem: handles.extractDesignSystem,
  };
}

/**
 * Lightweight standalone runtime used when `mountMcpRoute` is mounted in tests without a full
 * `MountedLoomHandles` instance. Holds cached stores for the lifetime of the mounted route and
 * exposes `dispose()` for clean teardown.
 */
export function createFallbackMcpRuntime(dataDir: string): DesignPodMcpRuntime {
  const dataRoot = resolve(dataDir);
  const workspacesRoot = resolve(dataRoot, "loom-workspaces");
  const engineDataRoot = resolve(dataRoot, "loom-engine");
  mkdirSync(workspacesRoot, { recursive: true });
  mkdirSync(engineDataRoot, { recursive: true });

  const canvasStore = new LoomCanvasStore((compositeKey: string) => {
    const sep = compositeKey.indexOf("::");
    if (sep <= 0) return null;
    const sp = sanitizeLoomSegment(compositeKey.slice(0, sep));
    const ag = sanitizeLoomSegment(compositeKey.slice(sep + 2));
    if (!sp || !ag) return null;
    const dir = join(workspacesRoot, sp, ag);
    mkdirSync(dir, { recursive: true });
    return dir;
  });

  const cipher = createFallbackCipher(process.env.DESIGNPOD_ENCRYPTION_KEY ?? "");
  const mediaService = new LoomMediaService(engineDataRoot, cipher, canvasStore);
  let mediaInitPromise: Promise<void> | null = null;
  const ensureMediaReady = async (): Promise<void> => {
    if (!mediaInitPromise) {
      mediaInitPromise = mediaService.init().then(
        () => undefined,
        () => undefined,
      );
    }
    return mediaInitPromise;
  };

  const personalAssetStores = new Map<string, LoomPersonalAssetStore>();
  const getPersonalAssetStore = (spaceId: string): LoomPersonalAssetStore => {
    const key = sanitizeSpaceKey(spaceId);
    let store = personalAssetStores.get(key);
    if (!store) {
      store = new LoomPersonalAssetStore(join(engineDataRoot, "personal-assets", key));
      personalAssetStores.set(key, store);
    }
    return store;
  };

  const designSystemStores = new Map<string, LoomDesignSystemStore>();
  const getDesignSystemStore = (spaceId: string): LoomDesignSystemStore => {
    const key = sanitizeSpaceKey(spaceId);
    let store = designSystemStores.get(key);
    if (!store) {
      store = new LoomDesignSystemStore(join(engineDataRoot, "design-systems", key));
      designSystemStores.set(key, store);
    }
    return store;
  };

  const workflowStores = new Map<string, LoomWorkflowStore>();
  const getWorkflowStore = (spaceId: string): LoomWorkflowStore => {
    const key = sanitizeSpaceKey(spaceId);
    let store = workflowStores.get(key);
    if (!store) {
      store = new LoomWorkflowStore(join(engineDataRoot, "workflows", key), {
        recoverOnOpen: false,
      });
      workflowStores.set(key, store);
    }
    return store;
  };

  const repoResourcesDir = resolve(import.meta.dirname, "../../../../../resources");
  const cwdResourcesDir = resolve(process.cwd(), "resources");
  const resourcesDir = existsSync(join(repoResourcesDir, "inspiration"))
    ? repoResourcesDir
    : existsSync(join(cwdResourcesDir, "inspiration"))
      ? cwdResourcesDir
      : repoResourcesDir;
  const inspirationService = new LoomInspirationService(engineDataRoot, { resourcesDir });

  return {
    dataDir: dataRoot,
    engineDataRoot,
    canvasStore,
    mediaService,
    ensureMediaReady,
    inspirationService,
    getPersonalAssetStore,
    getDesignSystemStore,
    getWorkflowStore,
    extractDesignSystem: async (input) => {
      const spaceKey = sanitizeSpaceKey(input.spaceId);
      const store = getDesignSystemStore(spaceKey);
      return extractDesignSystemAsset({
        store,
        engineDataRoot,
        spaceKey,
        input: {
          mode: "url",
          url: input.url,
          ...(input.name ? { name: input.name } : {}),
          ...(input.captureMode ? { captureMode: input.captureMode } : {}),
        },
        locale: input.locale ?? "en",
        browserActor: "user",
      });
    },
    dispose: () => {
      for (const store of personalAssetStores.values()) {
        try {
          store.close();
        } catch {
          // Ignore close errors during teardown.
        }
      }
      personalAssetStores.clear();
      for (const store of workflowStores.values()) {
        try {
          store.close();
        } catch {
          // Ignore close errors during teardown.
        }
      }
      workflowStores.clear();
      designSystemStores.clear();
      try {
        inspirationService.close();
      } catch {
        // Ignore close errors during teardown.
      }
    },
  };
}
