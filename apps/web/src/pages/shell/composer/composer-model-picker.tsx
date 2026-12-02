import { useLingui } from "@lingui/react/macro";
import type { Bot, ThinkingLevel } from "@rakazo/contracts";
import { canonicalPiProviderId, planUsagePercent } from "@rakazo/contracts";
import { botModelPick, botModelState, formatTimeUntil, modelOptionKey } from "@rakazo/core";
import { localizeModelEntry } from "@rakazo/i18n/model-provider";
import { thinkingLevelLabel } from "@rakazo/i18n/thinking-level";
import { Kbd, toast } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { ProviderBrandIcon } from "../../../components/models/ProviderBrandIcon";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { ChatModelPicker } from "../chat/chat-model-picker";
import { chordKeys, chordLabel, isApplePlatform } from "../shell-shortcuts";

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
  const [localOpen, setLocalOpen] = useState(false);
  const isOpen = open ?? localOpen;
  const credentials = useQuery(queries.models.credentials.queryOptions()).data;
  const catalog = useQuery(queries.models.list.queryOptions()).data;
  const me = useQuery(queries.me.queryOptions()).data;
  const plans = useQuery({ ...queries.usage.limits.queryOptions(), staleTime: 60_000 }).data ?? [];
  const breakdown = useQuery({
    ...queries.usage.breakdown.queryOptions({ input: { range: "7d" } }),
    enabled: isOpen,
    staleTime: 60_000,
  }).data;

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
  const busy = disabled || saveModel.pending || saveThinking.pending;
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
  return (
    <ChatModelPicker
      compact
      choices={choices}
      value={shownKey}
      // The button names the model alone; the list keeps each row's full name.
      selectedLabel={selectedName}
      mark={selectedMark}
      detail={shownThinking}
      disabled={busy}
      open={open}
      onOpenChange={(next) => {
        setLocalOpen(next);
        onOpenChange?.(next);
      }}
      providerTabMeta={({ heading, provider, modelCount, isActive }) => {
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
                : `${providerStats.calls} 次`) +
              (providerStats.costUsd > 0 ? ` · $${providerStats.costUsd.toFixed(2)}` : "")
            : matchedPlan
              ? "暂无调用"
              : `暂无调用 · ${modelCount} 个模型`;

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
                    kind={
                      provider.endsWith("-cli") || provider === "claude-code" ? "cli" : "provider"
                    }
                  />
                  <span className="truncate text-[12px] font-semibold text-foreground">
                    {shortLabel}
                  </span>
                  {matchedPlan?.label && matchedPlan.label !== shortLabel ? (
                    <span className="truncate text-[10px] text-muted-foreground">
                      {matchedPlan.label}
                    </span>
                  ) : null}
                </div>
                <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {kindTag}
                </span>
              </div>
              {matchedPlan ? (
                <div className="space-y-1.5">
                  {matchedPlan.windows.map((win) => {
                    const rem = Math.max(0, Math.min(100, Math.round(100 - win.usedPercent)));
                    const reset = formatTimeUntil(win.resetsAt, i18n?.locale || "zh-CN");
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
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-muted-foreground">
                            {periodLabelFor(win.period)}
                          </span>
                          <span className={`font-semibold tabular-nums ${textColor}`}>
                            剩余 {rem}%
                          </span>
                        </div>
                        <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className={`h-full rounded-full ${fillColor}`}
                            style={{ width: `${rem}%` }}
                          />
                        </div>
                        {reset ? (
                          <div className="text-[10px] tabular-nums text-muted-foreground">
                            {reset}后重置
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-1.5 text-[11px]">
                <span className="text-muted-foreground">近 7 天消耗</span>
                <span className="font-medium tabular-nums text-foreground">{usageSummary}</span>
              </div>
            </>
          ),
        };
      }}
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
        const saved = savedModelKey(key);
        if (saved !== selectedModelKey) saveModel.run(saved);
      }}
      // A model with thinking levels keeps the panel open, so its level can be set next.
      // Always expose onConnect so users can add/switch platforms (Codex, Claude, etc.) from the top bar.
      onConnect={onConnect}
      staysOpen={(key) =>
        botModelState({
          credentials,
          catalog: catalog.map(localizeModelEntry),
          me,
          modelKey: key,
        }).thinkingLevels.length > 0
      }
      aside={
        thinkingLevels.length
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

/**
 * Quiet high-craft Ethereal Mist & Obsidian stepped slider for choosing a model's thinking depth.
 * Supports dragging/clicking along the track, keyboard arrows, and clicking any stop label.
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
  const [draftIndex, setDraftIndex] = useState<number | null>(null);
  const draggingRef = useRef(false);
  const draftIndexRef = useRef<number | null>(null);

  const activeIndex = Math.max(0, levels.indexOf(value));
  const displayIndex = draftIndex ?? activeIndex;
  const displayLevel = levels[displayIndex] ?? value;
  const maxIndex = Math.max(0, levels.length - 1);
  const fillPct = levels.length <= 1 ? 100 : (displayIndex / maxIndex) * 100;

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
        <span
          data-testid="thinking-level-badge"
          className="text-[11px] font-medium tabular-nums text-foreground"
        >
          {thinkingLevelLabel(displayLevel)}
        </span>
      </div>

      <div className="relative mx-2 mt-2.5 flex h-5 items-center select-none">
        <div className="h-[3px] w-full rounded-full bg-border/80" />
        {fillPct > 0 ? (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute start-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-foreground ${
              draftIndex === null ? "transition-[width] duration-150 ease-out" : ""
            }`}
            style={{ width: `${fillPct}%` }}
          />
        ) : null}

        {levels.map((option, idx) => {
          const leftPct = levels.length <= 1 ? 100 : (idx / maxIndex) * 100;
          const isCurrent = idx === displayIndex;
          const isReached = idx < displayIndex;
          return (
            <span
              key={option}
              aria-hidden="true"
              style={{ left: `${leftPct}%` }}
              className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ${
                isCurrent
                  ? `z-1 size-[14px] border-[1.5px] border-foreground bg-card shadow-[0_1px_4px_rgba(20,21,24,0.18)] ${
                      draftIndex !== null
                        ? "scale-110 ring-4 ring-foreground/10"
                        : "transition-all duration-150"
                    }`
                  : isReached
                    ? "size-1 bg-foreground"
                    : "size-1 bg-muted-foreground/35"
              }`}
            />
          );
        })}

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
          onPointerDown={() => {
            draggingRef.current = true;
          }}
          onChange={(event) => {
            const nextIdx = Number(event.target.value);
            if (Number.isNaN(nextIdx)) return;
            const picked = levels[nextIdx];
            if (!picked) return;
            if (draggingRef.current) {
              draftIndexRef.current = nextIdx;
              setDraftIndex(nextIdx);
              return;
            }
            draftIndexRef.current = null;
            setDraftIndex(null);
            if (picked !== value) onSelect(picked);
          }}
          onPointerUp={() => {
            if (!draggingRef.current) return;
            draggingRef.current = false;
            const pendingIdx = draftIndexRef.current;
            draftIndexRef.current = null;
            setDraftIndex(null);
            if (pendingIdx === null) return;
            const picked = levels[pendingIdx];
            if (picked && picked !== value) onSelect(picked);
          }}
          onPointerCancel={() => {
            draggingRef.current = false;
            draftIndexRef.current = null;
            setDraftIndex(null);
          }}
          className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        />
      </div>

      <div
        role="listbox"
        aria-label={label}
        style={{ gridTemplateColumns: `repeat(${levels.length}, minmax(0, 1fr))` }}
        className="mt-1.5 grid gap-1"
      >
        {levels.map((option, idx) => {
          const isActive = option === displayLevel;
          const alignClass =
            levels.length === 1
              ? "text-center"
              : idx === 0
                ? "text-left"
                : idx === levels.length - 1
                  ? "text-right"
                  : "text-center";
          return (
            <button
              key={option}
              type="button"
              role="option"
              aria-selected={isActive}
              data-checked={isActive ? "true" : "false"}
              disabled={disabled}
              onClick={() => {
                draftIndexRef.current = null;
                setDraftIndex(null);
                onSelect(option);
              }}
              className={`cursor-pointer truncate rounded-md py-0.5 text-[11px] transition-colors disabled:opacity-40 ${alignClass} ${
                isActive
                  ? "font-medium text-foreground"
                  : "text-muted-foreground/75 hover:text-foreground"
              }`}
            >
              {thinkingLevelLabel(option)}
            </button>
          );
        })}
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
      return "当前会话";
    case "week":
      return "每周额度";
    case "month":
      return "每月额度";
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
): "CLI" | "订阅" | "API" {
  if (providerId.endsWith("-cli") || providerId === "claude-code") return "CLI";
  if (authKind === "oauth" || hasPlan) return "订阅";
  return "API";
}
