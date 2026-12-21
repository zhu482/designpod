import type {
  Bot,
  Routine,
  RoutineEmailSenders,
  RoutineRun,
  ThinkingLevel,
} from "@designpod/contracts";
import { ROUTINE_MENTION_BATCH_MAX } from "@designpod/contracts";
import {
  isOneShotRoutineCrons,
  routineCanEnd,
  routineComputerUpdate,
  routineEventTriggered,
  zonedDateTime,
} from "@designpod/core";
import { t } from "@lingui/core/macro";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { parseModelOptionKey } from "../../../lib/models/model-catalog";
import { useSpaceQueries } from "../../../lib/query/query";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { subscribeLoomWorkflowsChanged } from "../../../lib/query/space-changes";
import type { RoutineWatchDraft } from "../../../lib/routines/routine-draft";
import { watchFromDraft } from "../../../lib/routines/routine-draft";
import type {
  RoutineDeliveryTarget,
  RoutineExecutionTarget,
  RoutineExtrasEntry,
  RoutineHandoffConfig,
  RoutineLimitPolicy,
  RoutineMissedPolicy,
  RoutineWebhookFilterConfig,
} from "../../../lib/routines/routine-extras-api";
import { routineExtrasApi } from "../../../lib/routines/routine-extras-api";
import type { ScheduleDraftConfig } from "../../../lib/routines/schedule-calendar";
import { buildCronFromConfig } from "../../../lib/routines/schedule-calendar";

export type ScheduleTaskSubmitInput = {
  botId: string;
  groupId: string | null;
  name: string;
  prompt: string;
  timezone: string;
  active: boolean;
  notify: boolean;
  inChat: boolean;
  quietNoUpdate: boolean;
  missedPolicy: RoutineMissedPolicy;
  limitPolicy: RoutineLimitPolicy;
  endsOn: string;
  hasSchedule: boolean;
  schedule: ScheduleDraftConfig;
  webhookEnabled: boolean;
  webhookFilter: RoutineWebhookFilterConfig | null;
  githubEnabled: boolean;
  messageProvider: string | null;
  emailSenders: RoutineEmailSenders | null;
  watch: RoutineWatchDraft | null;
  deliveryTarget: RoutineDeliveryTarget | null;
  handoff: RoutineHandoffConfig | null;
  executionTarget: RoutineExecutionTarget | null;
  modelKey: string;
  thinkingLevel: string;
  useComputer: boolean;
};

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function resolveOneShotIso(onceDate: string, time: string, timezone: string): string {
  const datePart = onceDate.trim();
  const timePart = /^\d{1,2}:\d{2}$/.test(time.trim()) ? time.trim().padStart(5, "0") : "09:00";
  const zoned = zonedDateTime(`${datePart}T${timePart}:00`, timezone);
  if (!zoned || !Number.isFinite(zoned.getTime())) {
    throw new Error(t`Please select a valid execution date and time`);
  }
  if (zoned.getTime() <= Date.now()) {
    throw new Error(t`One-time task execution time must be in the future`);
  }
  return zoned.toISOString();
}

function resolveEndsAtIso(endsOn: string, repeats: boolean, timezone: string): string | null {
  if (!repeats || !endsOn.trim()) return null;
  const end = zonedDateTime(`${endsOn.trim()}T23:59:59`, timezone);
  return end && Number.isFinite(end.getTime()) ? end.toISOString() : null;
}

