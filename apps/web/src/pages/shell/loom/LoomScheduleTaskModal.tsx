import type { LoomWorkflowSummary } from "@loom/contracts/workflow-graph";
import type {
  Bot,
  Group,
  ModelCatalogEntry,
  ModelCredential,
  Routine,
  RoutineEmailSenders,
} from "@rakazo/contracts";
import { isIdentityConfirmationRequired, ROUTINE_NAME_MAX_LENGTH } from "@rakazo/contracts";
import {
  credentialForModel,
  modelDefaultThinkingLevel,
  modelThinkingLevels,
  routineEventTriggered,
  wallClock,
} from "@rakazo/core";
import { thinkingLevelLabel } from "@rakazo/i18n/thinking-level";
import {
  BotAvatar,
  Dialog,
  DialogContent,
  DialogTitle,
  Input,
  Switch,
  Textarea,
} from "@rakazo/ui-web";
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
import { loomWorkflowsApi } from "../../../lib/loom/loom-api-client";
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
  WEEKDAY_CHIP_OPTIONS,
} from "../../../lib/routines/schedule-calendar";
import {
  EmailTriggerCard,
  InboundTriggerCard,
  MessageTriggerCard,
  WatchTriggerCard,
} from "../../routines/routine-editor/trigger-cards";
import type { ScheduleTaskSubmitInput } from "./use-loom-schedule";

const MODE_OPTIONS: ReadonlyArray<{ id: ScheduleBuilderMode; label: string }> = [
  { id: "daily", label: "每天" },
  { id: "weekdays", label: "工作日" },
  { id: "weekly", label: "每周" },
  { id: "monthly", label: "每月" },
  { id: "once", label: "单次" },
  { id: "interval", label: "间隔" },
  { id: "custom", label: "高级 Cron" },
];

