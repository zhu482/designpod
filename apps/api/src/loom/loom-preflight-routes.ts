import { join } from "node:path";
import {
  evaluateWebpagePreflight,
  isOpenUiPreflightExperimentActive,
} from "@designpod/adapters/loom-artifact-engine";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import type { Actor } from "@designpod/contracts";
import type { PrismaClient, ThreadEvents } from "@designpod/db";
import { appendEventInTransaction, changeMessageBlocks, withTransactionRetry } from "@designpod/db";
import { bestEffort } from "@designpod/logging";
import { resolveUpstreamDesignSystemFromCanvasState } from "@designpod/studio-engine/canvas-context";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { parseReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import type { Context, Hono } from "hono";
import * as z from "zod";

export interface MountLoomPreflightRoutesDeps {
  readonly engineDataRoot: string;
  readonly canvasStore: LoomCanvasStore;
  readonly requireActor: (c: Context) => Promise<Actor | null>;
  readonly prisma?: PrismaClient | undefined;
  readonly events?: ThreadEvents | undefined;
}

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;

function sanitizeSegment(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "." || trimmed === ".." || !SAFE_SEGMENT_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

const EvaluatePreflightBodySchema = z.object({
  prompt: z.string().trim().min(1).max(8_000),
  title: z.string().trim().max(160).optional(),
  projectId: z.string().trim().max(128).optional(),
  outputPath: z.string().trim().max(260).optional(),
  hasExistingHtml: z.boolean().optional(),
  editMode: z.string().trim().max(40).optional(),
  designSystemId: z.string().trim().max(160).optional(),
  hasExplicitInspirationIds: z.boolean().optional(),
  hasUserReferenceImages: z.boolean().optional(),
  referenceStrategy: z.string().trim().max(40).optional(),
  skipPreflight: z.boolean().optional(),
  habitsDisablePreflight: z.boolean().optional(),
  cardId: z.string().trim().max(128).optional(),
});

const RecordPreflightStateBodySchema = z.object({
  messageId: z.string().trim().min(1).max(128),
  status: z.enum(["submitted", "dismissed"]),
  summary: z.string().trim().max(1_000).optional(),
  resultCardId: z.string().trim().max(128).optional(),
});

export function mountLoomPreflightRoutes(app: Hono, deps: MountLoomPreflightRoutesDeps): void {
  const dsStores = new Map<string, LoomDesignSystemStore>();
  const personalStores = new Map<string, LoomPersonalAssetStore>();

  const getDsStore = (spaceKey: string): LoomDesignSystemStore => {
    let store = dsStores.get(spaceKey);
    if (!store) {
      store = new LoomDesignSystemStore(join(deps.engineDataRoot, "design-systems", spaceKey));
      dsStores.set(spaceKey, store);
    }
    return store;
  };

  const getPersonalStore = (spaceKey: string): LoomPersonalAssetStore => {
    let store = personalStores.get(spaceKey);
    if (!store) {
      store = new LoomPersonalAssetStore(join(deps.engineDataRoot, "personal-assets", spaceKey));
      personalStores.set(spaceKey, store);
    }
    return store;
  };

  /**
   * Evaluates whether an open-text webpage / App request should display a 1-screen
   * OpenUI preflight card, hydrating verified Design System directions and personal assets.
   */
  app.post("/api/loom/agents/:agentId/preflight/webpage", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    const cleanSpace = sanitizeSegment(actor.spaceId);
    if (!cleanAgent || !cleanSpace) return c.json({ ok: false, error: "Invalid agentId" }, 400);

    const rawBody = await bestEffort("preflight-parse-json", c.req.json());
    const parsedBody = EvaluatePreflightBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return c.json({ ok: false, error: "Invalid preflight request body" }, 400);
    }
    const body = parsedBody.data;
    const compositeKey = `${cleanSpace}::${cleanAgent}`;
    const projectId = sanitizeSegment(body.projectId) ?? undefined;
    const canvasSnap = projectId
      ? await bestEffort(
          "preflight-canvas-snap",
          deps.canvasStore.getCanvasState(compositeKey, projectId),
        )
      : null;
    const canvasState = (canvasSnap?.state as LoomCanvasRecord | undefined) ?? null;
    const inheritedDs =
      !body.designSystemId && canvasState && body.cardId
        ? resolveUpstreamDesignSystemFromCanvasState(canvasState, [body.cardId])
        : null;

    const decision = evaluateWebpagePreflight({
      prompt: body.prompt,
      title: body.title || body.prompt.slice(0, 48),
      agentId: cleanAgent,
      projectId,
      outputPath: body.outputPath || "outputs/pages/preflight-page.html",
      dsStore: getDsStore(cleanSpace),
      personalAssetStore: getPersonalStore(cleanSpace),
      canvasState,
      hasExistingHtml: body.hasExistingHtml,
      editMode: body.editMode,
      hasExplicitDesignSystem: Boolean(body.designSystemId),
      hasInheritedCanvasDesignSystem: Boolean(inheritedDs?.designSystemId),
      hasExplicitInspirationIds: body.hasExplicitInspirationIds,
      hasUserReferenceImages: body.hasUserReferenceImages,
      referenceStrategy: parseReferenceStrategy(body.referenceStrategy, "auto"),
      skipPreflight: body.skipPreflight,
      habitsDisablePreflight: body.habitsDisablePreflight,
    });

    return c.json({
      ok: true,
      experimentActive: isOpenUiPreflightExperimentActive(),
      shouldPreflight: decision.shouldPreflight,
      reason: decision.reason,
      latencyMs: decision.latencyMs,
      ...(decision.shouldPreflight
        ? { payload: decision.payload, openuiSource: decision.openuiSource }
        : {}),
    });
  });

  /**
   * Persists the confirmed or dismissed state back onto an OpenUI message block
   * after direct client dispatch so reloads and other surfaces stay in sync.
   */
  app.post("/api/loom/agents/:agentId/preflight/state", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);

    const rawBody = await bestEffort("preflight-state-parse-json", c.req.json());
    const parsedBody = RecordPreflightStateBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return c.json({ ok: false, error: "Invalid preflight state payload" }, 400);
    }
    if (!deps.prisma) {
      return c.json({ ok: true, persisted: false });
    }

    const prisma = deps.prisma;
    const { messageId, status, summary, resultCardId } = parsedBody.data;
    const updated = await withTransactionRetry(() =>
      prisma.$transaction(async (tx) => {
        const message = await tx.message.findFirst({
          where: { id: messageId, spaceId: actor.spaceId },
          select: { id: true, threadId: true, botId: true, blocks: true },
        });
        if (!message) return null;
        const next = changeMessageBlocks(message, (block) => {
          if (block.kind !== "openui") return block;
          return {
            ...block,
            status,
            ...(summary !== undefined ? { summary } : {}),
            ...(resultCardId !== undefined ? { resultCardId } : {}),
          };
        });
        if (!next) return { threadId: message.threadId, seq: null as number | null };
        await tx.message.update({
          where: { id: message.id },
          data: { blocks: next.stored },
        });
        const eventBotId = message.botId ?? cleanAgent;
        const event = await appendEventInTransaction(tx, {
          spaceId: actor.spaceId,
          threadId: message.threadId,
          botId: eventBotId,
          type: "thread.message.updated",
          payload: { messageId: message.id, role: "bot", blocks: next.blocks },
        });
        return { threadId: message.threadId, seq: event.seq };
      }),
    );

    if (!updated) {
      return c.json({ ok: false, error: "Message not found" }, 404);
    }
    if (updated.seq !== null && deps.events) {
      await bestEffort(
        "preflight-state-notify",
        Promise.resolve(deps.events.notify(updated.threadId, updated.seq)),
      );
    }
    return c.json({ ok: true, persisted: true });
  });
}