export function useLoomSchedule({
  bots,
  rpc,
  onMutated,
  onBotUpdated,
}: {
  bots: readonly Bot[];
  rpc: ReturnType<typeof createSpaceRpc>;
  onMutated?: (botId: string) => void;
  onBotUpdated?: (botId: string, patch: Partial<Bot>) => void;
}) {
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => new Date());
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set());
  const [watchUntilByRoutineId, setWatchUntilByRoutineId] = useState<Record<string, number>>({});

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const botIds = useMemo(() => bots.filter((bot) => !bot.archivedAt).map((bot) => bot.id), [bots]);

  const routinesQueryKey = useMemo(() => ["loom-schedule-routines", ...botIds] as const, [botIds]);

  const routinesQuery = useQuery({
    queryKey: routinesQueryKey,
    enabled: botIds.length > 0,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<Routine[]> => {
      if (botIds.length === 0) return [];
      const chunks = chunkArray(botIds, ROUTINE_MENTION_BATCH_MAX);
      const responses = await Promise.all(
        chunks.map((chunk) => rpc.routines.listForMentions({ botIds: chunk })),
      );
      return responses.flatMap((rows) => rows.flatMap((row) => row.routines));
    },
  });

  const routines = routinesQuery.data ?? [];
  const routineIds = useMemo(() => routines.map((r) => r.id), [routines]);

  const extrasQuery = useQuery({
    queryKey: ["loom-schedule-extras", ...routineIds],
    enabled: routineIds.length > 0,
    refetchOnWindowFocus: false,
    staleTime: 30_000,
    queryFn: () => routineExtrasApi.getBatchExtras(routineIds),
  });
  const extrasByRoutineId: Record<string, RoutineExtrasEntry> = extrasQuery.data ?? {};

  const historyQueries = useQueries({
    queries: routines.map((routine) => ({
      ...queries.routines.history.queryOptions({
        input: { routineId: routine.id, limit: 20 },
      }),
      refetchOnWindowFocus: false as const,
      staleTime: 30_000,
      refetchInterval: (query: { state: { data?: { runs?: readonly RoutineRun[] } } }) => {
        const runs = query.state.data?.runs ?? [];
        const hasActive = runs.some(
          (r) =>
            r.status === "queued" ||
            r.status === "running" ||
            r.status === "leased" ||
            r.status === "waiting_input" ||
            r.status === "waiting_takeover",
        );
        const watching = (watchUntilByRoutineId[routine.id] ?? 0) > Date.now();
        return hasActive || watching ? 2500 : false;
      },
    })),
  });

  const runsByRoutineId = useMemo(() => {
    const map = new Map<string, readonly RoutineRun[]>();
    routines.forEach((routine, idx) => {
      const data = historyQueries[idx]?.data;
      if (data?.runs) {
        map.set(routine.id, data.runs);
      }
    });
    return map;
  }, [routines, historyQueries]);

  const setBusy = useCallback((id: string, busy: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const scheduledWorkflowsQuery = useQuery({
    queryKey: ["loom-schedule-workflows"] as const,
    staleTime: 30_000,
    queryFn: () => routineExtrasApi.listScheduledWorkflows(),
  });

  useEffect(() => {
    return subscribeLoomWorkflowsChanged(() => {
      void queryClient.invalidateQueries({ queryKey: ["loom-schedule-workflows"] });
      void queryClient.invalidateQueries({ queryKey: ["loom-schedule-extras"] });
    });
  }, [queryClient]);

  const scheduledWorkflows = scheduledWorkflowsQuery.data ?? [];

  const invalidateAll = useCallback(
    async (botId: string, routineId?: string) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["loom-schedule-routines"] }),
        queryClient.invalidateQueries({ queryKey: ["loom-schedule-extras"] }),
        queryClient.invalidateQueries({ queryKey: ["loom-schedule-workflows"] }),
        queryClient.invalidateQueries({
          queryKey: queries.routines.list.queryKey({ input: { botId } }),
        }),
        ...(routineId
          ? [
              queryClient.invalidateQueries({
                queryKey: queries.routines.history.queryKey({ input: { routineId } }),
              }),
            ]
          : []),
      ]);
      onMutated?.(botId);
    },
    [onMutated, queries.routines.history, queries.routines.list, queryClient],
  );

  const ensureWebhookIfNeeded = useCallback(
    async (targetBotId: string, needsWebhook: boolean) => {
      if (!needsWebhook) return;
      const bot = bots.find((b) => b.id === targetBotId);
      if (bot?.webhookConfigured) return;
      await rpc.bots.ensureWebhookSecret({ botId: targetBotId });
      onBotUpdated?.(targetBotId, { webhookConfigured: true });
    },
    [bots, onBotUpdated, rpc.bots],
  );

  const createTask = useCallback(
    async (input: ScheduleTaskSubmitInput): Promise<Routine> => {
      const name = input.name.trim() || t`Untitled schedule`;
      const prompt = input.prompt.trim() || t`Please run this automated task as scheduled.`;
      const watchResult = input.watch ? watchFromDraft(input.watch) : null;
      if (watchResult && "error" in watchResult) {
        throw new Error(watchResult.error);
      }
      const watch = watchResult?.watch ?? null;
      const crons = input.hasSchedule && !watch ? [buildCronFromConfig(input.schedule)] : [];
      const eventTriggered = routineEventTriggered(input);

      if (crons.length === 0 && !eventTriggered && !watch) {
        throw new Error(t`Please configure at least one trigger (recurring schedule or event)`);
      }

      await ensureWebhookIfNeeded(input.botId, input.webhookEnabled || input.githubEnabled);

      const isOnce = isOneShotRoutineCrons(crons);
      const repeats = routineCanEnd(crons, watch !== null, eventTriggered);
      const endsAt = resolveEndsAtIso(input.endsOn, repeats, input.timezone);
      const model = input.modelKey ? parseModelOptionKey(input.modelKey) : null;
      const routineModel = {
        modelProvider: model?.provider ?? null,
        modelId: model?.modelId ?? null,
        thinkingLevel: (model && input.thinkingLevel
          ? input.thinkingLevel
          : null) as ThinkingLevel | null,
      };

      if (isOnce) {
        const targetIso = input.active
          ? resolveOneShotIso(input.schedule.onceDate, input.schedule.time, input.timezone)
          : null;
        const created = await rpc.routines.create({
          botId: input.botId,
          ...(input.groupId ? { groupId: input.groupId } : {}),
          name,
          prompt,
          crons: ["@once"],
          timezone: input.timezone,
          active: false,
          notify: input.notify,
          inChat: input.inChat,
          webhookEnabled: input.webhookEnabled,
          githubEnabled: input.githubEnabled,
          messageProvider: input.messageProvider,
          emailSenders: input.emailSenders,
          watch: null,
          endsAt: null,
          ...routineModel,
        });
        await routineExtrasApi.patchRoutineExtras(created.id, {
          webhookFilter: input.webhookFilter,
          missedPolicy: input.missedPolicy,
          limitPolicy: input.limitPolicy,
          quietNoUpdate: input.quietNoUpdate,
          deliveryTarget: input.deliveryTarget,
          handoff: input.handoff,
          executionTarget: input.executionTarget,
        });
        if (targetIso) {
          try {
            const armed = await rpc.routines.update({
              routineId: created.id,
              active: true,
              runAt: targetIso,
            });
            await invalidateAll(input.botId, armed.id);
            return armed;
          } catch (error) {
            await rpc.routines.remove({ routineId: created.id }).catch(() => undefined);
            throw error;
          }
        }
        await invalidateAll(input.botId, created.id);
        return created;
      }

      const created = await rpc.routines.create({
        botId: input.botId,
        ...(input.groupId ? { groupId: input.groupId } : {}),
        name,
        prompt,
        crons,
        timezone: input.timezone,
        active: input.active,
        notify: input.notify,
        inChat: watch ? false : input.inChat,
        webhookEnabled: input.webhookEnabled,
        githubEnabled: input.githubEnabled,
        messageProvider: input.messageProvider,
        emailSenders: input.emailSenders,
        watch,
        endsAt,
        ...routineModel,
      });
      await routineExtrasApi.patchRoutineExtras(created.id, {
        webhookFilter: input.webhookFilter,
        missedPolicy: input.missedPolicy,
        limitPolicy: input.limitPolicy,
        quietNoUpdate: input.quietNoUpdate,
        deliveryTarget: input.deliveryTarget,
        handoff: input.handoff,
        executionTarget: input.executionTarget,
      });
      await invalidateAll(input.botId, created.id);
      return created;
    },
    [ensureWebhookIfNeeded, invalidateAll, rpc.routines],
  );

  const updateTask = useCallback(
    async (routine: Routine, input: ScheduleTaskSubmitInput): Promise<Routine> => {
      const name = input.name.trim() || t`Untitled schedule`;
      const prompt = input.prompt.trim() || t`Please run this automated task as scheduled.`;
      const watchResult = input.watch ? watchFromDraft(input.watch) : null;
      if (watchResult && "error" in watchResult) {
        throw new Error(watchResult.error);
      }
      const watch = watchResult?.watch ?? null;
      const crons = input.hasSchedule && !watch ? [buildCronFromConfig(input.schedule)] : [];
      const eventTriggered = routineEventTriggered(input);

      if (crons.length === 0 && !eventTriggered && !watch) {
        throw new Error(t`Please configure at least one trigger (recurring schedule or event)`);
      }

      setBusy(routine.id, true);
      try {
        await ensureWebhookIfNeeded(routine.botId, input.webhookEnabled || input.githubEnabled);

        const isOnce = isOneShotRoutineCrons(crons);
        const repeats = routineCanEnd(crons, watch !== null, eventTriggered);
        const endsAt = resolveEndsAtIso(input.endsOn, repeats, input.timezone);
        const model = input.modelKey ? parseModelOptionKey(input.modelKey) : null;
        const routineModel = {
          modelProvider: model?.provider ?? null,
          modelId: model?.modelId ?? null,
          thinkingLevel: (model && input.thinkingLevel
            ? input.thinkingLevel
            : null) as ThinkingLevel | null,
        };
        const modelChanged =
          routineModel.modelProvider !== routine.modelProvider ||
          routineModel.modelId !== routine.modelId ||
          routineModel.thinkingLevel !== routine.thinkingLevel;

        if (isOnce) {
          const targetIso = input.active
            ? resolveOneShotIso(input.schedule.onceDate, input.schedule.time, input.timezone)
            : undefined;
          const wasArmed = Boolean(routine.nextRunAt);
          const timeChanged =
            Boolean(targetIso) &&
            (!routine.nextRunAt ||
              Math.abs(Date.parse(targetIso ?? "") - Date.parse(routine.nextRunAt)) > 60_000);

          if (wasArmed && !routine.lastRunAt && (!input.active || timeChanged)) {
            await rpc.routines.update({
              routineId: routine.id,
              active: false,
            });
          }

          const shouldSendRunAt =
            Boolean(targetIso) && !routine.lastRunAt && (!wasArmed || timeChanged);

          const updated = await rpc.routines.update({
            routineId: routine.id,
            groupId: input.groupId,
            name,
            prompt,
            crons: ["@once"],
            timezone: input.timezone,
            active: input.active,
            notify: input.notify,
            inChat: input.inChat,
            webhookEnabled: input.webhookEnabled,
            githubEnabled: input.githubEnabled,
            messageProvider: input.messageProvider,
            emailSenders: input.emailSenders,
            watch: null,
            endsAt: null,
            ...routineComputerUpdate(routine, {
              useComputer: input.useComputer && Boolean(prompt),
              name,
              prompt,
              eventTriggered,
            }),
            ...(modelChanged ? routineModel : {}),
            ...(shouldSendRunAt && targetIso ? { runAt: targetIso } : {}),
          });
          await routineExtrasApi.patchRoutineExtras(updated.id, {
            webhookFilter: input.webhookFilter,
            missedPolicy: input.missedPolicy,
            limitPolicy: input.limitPolicy,
            quietNoUpdate: input.quietNoUpdate,
            deliveryTarget: input.deliveryTarget,
            handoff: input.handoff,
            executionTarget: input.executionTarget,
          });
          await invalidateAll(routine.botId, updated.id);
          return updated;
        }

        const updated = await rpc.routines.update({
          routineId: routine.id,
          groupId: input.groupId,
          name,
          prompt,
          crons,
          timezone: input.timezone,
          active: input.active,
          notify: input.notify,
          inChat: watch ? false : input.inChat,
          webhookEnabled: input.webhookEnabled,
          githubEnabled: input.githubEnabled,
          messageProvider: input.messageProvider,
          emailSenders: input.emailSenders,
          watch,
          endsAt,
          ...routineComputerUpdate(routine, {
            useComputer: input.useComputer && Boolean(prompt),
            name,
            prompt,
            eventTriggered,
          }),
          ...(modelChanged ? routineModel : {}),
        });
        await routineExtrasApi.patchRoutineExtras(updated.id, {
          webhookFilter: input.webhookFilter,
          missedPolicy: input.missedPolicy,
          limitPolicy: input.limitPolicy,
          quietNoUpdate: input.quietNoUpdate,
          deliveryTarget: input.deliveryTarget,
          handoff: input.handoff,
          executionTarget: input.executionTarget,
        });
        await invalidateAll(routine.botId, updated.id);
        return updated;
      } finally {
        setBusy(routine.id, false);
      }
    },
    [ensureWebhookIfNeeded, invalidateAll, rpc.routines, setBusy],
  );

  const toggleTaskActive = useCallback(
    async (
      routine: Routine,
      active: boolean,
    ): Promise<{ updated?: Routine; needsEdit?: boolean }> => {
      const unarmedOneShot =
        isOneShotRoutineCrons(routine.crons) && !routine.nextRunAt && !routine.lastRunAt;
      if (active && unarmedOneShot) {
        return { needsEdit: true };
      }
      setBusy(routine.id, true);
      try {
        const updated = await rpc.routines.update({
          routineId: routine.id,
          active,
        });
        await invalidateAll(routine.botId, updated.id);
        return { updated };
      } finally {
        setBusy(routine.id, false);
      }
    },
    [invalidateAll, rpc.routines, setBusy],
  );

  const runTaskNow = useCallback(
    async (routine: Routine): Promise<{ runId: string; groupId: string | null; botId: string }> => {
      setBusy(routine.id, true);
      setWatchUntilByRoutineId((prev) => ({
        ...prev,
        [routine.id]: Date.now() + 25_000,
      }));
      try {
        const result = await rpc.routines.testRun({ routineId: routine.id });
        await invalidateAll(routine.botId, routine.id);
        return { ...result, botId: routine.botId };
      } finally {
        setBusy(routine.id, false);
      }
    },
    [invalidateAll, rpc.routines, setBusy],
  );

  const deleteTask = useCallback(
    async (routine: Routine): Promise<void> => {
      setBusy(routine.id, true);
      try {
        await rpc.routines.remove({ routineId: routine.id });
        queryClient.removeQueries({
          queryKey: queries.routines.history.queryKey({ input: { routineId: routine.id } }),
        });
        await invalidateAll(routine.botId);
      } finally {
        setBusy(routine.id, false);
      }
    },
    [invalidateAll, queries.routines.history, queryClient, rpc.routines, setBusy],
  );

  const resendDelivery = useCallback(
    async (routineId: string, runId: string) => {
      const delivery = await routineExtrasApi.resendDelivery(routineId, runId);
      await queryClient.invalidateQueries({ queryKey: ["loom-schedule-extras"] });
      return delivery;
    },
    [queryClient],
  );

  const testWebhook = useCallback(
    async (
      routineId: string,
      input: { payload: Record<string, unknown>; eventType?: string | null; triggerRun?: boolean },
    ) => {
      const res = await routineExtrasApi.testRoutineWebhook(routineId, input);
      await queryClient.invalidateQueries({ queryKey: ["loom-schedule-extras"] });
      if (res.runId) {
        setWatchUntilByRoutineId((prev) => ({
          ...prev,
          [routineId]: Date.now() + 25_000,
        }));
        await queryClient.invalidateQueries({
          queryKey: queries.routines.history.queryKey({ input: { routineId } }),
        });
      }
      return res;
    },
    [queries.routines.history, queryClient],
  );

  const refresh = useCallback(() => {
    setNow(new Date());
    void queryClient.invalidateQueries({ queryKey: ["loom-schedule-routines"] });
    void queryClient.invalidateQueries({ queryKey: ["loom-schedule-extras"] });
    void queryClient.invalidateQueries({ queryKey: ["loom-schedule-workflows"] });
    for (const routine of routines) {
      void queryClient.invalidateQueries({
        queryKey: queries.routines.history.queryKey({ input: { routineId: routine.id } }),
      });
    }
  }, [queries.routines.history, queryClient, routines]);

  return {
    now,
    routines,
    scheduledWorkflows,
    runsByRoutineId,
    extrasByRoutineId,
    isLoading: routinesQuery.isLoading,
    isFetching: routinesQuery.isFetching,
    isError: routinesQuery.isError,
    busyIds,
    refresh,
    createTask,
    updateTask,
    toggleTaskActive,
    runTaskNow,
    deleteTask,
    resendDelivery,
    testWebhook,
  };
}
