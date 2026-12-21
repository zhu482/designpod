import type {
  LoomNotificationChannel,
  LoomWorkflowSummary,
} from "@designpod/canvas-contracts/workflow-graph";
import type {
  Bot,
  Group,
  ModelCatalogEntry,
  ModelCredential,
  Routine,
  RoutineEmailSenders,
} from "@designpod/contracts";
import { isIdentityConfirmationRequired, ROUTINE_NAME_MAX_LENGTH } from "@designpod/contracts";
import {
  credentialForModel,
  modelDefaultThinkingLevel,
  modelThinkingLevels,
  routineEventTriggered,
  wallClock,
} from "@designpod/core";
import { thinkingLevelLabel } from "@designpod/i18n/thinking-level";
import {
  BotAvatar,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTitle,
  humanizeUiError,
  InlineFieldError,
  Input,
  OptionSelect,
  Switch,
  Textarea,
} from "@designpod/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarClock,
  ChevronDown,
  Clock,
  Eye,
  Filter,
  FlaskConical,
  GitBranch,
  Globe,
  Mail,
  MessageSquare,
  Plus,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Users,
  Waypoints,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useIdentityConfirmation } from "../../../components/account/ConfirmIdentityDialog";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { loomNotificationChannelsApi, loomWorkflowsApi } from "../../../lib/loom/loom-api-client";
import { connectedModelOptions, parseModelOptionKey } from "../../../lib/models/model-catalog";
import { useSpaceQueries } from "../../../lib/query/query";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import { appBotInboundUrl } from "../../../lib/routines/inbound-url";
import type { RoutineWatchDraft } from "../../../lib/routines/routine-draft";
import { draftStateFromRoutine, emptyWatchDraft } from "../../../lib/routines/routine-draft";
import type {
  RoutineDeliveryTarget,
  RoutineExtrasEntry,
  RoutineHandoffConfig,
  RoutineLimitPolicy,
  RoutineMissedPolicy,
  RoutineWebhookFilterConfig,
  RoutineWebhookFilterRule,
  RoutineWebhookTestResult,
} from "../../../lib/routines/routine-extras-api";
import { routineExtrasApi } from "../../../lib/routines/routine-extras-api";
import type {
  ScheduleBuilderMode,
  ScheduleDraftConfig,
  ScheduleIntervalUnit,
} from "../../../lib/routines/schedule-calendar";
import {
  buildCronFromConfig,
  defaultConfigForDate,
  formatClockHHMM,
  formatDayMonthLabel,
  parseConfigFromRoutine,
  previewNextCronRuns,
  QUICK_SCHEDULE_TIMES,
  resolveViewerTimeZone,
  toDateKey,
  WEEKDAY_CHIP_DESCRIPTORS,
} from "../../../lib/routines/schedule-calendar";
import {
  EmailTriggerCard,
  InboundTriggerCard,
  MessageTriggerCard,
  WatchTriggerCard,
} from "../../routines/routine-editor/trigger-cards";
import type { ScheduleTaskSubmitInput } from "./use-loom-schedule";

const MODE_OPTIONS: ReadonlyArray<{ id: ScheduleBuilderMode; label: MessageDescriptor }> = [
  { id: "daily", label: msg`Daily` },
  { id: "weekdays", label: msg`Weekdays` },
  { id: "weekly", label: msg`Weekly` },
  { id: "monthly", label: msg`Monthly` },
  { id: "once", label: msg`Once` },
  { id: "interval", label: msg`Interval` },
  { id: "custom", label: msg`Custom Cron` },
];

const INTERVAL_UNIT_OPTIONS: ReadonlyArray<{
  id: ScheduleIntervalUnit;
  label: MessageDescriptor;
}> = [
  { id: "minutes", label: msg`min` },
  { id: "hours", label: msg`hr` },
  { id: "days", label: msg`day` },
];

const COMMON_TIMEZONES = [
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "America/Los_Angeles",
  "America/New_York",
  "Europe/London",
  "UTC",
] as const;

