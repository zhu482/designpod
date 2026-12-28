import { formatCleanModelLabel } from "@designpod/canvas-components";
import type {
  LoomMediaConfigSnapshot,
  LoomMediaModelsResult,
} from "@designpod/canvas-contracts/ipc";
import type { Bot, ThinkingLevel } from "@designpod/contracts";
import { canonicalPiProviderId, planUsagePercent } from "@designpod/contracts";
import type { ChatModelChoice } from "@designpod/core";
import { botModelPick, botModelState, formatTimeUntil, modelOptionKey } from "@designpod/core";
import { localizeModelEntry } from "@designpod/i18n/model-provider";
import { thinkingLevelLabel } from "@designpod/i18n/thinking-level";
import { Kbd, toast } from "@designpod/ui-web";
import { t as coreT, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { ProviderBrandIcon } from "../../../components/models/ProviderBrandIcon";
import { loomCliProvidersApi, loomMediaApi } from "../../../lib/loom/loom-api-client";
import { DESIGNPOD_QUERY_KEYS } from "../../../lib/loom/loom-query-keys";
import { collectReadyModelsForSurface } from "../../../lib/loom/media-model-options";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { ChatModelPicker } from "../chat/chat-model-picker";
import { chordKeys, chordLabel, isApplePlatform } from "../shell-shortcuts";

const MODE_TAB_CHAT = msg({ message: "Chat", context: "composer-model-mode" });
const MODE_TAB_IMAGE = msg({ message: "Image", context: "composer-model-mode" });

/** Local ACP CLI providers that benefit from silent background pre-warming. */
const ACP_PREWARM_PROVIDERS = new Set([
  "antigravity-cli",
  "grok-cli",
  "opencode-cli",
  "kimi-cli",
  "hermes-cli",
  "trae-cli",
  "devin-cli",
]);

/** What the shell's keys can do with the picker while it is shown. */
export type ComposerModelKeys = {
  stepThinking: () => boolean;
  /** Whether the list may open now; closing it always may. */
  canOpen: () => boolean;
};

/**
 * The chat's model beside Send, for people who turned it on. Its panel lists the models with the
 * thinking levels beside them; each pick saves to the bot.
 */
export function ComposerModelPicker({
  bot,
  disabled,
  onSaved,
  onConnect,
  open,
  onOpenChange,
  onKeysChange,
}: {
  bot: Bot;
  disabled?: boolean;
  onSaved: (bot: Bot) => void;
  /** Opens the model connections, offered when no provider is connected yet. */
  onConnect: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Receives what the keyboard can do once the button is shown and usable, and null when it stops
   * being either, so the keys act only on a picker that is really there.
   */
  onKeysChange?: (keys: ComposerModelKeys | null) => void;
}) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const [localOpen, setLocalOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<"chat" | "image">("chat");
  const isOpen = open ?? localOpen;
  if (!isOpen && pickerMode !== "chat") {
    setPickerMode("chat");
  }
  const credentials = useQuery(queries.models.credentials.queryOptions()).data;
  const catalog = useQuery(queries.models.list.queryOptions()).data;
  const me = useQuery(queries.me.queryOptions()).data;
  const plans = useQuery({ ...queries.usage.limits.queryOptions(), staleTime: 60_000 }).data ?? [];
  const breakdown = useQuery({
    ...queries.usage.breakdown.queryOptions({ input: { range: "7d" } }),
    enabled: isOpen,
    staleTime: 60_000,
  }).data;
  const mediaCatalogQuery = useQuery({
    queryKey: DESIGNPOD_QUERY_KEYS.workspaceMediaCatalog,
    enabled: isOpen,
    staleTime: 30_000,
    retry: false,
    queryFn: async () => {
      const [models, config] = await Promise.all([
        loomMediaApi.getModels(),
        loomMediaApi.getConfig(false),
      ]);
      return { models, config };
    },
  });
  const mediaCatalog = mediaCatalogQuery.data;

  const readyImageOptions = useMemo(
    () =>
      mediaCatalog
        ? collectReadyModelsForSurface("image", mediaCatalog.models, mediaCatalog.config)
        : [],
    [mediaCatalog],
  );

  const imageChoices = useMemo<ChatModelChoice[]>(() => {
    const cleanCountsByProvider = new Map<string, Map<string, number>>();
    for (const entry of readyImageOptions) {
      const clean = formatCleanModelLabel(entry.model.label);
      let providerCounts = cleanCountsByProvider.get(entry.model.provider);
      if (!providerCounts) {
        providerCounts = new Map<string, number>();
        cleanCountsByProvider.set(entry.model.provider, providerCounts);
      }
      providerCounts.set(clean, (providerCounts.get(clean) ?? 0) + 1);
    }
    return readyImageOptions.map((entry) => {
      const clean = formatCleanModelLabel(entry.model.label);
      const duplicate = (cleanCountsByProvider.get(entry.model.provider)?.get(clean) ?? 0) > 1;
      const title = duplicate ? entry.model.label : clean;
      return {
        key: entry.model.id,
        label: `${title} (${entry.providerLabel})`,
        title,
        provider: entry.model.provider,
        providerLabel: entry.providerLabel,
        modelId: entry.model.id,
        modelLabel: title,
        preserveModelOrder: true,
      };
    });
  }, [readyImageOptions]);

  const planByProvider = useMemo(() => {
    const map = new Map<string, (typeof plans)[number]>();
    if (!credentials) return map;
    for (const plan of plans) {
      const cred = credentials.find((entry) => entry.id === plan.credentialId);
      if (cred) {
        map.set(canonicalPiProviderId(cred.provider), plan);
      }
    }
    return map;
  }, [credentials, plans]);

  const { usageByProvider, totalUsageTokens, totalUsageCalls } = useMemo(() => {
    const map = new Map<string, { tokens: number; costUsd: number; calls: number }>();
    let totalTokens = 0;
    let totalCalls = 0;
    for (const row of breakdown?.models ?? []) {
      const providerId = canonicalPiProviderId(row.provider);
      const tokens = (row.inputTokens ?? 0) + (row.cachedTokens ?? 0) + (row.outputTokens ?? 0);
      const costUsd = row.costUsd ?? 0;
      const calls = row.modelCalls ?? 0;
      totalTokens += tokens;
      totalCalls += calls;
      const prev = map.get(providerId);
      if (prev) {
        prev.tokens += tokens;
        prev.costUsd += costUsd;
        prev.calls += calls;
      } else {
        map.set(providerId, { tokens, costUsd, calls });
      }
    }
    return { usageByProvider: map, totalUsageTokens: totalTokens, totalUsageCalls: totalCalls };
  }, [breakdown?.models]);
  const onFailed = (error: Error) => toast.error(errorText(error, t`Could not change the model`));
  const saveModel = useSave({
    save: (key: string, client) => client.bots.update({ botId: bot.id, ...botModelPick(key) }),
    stale: [queries.bots.list.key()],
    onSaved,
    onFailed,
  });
  const saveThinking = useSave({
    save: (level: ThinkingLevel | null, client) =>
      client.bots.update({ botId: bot.id, thinkingLevel: level }),
    stale: [queries.bots.list.key()],
    onSaved,
    onFailed,
  });
  const saveImageModel = useSave<string | null, LoomMediaConfigSnapshot>({
    save: (nextModelId) => loomMediaApi.saveConfig({ defaultImageModel: nextModelId }),
    stale: [DESIGNPOD_QUERY_KEYS.workspaceMediaCatalog],
    onSaved: (updated) => {
      queryClient.setQueryData(
        DESIGNPOD_QUERY_KEYS.workspaceMediaCatalog,
        (prev: { models: LoomMediaModelsResult; config: LoomMediaConfigSnapshot } | undefined) =>
          prev ? { ...prev, config: updated } : prev,
      );
    },
    onFailed,
  });

  // The shell's key press calls the latest step, which reads this render's levels.
  const thinkingStep = useRef<(() => boolean) | null>(null);
  const saving = useRef(false);
  const ready = Boolean(credentials && catalog && me) && !disabled;
  useEffect(() => {
    if (!ready) return;
    onKeysChange?.({
      stepThinking: () => thinkingStep.current?.() ?? false,
      canOpen: () => !saving.current,
    });
    return () => onKeysChange?.(null);
  }, [onKeysChange, ready]);

  const prewarmTarget = useMemo(() => {
    if (!credentials || !catalog || !me) return null;
    const saved =
      bot.modelProvider && bot.modelId ? modelOptionKey(bot.modelProvider, bot.modelId) : "";
    const resolved = botModelState({
      credentials,
      catalog: catalog.map(localizeModelEntry),
      me,
      modelKey: saved,
    });
    const provider = botModelPick(resolved.selectedModelKey).modelProvider ?? "";
    if (!ACP_PREWARM_PROVIDERS.has(provider)) return null;
    const level = resolved.thinkingLevels.length
      ? (bot.thinkingLevel ?? resolved.defaultThinkingLevel)
      : undefined;
    return { provider, thinkingLevel: level };
  }, [bot.modelId, bot.modelProvider, bot.thinkingLevel, catalog, credentials, me]);

  useEffect(() => {
    if (!ready || !bot.id || !prewarmTarget) return;
    const timer = window.setTimeout(() => {
      void loomCliProvidersApi
        .prewarm({
          provider: prewarmTarget.provider,
          botId: bot.id,
          ...(prewarmTarget.thinkingLevel ? { thinkingLevel: prewarmTarget.thinkingLevel } : {}),
        })
        .catch(() => undefined);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [bot.id, prewarmTarget, ready]);

  if (!credentials || !catalog || !me) {
    thinkingStep.current = null;
    return null;
  }
  const savedKey =
    bot.modelProvider && bot.modelId ? modelOptionKey(bot.modelProvider, bot.modelId) : "";
  const pendingModel = saveModel.pending ? saveModel.input : undefined;
  const modelPending = pendingModel !== undefined;
  const {
    selectedModelKey,
    shownKey,
    selectedName,
    selectedMark,
    choices,
    thinkingLevels,
    defaultThinkingLevel,
    savedModelKey,
    savedThinkingLevel,
  } = botModelState({
    credentials,
    catalog: catalog.map(localizeModelEntry),
    me,
    modelKey: pendingModel ?? savedKey,
  });
  // A new model starts on its default level, so the saved one shows only while the model stays.
  const thinking: ThinkingLevel | null = modelPending
    ? null
    : saveThinking.pending
      ? (saveThinking.input ?? null)
      : bot.thinkingLevel;
  // The level in use: the saved one, or the model's default while none is saved.
  const level = thinking ?? defaultThinkingLevel;
  const shownThinking = thinkingLevels.length ? thinkingLevelLabel(level) : undefined;
  const busy = disabled || saveModel.pending || saveThinking.pending || saveImageModel.pending;
  // A pick made mid-save would be dropped, so the key opens the list only when a click could.
  saving.current = busy;
  // Steps from the level in use (the default's when none is saved) to the next, wrapping. Landing
  // on the default's level saves Default, so the bot keeps following later default changes.
  thinkingStep.current =
    thinkingLevels.length && !busy
      ? () => {
          const current = thinkingLevels.indexOf(level);
          const next = thinkingLevels[(current + 1) % thinkingLevels.length];
          if (next === undefined) return false;
          const value = savedThinkingLevel(next);
          // A model with one level has nowhere to step.
          if (value === thinking) return false;
          saveThinking.run(value);
          return true;
        }
      : null;
  const apple = isApplePlatform();
  const modelKeys = chordKeys({ apple }, "M", true);
  const thinkingKeys = chordKeys({ apple }, "E", true);

  const isImageMode = pickerMode === "image";
  const savedDefaultImageModel = mediaCatalog?.config.defaultImageModel?.trim() || null;
  const effectiveDefaultImageModel = saveImageModel.pending
    ? (saveImageModel.input ?? null)
    : savedDefaultImageModel;
  const shownImageKey = effectiveDefaultImageModel ?? "";
  const selectedImageChoice = effectiveDefaultImageModel
    ? imageChoices.find((choice) => choice.key === effectiveDefaultImageModel)
    : undefined;

  const modeSwitcher = (
    <div
      role="tablist"
      aria-label={t`Model type`}
      data-testid="composer-model-mode-tabs"
      className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-muted p-0.5"
    >
      <button
        type="button"
        role="tab"
        aria-selected={!isImageMode}
        data-testid="composer-model-mode-chat"
        onClick={() => setPickerMode("chat")}
        className={`inline-flex cursor-pointer items-center rounded-full px-2.5 py-1 text-label font-medium transition-colors duration-120 ${
          !isImageMode
            ? "bg-primary text-primary-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground"
        }`}
      >
        {i18n._(MODE_TAB_CHAT)}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={isImageMode}
        data-testid="composer-model-mode-image"
        onClick={() => setPickerMode("image")}
        className={`inline-flex cursor-pointer items-center rounded-full px-2.5 py-1 text-label font-medium transition-colors duration-120 ${
          isImageMode
            ? "bg-primary text-primary-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground"
        }`}
      >
        {i18n._(MODE_TAB_IMAGE)}
      </button>
    </div>
  );

  const chatProviderTabMeta = ({
    heading,
    provider,
    modelCount,
    isActive,
  }: {
    key: string;
    heading: string;
    provider: string;
    modelCount: number;
    isActive: boolean;
  }) => {
    if (!provider) return null;
    const canonicalProvider = canonicalPiProviderId(provider);
    const shortLabel = compactProviderLabel(heading, canonicalProvider);
    const providerStats = usageByProvider.get(canonicalProvider);
    const providerSharePct =
      providerStats && (providerStats.tokens > 0 || providerStats.calls > 0)
        ? totalUsageTokens > 0
          ? providerStats.tokens > 0
            ? Math.round((providerStats.tokens / totalUsageTokens) * 100)
            : 14
          : Math.round((providerStats.calls / Math.max(1, totalUsageCalls)) * 100)
        : 0;
    const matchedPlan =
      planByProvider.get(canonicalProvider) ??
      plans.find((plan) => heading.toLowerCase().includes(plan.name.toLowerCase()));
    const planUsed = matchedPlan ? planUsagePercent([matchedPlan]) : null;
    const planRemaining =
      planUsed !== null ? Math.max(0, Math.min(100, Math.round(100 - planUsed))) : null;
    const microRingFill =
      planRemaining !== null
        ? Math.max(6, planRemaining)
        : providerSharePct > 0
          ? Math.max(14, providerSharePct)
          : 0;
    const microRingTone = isActive
      ? "stroke-primary-foreground"
      : planRemaining !== null
        ? planRemaining <= 15
          ? "stroke-rose-500"
          : planRemaining <= 35
            ? "stroke-amber-500"
            : "stroke-emerald-500"
        : "stroke-foreground/65";
    const cred = credentials.find(
      (entry) => canonicalPiProviderId(entry.provider) === canonicalProvider,
    );
    const kindTag = channelKindTag(canonicalProvider, cred?.authKind, Boolean(matchedPlan));
    const hasUsage = Boolean(
      providerStats && (providerStats.tokens > 0 || providerStats.calls > 0),
    );
    const usageSummary =
      hasUsage && providerStats
        ? (providerStats.tokens > 0
            ? formatCompactTokens(providerStats.tokens)
            : t`${providerStats.calls} calls`) +
          (providerStats.costUsd > 0 ? ` · $${providerStats.costUsd.toFixed(2)}` : "")
        : matchedPlan
          ? t`No calls yet`
          : t`No calls yet · ${modelCount} models`;

    return {
      badge: (
        <svg
          data-testid={`composer-provider-ring-${provider}`}
          viewBox="0 0 16 16"
          className="size-[13px] shrink-0 -rotate-90"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="8"
            cy="8"
            r="6"
            strokeWidth="2.2"
            className={isActive ? "stroke-primary-foreground/25" : "stroke-muted-foreground/25"}
          />
          {microRingFill > 0 ? (
            <circle
              cx="8"
              cy="8"
              r="6"
              strokeWidth="2.2"
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray={`${microRingFill} 100`}
              className={microRingTone}
            />
          ) : null}
        </svg>
      ),
      tooltip: (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <ProviderBrandIcon
                providerId={provider}
                name={heading}
                size="sm"
                kind={provider.endsWith("-cli") || provider === "claude-code" ? "cli" : "provider"}
              />
              <span className="truncate text-label font-semibold text-foreground">
                {shortLabel}
              </span>
              {matchedPlan?.label && matchedPlan.label !== shortLabel ? (
                <span className="truncate text-caption text-muted-foreground">
                  {matchedPlan.label}
                </span>
              ) : null}
            </div>
            <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-caption font-medium text-muted-foreground">
              {kindTag === "subscription" ? t`Plan` : kindTag}
            </span>
          </div>
          {matchedPlan ? (
            <div className="space-y-1.5">
              {matchedPlan.windows.map((win) => {
                const rem = Math.max(0, Math.min(100, Math.round(100 - win.usedPercent)));
                const reset = formatTimeUntil(win.resetsAt, i18n?.locale ?? "en");
                const fillColor =
                  rem <= 15 ? "bg-rose-500" : rem <= 35 ? "bg-amber-500" : "bg-emerald-500";
                const textColor =
                  rem <= 15
                    ? "text-rose-600 dark:text-rose-400"
                    : rem <= 35
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-emerald-600 dark:text-emerald-400";
                return (
                  <div key={win.period} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-caption">
                      <span className="text-muted-foreground">{periodLabelFor(win.period)}</span>
                      <span className={`font-semibold tabular-nums ${textColor}`}>
                        {t`${rem}% left`}
                      </span>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full ${fillColor}`}
                        style={{ width: `${rem}%` }}
                      />
                    </div>
                    {reset ? (
                      <div className="text-caption tabular-nums text-muted-foreground">
                        {t`Resets in ${reset}`}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-1.5 text-caption">
            <span className="text-muted-foreground">{t`Last 7d usage`}</span>
            <span className="font-medium tabular-nums text-foreground">{usageSummary}</span>
          </div>
        </>
      ),
    };
  };

  return (
    <ChatModelPicker
      compact
      headerSlot={modeSwitcher}
      resetKey={pickerMode}
      choices={isImageMode ? imageChoices : choices}
      value={isImageMode ? shownImageKey : shownKey}
      loading={isImageMode && mediaCatalogQuery.isLoading && !mediaCatalog}
      providerIconKind={isImageMode ? "media" : "provider"}
      emptyStateText={isImageMode ? t`No ready engines` : undefined}
      emptyConnectLabel={isImageMode ? t`Connect or manage providers` : undefined}
      // The button names the chat model alone; the list keeps each row's full name.
      selectedLabel={selectedName}
      mark={selectedMark}
      detail={shownThinking}
      disabled={busy}
      open={open}
      onOpenChange={(next) => {
        if (!next) setPickerMode("chat");
        setLocalOpen(next);
        onOpenChange?.(next);
      }}
      providerTabMeta={isImageMode ? undefined : chatProviderTabMeta}
      keyShortcuts={apple ? "Meta+Shift+M" : "Control+Shift+M"}
      hint={
        <>
          {t`Model`}
          <Kbd>{chordLabel({ apple }, modelKeys)}</Kbd>
          {thinkingLevels.length > 1 ? (
            <>
              <span className="ms-1">{t`Thinking`}</span>
              <Kbd>{chordLabel({ apple }, thinkingKeys)}</Kbd>
            </>
          ) : null}
        </>
      }
      onChange={(key) => {
        if (isImageMode) {
          if (!saveImageModel.pending && key && key !== effectiveDefaultImageModel) {
            saveImageModel.run(key);
          }
          return;
        }
        const saved = savedModelKey(key);
        if (saved !== selectedModelKey) saveModel.run(saved);
      }}
      // A model with thinking levels keeps the panel open, so its level can be set next.
      // Always expose onConnect so users can add/switch platforms (Codex, Claude, etc.) from the top bar.
      onConnect={onConnect}
      staysOpen={(key) => {
        if (isImageMode) return true;
        return (
          botModelState({
            credentials,
            catalog: catalog.map(localizeModelEntry),
            me,
            modelKey: key,
          }).thinkingLevels.length > 0
        );
      }}
      aside={
        isImageMode
          ? readyImageOptions.length > 0
            ? () => (
                <div
                  data-testid="composer-image-default-bar"
                  className="flex items-center justify-between gap-2"
                >
                  <span className="shrink-0 text-label font-medium text-muted-foreground">
                    {t`Default image model`}
                  </span>
                  <div className="flex min-w-0 items-center gap-1.5">
                    {effectiveDefaultImageModel ? (
                      <>
                        <span
                          data-testid="composer-image-default-label"
                          className="truncate text-label font-semibold text-foreground"
                        >
                          {selectedImageChoice?.title ??
                            formatCleanModelLabel(effectiveDefaultImageModel)}
                        </span>
                        <button
                          type="button"
                          data-testid="composer-image-reset-auto"
                          disabled={busy || saveImageModel.pending}
                          onClick={() => saveImageModel.run(null)}
                          className="shrink-0 cursor-pointer rounded-full border border-border/70 bg-card/80 px-2 py-0.5 text-caption font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {t`Auto`}
                        </button>
                      </>
                    ) : (
                      <span
                        data-testid="composer-image-default-label"
                        className="text-label font-medium text-foreground"
                      >
                        {t`Auto`}
                      </span>
                    )}
                  </div>
                </div>
              )
            : undefined
          : thinkingLevels.length
            ? () => (
                <ThinkingLevelProgressControl
                  levels={thinkingLevels}
                  value={level}
                  disabled={saveModel.pending}
                  label={t`Thinking`}
                  onSelect={(option) => {
                    const saved = savedThinkingLevel(option);
                    if (saved !== thinking) saveThinking.run(saved);
                  }}
                />
              )
            : undefined
      }
    />
  );
}

let thinkingSliderStylesInjected = false;
function ensureThinkingSliderStyles() {
  if (thinkingSliderStylesInjected || typeof document === "undefined") return;
  thinkingSliderStylesInjected = true;
  const style = document.createElement("style");
  style.dataset.loomThinkingSlider = "true";
  style.textContent = `
    @keyframes loom-think-label-tick {
      0% { opacity: 0.35; transform: translateY(3px); }
      100% { opacity: 1; transform: translateY(0); }
    }
    @keyframes loom-think-settle-sheen {
      0% { transform: translate3d(-110%, 0, 0); opacity: 0; }
      35% { opacity: 0.28; }
      100% { transform: translate3d(220%, 0, 0); opacity: 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      .loom-think-tick, .loom-think-sheen-once { animation: none !important; }
    }
  `;
  document.head.appendChild(style);
}

/**
 * Compact Ethereal Mist & Obsidian pill slider for choosing a model's thinking depth.
 * Drives fill & thumb directly via GPU translate3d during pointer drag (zero React re-renders
 * and zero layout/reflow per frame) for locked 120fps smoothness, then magnetically snaps on release.
 */
function ThinkingLevelProgressControl({
  levels,
  value,
  disabled,
  label,
  onSelect,
}: {
  levels: readonly ThinkingLevel[];
  value: ThinkingLevel;
  disabled?: boolean;
  label: string;
  onSelect: (level: ThinkingLevel) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLSpanElement | null>(null);
  const dotRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const draggingRef = useRef(false);
  const dragRectRef = useRef<{ left: number; width: number } | null>(null);
  const dragIndexRef = useRef<number | null>(null);
  const liveRatioRef = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [pulseCount, setPulseCount] = useState(0);

  useEffect(() => {
    ensureThinkingSliderStyles();
  }, []);

  const activeIndex = Math.max(0, levels.indexOf(value));
  const maxIndex = Math.max(0, levels.length - 1);
  const displayIndex = previewIndex ?? activeIndex;
  const displayLevel = levels[displayIndex] ?? value;
  const committedRatio = levels.length <= 1 ? 1 : activeIndex / maxIndex;
  const renderRatio =
    dragging && liveRatioRef.current !== null ? liveRatioRef.current : committedRatio;

  // Imperatively move fill + thumb via GPU transform (zero React state churn during drag)
  const applyVisualRatio = (ratio: number, trackWidth: number) => {
    const clamped = Math.min(1, Math.max(0, ratio));
    liveRatioRef.current = clamped;
    const pillH = 22;
    const pad = pillH / 2;
    const usable = Math.max(0, trackWidth - pillH);
    const thumbCenter = pad + usable * clamped;
    const fillRight = pillH + usable * clamped;

    if (fillRef.current) {
      fillRef.current.style.transform = `translate3d(${fillRight - trackWidth}px, 0, 0)`;
    }
    if (thumbRef.current) {
      thumbRef.current.style.transform = `translate3d(${thumbCenter}px, -50%, 0) translateX(-50%)`;
    }
    for (let i = 0; i < levels.length; i += 1) {
      const dot = dotRefs.current[i];
      if (!dot) continue;
      const stopRatio = levels.length <= 1 ? 1 : i / maxIndex;
      const nearThumb = Math.abs(clamped - stopRatio) < 0.06;
      const reached = stopRatio < clamped;
      dot.style.opacity = nearThumb ? "0" : "1";
      dot.style.backgroundColor = reached ? "rgba(255, 255, 255, 0.45)" : "rgba(20, 21, 24, 0.2)";
    }
  };

  // Sync visual transform when committed value changes or track mounts/resizes
  useEffect(() => {
    if (draggingRef.current) return;
    const el = trackRef.current;
    if (!el) return;
    const sync = () => {
      if (draggingRef.current) return;
      const w = el.clientWidth;
      if (w > 0) applyVisualRatio(committedRatio, w);
    };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [committedRatio, levels.length]);

  const commitIndex = (idx: number) => {
    const picked = levels[idx];
    if (picked && picked !== value) onSelect(picked);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-label font-medium text-muted-foreground">{label}</span>
        <span
          key={`${displayLevel}-${pulseCount}`}
          data-testid="thinking-level-badge"
          className="loom-think-tick text-label font-semibold tabular-nums text-foreground"
          style={{ animation: "loom-think-label-tick 150ms cubic-bezier(0.22, 1, 0.36, 1)" }}
        >
          {thinkingLevelLabel(displayLevel)}
        </span>
      </div>

      <div
        ref={trackRef}
        onPointerDown={(event) => {
          if (disabled || levels.length <= 1 || event.button !== 0) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          dragRectRef.current = { left: rect.left, width: rect.width };
          draggingRef.current = true;
          setDragging(true);
          event.currentTarget.setPointerCapture(event.pointerId);

          const pad = 11;
          const usable = Math.max(1, rect.width - pad * 2);
          const nextRatio = Math.min(1, Math.max(0, (event.clientX - rect.left - pad) / usable));
          const nextIdx = maxIndex === 0 ? 0 : Math.round(nextRatio * maxIndex);
          dragIndexRef.current = nextIdx;
          setPreviewIndex(nextIdx);
          applyVisualRatio(nextRatio, rect.width);
        }}
        onPointerMove={(event) => {
          if (!draggingRef.current || !dragRectRef.current) return;
          const { left, width } = dragRectRef.current;
          const pad = 11;
          const usable = Math.max(1, width - pad * 2);
          const nextRatio = Math.min(1, Math.max(0, (event.clientX - left - pad) / usable));
          // Pure GPU DOM update — zero React setState unless crossing a discrete stop!
          applyVisualRatio(nextRatio, width);
          const nextIdx = maxIndex === 0 ? 0 : Math.round(nextRatio * maxIndex);
          if (dragIndexRef.current !== nextIdx) {
            dragIndexRef.current = nextIdx;
            setPreviewIndex(nextIdx);
            setPulseCount((c) => c + 1);
          }
        }}
        onPointerUp={(event) => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          const width = dragRectRef.current?.width ?? trackRef.current?.clientWidth ?? 0;
          dragRectRef.current = null;
          try {
            event.currentTarget.releasePointerCapture(event.pointerId);
          } catch {
            // Ignore capture release errors.
          }
          const finalIdx = dragIndexRef.current;
          dragIndexRef.current = null;
          liveRatioRef.current = null;
          setDragging(false);
          setPreviewIndex(null);
          if (finalIdx !== null) {
            const snappedRatio = levels.length <= 1 ? 1 : finalIdx / maxIndex;
            if (width > 0) {
              requestAnimationFrame(() => applyVisualRatio(snappedRatio, width));
            }
            setPulseCount((c) => c + 1);
            commitIndex(finalIdx);
          }
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
          dragRectRef.current = null;
          dragIndexRef.current = null;
          liveRatioRef.current = null;
          setDragging(false);
          setPreviewIndex(null);
          const w = trackRef.current?.clientWidth ?? 0;
          if (w > 0) applyVisualRatio(committedRatio, w);
        }}
        className={`group/slider relative flex h-[22px] w-full touch-none items-center select-none ${
          disabled || levels.length <= 1
            ? "cursor-not-allowed opacity-50"
            : dragging
              ? "cursor-grabbing"
              : "cursor-grab"
        }`}
      >
        {/* Quiet Ethereal Mist pill track */}
        <div className="relative h-[22px] w-full overflow-hidden rounded-full bg-black/[0.06] shadow-[inset_0_1px_2px_rgba(20,21,24,0.08)] dark:bg-white/[0.09]">
          {/* Obsidian satin active fill — GPU translated via fillRef */}
          <div
            ref={fillRef}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 overflow-hidden rounded-full bg-gradient-to-r from-[#141518] to-[#272A31] will-change-transform shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] dark:from-[#E5E7EB] dark:to-[#FFFFFF] ${
              dragging ? "" : "transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
            }`}
            style={{
              transform: `translate3d(calc(-100% + 22px + (100% - 22px) * ${renderRatio}), 0, 0)`,
            }}
          >
            {pulseCount > 0 ? (
              <span
                key={pulseCount}
                className="loom-think-sheen-once pointer-events-none absolute inset-y-0 w-1/2"
                style={{
                  background:
                    "linear-gradient(90deg, transparent 0%, rgba(199,190,219,0.48) 50%, transparent 100%)",
                  animation:
                    "loom-think-settle-sheen 440ms cubic-bezier(0.22, 1, 0.36, 1) forwards",
                }}
              />
            ) : null}
          </div>

          {/* Embedded detent stop dots inside the track */}
          {levels.map((option, idx) => {
            const stopRatio = levels.length <= 1 ? 1 : idx / maxIndex;
            const isNearThumb = Math.abs(committedRatio - stopRatio) < 0.06;
            const isReached = stopRatio < committedRatio;
            return (
              <span
                key={option}
                ref={(el) => {
                  dotRefs.current[idx] = el;
                }}
                aria-hidden="true"
                style={{
                  left: `calc(11px + (100% - 22px) * ${stopRatio})`,
                  opacity: isNearThumb ? 0 : 1,
                  backgroundColor: isReached
                    ? "rgba(255, 255, 255, 0.45)"
                    : "rgba(20, 21, 24, 0.2)",
                }}
                className="pointer-events-none absolute top-1/2 size-[3.5px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity duration-120"
              />
            );
          })}

          {/* Tactile pure-white thumb — GPU translated via thumbRef */}
          <span
            ref={thumbRef}
            aria-hidden="true"
            style={{
              left: 0,
              transform: `translate3d(calc(11px + (100% - 22px) * ${renderRatio}), -50%, 0) translateX(-50%)`,
            }}
            className={`pointer-events-none absolute top-1/2 z-[2] h-[18px] rounded-full bg-white will-change-transform shadow-[0_1px_4px_rgba(20,21,24,0.24),0_0_0_0.5px_rgba(20,21,24,0.06)] dark:bg-[#141518] ${
              dragging
                ? "w-[22px] shadow-[0_2px_8px_rgba(20,21,24,0.28),0_0_0_2px_rgba(255,255,255,0.28)] transition-[width,box-shadow] duration-120 ease-out"
                : "w-[18px] transition-[transform,width,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
            }`}
          />
        </div>

        {/* Hidden synced native range input for keyboard navigation & tests */}
        <input
          type="range"
          data-testid="thinking-level-slider"
          min={0}
          max={maxIndex}
          step={1}
          value={displayIndex}
          disabled={disabled || levels.length <= 1}
          aria-label={label}
          aria-valuetext={thinkingLevelLabel(displayLevel)}
          onChange={(event) => {
            const nextIdx = Number(event.target.value);
            if (Number.isNaN(nextIdx)) return;
            setPulseCount((c) => c + 1);
            commitIndex(nextIdx);
          }}
          className="sr-only"
        />

        {/* Accessible screen-reader & test option stops */}
        <div role="listbox" aria-label={label} className="sr-only">
          {levels.map((option) => {
            const isActive = option === displayLevel;
            return (
              <button
                key={option}
                type="button"
                role="option"
                aria-selected={isActive}
                data-checked={isActive ? "true" : "false"}
                disabled={disabled}
                onClick={() => {
                  setPulseCount((c) => c + 1);
                  onSelect(option);
                }}
              >
                {thinkingLevelLabel(option)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(Math.round(tokens));
}

function periodLabelFor(period: "session" | "week" | "month"): string {
  switch (period) {
    case "session":
      return coreT`Current session`;
    case "week":
      return coreT`Weekly limit`;
    case "month":
      return coreT`Monthly limit`;
  }
}

function compactProviderLabel(heading: string, providerId: string): string {
  const withoutParens = heading.replace(/\s*\([^)]*\)\s*/g, "").trim();
  const base = withoutParens
    .replace(/\s*订阅$/u, "")
    .replace(/\s+CLI$/iu, "")
    .trim();
  return base || withoutParens || providerId;
}

function channelKindTag(
  providerId: string,
  authKind?: string,
  hasPlan = false,
): "CLI" | "subscription" | "API" {
  if (providerId.endsWith("-cli") || providerId === "claude-code") return "CLI";
  if (authKind === "oauth" || hasPlan) return "subscription";
  return "API";
}
