import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import type { PublicBot } from "@designpod/contracts";
import { deadlineSignal, pollUntil } from "@designpod/core";
import { bestEffort } from "@designpod/logging";
import { sanitizeLoomSegment } from "@designpod/studio-engine/atomic-fs";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { BotAccess, BotCaller } from "../bot-access.js";
import { publicApiFailure } from "../bot-access.js";

export type McpTextBlock = { readonly type: "text"; readonly text: string };
export type McpImageBlock = {
  readonly type: "image";
  readonly data: string;
  readonly mimeType: string;
};
export type McpContentBlock = McpTextBlock | McpImageBlock;

export type McpToolResult = {
  content: McpContentBlock[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

/** Max raw bytes embedded inline as an MCP ImageContent block to protect LLM context windows. */
export const MAX_INLINE_IMAGE_BYTES = 512 * 1024;

/** Max UTF-8 characters returned by a single file read before truncating with an offset hint. */
export const MAX_READ_FILE_CHARS = 60_000;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function cleanStr(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export function okResult(
  payload: Record<string, unknown>,
  images?: readonly McpImageBlock[],
): McpToolResult {
  const content: McpContentBlock[] = [{ type: "text", text: JSON.stringify(payload) }];
  if (images && images.length > 0) {
    content.push(...images);
  }
  return { content, structuredContent: payload };
}

export function errResult(message: string, nextStepHint?: string): McpToolResult {
  const fullMessage = nextStepHint ? `${message} ${nextStepHint}` : message;
  const payload = { ok: false, error: fullMessage };
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

/** Runs an action whose ClientError/ORPCError refusals become recoverable MCP tool errors. */
export async function answerMcp(run: () => Promise<McpToolResult>): Promise<McpToolResult> {
  try {
    return await run();
  } catch (error) {
    const failure = publicApiFailure(error);
    if (failure) return errResult(failure.message);
    return errResult(error instanceof Error ? error.message : String(error));
  }
}

export interface ResolvedMcpScope {
  readonly spaceId: string;
  readonly spaceKey: string;
  readonly agentId: string;
  readonly agentKey: string;
  readonly compositeKey: string;
  readonly spaces: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly bots: ReadonlyArray<PublicBot>;
}

/**
 * Resolves and authorizes the caller's target Space and Agent scope.
 * Refuses any requested `space_id` the caller does not belong to with an actionable hint.
 */
export async function resolveMcpScope(
  access: BotAccess,
  caller: BotCaller,
  requested?: { readonly spaceId?: string | undefined; readonly agentId?: string | undefined },
): Promise<ResolvedMcpScope | { readonly error: string }> {
  const [rawSpaces, rawBots] = await Promise.all([
    access.listSpaces
      ? bestEffort("mcp resolveScope listSpaces", access.listSpaces(caller))
      : Promise.resolve(undefined),
    bestEffort("mcp resolveScope listBots", access.listBots(caller)),
  ]);
  const spaces = rawSpaces ?? [];
  const bots: PublicBot[] = rawBots ?? [];

  const knownSpaces: Array<{ id: string; name: string }> =
    spaces.length > 0
      ? spaces
      : [
          ...new Map(
            bots
              .filter((b) => Boolean(b.space?.id))
              .map((b) => [b.space.id, { id: b.space.id, name: b.space.name }]),
          ).values(),
        ];

  const requestedSpace = cleanStr(requested?.spaceId);
  let resolvedSpaceId: string;
  if (requestedSpace) {
    if (knownSpaces.length > 0 && !knownSpaces.some((s) => s.id === requestedSpace)) {
      return {
        error: `Space "${requestedSpace}" was not found or is not accessible. Call designpod_workspace(action="list_spaces") first to get a valid space_id.`,
      };
    }
    resolvedSpaceId = requestedSpace;
  } else {
    resolvedSpaceId = knownSpaces[0]?.id ?? bots[0]?.space?.id ?? "default";
  }

  const botsInSpace = bots.filter((b) => b.space?.id === resolvedSpaceId);
  const requestedAgent = cleanStr(requested?.agentId);
  let resolvedAgentId: string;
  if (requestedAgent) {
    const matched =
      botsInSpace.find(
        (b) => b.id === requestedAgent || b.name.toLowerCase() === requestedAgent.toLowerCase(),
      ) ??
      bots.find(
        (b) => b.id === requestedAgent || b.name.toLowerCase() === requestedAgent.toLowerCase(),
      );
    resolvedAgentId = matched?.id ?? requestedAgent;
  } else {
    resolvedAgentId = botsInSpace[0]?.id ?? bots[0]?.id ?? "default";
  }

  const spaceKey = sanitizeLoomSegment(resolvedSpaceId) || "default";
  const agentKey = sanitizeLoomSegment(resolvedAgentId) || "default";
  return {
    spaceId: resolvedSpaceId,
    spaceKey,
    agentId: resolvedAgentId,
    agentKey,
    compositeKey: `${spaceKey}::${agentKey}`,
    spaces: knownSpaces,
    bots,
  };
}

function imageMimeFromPath(filePath: string): string | null {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return null;
}

/**
 * Reads an image file from the canvas workspace and returns an MCP ImageContent block if it fits
 * inside `MAX_INLINE_IMAGE_BYTES`. Oversized files degrade gracefully so context never blows up.
 */
export async function readWorkspaceImagePreview(
  canvasStore: LoomCanvasStore,
  compositeKey: string,
  relPath: string,
): Promise<{ readonly block?: McpImageBlock; readonly omittedReason?: string }> {
  const mime = imageMimeFromPath(relPath);
  if (!mime) return {};
  try {
    const resolved = await canvasStore.resolveSafeFilePath(compositeKey, relPath);
    const bytes = await readFile(resolved);
    if (bytes.byteLength === 0) return {};
    if (bytes.byteLength > MAX_INLINE_IMAGE_BYTES) {
      return {
        omittedReason: `Image (${Math.round(bytes.byteLength / 1024)} KB) exceeds inline preview cap (${Math.round(MAX_INLINE_IMAGE_BYTES / 1024)} KB); use filePath to access full resolution.`,
      };
    }
    return {
      block: {
        type: "image",
        data: bytes.toString("base64"),
        mimeType: mime,
      },
    };
  } catch {
    return {};
  }
}

/** Reads an image asset from Personal Library and returns an MCP ImageContent block if compact. */
export function readLibraryImagePreview(
  store: LoomPersonalAssetStore,
  assetId: string,
): { readonly block?: McpImageBlock; readonly omittedReason?: string } {
  try {
    const { version, bytes } = store.content(assetId);
    const mime = version.mime.toLowerCase();
    if (!mime.startsWith("image/") || mime === "image/svg+xml") return {};
    if (bytes.byteLength === 0) return {};
    if (bytes.byteLength > MAX_INLINE_IMAGE_BYTES) {
      return {
        omittedReason: `Image (${Math.round(bytes.byteLength / 1024)} KB) exceeds inline preview cap (${Math.round(MAX_INLINE_IMAGE_BYTES / 1024)} KB).`,
      };
    }
    return {
      block: {
        type: "image",
        data: bytes.toString("base64"),
        mimeType: mime,
      },
    };
  } catch {
    return {};
  }
}

/** Polls an async operation using `@designpod/core` `pollUntil` until done or `waitSeconds` expires. */
export async function waitBrieflyUntil<T>(
  check: () => Promise<T | undefined>,
  waitSeconds: number,
  parentSignal: AbortSignal,
  intervalMs = 600,
): Promise<T | undefined> {
  if (waitSeconds <= 0) return check();
  const timeoutMs = waitSeconds * 1000;
  const signal = deadlineSignal(timeoutMs, parentSignal);
  try {
    return await pollUntil(check, {
      intervalMs,
      timeoutMs,
      signal,
      onTimeout: () => undefined,
    });
  } catch (error) {
    if (signal.aborted) return undefined;
    throw error;
  }
}
