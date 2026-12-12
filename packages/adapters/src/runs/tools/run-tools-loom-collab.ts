import { pickLoomText } from "@designpod/studio-engine";
import type { LoomHabitRuleType } from "@designpod/canvas-contracts/habits";
import { isLoomHabitRuleType } from "@designpod/canvas-contracts/habits";
import {
  type LoomBotHabitsContext,
  LoomBotHabitsStore,
} from "@designpod/studio-engine/bot-habits";
import {
  deliverToNotificationChannel,
  LoomNotificationChannelStore,
} from "@designpod/studio-engine/notification-channels";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  createAesSecretCipher,
  getLoomServices,
  resolveRunLocale,
  sanitizeSegment,
  scopedKeyForRun,
} from "./run-tools-loom-shared.js";

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function collectChannelIds(args: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (typeof args.channel_id === "string" && args.channel_id.trim()) {
    out.push(args.channel_id.trim());
  }
  if (Array.isArray(args.channel_ids)) {
    for (const id of args.channel_ids) {
      if (typeof id === "string" && id.trim()) {
        out.push(id.trim());
      }
    }
  }
  return [...new Set(out)];
}

async function loomNotification(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for notification channels." });
  }
  const action = cleanString(call.args.action);
  if (!action) {
    return call.finish({ error: "action is required (list_channels, send, test_channel)." });
  }

  const locale = await resolveRunLocale(ctx);
  const services = getLoomServices(ctx.deps.dataDir);
  const cipher = createAesSecretCipher(resolveEncryptionKey(process.env));
  const store = new LoomNotificationChannelStore(services.engineDataRoot, cipher);

  if (action === "list_channels") {
    const channels = store.list(scoped.spaceKey);
    return call.finish({
      ok: true,
      total: channels.length,
      channels,
    });
  }

  if (action === "test_channel") {
    const channelId = cleanString(call.args.channel_id);
    if (!channelId) {
      return call.finish({ error: "channel_id is required for test_channel." });
    }
    const channel = store.getDecrypted(scoped.spaceKey, channelId);
    if (!channel) {
      return call.finish({ error: `Notification channel not found: ${channelId}` });
    }
    try {
      const delivery = await deliverToNotificationChannel(channel, {
        title:
          cleanString(call.args.title) ||
          pickLoomText(
            locale,
            "DesignPod 通知渠道连通性测试",
            "Loom Notification Channel Connectivity Test",
          ),
        message:
          cleanString(call.args.message) ||
          pickLoomText(
            locale,
            "这是一条来自 DesignPod 的通知渠道连通性验证消息。",
            "This is a notification channel connectivity test message from Loom.",
          ),
      });
      const updated = store.recordTestResult(scoped.spaceKey, channelId, "ok");
      return call.finish({
        ok: true,
        summary: delivery.summary,
        channel: updated,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const updated = store.recordTestResult(scoped.spaceKey, channelId, "error", msg);
      return call.finish({
        ok: false,
        error: msg,
        channel: updated,
      });
    }
  }

  if (action === "send") {
    const channelIds = collectChannelIds(call.args);
    if (channelIds.length === 0) {
      return call.finish({ error: "Provide channel_id or channel_ids for action='send'." });
    }
    const message = cleanString(call.args.message);
    if (!message) {
      return call.finish({ error: "message is required for action='send'." });
    }
    const title =
      cleanString(call.args.title) ||
      pickLoomText(locale, "DesignPod 消息通知", "Loom Notification");

    const missingIds: string[] = [];
    const disabledChannels: Array<{ id: string; name: string }> = [];
    const validTargets = [];
    for (const id of channelIds) {
      const ch = store.getDecrypted(scoped.spaceKey, id);
      if (!ch) {
        missingIds.push(id);
      } else if (!ch.enabled) {
        disabledChannels.push({ id: ch.id, name: ch.name });
      } else {
        validTargets.push(ch);
      }
    }

    if (missingIds.length > 0) {
      return call.finish({ error: `Notification channel(s) not found: ${missingIds.join(", ")}` });
    }
    if (validTargets.length === 0 && disabledChannels.length > 0) {
      return call.finish({
        error: `Target channel(s) are disabled: ${disabledChannels.map((c) => c.name).join(", ")}`,
      });
    }

    if (call.args.confirm !== true) {
      return call.finish({
        ok: false,
        requiresConfirmation: true,
        targets: validTargets.map((t) => ({ id: t.id, name: t.name, provider: t.provider })),
        ...(disabledChannels.length > 0 ? { skippedDisabled: disabledChannels } : {}),
        title,
        messagePreview: message.slice(0, 240),
        message:
          "Sending an external notification requires explicit user confirmation. Ask the user to confirm and re-call loom_notification(action='send', ..., confirm=true).",
      });
    }

    const results: Array<{ channelId: string; name: string; provider: string; summary: string }> = [];
    const errors: Array<{ channelId: string; name: string; error: string }> = [];

    for (const channel of validTargets) {
      try {
        const res = await deliverToNotificationChannel(channel, { title, message });
        results.push({
          channelId: channel.id,
          name: channel.name,
          provider: channel.provider,
          summary: res.summary,
        });
      } catch (error) {
        errors.push({
          channelId: channel.id,
          name: channel.name,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return call.finish({
      ok: results.length > 0 && errors.length === 0,
      deliveredCount: results.length,
      results,
      ...(errors.length > 0 ? { errors } : {}),
    });
  }

  return call.finish({ error: `Unsupported loom_notification action: ${action}` });
}

async function resolveHabitsTargetBotId(ctx: RunContext, rawBotId: unknown): Promise<{ botId: string } | { error: string }> {
  const requested = cleanString(rawBotId);
  if (!requested || requested === ctx.bot.id) {
    return { botId: ctx.bot.id };
  }
  const clean = sanitizeSegment(requested);
  if (!clean) {
    return { error: `Invalid bot_id: ${requested}` };
  }
  const botModel = (ctx.deps.prisma as unknown as {
    bot?: { findFirst?: (args: unknown) => Promise<{ id: string } | null> };
  }).bot;
  if (botModel?.findFirst) {
    const found = await botModel.findFirst({
      where: { id: clean, spaceId: ctx.run.spaceId },
      select: { id: true },
    });
    if (!found) {
      return { error: `Bot not found in this space: ${clean}` };
    }
  }
  return { botId: clean };
}

async function loomHabits(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for Creative Habits." });
  }
  const action = cleanString(call.args.action);
  if (!action) {
    return call.finish({ error: "action is required (list, propose, confirm, reject, delete)." });
  }

  const resolvedBot = await resolveHabitsTargetBotId(ctx, call.args.bot_id);
  if ("error" in resolvedBot) {
    return call.finish({ error: resolvedBot.error });
  }
  const targetBotId = resolvedBot.botId;

  const locale = await resolveRunLocale(ctx);
  const services = getLoomServices(ctx.deps.dataDir);
  const habitsStore = new LoomBotHabitsStore(services.engineDataRoot);
  const assetStore = services.getPersonalAssetStore(scoped.spaceKey);
  const baseHabitsCtx: LoomBotHabitsContext = {
    assets: assetStore.list(),
  };

  try {
    if (action === "list") {
      const statusFilter = cleanString(call.args.status) || "all";
      const typeFilter = cleanString(call.args.type);
      const overview = habitsStore.overview(scoped.spaceKey, targetBotId, baseHabitsCtx);

      const styleRules = overview.styleRules.filter((r) => {
        if (statusFilter !== "all" && r.status !== statusFilter) return false;
        if (typeFilter && r.type !== typeFilter) return false;
        return true;
      });
      const visualBoards = overview.visualBoards.filter((b) =>
        statusFilter === "all" ? true : b.status === statusFilter,
      );

      return call.finish({
        ok: true,
        botId: targetBotId,
        defaults: overview.toolbox.defaults,
        summary: overview.summary,
        styleRules,
        visualBoards,
      });
    }

    if (action === "propose") {
      const rawType = cleanString(call.args.type);
      if (!isLoomHabitRuleType(rawType)) {
        return call.finish({
          error: "type must be one of: image, slides, webpage, text when proposing a habit.",
        });
      }
      const text = cleanString(call.args.text);
      if (!text || text.length < 5) {
        return call.finish({ error: "text (at least 5 characters) is required for propose." });
      }
      const scene = cleanString(call.args.scene) || undefined;
      const quote = cleanString(call.args.quote) || text;
      const now = Date.now();
      const synthCtx: LoomBotHabitsContext = {
        ...baseHabitsCtx,
        recentMessages: [{ id: `habit-msg-${now}`, content: quote, createdAt: now }],
      };

      const synthResult = habitsStore.synthesize(
        scoped.spaceKey,
        targetBotId,
        { includeVisual: false, includeRules: true },
        synthCtx,
        {
          styleRules: [
            {
              type: rawType as LoomHabitRuleType,
              ...(scene ? { scene } : {}),
              text,
              quote,
              at: now,
            },
          ],
        },
      );

      return call.finish({
        ok: true,
        action: "propose",
        botId: targetBotId,
        createdRules: synthResult.createdRules,
        overview: {
          summary: synthResult.overview.summary,
          styleRules: synthResult.overview.styleRules,
        },
      });
    }

    if (action === "confirm") {
      const ruleId = cleanString(call.args.rule_id);
      const boardId = cleanString(call.args.board_id);
      const hasRatio = Object.hasOwn(call.args, "image_ratio");
      const hasFormat = Object.hasOwn(call.args, "export_format");
      let overview = habitsStore.overview(scoped.spaceKey, targetBotId, baseHabitsCtx);

      if (ruleId) {
        overview = habitsStore.decideStyleRule(
          scoped.spaceKey,
          targetBotId,
          ruleId,
          {
            action: "approve",
            ...(typeof call.args.text === "string" ? { text: call.args.text } : {}),
            ...(typeof call.args.scene === "string" ? { scene: call.args.scene } : {}),
          },
          baseHabitsCtx,
        );
      } else if (boardId) {
        overview = habitsStore.decideVisualBoard(
          scoped.spaceKey,
          targetBotId,
          boardId,
          {
            action: "approve",
            ...(typeof call.args.scene === "string" ? { scene: call.args.scene } : {}),
          },
          baseHabitsCtx,
        );
      } else if (typeof call.args.text === "string" && call.args.text.trim()) {
        const rawType = cleanString(call.args.type) || "image";
        if (!isLoomHabitRuleType(rawType)) {
          return call.finish({ error: "type must be one of: image, slides, webpage, text." });
        }
        overview = habitsStore.upsertStyleRule(
          scoped.spaceKey,
          targetBotId,
          {
            type: rawType,
            text: call.args.text.trim(),
            ...(typeof call.args.scene === "string" && call.args.scene.trim()
              ? { scene: call.args.scene.trim() }
              : {}),
          },
          baseHabitsCtx,
        );
      } else if (!hasRatio && !hasFormat) {
        return call.finish({
          error:
            "Provide rule_id, board_id, type+text, or image_ratio/export_format when action='confirm'.",
        });
      }

      if (hasRatio || hasFormat) {
        overview = habitsStore.updateToolbox(
          scoped.spaceKey,
          targetBotId,
          {
            defaults: {
              ...(hasRatio
                ? { imageRatio: typeof call.args.image_ratio === "string" ? call.args.image_ratio : null }
                : {}),
              ...(hasFormat
                ? { exportFormat: typeof call.args.export_format === "string" ? call.args.export_format : null }
                : {}),
            },
          },
          baseHabitsCtx,
        );
      }

      return call.finish({
        ok: true,
        action: "confirm",
        botId: targetBotId,
        defaults: overview.toolbox.defaults,
        summary: overview.summary,
        styleRules: overview.styleRules,
        visualBoards: overview.visualBoards,
      });
    }

    if (action === "reject" || action === "delete") {
      const ruleId = cleanString(call.args.rule_id);
      const boardId = cleanString(call.args.board_id);
      if (!ruleId && !boardId) {
        return call.finish({ error: `rule_id or board_id is required for action='${action}'.` });
      }
      const decisionAction = action === "reject" ? "ignore" : "deprecate";
      const overview = ruleId
        ? habitsStore.decideStyleRule(
            scoped.spaceKey,
            targetBotId,
            ruleId,
            { action: decisionAction },
            baseHabitsCtx,
          )
        : habitsStore.decideVisualBoard(
            scoped.spaceKey,
            targetBotId,
            boardId,
            { action: decisionAction },
            baseHabitsCtx,
          );
      return call.finish({
        ok: true,
        action,
        botId: targetBotId,
        summary: overview.summary,
        styleRules: overview.styleRules,
        visualBoards: overview.visualBoards,
      });
    }

    return call.finish({ error: `Unsupported loom_habits action: ${action}` });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomCollabToolHandlers: ToolHandlers = {
  loom_notification: loomNotification,
  loom_habits: loomHabits,
};