const INTERVAL_UNIT_OPTIONS: ReadonlyArray<{ id: ScheduleIntervalUnit; label: string }> = [
  { id: "minutes", label: "分钟" },
  { id: "hours", label: "小时" },
  { id: "days", label: "天" },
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
  const [deliveryMode, setDeliveryMode] = useState<"none" | "webhook" | "group">("none");
  const [deliveryUrl, setDeliveryUrl] = useState("");
  const [deliveryLabel, setDeliveryLabel] = useState("");
  const [deliveryGroupId, setDeliveryGroupId] = useState("");
  const [handoffMode, setHandoffMode] = useState<"none" | "bot" | "workflow">("none");
  const [handoffBotId, setHandoffBotId] = useState("");
  const [handoffWorkflowId, setHandoffWorkflowId] = useState("");
  const [handoffInstruction, setHandoffInstruction] = useState("");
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
      if (cfg?.deliveryTarget?.kind === "webhook") {
        setDeliveryMode("webhook");
        setDeliveryUrl(cfg.deliveryTarget.url);
        setDeliveryLabel(cfg.deliveryTarget.label ?? "");
        setDeliveryGroupId(activeGroups[0]?.id ?? "");
      } else if (cfg?.deliveryTarget?.kind === "group") {
        setDeliveryMode("group");
        setDeliveryGroupId(cfg.deliveryTarget.groupId);
        setDeliveryUrl("");
        setDeliveryLabel("");
      } else {
        setDeliveryMode("none");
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
    if (cfg.deliveryTarget?.kind === "webhook") {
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
    if (!open || !advancedOpen || workflowsLoaded) return;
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
  }, [advancedOpen, open, workflowsLoaded]);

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
  }, [computedCron, hasSchedule, schedule.mode, timezone, watch]);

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
  }, [activeGroups, deliveryGroupId, deliveryLabel, deliveryMode, deliveryUrl]);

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
      setError(errorText(err, "创建 Webhook 密钥失败"));
    }
  }

  async function rotateWebhookSecret() {
    if (!botId) return;
    try {
      const res = await rpc.bots.rotateWebhookSecret({ botId });
      if (res.secret) setRevealedWebhookSecret(res.secret);
      onBotUpdated?.(botId, { webhookConfigured: true });
    } catch (err) {
      setError(errorText(err, "重置 Webhook 密钥失败"));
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
        setError(errorText(err, "读取 Webhook 密钥失败"));
      }
    }
  }

  async function handleTestWebhookClick() {
    if (!editingRoutine || !onTestWebhook || webhookTesting) return;
    let payloadObj: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(webhookTestJson.trim() || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setError("测试载荷必须是合法的 JSON 对象");
        return;
      }
      payloadObj = parsed as Record<string, unknown>;
    } catch {
      setError("测试载荷 JSON 格式有误，请检查后重试");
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
      setError(errorText(err, "发送测试事件失败"));
    } finally {
      setWebhookTesting(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (readOnly || saving || deleting) return;
    if (!botId) {
      setError("请先选择一个执行助手");
      return;
    }
    if (!hasAnyTrigger) {
      setError("请至少开启定时周期或添加一个事件触发器");
      return;
    }
    if (hasSchedule && !watch && schedule.mode !== "once" && !cronPreview.valid) {
      setError(cronPreview.error ?? "Cron 表达式无效");
      return;
    }
    if (deliveryMode === "webhook" && !deliveryUrl.trim()) {
      setError("开启外部 Webhook 投递时，请填写目标 URL");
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
          modelKey,
          thinkingLevel,
          useComputer: groupId ? false : useComputer,
        },
        editingRoutine,
      );
      onOpenChange(false);
    } catch (err) {
      setError(errorText(err, "保存日程失败，请重试"));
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
      setError(errorText(err, "删除日程失败"));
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
          className="flex max-h-[calc(100%-2rem)] w-[660px] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden rounded-2xl border border-border/50 bg-card p-0 shadow-[0_24px_64px_rgba(20,21,24,0.16)] sm:max-w-[660px]"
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
                      {editingRoutine ? "编辑自动化日程" : "新建自动化日程"}
                    </DialogTitle>
                    <p className="mt-0.5 text-[12px] text-muted-foreground">
                      {editingRoutine
                        ? `由 ${selectedBot?.name ?? "助手"} 按计划自动执行`
                        : "设定触发节奏与任务指令，到点自动执行并回传结果"}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  aria-label="关闭弹窗"
                  onClick={() => onOpenChange(false)}
                  className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-[18px]" aria-hidden="true" />
                </button>
              </div>

              {readOnly ? (
                <div className="rounded-xl border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-[12px] text-foreground">
                  此日程由空间内其他成员创建，你仅可启停、立即运行或删除，无法修改指令与排期。
                </div>
              ) : null}

              {/* 1. 执行助手 */}
              <div className="space-y-2">
                <span className="block text-[12px] font-medium text-muted-foreground">
                  执行助手
                </span>
                {editingRoutine ? (
                  <div className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-card px-3 py-1.5 text-[13px] font-medium text-foreground shadow-xs">
                    {selectedBot ? (
                      <BotAvatar
                        avatarSet={selectedBot.avatarSet}
                        color={selectedBot.color}
                        identity={selectedBot.id}
                        status={selectedBot.status}
                        size={20}
                      />
                    ) : null}
                    <span>{selectedBot?.name ?? "默认助手"}</span>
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
                          className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-medium transition-all ${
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
                    <span className="block text-[11px] font-medium text-muted-foreground">
                      投放对话位置
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={readOnly}
                        aria-pressed={groupId === null}
                        onClick={() => setGroupId(null)}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
                          groupId === null
                            ? "bg-primary text-primary-foreground shadow-xs"
                            : "border border-border/55 bg-card text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <span>助手私聊</span>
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
                            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium transition-colors disabled:opacity-45 ${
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

              {/* 2. 任务名称 */}
              <div className="space-y-1.5">
                <label
                  htmlFor={`${fieldId}-name`}
                  className="block text-[12px] font-medium text-muted-foreground"
                >
                  任务名称
                </label>
                <Input
                  id={`${fieldId}-name`}
                  value={name}
                  maxLength={ROUTINE_NAME_MAX_LENGTH}
                  disabled={readOnly}
                  placeholder="例如：每日设计灵感汇总 / 工作日发布检查"
                  onChange={(e) => setName(e.target.value)}
                  className="h-10 rounded-xl border-border/60 bg-card px-3.5 text-[13px]"
                />
              </div>

              {/* 3. 执行指令 */}
              <div className="space-y-1.5">
                <label
                  htmlFor={`${fieldId}-prompt`}
                  className="block text-[12px] font-medium text-muted-foreground"
                >
                  执行指令
                </label>
                <Textarea
                  id={`${fieldId}-prompt`}
                  value={prompt}
                  rows={3}
                  disabled={readOnly}
                  placeholder="告诉助手每次到点时具体要做什么、整理成什么格式、输出到哪里…"
                  onChange={(e) => setPrompt(e.target.value)}
                  className="resize-none rounded-xl border-border/60 bg-card px-3.5 py-2.5 text-[13px]"
                />
              </div>

              {/* 4. 执行周期 (Soft Recessed Card) */}
              {watch ? (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/45 bg-muted/45 px-4 py-3 text-[12px] text-muted-foreground">
                  <div className="flex items-center gap-2">
                    <Eye className="size-4 shrink-0" aria-hidden="true" />
                    <span>已启用条件变化监听，将按监听频率自动检查，无需叠加定时周期</span>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-3.5 rounded-2xl border border-border/45 bg-muted/45 p-4">
                  {/* Top Row: Title + Optional toggle + Timezone */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                        <Clock className="size-4 text-muted-foreground" aria-hidden="true" />
                        <span>执行周期</span>
                      </span>
                      {eventTriggered ? (
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => setHasSchedule((prev) => !prev)}
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                            hasSchedule
                              ? "bg-primary text-primary-foreground"
                              : "border border-border/60 bg-card text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {hasSchedule ? "已开启定时" : "仅事件触发（点击加定时）"}
                        </button>
                      ) : null}
                    </div>
                    <select
                      aria-label="时区"
                      disabled={readOnly || !hasSchedule}
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="rounded-full border border-border/55 bg-card px-3 py-1 font-mono text-[11px] text-muted-foreground outline-none transition-colors hover:bg-muted/40 focus:ring-2 focus:ring-ring disabled:opacity-50"
                    >
                      {timezoneOptions.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </select>
                  </div>

                  {hasSchedule ? (
                    <>
                      {/* Cadence Segmented Pill Bar */}
                      <div
                        role="tablist"
                        aria-label="重复周期"
                        className="flex flex-wrap items-center gap-1 rounded-full border border-border/45 bg-card p-1"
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
                              className={`rounded-full px-3 py-1 text-[12px] font-medium whitespace-nowrap transition-all ${
                                selected
                                  ? "bg-primary text-primary-foreground shadow-[0_2px_6px_rgba(20,21,24,0.14)]"
                                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                              }`}
                            >
                              {opt.label}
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
                              className="block text-[11px] text-muted-foreground"
                            >
                              执行日期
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
                              className="h-9 w-full rounded-full border border-border/55 bg-card px-3.5 font-mono text-[12px] text-foreground outline-none focus:ring-2 focus:ring-ring"
                            />
                          </div>
                          <div className="space-y-1">
                            <label
                              htmlFor={`${fieldId}-once-time`}
                              className="block text-[11px] text-muted-foreground"
                            >
                              执行时间
                            </label>
                            <input
                              id={`${fieldId}-once-time`}
                              type="time"
                              disabled={readOnly}
                              value={schedule.time}
                              onChange={(e) =>
                                setSchedule((prev) => ({ ...prev, time: e.target.value }))
                              }
                              className="h-9 w-full rounded-full border border-border/55 bg-card px-3.5 font-mono text-[12px] text-foreground outline-none focus:ring-2 focus:ring-ring"
                            />
                          </div>
                        </div>
                      ) : null}

                      {schedule.mode === "weekly" ? (
                        <div className="space-y-1.5">
                          <span className="block text-[11px] text-muted-foreground">重复星期</span>
                          <div className="flex flex-wrap gap-1.5">
                            {WEEKDAY_CHIP_OPTIONS.map((day) => {
                              const activeDay = schedule.weekdays.includes(day.value);
                              return (
                                <button
                                  key={day.value}
                                  type="button"
                                  disabled={readOnly}
                                  onClick={() => toggleWeekday(day.value)}
                                  className={`flex size-8 items-center justify-center rounded-full border text-[12px] font-medium transition-colors ${
                                    activeDay
                                      ? "border-primary bg-primary text-primary-foreground shadow-xs"
                                      : "border-border/60 bg-card text-muted-foreground hover:text-foreground"
                                  }`}
                                >
                                  {day.label}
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
                            className="text-[12px] text-muted-foreground"
                          >
                            每月第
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
                            className="h-8 w-20 rounded-full border border-border/55 bg-card px-3 text-center font-mono text-[12px] text-foreground tabular-nums outline-none focus:ring-2 focus:ring-ring"
                          />
                          <span className="text-[12px] text-muted-foreground">日触发</span>
                        </div>
                      ) : null}

                      {usesClockTime && schedule.mode !== "once" ? (
                        <div className="flex flex-col gap-2">
                          <div className="flex flex-wrap items-center gap-3">
                            <label
                              htmlFor={`${fieldId}-time`}
                              className="shrink-0 text-[12px] text-muted-foreground"
                            >
                              执行时间
                            </label>
                            <input
                              id={`${fieldId}-time`}
                              type="time"
                              disabled={readOnly}
                              value={schedule.time}
                              onChange={(e) =>
                                setSchedule((prev) => ({ ...prev, time: e.target.value }))
                              }
                              className="rounded-full border border-border/55 bg-card px-3.5 py-1 font-mono text-[12px] text-foreground tabular-nums outline-none focus:ring-2 focus:ring-ring"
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
                                  className={`rounded-full px-2.5 py-1 font-mono text-[11px] tabular-nums transition-all ${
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
                            className="text-[12px] text-muted-foreground"
                          >
                            每隔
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
                            className="h-8 w-20 rounded-full border border-border/55 bg-card px-3 text-center font-mono text-[12px] text-foreground tabular-nums outline-none focus:ring-2 focus:ring-ring"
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
                                className={`rounded-full px-2.5 py-1 text-[12px] transition-colors ${
                                  schedule.intervalUnit === unit.id
                                    ? "bg-primary font-medium text-primary-foreground shadow-xs"
                                    : "text-muted-foreground hover:text-foreground"
                                }`}
                              >
                                {unit.label}
                              </button>
                            ))}
                          </div>
                          <span className="text-[12px] text-muted-foreground">运行一次</span>
                        </div>
                      ) : null}

                      {schedule.mode === "custom" ? (
                        <div className="space-y-1.5">
                          <label
                            htmlFor={`${fieldId}-custom-cron`}
                            className="block text-[11px] text-muted-foreground"
                          >
                            标准 5 段 Cron（分 时 日 月 周）
                          </label>
                          <Input
                            id={`${fieldId}-custom-cron`}
                            disabled={readOnly}
                            value={schedule.customCron}
                            placeholder="0 9 * * 1-5"
                            onChange={(e) =>
                              setSchedule((prev) => ({ ...prev, customCron: e.target.value }))
                            }
                            className="rounded-xl border-border/60 bg-card font-mono text-[13px]"
                          />
                        </div>
                      ) : null}

                      {/* Next Runs Preview + End Date */}
                      {schedule.mode !== "once" ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/40 pt-3 text-[11px]">
                          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground tabular-nums">
                            <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
                            {cronPreview.valid ? (
                              <span className="truncate">
                                接下来运行：
                                {cronPreview.dates
                                  .map(
                                    (d) =>
                                      `${formatDayMonthLabel(toDateKey(d, timezone))} ${formatClockHHMM(d, timezone)}`,
                                  )
                                  .join("、")}
                              </span>
                            ) : (
                              <span className="text-destructive">{cronPreview.error}</span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-2 text-muted-foreground">
                            <label htmlFor={`${fieldId}-ends-on`}>截止日期</label>
                            <input
                              id={`${fieldId}-ends-on`}
                              type="date"
                              disabled={readOnly}
                              min={todayKey}
                              value={endsOn}
                              onChange={(e) => setEndsOn(e.target.value)}
                              className="rounded-full border border-border/55 bg-card px-3 py-1 font-mono text-[11px] text-foreground outline-none transition-colors hover:bg-muted/40 focus:ring-2 focus:ring-ring"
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
                    <span className="block text-[12px] font-medium text-foreground">立即启用</span>
                    <span className="block text-[11px] text-muted-foreground">保存后按时触发</span>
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
                    <span className="block text-[12px] font-medium text-foreground">入对话流</span>
                    <span className="block text-[11px] text-muted-foreground">直接延续主对话</span>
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
                    <span className="block text-[12px] font-medium text-foreground">结果通知</span>
                    <span className="block text-[11px] text-muted-foreground">运行完提醒我</span>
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
                    <span className="block text-[12px] font-medium text-foreground">
                      无更新静默
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      没新变化时不发消息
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
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-start text-[12px] font-medium text-foreground transition-colors hover:bg-muted/40"
                >
                  <span className="inline-flex items-center gap-2">
                    <SlidersHorizontal
                      className="size-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span>高级触发与模型设置</span>
                    {advancedCount > 0 ? (
                      <span className="rounded-full bg-primary px-2 py-0.5 font-mono text-[10px] text-primary-foreground tabular-nums">
                        已配置 {advancedCount}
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
                      <span className="block text-[11px] font-medium text-muted-foreground">
                        事件触发器（可与定时组合或单独使用）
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
                          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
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
                          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
                            githubEnabled
                              ? "bg-primary text-primary-foreground shadow-xs"
                              : "border border-border/55 bg-card text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <GitBranch className="size-3.5" aria-hidden="true" />
                          <span>GitHub 事件</span>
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
                          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
                            watch
                              ? "bg-primary text-primary-foreground shadow-xs"
                              : "border border-border/55 bg-card text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <Eye className="size-3.5" aria-hidden="true" />
                          <span>条件变化监听</span>
                        </button>

                        {emailConfig ? (
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => {
                              setEmailSenders((prev) => (prev ? null : "owner"));
                              setUseComputer(false);
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
                              emailSenders
                                ? "bg-primary text-primary-foreground shadow-xs"
                                : "border border-border/55 bg-card text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            <Mail className="size-3.5" aria-hidden="true" />
                            <span>邮件触发</span>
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
                            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
                              messageProvider === "slack"
                                ? "bg-primary text-primary-foreground shadow-xs"
                                : "border border-border/55 bg-card text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            <MessageSquare className="size-3.5" aria-hidden="true" />
                            <span>Slack 消息</span>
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
                                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-foreground">
                                  <Filter
                                    className="size-3.5 text-muted-foreground"
                                    aria-hidden="true"
                                  />
                                  <span>Webhook 事件过滤</span>
                                </span>
                                <span className="text-[11px] text-muted-foreground">
                                  留空则全部接收
                                </span>
                              </div>
                              <div className="space-y-1.5">
                                <label
                                  htmlFor={`${fieldId}-wh-event`}
                                  className="block text-[11px] text-muted-foreground"
                                >
                                  事件类型（匹配 type / event / x-event-type）
                                </label>
                                <Input
                                  id={`${fieldId}-wh-event`}
                                  value={webhookFilterEventType}
                                  placeholder="例如：order.created"
                                  onChange={(e) => setWebhookFilterEventType(e.target.value)}
                                  className="h-8 rounded-lg border-border/55 bg-background font-mono text-[12px]"
                                />
                              </div>
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] text-muted-foreground">
                                    字段条件（JSON 路径 = 期望值）
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setWebhookFilterRules((prev) => [
                                        ...prev,
                                        { pointer: "/data/status", value: "" },
                                      ])
                                    }
                                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-muted"
                                  >
                                    <Plus className="size-3" aria-hidden="true" />
                                    <span>添加条件</span>
                                  </button>
                                </div>
                                {webhookFilterRules.map((rule, idx) => (
                                  <div key={idx} className="flex items-center gap-1.5">
                                    <Input
                                      aria-label={`字段路径 ${idx + 1}`}
                                      value={rule.pointer}
                                      placeholder="/data/status"
                                      onChange={(e) =>
                                        setWebhookFilterRules((prev) =>
                                          prev.map((item, i) =>
                                            i === idx ? { ...item, pointer: e.target.value } : item,
                                          ),
                                        )
                                      }
                                      className="h-8 flex-1 rounded-lg border-border/55 bg-background font-mono text-[11px]"
                                    />
                                    <span className="text-[11px] text-muted-foreground">=</span>
                                    <Input
                                      aria-label={`期望值 ${idx + 1}`}
                                      value={rule.value}
                                      placeholder="paid"
                                      onChange={(e) =>
                                        setWebhookFilterRules((prev) =>
                                          prev.map((item, i) =>
                                            i === idx ? { ...item, value: e.target.value } : item,
                                          ),
                                        )
                                      }
                                      className="h-8 flex-1 rounded-lg border-border/55 bg-background font-mono text-[11px]"
                                    />
                                    <button
                                      type="button"
                                      aria-label="删除过滤条件"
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
                                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-foreground">
                                      <FlaskConical
                                        className="size-3.5 text-muted-foreground"
                                        aria-hidden="true"
                                      />
                                      <span>一键模拟测试 Webhook</span>
                                    </span>
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
                                      <input
                                        type="checkbox"
                                        checked={webhookTestTriggerRun}
                                        onChange={(e) => setWebhookTestTriggerRun(e.target.checked)}
                                        className="size-3.5 accent-primary"
                                      />
                                      <span>命中后实际跑一次任务</span>
                                    </label>
                                  </div>
                                  <div className="flex items-start gap-2">
                                    <Textarea
                                      aria-label="Webhook 测试 JSON 载荷"
                                      rows={2}
                                      value={webhookTestJson}
                                      onChange={(e) => setWebhookTestJson(e.target.value)}
                                      className="min-h-0 flex-1 resize-none rounded-lg border-border/55 bg-background px-2.5 py-1.5 font-mono text-[11px]"
                                    />
                                    <button
                                      type="button"
                                      disabled={webhookTesting}
                                      onClick={() => void handleTestWebhookClick()}
                                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-primary px-3 text-[11px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                                    >
                                      <Send className="size-3" aria-hidden="true" />
                                      <span>{webhookTesting ? "测试中…" : "发送测试"}</span>
                                    </button>
                                  </div>
                                  {webhookTestResult ? (
                                    <div
                                      className={`rounded-lg px-2.5 py-1.5 text-[11px] ${
                                        webhookTestResult.matched
                                          ? "bg-success/10 text-success"
                                          : "bg-warning/15 text-foreground"
                                      }`}
                                    >
                                      {webhookTestResult.matched
                                        ? webhookTestResult.runId
                                          ? `过滤命中并已派发运行 (${webhookTestResult.runId})`
                                          : "过滤命中，格式与规则校验通过"
                                        : `未命中：${webhookTestResult.detail || webhookTestResult.reason}`}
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
                          className="block text-[11px] font-medium text-muted-foreground"
                        >
                          离线错过策略
                        </label>
                        <select
                          id={`${fieldId}-missed-policy`}
                          disabled={readOnly}
                          value={missedPolicy}
                          onChange={(e) => setMissedPolicy(e.target.value as RoutineMissedPolicy)}
                          className="h-9 w-full rounded-xl border border-border/60 bg-card px-3 text-[12px] text-foreground outline-none focus:ring-2 focus:ring-ring"
                        >
                          <option value="run-once">恢复后补跑最近一次</option>
                          <option value="skip">直接跳过并记录</option>
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor={`${fieldId}-limit-policy`}
                          className="block text-[11px] font-medium text-muted-foreground"
                        >
                          额度用尽策略
                        </label>
                        <select
                          id={`${fieldId}-limit-policy`}
                          disabled={readOnly}
                          value={limitPolicy}
                          onChange={(e) => setLimitPolicy(e.target.value as RoutineLimitPolicy)}
                          className="h-9 w-full rounded-xl border border-border/60 bg-card px-3 text-[12px] text-foreground outline-none focus:ring-2 focus:ring-ring"
                        >
                          <option value="wait">排队等待恢复</option>
                          <option value="skip">跳过本次并记录</option>
                        </select>
                      </div>
                    </div>

                    {/* External Result Delivery */}
                    <div className="space-y-2.5 border-t border-border/40 pt-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                          <Send className="size-3.5" aria-hidden="true" />
                          <span>结果自动投递</span>
                        </span>
                        <div className="inline-flex rounded-full border border-border/50 bg-card p-0.5 text-[11px]">
                          {(
                            [
                              { id: "none" as const, label: "不额外投递" },
                              { id: "webhook" as const, label: "外部 Webhook" },
                              ...(activeGroups.length > 0
                                ? [{ id: "group" as const, label: "转发到群组" }]
                                : []),
                            ] satisfies Array<{ id: "none" | "webhook" | "group"; label: string }>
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

                      {deliveryMode === "webhook" ? (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <Input
                            aria-label="外部投递 Webhook 地址"
                            disabled={readOnly}
                            value={deliveryUrl}
                            placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                            onChange={(e) => setDeliveryUrl(e.target.value)}
                            className="h-8 rounded-xl border-border/55 bg-card text-[12px] sm:col-span-2"
                          />
                          <Input
                            aria-label="投递目标名称"
                            disabled={readOnly}
                            value={deliveryLabel}
                            placeholder="名称备注（如：设计大群）"
                            onChange={(e) => setDeliveryLabel(e.target.value)}
                            className="h-8 rounded-xl border-border/55 bg-card text-[12px]"
                          />
                        </div>
                      ) : null}

                      {deliveryMode === "group" && activeGroups.length > 0 ? (
                        <select
                          aria-label="选择结果投递群组"
                          disabled={readOnly}
                          value={deliveryGroupId}
                          onChange={(e) => setDeliveryGroupId(e.target.value)}
                          className="h-9 w-full rounded-xl border border-border/60 bg-card px-3 text-[12px] text-foreground outline-none focus:ring-2 focus:ring-ring"
                        >
                          {activeGroups.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      ) : null}
                    </div>

                    {/* Multi-Agent Handoff / Workflow Trigger */}
                    <div className="space-y-2.5 border-t border-border/40 pt-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                          <Waypoints className="size-3.5" aria-hidden="true" />
                          <span>完成后自动接力</span>
                        </span>
                        <div className="inline-flex rounded-full border border-border/50 bg-card p-0.5 text-[11px]">
                          {(
                            [
                              { id: "none" as const, label: "不接力" },
                              ...(activeBots.some((b) => b.id !== botId)
                                ? [{ id: "bot" as const, label: "接力给助手" }]
                                : []),
                              ...(workflows.length > 0
                                ? [{ id: "workflow" as const, label: "触发工作流" }]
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
                          <select
                            aria-label="选择接力助手"
                            disabled={readOnly}
                            value={handoffBotId}
                            onChange={(e) => setHandoffBotId(e.target.value)}
                            className="h-9 w-full rounded-xl border border-border/60 bg-card px-3 text-[12px] text-foreground outline-none focus:ring-2 focus:ring-ring"
                          >
                            {activeBots
                              .filter((b) => b.id !== botId)
                              .map((b) => (
                                <option key={b.id} value={b.id}>
                                  {b.name}
                                </option>
                              ))}
                          </select>
                          <Textarea
                            aria-label="接力任务指令"
                            rows={2}
                            disabled={readOnly}
                            value={handoffInstruction}
                            placeholder="告诉下一位助手拿到结果后要继续做什么…"
                            onChange={(e) => setHandoffInstruction(e.target.value)}
                            className="resize-none rounded-xl border-border/60 bg-card px-3 py-2 text-[12px]"
                          />
                        </div>
                      ) : null}

                      {handoffMode === "workflow" ? (
                        <div className="space-y-2">
                          <select
                            aria-label="选择要触发的工作流"
                            disabled={readOnly}
                            value={handoffWorkflowId}
                            onChange={(e) => setHandoffWorkflowId(e.target.value)}
                            className="h-9 w-full rounded-xl border border-border/60 bg-card px-3 text-[12px] text-foreground outline-none focus:ring-2 focus:ring-ring"
                          >
                            {workflows.map((wf) => (
                              <option key={wf.workflow.id} value={wf.workflow.id}>
                                {wf.workflow.name}
                              </option>
                            ))}
                          </select>
                          <Textarea
                            aria-label="传给工作流的指令"
                            rows={2}
                            disabled={readOnly}
                            value={handoffInstruction}
                            placeholder="可选：附加传给工作流启动节点的处理说明…"
                            onChange={(e) => setHandoffInstruction(e.target.value)}
                            className="resize-none rounded-xl border-border/60 bg-card px-3 py-2 text-[12px]"
                          />
                        </div>
                      ) : null}
                    </div>

                    {/* Model & Thinking Override */}
                    <div className="grid grid-cols-1 gap-3 border-t border-border/40 pt-3.5 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label
                          htmlFor={`${fieldId}-model`}
                          className="block text-[11px] font-medium text-muted-foreground"
                        >
                          指定模型
                        </label>
                        <select
                          id={`${fieldId}-model`}
                          disabled={readOnly}
                          value={modelKey}
                          onChange={(e) => {
                            setModelKey(e.target.value);
                            setThinkingLevel("");
                          }}
                          className="h-9 w-full rounded-xl border border-border/60 bg-card px-3 text-[12px] text-foreground outline-none focus:ring-2 focus:ring-ring"
                        >
                          <option value="">跟随助手默认模型</option>
                          {modelKey && !modelOptions.some((o) => o.key === modelKey) ? (
                            <option value={modelKey}>{parsedModel?.modelId ?? modelKey}</option>
                          ) : null}
                          {modelOptions.map((option) => (
                            <option key={option.key} value={option.key}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      {thinkingOptions.length > 0 ? (
                        <div className="space-y-1.5">
                          <label
                            htmlFor={`${fieldId}-thinking`}
                            className="block text-[11px] font-medium text-muted-foreground"
                          >
                            思考深度
                          </label>
                          <select
                            id={`${fieldId}-thinking`}
                            disabled={readOnly}
                            value={thinkingLevel}
                            onChange={(e) => setThinkingLevel(e.target.value)}
                            className="h-9 w-full rounded-xl border border-border/60 bg-card px-3 text-[12px] text-foreground outline-none focus:ring-2 focus:ring-ring"
                          >
                            <option value="">
                              默认（{thinkingLevelLabel(defaultThinkingLevel)}）
                            </option>
                            {thinkingOptions.map((level) => (
                              <option key={level} value={level}>
                                {thinkingLevelLabel(level)}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : null}
                    </div>

                    {computerOffered ? (
                      <div className="flex items-center justify-between gap-3 rounded-xl border border-border/45 bg-card px-3.5 py-2.5">
                        <label
                          htmlFor={`${fieldId}-computer`}
                          className="cursor-pointer text-[12px] text-foreground"
                        >
                          允许执行时调用我的电脑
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

              {error ? (
                <p
                  role="alert"
                  className="rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-[12px] text-destructive"
                >
                  {error}
                </p>
              ) : null}

              {/* 7. Modal Footer */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <div>
                  {editingRoutine && onDelete ? (
                    <button
                      type="button"
                      disabled={saving || deleting}
                      onClick={() => setDeleteConfirmOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-medium text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-45"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      <span>删除日程</span>
                    </button>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenChange(false)}
                    className="rounded-full px-4 py-2 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    取消
                  </button>
                  {!readOnly ? (
                    <button
                      type="submit"
                      disabled={saving || deleting || !botId}
                      className="rounded-full bg-primary px-5 py-2 text-[13px] font-medium text-primary-foreground shadow-[0_4px_12px_rgba(20,21,24,0.16)] transition-opacity hover:opacity-90 disabled:opacity-45"
                    >
                      {saving ? "保存中…" : editingRoutine ? "保存修改" : "创建日程"}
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
        title={`确认删除「${editingRoutine?.name ?? ""}」？`}
        description="删除后该定时任务将立即停止调度，且无法恢复。"
        confirmLabel={deleting ? "删除中…" : "确认删除"}
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
      />
    </>
  );
}