export function LoomScheduleTaskModal({
  open,
  onOpenChange,
  bots,
  groups = [],
  rpc,
  defaultBotId,
  defaultDateKey,
  defaultTimezone,
  editingRoutine,
  extras,
  initialDraft,
  messageProviders = [],
  inboundOrigin,
  onBotUpdated,
  onTestWebhook,
  onSubmit,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bots: readonly Bot[];
  groups?: readonly Group[];
  rpc: ReturnType<typeof createSpaceRpc>;
  defaultBotId?: string;
  defaultDateKey: string;
  defaultTimezone?: string | null;
  editingRoutine: Routine | null;
  extras?: RoutineExtrasEntry | null;
  initialDraft?: { name: string; prompt: string; botId?: string } | null;
  messageProviders?: string[];
  inboundOrigin?: string;
  onBotUpdated?: (botId: string, patch: Partial<Bot>) => void;
  onTestWebhook?: (
    routineId: string,
    input: { payload: Record<string, unknown>; eventType?: string | null; triggerRun?: boolean },
  ) => Promise<RoutineWebhookTestResult>;
  onSubmit: (input: ScheduleTaskSubmitInput, editing: Routine | null) => Promise<void>;
  onDelete?: (routine: Routine) => Promise<void>;
}) {
  const { t, i18n } = useLingui();
  const fieldId = useId();
  const viewerZone = resolveViewerTimeZone(defaultTimezone);
  const queries = useSpaceQueries();
  const activeBots = useMemo(() => bots.filter((bot) => !bot.archivedAt), [bots]);
  const activeGroups = useMemo(() => groups.filter((group) => !group.archivedAt), [groups]);

  const [botId, setBotId] = useState("");
  const [groupId, setGroupId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [timezone, setTimezone] = useState(viewerZone);
  const [active, setActive] = useState(true);
  const [notify, setNotify] = useState(true);
  const [inChat, setInChat] = useState(false);
  const [quietNoUpdate, setQuietNoUpdate] = useState(false);
  const [endsOn, setEndsOn] = useState("");
  const [hasSchedule, setHasSchedule] = useState(true);
  const [schedule, setSchedule] = useState<ScheduleDraftConfig>(() =>
    defaultConfigForDate(defaultDateKey),
  );

  // Event triggers & model overrides
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [webhookEnabled, setWebhookEnabled] = useState(false);
  const [webhookFilterEventType, setWebhookFilterEventType] = useState("");
  const [webhookFilterRules, setWebhookFilterRules] = useState<RoutineWebhookFilterRule[]>([]);
  const [webhookTestJson, setWebhookTestJson] = useState(
    '{"type":"order.created","data":{"status":"paid"}}',
  );
  const [webhookTestTriggerRun, setWebhookTestTriggerRun] = useState(false);
  const [webhookTesting, setWebhookTesting] = useState(false);
  const [webhookTestResult, setWebhookTestResult] = useState<RoutineWebhookTestResult | null>(null);
  const [githubEnabled, setGithubEnabled] = useState(false);
  const [messageProvider, setMessageProvider] = useState<string | null>(null);
  const [emailSenders, setEmailSenders] = useState<RoutineEmailSenders | null>(null);
  const [watch, setWatch] = useState<RoutineWatchDraft | null>(null);
  const [modelKey, setModelKey] = useState("");
  const [thinkingLevel, setThinkingLevel] = useState("");
  const [useComputer, setUseComputer] = useState(false);
  const [missedPolicy, setMissedPolicy] = useState<RoutineMissedPolicy>("run-once");
  const [limitPolicy, setLimitPolicy] = useState<RoutineLimitPolicy>("wait");
  const [deliveryMode, setDeliveryMode] = useState<
    "none" | "notification_channel" | "webhook" | "group"
  >("none");
  const [deliveryChannelId, setDeliveryChannelId] = useState("");
  const [deliveryUrl, setDeliveryUrl] = useState("");
  const [deliveryLabel, setDeliveryLabel] = useState("");
  const [deliveryGroupId, setDeliveryGroupId] = useState("");
  const [notificationChannels, setNotificationChannels] = useState<LoomNotificationChannel[]>([]);
  const [channelsLoaded, setChannelsLoaded] = useState(false);
  const [handoffMode, setHandoffMode] = useState<"none" | "bot" | "workflow">("none");
  const [handoffBotId, setHandoffBotId] = useState("");
  const [handoffWorkflowId, setHandoffWorkflowId] = useState("");
  const [handoffInstruction, setHandoffInstruction] = useState("");
  const [executionWorkflowId, setExecutionWorkflowId] = useState("");
  const [workflows, setWorkflows] = useState<LoomWorkflowSummary[]>([]);
  const [workflowsLoaded, setWorkflowsLoaded] = useState(false);

  const [revealedWebhookSecret, setRevealedWebhookSecret] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<ModelCredential[]>([]);
  const [catalog, setCatalog] = useState<ModelCatalogEntry[]>([]);
  const [modelsLoaded, setModelsLoaded] = useState(false);

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { withIdentityConfirmation, identityDialog } = useIdentityConfirmation();
  const initKeyRef = useRef<string | null>(null);
  const hydratedExtrasRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      initKeyRef.current = null;
      hydratedExtrasRef.current = null;
      return;
    }
    const nextInitKey = editingRoutine
      ? `edit:${editingRoutine.id}`
      : initialDraft
        ? `draft:${initialDraft.name}:${initialDraft.botId ?? ""}`
        : "create";
    if (initKeyRef.current === nextInitKey) return;
    initKeyRef.current = nextInitKey;

    setError(null);
    setSaving(false);
    setDeleting(false);
    setDeleteConfirmOpen(false);
    setRevealedWebhookSecret(null);
    setWebhookTestResult(null);

    if (editingRoutine) {
      const zone = resolveViewerTimeZone(editingRoutine.timezone || viewerZone);
      const draftState = draftStateFromRoutine(editingRoutine);
      const cfg = extras?.config;
      if (extras) {
        hydratedExtrasRef.current = editingRoutine.id;
      }
      const hasAdv = Boolean(
        draftState.webhookEnabled ||
          draftState.githubEnabled ||
          draftState.messageProvider ||
          draftState.emailSenders ||
          draftState.watch ||
          draftState.modelKey ||
          draftState.thinkingLevel ||
          draftState.useComputer ||
          cfg?.missedPolicy === "skip" ||
          cfg?.limitPolicy === "skip" ||
          cfg?.deliveryTarget ||
          cfg?.handoff ||
          cfg?.webhookFilter?.eventType ||
          (cfg?.webhookFilter?.filters?.length ?? 0) > 0,
      );
      setBotId(editingRoutine.botId);
      setGroupId(editingRoutine.groupId ?? null);
      setName(editingRoutine.name);
      setPrompt(editingRoutine.prompt);
      setTimezone(zone);
      setActive(editingRoutine.active);
      setNotify(editingRoutine.notify);
      setInChat(editingRoutine.inChat);
      setQuietNoUpdate(Boolean(cfg?.quietNoUpdate));
      setEndsOn(
        editingRoutine.endsAt ? wallClock(new Date(editingRoutine.endsAt), zone).slice(0, 10) : "",
      );
      setHasSchedule(editingRoutine.crons.length > 0 && !draftState.watch);
      setSchedule(parseConfigFromRoutine(editingRoutine, defaultDateKey, zone));
      setWebhookEnabled(draftState.webhookEnabled);
      setWebhookFilterEventType(cfg?.webhookFilter?.eventType ?? "");
      setWebhookFilterRules(cfg?.webhookFilter?.filters ?? []);
      setGithubEnabled(draftState.githubEnabled);
      setMessageProvider(draftState.messageProvider);
      setEmailSenders(draftState.emailSenders);
      setWatch(draftState.watch);
      setModelKey(draftState.modelKey);
      setThinkingLevel(draftState.thinkingLevel);
      setUseComputer(draftState.useComputer);
      setMissedPolicy(cfg?.missedPolicy ?? "run-once");
      setLimitPolicy(cfg?.limitPolicy ?? "wait");
      if (cfg?.deliveryTarget?.kind === "notification_channel") {
        setDeliveryMode("notification_channel");
        setDeliveryChannelId(cfg.deliveryTarget.channelId);
        setDeliveryUrl("");
        setDeliveryLabel(cfg.deliveryTarget.label ?? "");
        setDeliveryGroupId(activeGroups[0]?.id ?? "");
      } else if (cfg?.deliveryTarget?.kind === "webhook") {
        setDeliveryMode("webhook");
        setDeliveryChannelId("");
        setDeliveryUrl(cfg.deliveryTarget.url);
        setDeliveryLabel(cfg.deliveryTarget.label ?? "");
        setDeliveryGroupId(activeGroups[0]?.id ?? "");
      } else if (cfg?.deliveryTarget?.kind === "group") {
        setDeliveryMode("group");
        setDeliveryChannelId("");
        setDeliveryGroupId(cfg.deliveryTarget.groupId);
        setDeliveryUrl("");
        setDeliveryLabel("");
      } else {
        setDeliveryMode("none");
        setDeliveryChannelId("");
        setDeliveryUrl("");
        setDeliveryLabel("");
        setDeliveryGroupId(activeGroups[0]?.id ?? "");
      }
      if (cfg?.handoff?.kind === "bot") {
        setHandoffMode("bot");
        setHandoffBotId(cfg.handoff.toBotId);
        setHandoffWorkflowId("");
        setHandoffInstruction(cfg.handoff.instruction);
      } else if (cfg?.handoff?.kind === "workflow") {
        setHandoffMode("workflow");
        setHandoffWorkflowId(cfg.handoff.workflowId);
        setHandoffBotId("");
        setHandoffInstruction(cfg.handoff.instruction);
      } else {
        setHandoffMode("none");
        setHandoffBotId("");
        setHandoffWorkflowId("");
        setHandoffInstruction("");
      }
      setExecutionWorkflowId(
        cfg?.executionTarget?.kind === "workflow" ? cfg.executionTarget.workflowId : "",
      );
      setAdvancedOpen(hasAdv);
      return;
    }

    const preferredBotId = initialDraft?.botId || defaultBotId;
    const firstBot =
      (preferredBotId && activeBots.find((b) => b.id === preferredBotId)?.id) ||
      activeBots[0]?.id ||
      "";
    setBotId(firstBot);
    setGroupId(null);
    setName(initialDraft?.name ?? "");
    setPrompt(initialDraft?.prompt ?? "");
    setTimezone(viewerZone);
    setActive(true);
    setNotify(true);
    setInChat(false);
    setQuietNoUpdate(false);
    setEndsOn("");
    setHasSchedule(true);
    setExecutionWorkflowId("");
    setSchedule(defaultConfigForDate(defaultDateKey));
    setWebhookEnabled(false);
    setWebhookFilterEventType("");
    setWebhookFilterRules([]);
    setGithubEnabled(false);
    setMessageProvider(null);
    setEmailSenders(null);
    setWatch(null);
    setModelKey("");
    setThinkingLevel("");
    setUseComputer(false);
    setMissedPolicy("run-once");
    setLimitPolicy("wait");
    setDeliveryMode("none");
    setDeliveryUrl("");
    setDeliveryLabel("");
    setDeliveryChannelId("");
    setDeliveryGroupId(activeGroups[0]?.id ?? "");
    setHandoffMode("none");
    setHandoffBotId("");
    setHandoffWorkflowId("");
    setHandoffInstruction("");
    setAdvancedOpen(false);
  }, [
    open,
    editingRoutine,
    extras,
    initialDraft,
    defaultBotId,
    defaultDateKey,
    viewerZone,
    activeBots,
    activeGroups,
  ]);

  useEffect(() => {
    if (!open || !editingRoutine || !extras) return;
    if (hydratedExtrasRef.current === editingRoutine.id) return;
    hydratedExtrasRef.current = editingRoutine.id;
    const cfg = extras.config;
    setQuietNoUpdate(Boolean(cfg.quietNoUpdate));
    setMissedPolicy(cfg.missedPolicy ?? "run-once");
    setLimitPolicy(cfg.limitPolicy ?? "wait");
    setWebhookFilterEventType(cfg.webhookFilter?.eventType ?? "");
    setWebhookFilterRules(cfg.webhookFilter?.filters ?? []);
    if (cfg.deliveryTarget?.kind === "notification_channel") {
      setDeliveryMode("notification_channel");
      setDeliveryChannelId(cfg.deliveryTarget.channelId);
      setDeliveryLabel(cfg.deliveryTarget.label ?? "");
    } else if (cfg.deliveryTarget?.kind === "webhook") {
      setDeliveryMode("webhook");
      setDeliveryUrl(cfg.deliveryTarget.url);
      setDeliveryLabel(cfg.deliveryTarget.label ?? "");
    } else if (cfg.deliveryTarget?.kind === "group") {
      setDeliveryMode("group");
      setDeliveryGroupId(cfg.deliveryTarget.groupId);
    }
    if (cfg.handoff?.kind === "bot") {
      setHandoffMode("bot");
      setHandoffBotId(cfg.handoff.toBotId);
      setHandoffInstruction(cfg.handoff.instruction);
    } else if (cfg.handoff?.kind === "workflow") {
      setHandoffMode("workflow");
      setHandoffWorkflowId(cfg.handoff.workflowId);
      setHandoffInstruction(cfg.handoff.instruction);
    }
    setExecutionWorkflowId(
      cfg.executionTarget?.kind === "workflow" ? cfg.executionTarget.workflowId : "",
    );
  }, [open, editingRoutine, extras]);

  useEffect(() => {
    if (!open || !advancedOpen || modelsLoaded) return;
    let cancelled = false;
    void Promise.all([rpc.models.credentials(), rpc.models.list()])
      .then(([nextCredentials, nextCatalog]) => {
        if (cancelled) return;
        setCredentials(nextCredentials);
        setCatalog(nextCatalog);
        setModelsLoaded(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [advancedOpen, modelsLoaded, open, rpc.models]);

  useEffect(() => {
    if (!open) {
      setWorkflowsLoaded(false);
      setChannelsLoaded(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open || workflowsLoaded) return;
    let cancelled = false;
    void loomWorkflowsApi
      .list()
      .then((res) => {
        if (cancelled) return;
        setWorkflows(res.workflows ?? []);
        setWorkflowsLoaded(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, workflowsLoaded]);

  useEffect(() => {
    if (!open || !advancedOpen || channelsLoaded) return;
    let cancelled = false;
    void loomNotificationChannelsApi
      .list()
      .then((list) => {
        if (cancelled) return;
        const enabled = list.filter((c) => c.enabled);
        setNotificationChannels(enabled);
        setChannelsLoaded(true);
        if (!deliveryChannelId && enabled[0]) {
          setDeliveryChannelId(enabled[0].id);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [advancedOpen, channelsLoaded, deliveryChannelId, open]);

  const selectedBot = activeBots.find((b) => b.id === botId);
  const emailQuery = useQuery({
    ...queries.bots.emailAddress.queryOptions({ input: { botId } }),
    enabled: open && Boolean(botId) && (advancedOpen || Boolean(emailSenders)),
  });
  const emailConfig = emailQuery.data;

  const modelOptions = useMemo(
    () => connectedModelOptions(credentials, catalog),
    [credentials, catalog],
  );
  const parsedModel = modelKey ? parseModelOptionKey(modelKey) : null;
  const selectedEntry = parsedModel
    ? catalog.find(
        (entry) => entry.provider === parsedModel.provider && entry.id === parsedModel.modelId,
      )
    : undefined;
  const selectedCredential = credentialForModel(
    credentials,
    parsedModel?.provider,
    parsedModel?.modelId,
  );
  const thinkingOptions = modelThinkingLevels(
    selectedCredential,
    selectedEntry,
    parsedModel?.modelId,
  ).filter((level) => level !== "off");
  const defaultThinkingLevel = modelDefaultThinkingLevel(
    selectedCredential,
    parsedModel?.modelId,
    thinkingOptions,
  );

  const readOnly = editingRoutine?.editable === false;
  const computedCron = useMemo(() => buildCronFromConfig(schedule), [schedule]);
  const cronPreview = useMemo(() => {
    if (!hasSchedule || watch || schedule.mode === "once") {
      return { valid: true, dates: [] as Date[] };
    }
    return previewNextCronRuns(computedCron, timezone, 3);
  }, [computedCron, hasSchedule, i18n.locale, schedule.mode, timezone, watch]);

  const timezoneOptions = useMemo(() => {
    const set = new Set<string>([viewerZone, timezone, ...COMMON_TIMEZONES]);
    return [...set];
  }, [timezone, viewerZone]);

  const todayKey = toDateKey(new Date(), timezone);
  const eventTriggered = routineEventTriggered({
    webhookEnabled,
    githubEnabled,
    messageProvider,
    emailSenders,
  });
  const slackAvailable = messageProviders.includes("slack");
  const computerOffered =
    editingRoutine?.useComputer !== undefined && !groupId && !watch && !inChat && !eventTriggered;

  const builtWebhookFilter: RoutineWebhookFilterConfig | null = useMemo(() => {
    const cleanType = webhookFilterEventType.trim();
    const cleanRules = webhookFilterRules.filter((r) => r.pointer.trim() || r.value.trim());
    if (!webhookEnabled || (!cleanType && cleanRules.length === 0)) return null;
    return {
      eventType: cleanType || null,
      filters: cleanRules,
    };
  }, [webhookEnabled, webhookFilterEventType, webhookFilterRules]);

  const builtDeliveryTarget: RoutineDeliveryTarget | null = useMemo(() => {
    if (deliveryMode === "notification_channel" && deliveryChannelId) {
      const ch = notificationChannels.find((c) => c.id === deliveryChannelId);
      return {
        kind: "notification_channel",
        channelId: deliveryChannelId,
        ...(ch ? { label: ch.name } : deliveryLabel.trim() ? { label: deliveryLabel.trim() } : {}),
      };
    }
    if (deliveryMode === "webhook") {
      const url = deliveryUrl.trim();
      if (!url) return null;
      return {
        kind: "webhook",
        url,
        ...(deliveryLabel.trim() ? { label: deliveryLabel.trim() } : {}),
      };
    }
    if (deliveryMode === "group" && deliveryGroupId) {
      const grp = activeGroups.find((g) => g.id === deliveryGroupId);
      return {
        kind: "group",
        groupId: deliveryGroupId,
        ...(grp ? { label: grp.name } : {}),
      };
    }
    return null;
  }, [
    activeGroups,
    deliveryChannelId,
    deliveryGroupId,
    deliveryLabel,
    deliveryMode,
    deliveryUrl,
    notificationChannels,
  ]);

  const builtHandoff: RoutineHandoffConfig | null = useMemo(() => {
    if (handoffMode === "bot" && handoffBotId && handoffBotId !== botId) {
      return { kind: "bot", toBotId: handoffBotId, instruction: handoffInstruction };
    }
    if (handoffMode === "workflow" && handoffWorkflowId) {
      return { kind: "workflow", workflowId: handoffWorkflowId, instruction: handoffInstruction };
    }
    return null;
  }, [botId, handoffBotId, handoffInstruction, handoffMode, handoffWorkflowId]);

  const advancedCount =
    (webhookEnabled ? 1 : 0) +
    (githubEnabled ? 1 : 0) +
    (messageProvider ? 1 : 0) +
    (emailSenders ? 1 : 0) +
    (watch ? 1 : 0) +
    (modelKey ? 1 : 0) +
    (useComputer ? 1 : 0) +
    (missedPolicy === "skip" || limitPolicy === "skip" ? 1 : 0) +
    (builtDeliveryTarget ? 1 : 0) +
    (builtHandoff ? 1 : 0);

  const hasAnyTrigger = (hasSchedule && !watch) || eventTriggered || Boolean(watch);

  function toggleWeekday(day: number) {
    setSchedule((prev) => {
      const exists = prev.weekdays.includes(day);
      const nextDays = exists ? prev.weekdays.filter((d) => d !== day) : [...prev.weekdays, day];
      return {
        ...prev,
        weekdays: nextDays.length > 0 ? nextDays : [day],
      };
    });
  }

  async function ensureWebhookSecret() {
    if (!botId) return;
    if (selectedBot?.webhookConfigured || revealedWebhookSecret) return;
    try {
      const res = await rpc.bots.ensureWebhookSecret({ botId });
      if (res.secret) setRevealedWebhookSecret(res.secret);
      onBotUpdated?.(botId, { webhookConfigured: true });
    } catch (err) {
      setError(errorText(err, t`Failed to create webhook secret`));
    }
  }

  async function rotateWebhookSecret() {
    if (!botId) return;
    try {
      const res = await rpc.bots.rotateWebhookSecret({ botId });
      if (res.secret) setRevealedWebhookSecret(res.secret);
      onBotUpdated?.(botId, { webhookConfigured: true });
    } catch (err) {
      setError(errorText(err, t`Failed to reset webhook secret`));
    }
  }

  async function revealWebhookSecret() {
    if (!botId) return;
    try {
      await withIdentityConfirmation(async () => {
        const res = await rpc.bots.revealWebhookSecret({ botId });
        setRevealedWebhookSecret(res.secret);
      });
    } catch (err) {
      if (!isIdentityConfirmationRequired(err)) {
        setError(errorText(err, t`Failed to read webhook secret`));
      }
    }
  }

  async function handleTestWebhookClick() {
    if (!editingRoutine || !onTestWebhook || webhookTesting) return;
    let payloadObj: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(webhookTestJson.trim() || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setError(t`Test payload must be a valid JSON object`);
        return;
      }
      payloadObj = parsed as Record<string, unknown>;
    } catch {
      setError(t`Invalid test payload JSON format`);
      return;
    }
    setWebhookTesting(true);
    setWebhookTestResult(null);
    setError(null);
    try {
      await routineExtrasApi.patchRoutineExtras(editingRoutine.id, {
        webhookFilter: builtWebhookFilter,
      });
      const res = await onTestWebhook(editingRoutine.id, {
        payload: payloadObj,
        triggerRun: webhookTestTriggerRun,
      });
      setWebhookTestResult(res);
    } catch (err) {
      setError(errorText(err, t`Failed to send test event`));
    } finally {
      setWebhookTesting(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (readOnly || saving || deleting) return;
    if (!botId) {
      setError(t`Please select an assistant`);
      return;
    }
    if (!hasAnyTrigger) {
      setError(t`Enable a recurring schedule or add at least one event trigger`);
      return;
    }
    if (hasSchedule && !watch && schedule.mode !== "once" && !cronPreview.valid) {
      setError(cronPreview.error ?? t`Invalid cron expression`);
      return;
    }
    if (deliveryMode === "notification_channel" && !deliveryChannelId) {
      setError(t`Please select a configured notification channel`);
      return;
    }
    if (deliveryMode === "webhook" && !deliveryUrl.trim()) {
      setError(t`Please enter a target URL for external webhook delivery`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(
        {
          botId,
          groupId,
          name,
          prompt,
          timezone,
          active,
          notify,
          inChat: watch ? false : inChat,
          quietNoUpdate,
          missedPolicy,
          limitPolicy,
          endsOn,
          hasSchedule: hasSchedule && !watch,
          schedule,
          webhookEnabled,
          webhookFilter: builtWebhookFilter,
          githubEnabled,
          messageProvider,
          emailSenders,
          watch,
          deliveryTarget: builtDeliveryTarget,
          handoff: builtHandoff,
          executionTarget: executionWorkflowId
            ? {
                kind: "workflow",
                workflowId: executionWorkflowId,
                ...(prompt.trim() ? { triggerInput: prompt.trim() } : {}),
              }
            : null,
          modelKey,
          thinkingLevel,
          useComputer: groupId ? false : useComputer,
        },
        editingRoutine,
      );
      onOpenChange(false);
    } catch (err) {
      setError(errorText(err, t`Failed to save schedule, please try again`));
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!editingRoutine || !onDelete || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await onDelete(editingRoutine);
      setDeleteConfirmOpen(false);
      onOpenChange(false);
    } catch (err) {
      setError(errorText(err, t`Failed to delete schedule`));
    } finally {
      setDeleting(false);
    }
  }

  const usesClockTime =
    schedule.mode === "daily" ||
    schedule.mode === "weekdays" ||
    schedule.mode === "weekly" ||
    schedule.mode === "monthly" ||
    schedule.mode === "once";

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          showCloseButton={false}
          className="flex max-h-[calc(100%-2rem)] w-[660px] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden rounded-[16px] border border-border/80 bg-dialog p-0 shadow-[0_18px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] sm:max-w-[660px]"
        >
          <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
            <div className="rk-scroll flex-1 space-y-5 overflow-y-auto p-6">
              {/* Modal Header */}
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3.5">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_4px_12px_rgba(20,21,24,0.16)]">
                    <CalendarClock className="size-[18px]" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <DialogTitle className="text-[18px] font-semibold tracking-tight text-foreground">
                      {editingRoutine ? t`Edit Scheduled Automation` : t`New Scheduled Automation`}
                    </DialogTitle>
                    <p className="mt-0.5 text-label text-muted-foreground">
                      {editingRoutine
                        ? (() => {
                            const botLabel = selectedBot?.name ?? t`Assistant`;
                            return t`Automatically executed on schedule by ${botLabel}`;
                          })()
                        : t`Configure trigger cadence and instructions to run automatically and report back`}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  aria-label={t`Close dialog`}
                  onClick={() => onOpenChange(false)}
                  className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-[18px]" aria-hidden="true" />
                </button>
              </div>

              {readOnly ? (
                <div className="rounded-xl border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-label text-foreground">
                  {t`Created by another workspace member. You can toggle, run now, or delete it, but cannot edit instructions or schedule.`}
                </div>
              ) : null}

              {/* 1. Assistant */}
              <div className="space-y-2">
                <span className="block text-label font-medium text-muted-foreground">
                  {t`Assistant`}
                </span>
                {editingRoutine ? (
                  <div className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-card px-3 py-1.5 text-body-sm font-medium text-foreground shadow-xs">
                    {selectedBot ? (
                      <BotAvatar
                        avatarSet={selectedBot.avatarSet}
                        color={selectedBot.color}
                        identity={selectedBot.id}
                        status={selectedBot.status}
                        size={20}
                      />
                    ) : null}
                    <span>{selectedBot?.name ?? t`Default Assistant`}</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {activeBots.map((bot) => {
                      const selected = bot.id === botId;
                      return (
                        <button
                          key={bot.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => {
                            setBotId(bot.id);
                            setRevealedWebhookSecret(null);
                            if (groupId) {
                              const currentGroup = activeGroups.find((g) => g.id === groupId);
                              if (!currentGroup?.members.some((m) => m.botId === bot.id)) {
                                setGroupId(null);
                              }
                            }
                          }}
                          className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-label font-medium transition-all ${
                            selected
                              ? "bg-primary text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.14)]"
                              : "border border-border/60 bg-card text-foreground hover:bg-muted/60"
                          }`}
                        >
                          <BotAvatar
                            avatarSet={bot.avatarSet}
                            color={bot.color}
                            identity={bot.id}
                            status={bot.status}
                            size={20}
                          />
                          <span className="max-w-[140px] truncate">{bot.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {activeGroups.length > 0 ? (
                  <div className="space-y-1.5 pt-1">
                    <span className="block text-caption font-medium text-muted-foreground">
                      {t`Post output to`}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={readOnly}
                        aria-pressed={groupId === null}
                        onClick={() => setGroupId(null)}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-caption font-medium transition-colors ${
                          groupId === null
                            ? "bg-primary text-primary-foreground shadow-xs"
                            : "border border-border/55 bg-card text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <span>{t`Direct chat`}</span>
                      </button>
                      {activeGroups.map((group) => {
                        const botInGroup = group.members.some((m) => m.botId === botId);
                        const disabledByEdit = Boolean(editingRoutine && !botInGroup);
                        const selected = groupId === group.id;
                        return (
                          <button
                            key={group.id}
                            type="button"
                            disabled={readOnly || disabledByEdit}
                            aria-pressed={selected}
                            onClick={() => {
                              setGroupId(group.id);
                              setUseComputer(false);
                              if (!editingRoutine && !botInGroup) {
                                const firstMember = group.members.find((m) =>
                                  activeBots.some((b) => b.id === m.botId),
                                );
                                if (firstMember) {
                                  setBotId(firstMember.botId);
                                }
                              }
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-caption font-medium transition-colors disabled:opacity-45 ${
                              selected
                                ? "bg-primary text-primary-foreground shadow-xs"
                                : "border border-border/55 bg-card text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            <Users className="size-3" aria-hidden="true" />
                            <span className="max-w-[140px] truncate">{group.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* 2. Task Name */}
              <div className="space-y-1.5">
                <label
                  htmlFor={`${fieldId}-name`}
                  className="block text-label font-medium text-muted-foreground"
                >
                  {t`Task Name`}
                </label>
                <Input
                  id={`${fieldId}-name`}
                  value={name}
                  maxLength={ROUTINE_NAME_MAX_LENGTH}
                  disabled={readOnly}
                  placeholder={t`e.g. Daily Design Digest / Weekday Release Check`}
                  onChange={(e) => setName(e.target.value)}
                  className="h-10 rounded-xl border-border/60 bg-card px-3.5 text-body-sm"
                />
              </div>

              {/* 3. Prompt */}
              <div className="space-y-1.5">
                <label
                  htmlFor={`${fieldId}-prompt`}
                  className="block text-label font-medium text-muted-foreground"
                >
                  {t`Instructions`}
                </label>
                <Textarea
                  id={`${fieldId}-prompt`}
                  value={prompt}
                  rows={3}
                  disabled={readOnly}
                  placeholder={t`Tell the assistant what to do on each run, how to format it, and where to save or deliver the result…`}
                  onChange={(e) => setPrompt(e.target.value)}
                  className="resize-none rounded-xl border-border/60 bg-card px-3.5 py-2.5 text-body-sm"
                />
              </div>

              {/* 3.5 Workflow Selector (optional direct workflow execution) */}
              {workflows.length > 0 || Boolean(executionWorkflowId) ? (
                <div className="space-y-1.5">
                  <label
                    htmlFor={`${fieldId}-workflow`}
                    className="block text-label font-medium text-muted-foreground"
                  >
                    {t`Workflow`}
                  </label>
                  <OptionSelect
                    id={`${fieldId}-workflow`}
                    aria-label={t`Workflow`}
                    disabled={readOnly}
                    value={executionWorkflowId || "__none__"}
                    options={[
                      { value: "__none__", label: t`None` },
                      ...(executionWorkflowId &&
                      !workflows.some((w) => w.workflow.id === executionWorkflowId)
                        ? [{ value: executionWorkflowId, label: t`Unavailable workflow` }]
                        : []),
                      ...workflows.map((item) => ({
                        value: item.workflow.id,
                        label: item.workflow.name,
                      })),
                    ]}
                    onValueChange={(next) => {
                      const wfId = next === "__none__" ? "" : next;
                      setExecutionWorkflowId(wfId);
                      if (wfId && !name.trim()) {
                        const matched = workflows.find((w) => w.workflow.id === wfId);
                        if (matched) setName(matched.workflow.name);
                      }
                    }}
                    className="h-10 rounded-xl border-border/60 bg-card px-3.5 text-body-sm"
                  />
                </div>
              ) : null}

              {/* 4. Cadence (Soft Recessed Card) */}
              {watch ? (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/45 bg-muted/45 px-4 py-3 text-label text-muted-foreground">
                  <div className="flex items-center gap-2">
                    <Eye className="size-4 shrink-0" aria-hidden="true" />
                    <span>
                      {t`Condition watcher enabled — checks run automatically on the watch interval without an extra schedule`}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-3.5 rounded-2xl border border-border/45 bg-muted/45 p-4">
                  {/* Top Row: Title + Optional toggle + Timezone */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex items-center gap-1.5 text-body-sm font-medium text-foreground">
                        <Clock className="size-4 text-muted-foreground" aria-hidden="true" />
                        <span>{t`Schedule`}</span>
                      </span>
                      {eventTriggered ? (
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => setHasSchedule((prev) => !prev)}
                          className={`rounded-full px-2.5 py-0.5 text-caption font-medium transition-colors ${
                            hasSchedule
                              ? "bg-primary text-primary-foreground"
                              : "border border-border/60 bg-card text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {hasSchedule ? t`Schedule on` : t`Event-only (click to add schedule)`}
                        </button>
                      ) : null}
                    </div>
                    <OptionSelect
                      aria-label={t`Timezone`}
                      size="sm"
                      disabled={readOnly || !hasSchedule}
                      value={timezone}
                      options={timezoneOptions.map((tzOpt) => ({ value: tzOpt, label: tzOpt }))}
                      onValueChange={setTimezone}
                      className="w-auto max-w-[200px] font-mono text-caption"
                    />
                  </div>

                  {hasSchedule ? (
                    <>
                      {/* Cadence Segmented Pill Bar */}
                      <div
                        role="tablist"
                        aria-label={t`Repeat cadence`}
                        className="flex flex-wrap items-center gap-0.5 rounded-full bg-muted p-0.5"
                      >
                        {MODE_OPTIONS.map((opt) => {
                          const selected = schedule.mode === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="tab"
                              aria-selected={selected}
                              disabled={readOnly}
                              onClick={() => setSchedule((prev) => ({ ...prev, mode: opt.id }))}
                              className={`rounded-full px-3 py-1 text-label font-medium whitespace-nowrap transition-all ${
                                selected
                                  ? "bg-primary text-primary-foreground shadow-[0_2px_6px_rgba(20,21,24,0.14)]"
                                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                              }`}
                            >
                              {i18n._(opt.label)}
                            </button>
                          );
                        })}
                      </div>

                      {/* Mode-Specific Controls */}
                      {schedule.mode === "once" ? (
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label
                              htmlFor={`${fieldId}-once-date`}
                              className="block text-caption text-muted-foreground"
                            >
                              {t`Run date`}
                            </label>
                            <input
                              id={`${fieldId}-once-date`}
                              type="date"
                              disabled={readOnly}
                              min={todayKey}
                              value={schedule.onceDate}
                              onChange={(e) =>
                                setSchedule((prev) => ({ ...prev, onceDate: e.target.value }))
                              }
                              className="h-9 w-full rounded-full border border-border/55 bg-card px-3.5 font-mono text-label text-foreground outline-none focus:ring-2 focus:ring-ring"
                            />
                          </div>
                          <div className="space-y-1">
                            <label
                              htmlFor={`${fieldId}-once-time`}
                              className="block text-caption text-muted-foreground"
                            >
                              {t`Run time`}
                            </label>
                            <input
                              id={`${fieldId}-once-time`}
                              type="time"
                              disabled={readOnly}
                              value={schedule.time}
                              onChange={(e) =>
                                setSchedule((prev) => ({ ...prev, time: e.target.value }))
                              }
                              className="h-9 w-full rounded-full border border-border/55 bg-card px-3.5 font-mono text-label text-foreground outline-none focus:ring-2 focus:ring-ring"
                            />
                          </div>
                        </div>
                      ) : null}

                      {schedule.mode === "weekly" ? (
                        <div className="space-y-1.5">
                          <span className="block text-caption text-muted-foreground">
                            {t`Days of week`}
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {WEEKDAY_CHIP_DESCRIPTORS.map((day) => {
                              const activeDay = schedule.weekdays.includes(day.value);
                              return (
                                <button
                                  key={day.value}
                                  type="button"
                                  disabled={readOnly}
                                  onClick={() => toggleWeekday(day.value)}
                                  className={`flex size-8 items-center justify-center rounded-full border text-label font-medium transition-colors ${
                                    activeDay
                                      ? "border-primary bg-primary text-primary-foreground shadow-xs"
                                      : "border-border/60 bg-card text-muted-foreground hover:text-foreground"
                                  }`}
                                >
                                  {i18n._(day.label)}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}

                      {schedule.mode === "monthly" ? (
                        <div className="flex items-center gap-2.5">
                          <label
                            htmlFor={`${fieldId}-month-day`}
                            className="text-label text-muted-foreground"
                          >
                            {t`On day`}
                          </label>
                          <input
                            id={`${fieldId}-month-day`}
                            type="number"
                            min={1}
                            max={31}
                            disabled={readOnly}
                            value={schedule.monthDay}
                            onChange={(e) =>
                              setSchedule((prev) => ({
                                ...prev,
                                monthDay: Math.min(31, Math.max(1, Number(e.target.value) || 1)),
                              }))
                            }
                            className="h-8 w-20 rounded-full border border-border/55 bg-card px-3 text-center font-mono text-label text-foreground tabular-nums outline-none focus:ring-2 focus:ring-ring"
                          />
                          <span className="text-label text-muted-foreground">{t`of each month`}</span>
                        </div>
                      ) : null}

                      {usesClockTime && schedule.mode !== "once" ? (
                        <div className="flex flex-col gap-2">
                          <div className="flex flex-wrap items-center gap-3">
                            <label
                              htmlFor={`${fieldId}-time`}
                              className="shrink-0 text-label text-muted-foreground"
                            >
                              {t`Run time`}
                            </label>
                            <input
                              id={`${fieldId}-time`}
                              type="time"
                              disabled={readOnly}
                              value={schedule.time}
                              onChange={(e) =>
                                setSchedule((prev) => ({ ...prev, time: e.target.value }))
                              }
                              className="rounded-full border border-border/55 bg-card px-3.5 py-1 font-mono text-label text-foreground tabular-nums outline-none focus:ring-2 focus:ring-ring"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {QUICK_SCHEDULE_TIMES.map((preset) => {
                              const activeChip = schedule.time === preset;
                              return (
                                <button
                                  key={preset}
                                  type="button"
                                  disabled={readOnly}
                                  onClick={() => setSchedule((prev) => ({ ...prev, time: preset }))}
                                  className={`rounded-full px-2.5 py-1 font-mono text-caption tabular-nums transition-all ${
                                    activeChip
                                      ? "bg-primary text-primary-foreground shadow-[0_2px_6px_rgba(20,21,24,0.14)]"
                                      : "border border-border/45 bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                                  }`}
                                >
                                  {preset}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}

                      {schedule.mode === "interval" ? (
                        <div className="flex flex-wrap items-center gap-2.5">
                          <label
                            htmlFor={`${fieldId}-interval`}
                            className="text-label text-muted-foreground"
                          >
                            {t`Every`}
                          </label>
                          <input
                            id={`${fieldId}-interval`}
                            type="number"
                            min={1}
                            max={
                              schedule.intervalUnit === "minutes"
                                ? 59
                                : schedule.intervalUnit === "hours"
                                  ? 23
                                  : 31
                            }
                            disabled={readOnly}
                            value={schedule.intervalValue}
                            onChange={(e) =>
                              setSchedule((prev) => ({
                                ...prev,
                                intervalValue: Math.max(1, Number(e.target.value) || 1),
                              }))
                            }
                            className="h-8 w-20 rounded-full border border-border/55 bg-card px-3 text-center font-mono text-label text-foreground tabular-nums outline-none focus:ring-2 focus:ring-ring"
                          />
                          <div className="inline-flex rounded-full border border-border/45 bg-card p-0.5">
                            {INTERVAL_UNIT_OPTIONS.map((unit) => (
                              <button
                                key={unit.id}
                                type="button"
                                disabled={readOnly}
                                onClick={() =>
                                  setSchedule((prev) => ({ ...prev, intervalUnit: unit.id }))
                                }
                                className={`rounded-full px-2.5 py-1 text-label transition-colors ${
                                  schedule.intervalUnit === unit.id
                                    ? "bg-primary font-medium text-primary-foreground shadow-xs"
                                    : "text-muted-foreground hover:text-foreground"
                                }`}
                              >
                                {i18n._(unit.label)}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : null}

                      {schedule.mode === "custom" ? (
                        <div className="space-y-1.5">
                          <label
                            htmlFor={`${fieldId}-custom-cron`}
                            className="block text-caption text-muted-foreground"
                          >
                            {t`Standard 5-field Cron (min hour day month weekday)`}
                          </label>
                          <Input
                            id={`${fieldId}-custom-cron`}
                            disabled={readOnly}
                            value={schedule.customCron}
                            placeholder="0 9 * * 1-5"
                            onChange={(e) =>
                              setSchedule((prev) => ({ ...prev, customCron: e.target.value }))
                            }
                            className="rounded-xl border-border/60 bg-card font-mono text-body-sm"
                          />
                        </div>
                      ) : null}

                      {/* Next Runs Preview + End Date */}
                      {schedule.mode !== "once" ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/40 pt-3 text-caption">
                          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground tabular-nums">
                            <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
                            {cronPreview.valid ? (
                              <span className="truncate">
                                {(() => {
                                  const nextRunsStr = cronPreview.dates
                                    .map(
                                      (d) =>
                                        `${formatDayMonthLabel(toDateKey(d, timezone))} ${formatClockHHMM(d, timezone)}`,
                                    )
                                    .join(", ");
                                  return t`Next runs: ${nextRunsStr}`;
                                })()}
                              </span>
                            ) : (
                              <span className="text-destructive">{cronPreview.error}</span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-2 text-muted-foreground">
                            <label htmlFor={`${fieldId}-ends-on`}>{t`End date`}</label>
                            <input
                              id={`${fieldId}-ends-on`}
                              type="date"
                              disabled={readOnly}
                              min={todayKey}
                              value={endsOn}
                              onChange={(e) => setEndsOn(e.target.value)}
                              className="rounded-full border border-border/55 bg-card px-3 py-1 font-mono text-caption text-foreground outline-none transition-colors hover:bg-muted/40 focus:ring-2 focus:ring-ring"
                            />
                          </div>
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </div>
              )}

              {/* 5. Option Toggle Cards */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-border/45 bg-muted/40 px-3.5 py-3 transition-colors hover:bg-muted/65">
                  <label htmlFor={`${fieldId}-active`} className="min-w-0 flex-1 cursor-pointer">
                    <span className="block text-label font-medium text-foreground">
                      {t`Enable immediately`}
                    </span>
                    <span className="block text-caption text-muted-foreground">
                      {t`Trigger automatically after saving`}
                    </span>
                  </label>
                  <Switch
                    id={`${fieldId}-active`}
                    checked={active}
                    disabled={readOnly}
                    onCheckedChange={setActive}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 rounded-2xl border border-border/45 bg-muted/40 px-3.5 py-3 transition-colors hover:bg-muted/65">
                  <label
                    htmlFor={`${fieldId}-in-chat`}
                    className={`min-w-0 flex-1 ${watch ? "opacity-50" : "cursor-pointer"}`}
                  >
                    <span className="block text-label font-medium text-foreground">
                      {t`Post in main chat`}
                    </span>
                    <span className="block text-caption text-muted-foreground">
                      {t`Continue directly in main conversation`}
                    </span>
                  </label>
                  <Switch
                    id={`${fieldId}-in-chat`}
                    checked={watch ? false : inChat}
                    disabled={readOnly || Boolean(watch)}
                    onCheckedChange={(checked) => {
                      setInChat(checked);
                      if (checked) setUseComputer(false);
                    }}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 rounded-2xl border border-border/45 bg-muted/40 px-3.5 py-3 transition-colors hover:bg-muted/65">
                  <label htmlFor={`${fieldId}-notify`} className="min-w-0 flex-1 cursor-pointer">
                    <span className="block text-label font-medium text-foreground">
                      {t`Notify on finish`}
                    </span>
                    <span className="block text-caption text-muted-foreground">
                      {t`Alert me when a run completes`}
                    </span>
                  </label>
                  <Switch
                    id={`${fieldId}-notify`}
                    checked={notify}
                    disabled={readOnly}
                    onCheckedChange={setNotify}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 rounded-2xl border border-border/45 bg-muted/40 px-3.5 py-3 transition-colors hover:bg-muted/65">
                  <label htmlFor={`${fieldId}-quiet`} className="min-w-0 flex-1 cursor-pointer">
                    <span className="block text-label font-medium text-foreground">
                      {t`Quiet if unchanged`}
                    </span>
                    <span className="block text-caption text-muted-foreground">
                      {t`Skip message when there are no updates`}
                    </span>
                  </label>
                  <Switch
                    id={`${fieldId}-quiet`}
                    checked={quietNoUpdate}
                    disabled={readOnly}
                    onCheckedChange={setQuietNoUpdate}
                  />
                </div>
              </div>

              {/* 6. Integrated In-Place Advanced Triggers & Model Override */}
              <div className="rounded-2xl border border-border/45 bg-muted/25">
                <button
                  type="button"
                  aria-expanded={advancedOpen}
                  onClick={() => setAdvancedOpen((prev) => !prev)}
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-start text-label font-medium text-foreground transition-colors hover:bg-muted/40"
                >
                  <span className="inline-flex items-center gap-2">
                    <SlidersHorizontal
                      className="size-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span>{t`Advanced Triggers & Model`}</span>
                    {advancedCount > 0 ? (
                      <span className="rounded-full bg-primary px-2 py-0.5 font-mono text-caption text-primary-foreground tabular-nums">
                        {t`${advancedCount} configured`}
                      </span>
                    ) : null}
                  </span>
                  <ChevronDown
                    className={`size-4 text-muted-foreground transition-transform ${
                      advancedOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {advancedOpen ? (
                  <div className="space-y-4 border-t border-border/40 px-4 py-4">
                    {/* Event Triggers Picker Chips */}
                    <div className="space-y-2.5">
                      <span className="block text-caption font-medium text-muted-foreground">
                        {t`Event triggers (can be combined with schedule or used standalone)`}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => {
                            const next = !webhookEnabled;
                            setWebhookEnabled(next);
                            if (next) {
                              setUseComputer(false);
                              void ensureWebhookSecret();
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-label font-medium transition-colors ${
                            webhookEnabled
                              ? "bg-primary text-primary-foreground shadow-xs"
                              : "border border-border/55 bg-card text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <Globe className="size-3.5" aria-hidden="true" />
                          <span>Webhook</span>
                        </button>

                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => {
                            const next = !githubEnabled;
                            setGithubEnabled(next);
                            if (next) {
                              setUseComputer(false);
                              void ensureWebhookSecret();
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-label font-medium transition-colors ${
                            githubEnabled
                              ? "bg-primary text-primary-foreground shadow-xs"
                              : "border border-border/55 bg-card text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <GitBranch className="size-3.5" aria-hidden="true" />
                          <span>{t`GitHub Events`}</span>
                        </button>

                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => {
                            if (watch) {
                              setWatch(null);
                              setHasSchedule(true);
                            } else {
                              setWatch(emptyWatchDraft());
                              setHasSchedule(false);
                              setUseComputer(false);
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-label font-medium transition-colors ${
                            watch
                              ? "bg-primary text-primary-foreground shadow-xs"
                              : "border border-border/55 bg-card text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <Eye className="size-3.5" aria-hidden="true" />
                          <span>{t`Condition Watch`}</span>
                        </button>

                        {emailConfig ? (
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => {
                              setEmailSenders((prev) => (prev ? null : "owner"));
                              setUseComputer(false);
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-label font-medium transition-colors ${
                              emailSenders
                                ? "bg-primary text-primary-foreground shadow-xs"
                                : "border border-border/55 bg-card text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            <Mail className="size-3.5" aria-hidden="true" />
                            <span>{t`Email Trigger`}</span>
                          </button>
                        ) : null}

                        {slackAvailable ? (
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => {
                              setMessageProvider((prev) => (prev === "slack" ? null : "slack"));
                              setUseComputer(false);
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-label font-medium transition-colors ${
                              messageProvider === "slack"
                                ? "bg-primary text-primary-foreground shadow-xs"
                                : "border border-border/55 bg-card text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            <MessageSquare className="size-3.5" aria-hidden="true" />
                            <span>{t`Slack Message`}</span>
                          </button>
                        ) : null}
                      </div>

                      {/* Active Trigger Config Cards */}
                      <fieldset disabled={readOnly} className="space-y-2.5">
                        {webhookEnabled ? (
                          <>
                            <InboundTriggerCard
                              kind="webhook"
                              saved={Boolean(editingRoutine)}
                              path={appBotInboundUrl(inboundOrigin, botId, "webhook")}
                              secret={revealedWebhookSecret}
                              configured={Boolean(
                                selectedBot?.webhookConfigured || revealedWebhookSecret,
                              )}
                              onRemove={() => setWebhookEnabled(false)}
                              onRotate={() => void rotateWebhookSecret()}
                              onReveal={() => void revealWebhookSecret()}
                              onHide={() => setRevealedWebhookSecret(null)}
                            />
                            <div className="space-y-3 rounded-xl border border-border/50 bg-card/80 p-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 text-caption font-medium text-foreground">
                                  <Filter
                                    className="size-3.5 text-muted-foreground"
                                    aria-hidden="true"
                                  />
                                  <span>{t`Webhook Event Filters`}</span>
                                </span>
                                <span className="text-caption text-muted-foreground">
                                  {t`Leave blank to accept all`}
                                </span>
                              </div>
                              <div className="space-y-1.5">
                                <label
                                  htmlFor={`${fieldId}-wh-event`}
                                  className="block text-caption text-muted-foreground"
                                >
                                  {t`Event type (matches type / event / x-event-type)`}
                                </label>
                                <Input
                                  id={`${fieldId}-wh-event`}
                                  value={webhookFilterEventType}
                                  placeholder={t`e.g. order.created`}
                                  onChange={(e) => setWebhookFilterEventType(e.target.value)}
                                  className="h-8 rounded-lg border-border/55 bg-background font-mono text-label"
                                />
                              </div>
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <span className="text-caption text-muted-foreground">
                                    {t`Field conditions (JSON pointer = expected value)`}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setWebhookFilterRules((prev) => [
                                        ...prev,
                                        { pointer: "/data/status", value: "" },
                                      ])
                                    }
                                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium text-primary hover:bg-muted"
                                  >
                                    <Plus className="size-3" aria-hidden="true" />
                                    <span>{t`Add condition`}</span>
                                  </button>
                                </div>
                                {webhookFilterRules.map((rule, idx) => (
                                  <div key={idx} className="flex items-center gap-1.5">
                                    <Input
                                      aria-label={t`Field path ${idx + 1}`}
                                      value={rule.pointer}
                                      placeholder="/data/status"
                                      onChange={(e) =>
                                        setWebhookFilterRules((prev) =>
                                          prev.map((item, i) =>
                                            i === idx ? { ...item, pointer: e.target.value } : item,
                                          ),
                                        )
                                      }
                                      className="h-8 flex-1 rounded-lg border-border/55 bg-background font-mono text-caption"
                                    />
                                    <span className="text-caption text-muted-foreground">=</span>
                                    <Input
                                      aria-label={t`Expected value ${idx + 1}`}
                                      value={rule.value}
                                      placeholder="paid"
                                      onChange={(e) =>
                                        setWebhookFilterRules((prev) =>
                                          prev.map((item, i) =>
                                            i === idx ? { ...item, value: e.target.value } : item,
                                          ),
                                        )
                                      }
                                      className="h-8 flex-1 rounded-lg border-border/55 bg-background font-mono text-caption"
                                    />
                                    <button
                                      type="button"
                                      aria-label={t`Remove filter rule`}
                                      onClick={() =>
                                        setWebhookFilterRules((prev) =>
                                          prev.filter((_, i) => i !== idx),
                                        )
                                      }
                                      className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive"
                                    >
                                      <X className="size-3.5" aria-hidden="true" />
                                    </button>
                                  </div>
                                ))}
                              </div>

                              {editingRoutine && onTestWebhook ? (
                                <div className="space-y-2 border-t border-border/40 pt-2.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="inline-flex items-center gap-1.5 text-caption font-medium text-foreground">
                                      <FlaskConical
                                        className="size-3.5 text-muted-foreground"
                                        aria-hidden="true"
                                      />
                                      <span>{t`Test Webhook`}</span>
                                    </span>
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-caption text-muted-foreground">
                                      <Checkbox
                                        checked={webhookTestTriggerRun}
                                        onCheckedChange={(checked) =>
                                          setWebhookTestTriggerRun(Boolean(checked))
                                        }
                                      />
                                      <span>{t`Run task if matched`}</span>
                                    </label>
                                  </div>
                                  <div className="flex items-start gap-2">
                                    <Textarea
                                      aria-label={t`Webhook test JSON payload`}
                                      rows={2}
                                      value={webhookTestJson}
                                      onChange={(e) => setWebhookTestJson(e.target.value)}
                                      className="min-h-0 flex-1 resize-none rounded-lg border-border/55 bg-background px-2.5 py-1.5 font-mono text-caption"
                                    />
                                    <button
                                      type="button"
                                      disabled={webhookTesting}
                                      onClick={() => void handleTestWebhookClick()}
                                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                                    >
                                      <Send className="size-3" aria-hidden="true" />
                                      <span>{webhookTesting ? t`Testing…` : t`Send Test`}</span>
                                    </button>
                                  </div>
                                  {webhookTestResult ? (
                                    <div
                                      className={`rounded-lg px-2.5 py-1.5 text-caption ${
                                        webhookTestResult.matched
                                          ? "bg-success/10 text-success"
                                          : "bg-warning/15 text-foreground"
                                      }`}
                                    >
                                      {webhookTestResult.matched
                                        ? webhookTestResult.runId
                                          ? t`Filter matched and run dispatched (${webhookTestResult.runId})`
                                          : t`Filter matched — payload and rules validated`
                                        : (() => {
                                            const missReason =
                                              webhookTestResult.detail || webhookTestResult.reason;
                                            return t`Not matched: ${missReason}`;
                                          })()}
                                    </div>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          </>
                        ) : null}

                        {githubEnabled ? (
                          <InboundTriggerCard
                            kind="github"
                            saved={Boolean(editingRoutine)}
                            path={appBotInboundUrl(inboundOrigin, botId, "github")}
                            secret={revealedWebhookSecret}
                            configured={Boolean(
                              selectedBot?.webhookConfigured || revealedWebhookSecret,
                            )}
                            onRemove={() => setGithubEnabled(false)}
                            onRotate={() => void rotateWebhookSecret()}
                            onReveal={() => void revealWebhookSecret()}
                            onHide={() => setRevealedWebhookSecret(null)}
                          />
                        ) : null}

                        {watch ? (
                          <WatchTriggerCard
                            key={editingRoutine?.id ?? "draft"}
                            botId={botId}
                            watch={watch}
                            savedMcp={editingRoutine?.watch?.kind === "mcp"}
                            state={editingRoutine?.watch ? editingRoutine.watchState : null}
                            onChange={setWatch}
                            onRemove={() => {
                              setWatch(null);
                              setHasSchedule(true);
                            }}
                          />
                        ) : null}

                        {messageProvider ? (
                          <MessageTriggerCard
                            provider={messageProvider}
                            onRemove={() => setMessageProvider(null)}
                          />
                        ) : null}

                        {emailSenders && selectedBot ? (
                          <EmailTriggerCard
                            key={botId}
                            bot={{ id: selectedBot.id, name: selectedBot.name }}
                            domain={emailConfig?.domain ?? null}
                            address={emailConfig?.address ?? null}
                            senders={emailSenders}
                            onChange={setEmailSenders}
                            onRemove={() => setEmailSenders(null)}
                          />
                        ) : null}
                      </fieldset>
                    </div>

                    {/* Recovery Policies */}
                    <div className="grid grid-cols-1 gap-3 border-t border-border/40 pt-3.5 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label
                          htmlFor={`${fieldId}-missed-policy`}
                          className="block text-caption font-medium text-muted-foreground"
                        >
                          {t`Missed Run Policy`}
                        </label>
                        <OptionSelect
                          id={`${fieldId}-missed-policy`}
                          aria-label={t`Missed Run Policy`}
                          disabled={readOnly}
                          value={missedPolicy}
                          options={[
                            { value: "run-once", label: t`Catch up most recent missed run` },
                            { value: "skip", label: t`Skip and log` },
                          ]}
                          onValueChange={(next) => setMissedPolicy(next as RoutineMissedPolicy)}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor={`${fieldId}-limit-policy`}
                          className="block text-caption font-medium text-muted-foreground"
                        >
                          {t`Quota Limit Policy`}
                        </label>
                        <OptionSelect
                          id={`${fieldId}-limit-policy`}
                          aria-label={t`Quota Limit Policy`}
                          disabled={readOnly}
                          value={limitPolicy}
                          options={[
                            { value: "wait", label: t`Queue and wait for recovery` },
                            { value: "skip", label: t`Skip this run and log` },
                          ]}
                          onValueChange={(next) => setLimitPolicy(next as RoutineLimitPolicy)}
                        />
                      </div>
                    </div>

                    {/* External Result Delivery */}
                    <div className="space-y-2.5 border-t border-border/40 pt-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-caption font-medium text-muted-foreground">
                          <Send className="size-3.5" aria-hidden="true" />
                          <span>{t`Auto-Deliver Results`}</span>
                        </span>
                        <div className="inline-flex rounded-full border border-border/50 bg-card p-0.5 text-caption">
                          {(
                            [
                              { id: "none" as const, label: t`None` },
                              ...(notificationChannels.length > 0 ||
                              deliveryMode === "notification_channel"
                                ? [{ id: "notification_channel" as const, label: t`Channel` }]
                                : []),
                              { id: "webhook" as const, label: t`External Webhook` },
                              ...(activeGroups.length > 0
                                ? [{ id: "group" as const, label: t`Forward to Group` }]
                                : []),
                            ] satisfies Array<{
                              id: "none" | "notification_channel" | "webhook" | "group";
                              label: string;
                            }>
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={readOnly}
                              onClick={() => setDeliveryMode(opt.id)}
                              className={`rounded-full px-2.5 py-0.5 transition-colors ${
                                deliveryMode === opt.id
                                  ? "bg-primary font-medium text-primary-foreground"
                                  : "text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {deliveryMode === "notification_channel" ? (
                        notificationChannels.length > 0 ? (
                          <OptionSelect
                            aria-label={t`Select configured notification channel`}
                            disabled={readOnly}
                            value={deliveryChannelId || null}
                            options={notificationChannels.map((ch) => ({
                              value: ch.id,
                              label: `${ch.name} (${ch.provider})`,
                            }))}
                            onValueChange={setDeliveryChannelId}
                          />
                        ) : (
                          <p className="text-caption text-muted-foreground">
                            {t`No enabled notification channels yet. Add Feishu, DingTalk, WeCom, Slack, or Telegram in Settings → Notification Channels first.`}
                          </p>
                        )
                      ) : null}

                      {deliveryMode === "webhook" ? (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <Input
                            aria-label={t`External delivery webhook URL`}
                            disabled={readOnly}
                            value={deliveryUrl}
                            placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                            onChange={(e) => setDeliveryUrl(e.target.value)}
                            className="h-8 rounded-xl border-border/55 bg-card text-label sm:col-span-2"
                          />
                          <Input
                            aria-label={t`Delivery target label`}
                            disabled={readOnly}
                            value={deliveryLabel}
                            placeholder={t`Label (e.g. Design Team)`}
                            onChange={(e) => setDeliveryLabel(e.target.value)}
                            className="h-8 rounded-xl border-border/55 bg-card text-label"
                          />
                        </div>
                      ) : null}

                      {deliveryMode === "group" && activeGroups.length > 0 ? (
                        <OptionSelect
                          aria-label={t`Select target group`}
                          disabled={readOnly}
                          value={deliveryGroupId || null}
                          options={activeGroups.map((g) => ({ value: g.id, label: g.name }))}
                          onValueChange={setDeliveryGroupId}
                        />
                      ) : null}
                    </div>

                    {/* Multi-Agent Handoff / Workflow Trigger */}
                    <div className="space-y-2.5 border-t border-border/40 pt-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-caption font-medium text-muted-foreground">
                          <Waypoints className="size-3.5" aria-hidden="true" />
                          <span>{t`Handoff on Finish`}</span>
                        </span>
                        <div className="inline-flex rounded-full border border-border/50 bg-card p-0.5 text-caption">
                          {(
                            [
                              { id: "none" as const, label: t`None` },
                              ...(activeBots.some((b) => b.id !== botId)
                                ? [{ id: "bot" as const, label: t`Handoff to Assistant` }]
                                : []),
                              ...(workflows.length > 0
                                ? [{ id: "workflow" as const, label: t`Trigger Workflow` }]
                                : []),
                            ] satisfies Array<{ id: "none" | "bot" | "workflow"; label: string }>
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={readOnly}
                              onClick={() => {
                                setHandoffMode(opt.id);
                                if (opt.id === "bot" && !handoffBotId) {
                                  const nextBot = activeBots.find((b) => b.id !== botId);
                                  if (nextBot) setHandoffBotId(nextBot.id);
                                }
                                if (opt.id === "workflow" && !handoffWorkflowId && workflows[0]) {
                                  setHandoffWorkflowId(workflows[0].workflow.id);
                                }
                              }}
                              className={`rounded-full px-2.5 py-0.5 transition-colors ${
                                handoffMode === opt.id
                                  ? "bg-primary font-medium text-primary-foreground"
                                  : "text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {handoffMode === "bot" ? (
                        <div className="space-y-2">
                          <OptionSelect
                            aria-label={t`Select handoff assistant`}
                            disabled={readOnly}
                            value={handoffBotId || null}
                            options={activeBots
                              .filter((b) => b.id !== botId)
                              .map((b) => ({ value: b.id, label: b.name }))}
                            onValueChange={setHandoffBotId}
                          />
                          <Textarea
                            aria-label={t`Handoff instructions`}
                            rows={2}
                            disabled={readOnly}
                            value={handoffInstruction}
                            placeholder={t`Tell the next assistant what to do with the result…`}
                            onChange={(e) => setHandoffInstruction(e.target.value)}
                            className="resize-none rounded-xl border-border/60 bg-card px-3 py-2 text-label"
                          />
                        </div>
                      ) : null}

                      {handoffMode === "workflow" ? (
                        <div className="space-y-2">
                          <OptionSelect
                            aria-label={t`Select workflow to trigger`}
                            disabled={readOnly}
                            value={handoffWorkflowId || null}
                            options={workflows.map((wf) => ({
                              value: wf.workflow.id,
                              label: wf.workflow.name,
                            }))}
                            onValueChange={setHandoffWorkflowId}
                          />
                          <Textarea
                            aria-label={t`Instructions for workflow`}
                            rows={2}
                            disabled={readOnly}
                            value={handoffInstruction}
                            placeholder={t`Optional: extra instructions passed to the workflow start node…`}
                            onChange={(e) => setHandoffInstruction(e.target.value)}
                            className="resize-none rounded-xl border-border/60 bg-card px-3 py-2 text-label"
                          />
                        </div>
                      ) : null}
                    </div>

                    {/* Model & Thinking Override */}
                    <div className="grid grid-cols-1 gap-3 border-t border-border/40 pt-3.5 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label
                          htmlFor={`${fieldId}-model`}
                          className="block text-caption font-medium text-muted-foreground"
                        >
                          {t`Model Override`}
                        </label>
                        <OptionSelect
                          id={`${fieldId}-model`}
                          aria-label={t`Model Override`}
                          disabled={readOnly}
                          value={modelKey || "__default__"}
                          options={[
                            { value: "__default__", label: t`Follow assistant default` },
                            ...(modelKey && !modelOptions.some((o) => o.key === modelKey)
                              ? [{ value: modelKey, label: parsedModel?.modelId ?? modelKey }]
                              : []),
                            ...modelOptions.map((option) => ({
                              value: option.key,
                              label: option.label,
                            })),
                          ]}
                          onValueChange={(next) => {
                            setModelKey(next === "__default__" ? "" : next);
                            setThinkingLevel("");
                          }}
                        />
                      </div>

                      {thinkingOptions.length > 0 ? (
                        <div className="space-y-1.5">
                          <label
                            htmlFor={`${fieldId}-thinking`}
                            className="block text-caption font-medium text-muted-foreground"
                          >
                            {t`Thinking Level`}
                          </label>
                          <OptionSelect
                            id={`${fieldId}-thinking`}
                            aria-label={t`Thinking Level`}
                            disabled={readOnly}
                            value={thinkingLevel || "__default__"}
                            options={[
                              {
                                value: "__default__",
                                label: (() => {
                                  const lvl = thinkingLevelLabel(defaultThinkingLevel);
                                  return t`Default (${lvl})`;
                                })(),
                              },
                              ...thinkingOptions.map((level) => ({
                                value: level,
                                label: thinkingLevelLabel(level),
                              })),
                            ]}
                            onValueChange={(next) =>
                              setThinkingLevel(next === "__default__" ? "" : next)
                            }
                          />
                        </div>
                      ) : null}
                    </div>

                    {computerOffered ? (
                      <div className="flex items-center justify-between gap-3 rounded-xl border border-border/45 bg-card px-3.5 py-2.5">
                        <label
                          htmlFor={`${fieldId}-computer`}
                          className="cursor-pointer text-label text-foreground"
                        >
                          {t`Allow using my computer during execution`}
                        </label>
                        <Switch
                          id={`${fieldId}-computer`}
                          checked={useComputer}
                          disabled={readOnly}
                          onCheckedChange={setUseComputer}
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <InlineFieldError message={error ? humanizeUiError(error) : null} />

              {/* 7. Modal Footer */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <div>
                  {editingRoutine && onDelete ? (
                    <button
                      type="button"
                      disabled={saving || deleting}
                      onClick={() => setDeleteConfirmOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-label font-medium text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-45"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      <span>{t`Delete Schedule`}</span>
                    </button>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenChange(false)}
                    className="rounded-full px-4 py-2 text-body-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {t`Cancel`}
                  </button>
                  {!readOnly ? (
                    <button
                      type="submit"
                      disabled={saving || deleting || !botId}
                      className="rounded-full bg-primary px-5 py-2 text-body-sm font-medium text-primary-foreground shadow-[0_4px_12px_rgba(20,21,24,0.16)] transition-opacity hover:opacity-90 disabled:opacity-45"
                    >
                      {saving ? t`Saving…` : editingRoutine ? t`Save Changes` : t`Create Schedule`}
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {identityDialog}

      <ConfirmDialog
        open={deleteConfirmOpen}
        onCancel={() => setDeleteConfirmOpen(false)}
        title={(() => {
          const routineName = editingRoutine?.name ?? "";
          return t`Confirm deleting "${routineName}"?`;
        })()}
        description={t`This scheduled task will stop running immediately and cannot be recovered.`}
        confirmLabel={deleting ? t`Deleting…` : t`Confirm Delete`}
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
      />
    </>
  );
}
