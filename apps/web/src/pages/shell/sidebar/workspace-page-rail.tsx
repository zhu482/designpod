import type { Bot, NavLink } from "@designpod/contracts";
import { canonicalPiProviderId, planUsagePercent } from "@designpod/contracts";
import {
  accountDisplay,
  botModelPick,
  botModelState,
  canManageOrganizationMembers,
  formatTimeUntil,
  groupModelChoices,
  modelOptionKey,
} from "@designpod/core";
import { localizeModelEntry } from "@designpod/i18n/model-provider";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  toast,
} from "@designpod/ui-web";
import { t as coreT } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownToLine,
  Bot as BotIcon,
  Building2,
  CalendarClock,
  Check,
  ChevronRight,
  CircleArrowUp,
  Cpu,
  FolderOpen,
  LoaderCircle,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  RotateCw,
  Settings,
  Sparkles,
  Store,
  UserPlus,
  User as UserRound,
  Users,
  Waypoints,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePlanUsage } from "../../../components/billing/PlanUsage";
import { useDesktopUpdateMenu } from "../../../components/DesktopUpdates";
import { IconTooltip } from "../../../components/IconTooltip";
import { ProviderBrandIcon } from "../../../components/models/ProviderBrandIcon";
import { CommunityGuidePopover } from "../../../components/shell/CommunityGuidePopover";
import { CreateOrganizationDialog } from "../../../components/spaces/CreateOrganizationDialog";
import { InviteOrganizationMembersDialog } from "../../../components/spaces/InviteOrganizationMembersDialog";
import { JoinTeamDialog } from "../../../components/spaces/JoinTeamDialog";
import { useSignOut } from "../../../lib/auth/sign-out";
import { useQueryUserId, useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import type { Organization } from "../../../lib/spaces/organizations";
import { switchOrganization, useOrganizations } from "../../../lib/spaces/organizations";
import type { Panel } from "../right-panel-state";
import type { SettingsSection, ShellOverlay } from "../shell-overlay-url";
import { preloadSettingsOverlay } from "../shell-overlays";

type User = { name?: string | null; email?: string; image?: string | null };

const ICON_SIZE = "size-[18px]";
const STROKE = 1.75;

function RailIconButton({
  label,
  active = false,
  badge = false,
  onClick,
  onPreload,
  children,
  testId,
}: {
  label: string;
  active?: boolean;
  badge?: boolean;
  onClick: () => void;
  onPreload?: () => void;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <IconTooltip label={label} side="inline-end">
      <button
        type="button"
        data-testid={testId}
        aria-label={label}
        aria-current={active ? "page" : undefined}
        onPointerEnter={onPreload}
        onFocus={onPreload}
        onClick={onClick}
        className={`app-no-drag relative flex size-9 items-center justify-center rounded-xl transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          active
            ? "bg-primary text-primary-foreground shadow-xs"
            : "text-muted-foreground hover:bg-secondary/90 hover:text-foreground"
        }`}
      >
        {children}
        {badge ? (
          <span
            aria-hidden="true"
            className="absolute end-1.5 top-1.5 size-2 rounded-full bg-rose-500 ring-2 ring-card"
          />
        ) : null}
      </button>
    </IconTooltip>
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

const MODEL_CHART_PALETTE = [
  { stroke: "stroke-foreground/75", bg: "bg-foreground/75" },
  { stroke: "stroke-emerald-500", bg: "bg-emerald-500/80" },
  { stroke: "stroke-sky-500", bg: "bg-sky-500/80" },
  { stroke: "stroke-amber-500", bg: "bg-amber-500/80" },
  { stroke: "stroke-violet-500", bg: "bg-violet-500/80" },
  { stroke: "stroke-rose-500", bg: "bg-rose-500/80" },
  { stroke: "stroke-teal-500", bg: "bg-teal-500/80" },
  { stroke: "stroke-indigo-500", bg: "bg-indigo-500/80" },
] as const;

function compactProviderTabLabel(heading: string, providerId: string): string {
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

/** Unified Model & Usage ring button: hover shows multi-model quick switcher & live usage, click opens Model settings. */
function ModelUsageRingButton({
  active = false,
  targetBot,
  onBotSaved,
  onOpenModels,
  onOpenUsage,
}: {
  active?: boolean;
  targetBot?: Bot;
  onBotSaved?: (bot: Bot) => void;
  onOpenModels: () => void;
  onOpenUsage: () => void;
}) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const { plans, creditsUsd, media } = usePlanUsage();
  const [hoverOpen, setHoverOpen] = useState(false);
  const [selectedProviderKey, setSelectedProviderKey] = useState<string | null>(null);
  const [hoveredChartKey, setHoveredChartKey] = useState<string | null>(null);
  const [usageViewMode, setUsageViewMode] = useState<"providers" | "models">("providers");
  const pointerInsideRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);

  const credentials = useQuery({
    ...queries.models.credentials.queryOptions(),
    staleTime: 60_000,
  }).data;
  const catalog = useQuery({
    ...queries.models.list.queryOptions(),
    staleTime: 60_000,
  }).data;
  const me = useQuery({
    ...queries.me.queryOptions(),
    staleTime: 60_000,
  }).data;

  const { data: breakdown } = useQuery({
    ...queries.usage.breakdown.queryOptions({ input: { range: "7d" } }),
    enabled: hoverOpen,
    staleTime: 60_000,
  });

  const saveModel = useSave({
    save: (key: string, client) => {
      if (!targetBot) {
        return Promise.reject(new Error(t`No active thread available to switch model`));
      }
      return client.bots.update({ botId: targetBot.id, ...botModelPick(key) });
    },
    stale: [queries.bots.list.key()],
    onSaved: (updated) => {
      onBotSaved?.(updated);
    },
    onFailed: (error) => {
      toast.error(errorText(error, t`Could not change the model`));
    },
  });

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const openCard = () => {
    pointerInsideRef.current = true;
    clearCloseTimer();
    setHoverOpen(true);
  };

  const scheduleClose = () => {
    pointerInsideRef.current = false;
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      if (!pointerInsideRef.current) {
        setHoverOpen(false);
        setSelectedProviderKey(null);
        setHoveredChartKey(null);
        setUsageViewMode("providers");
      }
    }, 160);
  };

  const closeImmediately = () => {
    pointerInsideRef.current = false;
    clearCloseTimer();
    setHoverOpen(false);
    setSelectedProviderKey(null);
    setHoveredChartKey(null);
    setUsageViewMode("providers");
  };

  useEffect(() => () => clearCloseTimer(), []);

  const savedKey =
    targetBot?.modelProvider && targetBot?.modelId
      ? modelOptionKey(targetBot.modelProvider, targetBot.modelId)
      : "";
  const pendingModel = saveModel.pending ? saveModel.input : undefined;
  const modelState = useMemo(() => {
    if (!credentials || !catalog || !me) return null;
    return botModelState({
      credentials,
      catalog: catalog.map(localizeModelEntry),
      me,
      modelKey: pendingModel ?? savedKey,
    });
  }, [catalog, credentials, me, pendingModel, savedKey]);

  const choices = modelState?.choices ?? [];
  const shownKey = modelState?.shownKey ?? "";
  const selectedName = modelState?.selectedName;

  const providerSections = useMemo(() => {
    const grouped = groupModelChoices(choices, "").filter((section) =>
      section.data.some((item) => Boolean(item.provider)),
    );
    const activeIndex = grouped.findIndex((section) =>
      section.data.some((item) => item.key === shownKey),
    );
    if (activeIndex <= 0) return grouped;
    const activeSection = grouped[activeIndex]!;
    return [activeSection, ...grouped.slice(0, activeIndex), ...grouped.slice(activeIndex + 1)];
  }, [choices, shownKey]);

  const resolvedProviderKey = useMemo(() => {
    if (providerSections.length === 0) return null;
    if (
      selectedProviderKey &&
      providerSections.some((section) => section.key === selectedProviderKey)
    ) {
      return selectedProviderKey;
    }
    const owning = providerSections.find((section) =>
      section.data.some((item) => item.key === shownKey),
    );
    return owning?.key ?? providerSections[0]?.key ?? null;
  }, [providerSections, selectedProviderKey, shownKey]);

  const activeProviderModels = useMemo(() => {
    if (!resolvedProviderKey) return choices;
    return providerSections.find((section) => section.key === resolvedProviderKey)?.data ?? choices;
  }, [choices, providerSections, resolvedProviderKey]);

  const handlePickModel = (choiceKey: string) => {
    if (!targetBot || !modelState) {
      closeImmediately();
      onOpenModels();
      return;
    }
    if (choiceKey === shownKey || saveModel.pending) return;
    saveModel.run(modelState.savedModelKey(choiceKey));
  };

  const used = planUsagePercent(plans);
  const remainingPercent = used !== null ? Math.max(0, Math.min(100, Math.round(100 - used))) : 100;
  const ringPercent = used !== null ? Math.max(4, remainingPercent) : 82;
  const toneClass =
    remainingPercent <= 15
      ? "stroke-rose-500"
      : remainingPercent <= 35
        ? "stroke-amber-500"
        : "stroke-emerald-500";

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

  const allModelUsage = useMemo(() => {
    return (breakdown?.models ?? [])
      .map((row) => {
        const canonicalProvider = canonicalPiProviderId(row.provider);
        const matchedChoice = choices.find(
          (choice) =>
            choice.provider &&
            canonicalPiProviderId(choice.provider) === canonicalProvider &&
            choice.modelId === row.model,
        );
        return {
          key: `${canonicalProvider}:${row.model}`,
          providerId: canonicalProvider,
          model: row.model,
          label: matchedChoice?.title ?? matchedChoice?.modelLabel ?? row.model,
          providerLabel: matchedChoice?.providerLabel,
          tokens: (row.inputTokens ?? 0) + (row.cachedTokens ?? 0) + (row.outputTokens ?? 0),
          costUsd: row.costUsd ?? 0,
          calls: row.modelCalls ?? 0,
          matchedChoiceKey: matchedChoice?.key,
        };
      })
      .sort((a, b) => b.tokens - a.tokens || b.calls - a.calls);
  }, [breakdown?.models, choices]);

  const totalUsageTokens = useMemo(
    () => allModelUsage.reduce((sum, item) => sum + item.tokens, 0),
    [allModelUsage],
  );
  const totalUsageCostUsd = useMemo(
    () => allModelUsage.reduce((sum, item) => sum + item.costUsd, 0),
    [allModelUsage],
  );
  const totalUsageCalls = useMemo(
    () => allModelUsage.reduce((sum, item) => sum + item.calls, 0),
    [allModelUsage],
  );

  const usageByProvider = useMemo(() => {
    const map = new Map<string, { tokens: number; costUsd: number; calls: number }>();
    for (const row of allModelUsage) {
      const prev = map.get(row.providerId);
      if (prev) {
        prev.tokens += row.tokens;
        prev.costUsd += row.costUsd;
        prev.calls += row.calls;
      } else {
        map.set(row.providerId, {
          tokens: row.tokens,
          costUsd: row.costUsd,
          calls: row.calls,
        });
      }
    }
    return map;
  }, [allModelUsage]);

  const providerUsageRows = useMemo(() => {
    const seenProviders = new Set<string>();
    const list: Array<{
      key: string;
      providerId: string;
      label: string;
      kindTag: "CLI" | "subscription" | "API";
      tokens: number;
      costUsd: number;
      calls: number;
      planRemaining: number | null;
      sectionKey?: string;
    }> = [];

    for (const section of providerSections) {
      const rawProvider = section.data[0]?.provider ?? "";
      const providerId = canonicalPiProviderId(rawProvider);
      if (!providerId || seenProviders.has(providerId)) continue;
      seenProviders.add(providerId);
      const heading = section.heading ?? providerId;
      const stats = usageByProvider.get(providerId);
      const cred = credentials?.find((c) => canonicalPiProviderId(c.provider) === providerId);
      const matchedPlan =
        planByProvider.get(providerId) ??
        plans.find((p) => heading.toLowerCase().includes(p.name.toLowerCase()));
      const planUsed = matchedPlan ? planUsagePercent([matchedPlan]) : null;
      const planRemaining =
        planUsed !== null ? Math.max(0, Math.min(100, Math.round(100 - planUsed))) : null;
      list.push({
        key: providerId,
        providerId,
        label: compactProviderTabLabel(heading, providerId),
        kindTag: channelKindTag(providerId, cred?.authKind, Boolean(matchedPlan)),
        tokens: stats?.tokens ?? 0,
        costUsd: stats?.costUsd ?? 0,
        calls: stats?.calls ?? 0,
        planRemaining,
        sectionKey: section.key,
      });
    }

    for (const [providerId, stats] of usageByProvider) {
      if (seenProviders.has(providerId)) continue;
      seenProviders.add(providerId);
      const rowSample = allModelUsage.find((m) => m.providerId === providerId);
      list.push({
        key: providerId,
        providerId,
        label: compactProviderTabLabel(rowSample?.providerLabel ?? providerId, providerId),
        kindTag: channelKindTag(providerId),
        tokens: stats.tokens,
        costUsd: stats.costUsd,
        calls: stats.calls,
        planRemaining: null,
      });
    }

    const activeProviderId = providerSections.find((s) => s.data.some((c) => c.key === shownKey))
      ?.data[0]?.provider
      ? canonicalPiProviderId(
          providerSections.find((s) => s.data.some((c) => c.key === shownKey))!.data[0]!.provider!,
        )
      : "";

    list.sort((a, b) => {
      if (b.tokens !== a.tokens) return b.tokens - a.tokens;
      if (b.calls !== a.calls) return b.calls - a.calls;
      const aActive = a.providerId === activeProviderId ? 1 : 0;
      const bActive = b.providerId === activeProviderId ? 1 : 0;
      if (bActive !== aActive) return bActive - aActive;
      return a.label.localeCompare(b.label);
    });

    const maxProviderTokens = Math.max(1, ...list.map((item) => item.tokens));
    const maxProviderCalls = Math.max(1, ...list.map((item) => item.calls));
    const weighted = list.map((item, idx) => {
      const hasUsage = item.tokens > 0 || item.calls > 0;
      const weight = hasUsage
        ? totalUsageTokens > 0
          ? item.tokens > 0
            ? item.tokens
            : Math.max(1, Math.round(totalUsageTokens * 0.04))
          : Math.max(1, item.calls)
        : 0;
      const barPct = hasUsage
        ? totalUsageTokens > 0
          ? item.tokens > 0
            ? Math.max(8, Math.round((item.tokens / maxProviderTokens) * 100))
            : 12
          : Math.max(8, Math.round((item.calls / maxProviderCalls) * 100))
        : 0;
      return {
        ...item,
        hasUsage,
        weight,
        barPct,
        color: MODEL_CHART_PALETTE[idx % MODEL_CHART_PALETTE.length]!,
      };
    });
    const totalWeight = weighted.reduce((sum, item) => sum + item.weight, 0) || 1;
    return weighted.map((item) => ({
      ...item,
      sharePct: item.hasUsage ? (item.weight / totalWeight) * 100 : 0,
      percent: item.hasUsage ? Math.round((item.weight / totalWeight) * 100) : 0,
    }));
  }, [
    allModelUsage,
    credentials,
    planByProvider,
    plans,
    providerSections,
    shownKey,
    totalUsageTokens,
    usageByProvider,
  ]);

  const modelUsageRows = useMemo(() => {
    const usedKeys = new Set(allModelUsage.map((item) => item.key));
    const maxTokens = Math.max(1, ...allModelUsage.map((m) => m.tokens));
    const maxCalls = Math.max(1, ...allModelUsage.map((m) => m.calls));
    const totalWeight =
      allModelUsage.reduce((sum, item) => {
        const w =
          totalUsageTokens > 0
            ? item.tokens > 0
              ? item.tokens
              : Math.max(1, Math.round(totalUsageTokens * 0.04))
            : Math.max(1, item.calls);
        return sum + w;
      }, 0) || 1;

    const usedRows = allModelUsage.map((item, idx) => {
      const weight =
        totalUsageTokens > 0
          ? item.tokens > 0
            ? item.tokens
            : Math.max(1, Math.round(totalUsageTokens * 0.04))
          : Math.max(1, item.calls);
      const sharePct = (weight / totalWeight) * 100;
      const barPct =
        totalUsageTokens > 0
          ? item.tokens > 0
            ? Math.max(8, Math.round((item.tokens / maxTokens) * 100))
            : 12
          : Math.max(8, Math.round((item.calls / maxCalls) * 100));
      return {
        key: item.key,
        label: item.label,
        hasUsage: true,
        tokens: item.tokens,
        costUsd: item.costUsd,
        calls: item.calls,
        sharePct,
        percent: Math.round(sharePct),
        barPct,
        matchedChoiceKey: item.matchedChoiceKey,
        color: MODEL_CHART_PALETTE[idx % MODEL_CHART_PALETTE.length]!,
      };
    });

    const unusedRows = choices
      .filter((choice) => {
        if (!choice.provider || !choice.modelId) return false;
        const normalizedKey = `${canonicalPiProviderId(choice.provider)}:${choice.modelId}`;
        return !usedKeys.has(normalizedKey);
      })
      .map((choice) => ({
        key: choice.key,
        label: choice.title ?? choice.modelLabel ?? choice.label,
        hasUsage: false,
        tokens: 0,
        costUsd: 0,
        calls: 0,
        sharePct: 0,
        percent: 0,
        barPct: 0,
        matchedChoiceKey: choice.key,
        color: { stroke: "stroke-muted-foreground/30", bg: "bg-muted-foreground/30" },
      }));

    return [...usedRows, ...unusedRows];
  }, [allModelUsage, choices, totalUsageTokens]);

  const activeBarSegments = useMemo(
    () =>
      usageViewMode === "providers"
        ? providerUsageRows.filter((row) => row.hasUsage)
        : modelUsageRows.filter((row) => row.hasUsage),
    [modelUsageRows, providerUsageRows, usageViewMode],
  );

  const recentStatsByModelKey = useMemo(() => {
    const map = new Map<string, { tokens: number; calls: number }>();
    for (const row of breakdown?.models ?? []) {
      const tokens = (row.inputTokens ?? 0) + (row.cachedTokens ?? 0) + (row.outputTokens ?? 0);
      const calls = row.modelCalls ?? 0;
      map.set(`${canonicalPiProviderId(row.provider)}:${row.model}`, { tokens, calls });
    }
    return map;
  }, [breakdown?.models]);

  const hasAnySection =
    choices.length > 0 ||
    plans.length > 0 ||
    creditsUsd !== null ||
    Boolean(media) ||
    allModelUsage.length > 0;

  return (
    <Popover
      open={hoverOpen}
      onOpenChange={(next) => {
        if (!next) closeImmediately();
      }}
    >
      <PopoverTrigger
        data-testid="rail-models-usage"
        aria-label={selectedName ? t`Models & Usage · ${selectedName}` : t`Models & Usage`}
        aria-current={active ? "page" : undefined}
        onPointerEnter={() => {
          preloadSettingsOverlay();
          openCard();
        }}
        onFocus={preloadSettingsOverlay}
        onPointerLeave={scheduleClose}
        onClick={() => {
          closeImmediately();
          onOpenModels();
        }}
        className={`app-no-drag relative flex size-9 items-center justify-center rounded-xl transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          active
            ? "bg-primary text-primary-foreground shadow-xs"
            : "text-muted-foreground hover:bg-secondary/90 hover:text-foreground"
        }`}
      >
        <svg
          className="absolute inset-[2px] size-[32px] -rotate-90"
          viewBox="0 0 34 34"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="17" cy="17" r="15" strokeWidth="2.2" className="stroke-current opacity-15" />
          <circle
            cx="17"
            cy="17"
            r="15"
            strokeWidth="2.2"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${ringPercent} 100`}
            className={active ? "stroke-primary-foreground" : toneClass}
          />
        </svg>
        <Cpu
          className={`size-3.5 ${active ? "text-primary-foreground" : "text-current"}`}
          aria-hidden="true"
        />
      </PopoverTrigger>
      {hoverOpen ? (
        <PopoverContent
          side="right"
          align="end"
          sideOffset={12}
          onPointerEnter={openCard}
          onPointerLeave={scheduleClose}
          className="w-[356px] gap-0 rounded-2xl border border-white/80 bg-card/95 p-4 text-start shadow-[0_14px_36px_rgba(20,21,24,0.10)] backdrop-blur-md data-closed:animate-none dark:border-border"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="size-4 text-foreground" aria-hidden="true" />
              <span className="text-body font-semibold text-foreground">{t`Models & Usage`}</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="rail-usage-open-models"
                onClick={() => {
                  closeImmediately();
                  onOpenModels();
                }}
                className="rounded-full px-2.5 py-0.5 text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {t`Providers`}
              </button>
              <button
                type="button"
                data-testid="rail-usage-open-details"
                onClick={() => {
                  closeImmediately();
                  onOpenUsage();
                }}
                className="rounded-full px-2.5 py-0.5 text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {t`Details`}
              </button>
            </div>
          </div>

          <div className="mt-3 space-y-3">
            {choices.length > 0 ? (
              <div className="space-y-2" data-testid="rail-quick-model-switcher">
                {providerSections.length > 0 ? (
                  <div
                    role="tablist"
                    aria-label={t`Enabled providers`}
                    className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  >
                    {providerSections.map((section) => {
                      const activeSection = section.key === resolvedProviderKey;
                      const isCurrentModelProvider = section.data.some(
                        (item) => item.key === shownKey,
                      );
                      const rawProvider = section.data[0]?.provider ?? "";
                      const canonicalProvider = canonicalPiProviderId(rawProvider);
                      const heading = section.heading ?? rawProvider;
                      const shortLabel = compactProviderTabLabel(heading, canonicalProvider);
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
                        plans.find((p) => heading.toLowerCase().includes(p.name.toLowerCase()));
                      const planUsed = matchedPlan ? planUsagePercent([matchedPlan]) : null;
                      const planRemaining =
                        planUsed !== null
                          ? Math.max(0, Math.min(100, Math.round(100 - planUsed)))
                          : null;
                      const microRingFill =
                        planRemaining !== null
                          ? Math.max(6, planRemaining)
                          : providerSharePct > 0
                            ? Math.max(14, providerSharePct)
                            : 0;
                      const microRingTone = activeSection
                        ? "stroke-primary-foreground"
                        : planRemaining !== null
                          ? planRemaining <= 15
                            ? "stroke-rose-500"
                            : planRemaining <= 35
                              ? "stroke-amber-500"
                              : "stroke-emerald-500"
                          : "stroke-foreground/65";
                      const cred = credentials?.find(
                        (entry) => canonicalPiProviderId(entry.provider) === canonicalProvider,
                      );
                      const kindTag = channelKindTag(
                        canonicalProvider,
                        cred?.authKind,
                        Boolean(matchedPlan),
                      );
                      return (
                        <Tooltip key={section.key}>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                role="tab"
                                aria-selected={activeSection}
                                data-testid={`rail-provider-tab-${rawProvider}`}
                                onClick={() => setSelectedProviderKey(section.key)}
                                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-caption font-medium transition-colors ${
                                  activeSection
                                    ? "bg-primary text-primary-foreground shadow-xs"
                                    : isCurrentModelProvider
                                      ? "border border-foreground/30 bg-card text-foreground hover:bg-muted/60"
                                      : "border border-border/60 bg-card/85 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                                }`}
                              >
                                <ProviderBrandIcon
                                  providerId={rawProvider}
                                  name={heading}
                                  size="sm"
                                  kind={
                                    rawProvider.endsWith("-cli") || rawProvider === "claude-code"
                                      ? "cli"
                                      : "provider"
                                  }
                                />
                                <span className="max-w-[88px] truncate">{shortLabel}</span>
                                <svg
                                  data-testid={`rail-provider-ring-${rawProvider}`}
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
                                    className={
                                      activeSection
                                        ? "stroke-primary-foreground/25"
                                        : "stroke-muted-foreground/25"
                                    }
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
                              </button>
                            }
                          />
                          <TooltipContent
                            side="top"
                            sideOffset={8}
                            arrow={false}
                            className="pointer-events-none flex w-[236px] flex-col items-stretch gap-2 rounded-xl border border-border/70 bg-card/95 p-3 text-foreground shadow-[0_10px_28px_rgba(20,21,24,0.12)] backdrop-blur-md dark:bg-card"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <ProviderBrandIcon
                                  providerId={rawProvider}
                                  name={heading}
                                  size="sm"
                                  kind={
                                    rawProvider.endsWith("-cli") || rawProvider === "claude-code"
                                      ? "cli"
                                      : "provider"
                                  }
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
                                {kindTag}
                              </span>
                            </div>
                            {matchedPlan ? (
                              <div className="space-y-1.5">
                                {matchedPlan.windows.map((win) => {
                                  const rem = Math.max(
                                    0,
                                    Math.min(100, Math.round(100 - win.usedPercent)),
                                  );
                                  const reset = formatTimeUntil(
                                    win.resetsAt,
                                    i18n.locale || "zh-CN",
                                  );
                                  const fillColor =
                                    rem <= 15
                                      ? "bg-rose-500"
                                      : rem <= 35
                                        ? "bg-amber-500"
                                        : "bg-emerald-500";
                                  const textColor =
                                    rem <= 15
                                      ? "text-rose-600 dark:text-rose-400"
                                      : rem <= 35
                                        ? "text-amber-600 dark:text-amber-400"
                                        : "text-emerald-600 dark:text-emerald-400";
                                  return (
                                    <div key={win.period} className="space-y-1">
                                      <div className="flex items-center justify-between gap-2 text-caption">
                                        <span className="text-muted-foreground">
                                          {periodLabelFor(win.period)}
                                        </span>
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
                              <span className="font-medium tabular-nums text-foreground">
                                {providerStats &&
                                (providerStats.tokens > 0 || providerStats.calls > 0)
                                  ? `${
                                      providerStats.tokens > 0
                                        ? formatCompactTokens(providerStats.tokens)
                                        : t`${providerStats.calls} calls`
                                    }${providerStats.costUsd > 0 ? ` · $${providerStats.costUsd.toFixed(2)}` : ""}`
                                  : matchedPlan
                                    ? t`No calls yet`
                                    : t`No calls yet · ${section.data.length} models`}
                              </span>
                            </div>
                          </TooltipContent>
                        </Tooltip>
                      );
                    })}
                  </div>
                ) : null}

                <div className="loom-no-scrollbar max-h-[156px] space-y-0.5 overflow-y-auto pr-0.5">
                  {activeProviderModels.map((choice) => {
                    const isSelected = choice.key === shownKey;
                    const modelStats =
                      choice.provider && choice.modelId
                        ? recentStatsByModelKey.get(
                            `${canonicalPiProviderId(choice.provider)}:${choice.modelId}`,
                          )
                        : undefined;
                    const rowTitle = choice.title ?? choice.modelLabel ?? choice.label;
                    return (
                      <button
                        key={choice.key}
                        type="button"
                        disabled={saveModel.pending}
                        data-testid={`rail-quick-model-${choice.key}`}
                        onClick={() => handlePickModel(choice.key)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-label transition-colors ${
                          isSelected
                            ? "bg-muted font-semibold text-foreground"
                            : "text-foreground/85 hover:bg-muted/60 hover:text-foreground"
                        }`}
                      >
                        <span className="min-w-0 flex-1 truncate">{rowTitle}</span>
                        <div className="flex shrink-0 items-center gap-2">
                          {modelStats && (modelStats.tokens > 0 || modelStats.calls > 0) ? (
                            <span className="text-caption tabular-nums text-muted-foreground">
                              {modelStats.tokens > 0
                                ? formatCompactTokens(modelStats.tokens)
                                : t`${modelStats.calls} calls`}
                            </span>
                          ) : null}
                          {isSelected ? (
                            <Check
                              className="size-3.5 shrink-0 text-foreground"
                              aria-hidden="true"
                            />
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {providerUsageRows.length > 0 || modelUsageRows.length > 0 ? (
              <div
                data-testid="rail-all-models-chart"
                className={`space-y-2 ${choices.length > 0 ? "border-t border-border/60 pt-2.5" : ""}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-caption font-medium text-faint-foreground">
                      {t`7d total usage`}
                    </span>
                    <div className="inline-flex rounded-full bg-muted/80 p-0.5 text-caption">
                      <button
                        type="button"
                        data-testid="rail-usage-mode-providers"
                        onClick={() => {
                          setUsageViewMode("providers");
                          setHoveredChartKey(null);
                        }}
                        className={`rounded-full px-1.5 py-0.5 transition-colors ${
                          usageViewMode === "providers"
                            ? "bg-card font-medium text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {t`Providers`}
                      </button>
                      <button
                        type="button"
                        data-testid="rail-usage-mode-models"
                        onClick={() => {
                          setUsageViewMode("models");
                          setHoveredChartKey(null);
                        }}
                        className={`rounded-full px-1.5 py-0.5 transition-colors ${
                          usageViewMode === "models"
                            ? "bg-card font-medium text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {t`Models`}
                      </button>
                    </div>
                  </div>
                  <span className="text-caption tabular-nums text-muted-foreground">
                    {totalUsageTokens > 0
                      ? formatCompactTokens(totalUsageTokens)
                      : t`${totalUsageCalls} calls`}
                    {totalUsageCostUsd > 0 ? ` · $${totalUsageCostUsd.toFixed(2)}` : ""}
                  </span>
                </div>

                {activeBarSegments.length > 0 ? (
                  <div
                    data-testid="rail-usage-bar"
                    className="flex h-1.5 w-full gap-[1.5px] overflow-hidden rounded-full bg-muted"
                  >
                    {activeBarSegments.map((item) => (
                      <div
                        key={item.key}
                        data-usage-segment={item.key}
                        onPointerEnter={() => setHoveredChartKey(item.key)}
                        onPointerLeave={() => setHoveredChartKey(null)}
                        title={`${item.label} · ${item.percent}%`}
                        style={{ width: `${Math.max(4, item.sharePct)}%` }}
                        className={`h-full transition-opacity ${item.color.bg} ${
                          hoveredChartKey && hoveredChartKey !== item.key
                            ? "opacity-35"
                            : "opacity-100"
                        }`}
                      />
                    ))}
                  </div>
                ) : null}

                <div className="loom-no-scrollbar max-h-[144px] space-y-1 overflow-y-auto pr-0.5">
                  {usageViewMode === "providers"
                    ? providerUsageRows.map((row) => {
                        const metricText = row.hasUsage
                          ? row.tokens > 0
                            ? `${formatCompactTokens(row.tokens)}${row.costUsd > 0 ? ` · $${row.costUsd.toFixed(2)}` : ""}`
                            : t`${row.calls} calls`
                          : row.planRemaining !== null
                            ? t`${row.planRemaining}% left`
                            : t`0 calls`;
                        const rowInner = (
                          <>
                            <span
                              className={`size-1.5 shrink-0 rounded-full ${
                                row.hasUsage ? row.color.bg : "bg-muted-foreground/30"
                              }`}
                              aria-hidden="true"
                            />
                            <ProviderBrandIcon
                              providerId={row.providerId}
                              name={row.label}
                              size="sm"
                              kind={row.kindTag === "CLI" ? "cli" : "provider"}
                            />
                            <span className="min-w-0 flex-1 truncate text-foreground/90">
                              {row.label}
                            </span>
                            <span className="shrink-0 rounded-full bg-muted/70 px-1.5 py-0.5 text-caption text-muted-foreground">
                              {row.kindTag === "subscription" ? t`Plan` : row.kindTag}
                            </span>
                            <div className="h-[3px] w-10 shrink-0 overflow-hidden rounded-full bg-muted">
                              {row.hasUsage ? (
                                <div
                                  className={`h-full rounded-full ${row.color.bg}`}
                                  style={{ width: `${row.barPct}%` }}
                                />
                              ) : row.planRemaining !== null ? (
                                <div
                                  className="h-full rounded-full bg-emerald-500/75"
                                  style={{ width: `${row.planRemaining}%` }}
                                />
                              ) : null}
                            </div>
                            <span className="w-[74px] shrink-0 text-end text-caption tabular-nums text-muted-foreground">
                              {metricText}
                            </span>
                          </>
                        );
                        if (row.sectionKey) {
                          const targetSectionKey = row.sectionKey;
                          return (
                            <button
                              key={row.key}
                              type="button"
                              data-testid={`rail-usage-channel-${row.providerId}`}
                              onPointerEnter={() => row.hasUsage && setHoveredChartKey(row.key)}
                              onPointerLeave={() => setHoveredChartKey(null)}
                              onClick={() => setSelectedProviderKey(targetSectionKey)}
                              className={`flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-start text-caption transition-colors ${
                                hoveredChartKey === row.key ||
                                targetSectionKey === resolvedProviderKey
                                  ? "bg-muted/65"
                                  : "hover:bg-muted/45"
                              }`}
                            >
                              {rowInner}
                            </button>
                          );
                        }
                        return (
                          <div
                            key={row.key}
                            data-testid={`rail-usage-channel-${row.providerId}`}
                            onPointerEnter={() => row.hasUsage && setHoveredChartKey(row.key)}
                            onPointerLeave={() => setHoveredChartKey(null)}
                            className={`flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-caption ${
                              hoveredChartKey === row.key ? "bg-muted/65" : ""
                            }`}
                          >
                            {rowInner}
                          </div>
                        );
                      })
                    : modelUsageRows.map((row) => {
                        const isActiveRow =
                          row.matchedChoiceKey !== undefined && row.matchedChoiceKey === shownKey;
                        const metricText = row.hasUsage
                          ? `${row.percent}% · ${
                              row.tokens > 0
                                ? `${formatCompactTokens(row.tokens)}${row.costUsd > 0 ? ` · $${row.costUsd.toFixed(2)}` : ""}`
                                : t`${row.calls} calls`
                            }`
                          : t`0 calls`;
                        const rowInner = (
                          <>
                            <span
                              className={`size-1.5 shrink-0 rounded-full ${row.color.bg}`}
                              aria-hidden="true"
                            />
                            <span
                              className={`min-w-0 flex-1 truncate ${
                                isActiveRow
                                  ? "font-semibold text-foreground"
                                  : row.hasUsage
                                    ? "text-foreground/90"
                                    : "text-muted-foreground"
                              }`}
                              title={row.label}
                            >
                              {row.label}
                            </span>
                            <div className="h-[3px] w-10 shrink-0 overflow-hidden rounded-full bg-muted">
                              {row.hasUsage ? (
                                <div
                                  className={`h-full rounded-full ${row.color.bg}`}
                                  style={{ width: `${row.barPct}%` }}
                                />
                              ) : null}
                            </div>
                            <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                              {metricText}
                            </span>
                          </>
                        );
                        if (row.matchedChoiceKey) {
                          const matchedKey = row.matchedChoiceKey;
                          return (
                            <button
                              key={row.key}
                              type="button"
                              disabled={saveModel.pending}
                              data-testid={`rail-chart-model-${row.key}`}
                              onPointerEnter={() => row.hasUsage && setHoveredChartKey(row.key)}
                              onPointerLeave={() => setHoveredChartKey(null)}
                              onClick={() => handlePickModel(matchedKey)}
                              className={`flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-start text-caption transition-colors ${
                                hoveredChartKey === row.key || isActiveRow
                                  ? "bg-muted/65"
                                  : "hover:bg-muted/45"
                              }`}
                            >
                              {rowInner}
                            </button>
                          );
                        }
                        return (
                          <div
                            key={row.key}
                            data-testid={`rail-chart-model-${row.key}`}
                            onPointerEnter={() => row.hasUsage && setHoveredChartKey(row.key)}
                            onPointerLeave={() => setHoveredChartKey(null)}
                            className={`flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-caption ${
                              hoveredChartKey === row.key ? "bg-muted/65" : ""
                            }`}
                          >
                            {rowInner}
                          </div>
                        );
                      })}
                </div>
              </div>
            ) : null}

            {creditsUsd !== null || media ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-caption text-muted-foreground">
                {creditsUsd !== null ? (
                  <span>{t`Model credits: $${creditsUsd.toFixed(2)} left`}</span>
                ) : null}
                {media ? (
                  <span>
                    {t`Image & video: $${(media.leftCents / 100).toFixed(2)} / $${(media.limitCents / 100).toFixed(2)} left`}
                  </span>
                ) : null}
              </div>
            ) : null}

            {!hasAnySection ? (
              <div className="rounded-xl bg-muted/40 px-3 py-2.5 text-label text-muted-foreground">
                {t`No model or usage records yet. Click the left icon or Providers above to configure models and credentials.`}
              </div>
            ) : null}
          </div>
        </PopoverContent>
      ) : null}
    </Popover>
  );
}

/**
 * Loom Next-aligned far-left navigation rail (52px wide).
 * Maps OpenBot / Loom Next's top-level workspaces directly onto DesignPod's capabilities.
 */
export function WorkspacePageRail({
  overlay,
  setOverlay,
  panel: _panel,
  setPanel: _setPanel,
  inspirationOpen = false,
  onToggleInspiration,
  onCloseInspiration,
  libraryOpen = false,
  onToggleLibrary,
  onCloseLibrary,
  scheduleOpen = false,
  onToggleSchedule,
  onCloseSchedule,
  marketplaceOpen = false,
  onToggleMarketplace,
  onCloseMarketplace,
  workflowsOpen = false,
  onToggleWorkflows,
  onCloseWorkflows,
  activityMode,
  toggleActivityMode,
  bots,
  activeBot,
  onBotSaved,
  user,
  navigate,
  openSettings,
  openIntegrations,
  openSpaceChat,
  composerRunning = false,
}: {
  overlay: ShellOverlay | null;
  setOverlay: (overlay: ShellOverlay | null) => void;
  panel: Panel;
  setPanel: (panel: Panel) => void;
  inspirationOpen?: boolean;
  onToggleInspiration?: () => void;
  onCloseInspiration?: () => void;
  libraryOpen?: boolean;
  onToggleLibrary?: () => void;
  onCloseLibrary?: () => void;
  scheduleOpen?: boolean;
  onToggleSchedule?: () => void;
  onCloseSchedule?: () => void;
  marketplaceOpen?: boolean;
  onToggleMarketplace?: () => void;
  onCloseMarketplace?: () => void;
  workflowsOpen?: boolean;
  onToggleWorkflows?: () => void;
  onCloseWorkflows?: () => void;
  activityMode: boolean;
  toggleActivityMode: () => void;
  bots: Bot[];
  activeBot?: Bot;
  onBotSaved?: (bot: Bot) => void;
  user: User | undefined;
  navLinks: NavLink[];
  navigate: (path: string) => void;
  openSettings: (section: SettingsSection) => void;
  openIntegrations: () => void;
  openSkills: () => void;
  openAgentImport: () => void;
  openSpaceChat: (spaceId: string, path: string) => void;
  composerRunning?: boolean;
}) {
  const { t } = useLingui();
  const desktopUpdate = useDesktopUpdateMenu();
  const userId = useQueryUserId();
  const { organizations, activeOrganizationId } = useOrganizations();

  const [accountOpen, setAccountOpen] = useState(false);
  const [creatingOrganization, setCreatingOrganization] = useState(false);
  const [invitingMembers, setInvitingMembers] = useState(false);
  const [joiningTeam, setJoiningTeam] = useState(false);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const [logOutError, setLogOutError] = useState<string | null>(null);

  const activeOrganization =
    organizations.find((organization) => organization.id === activeOrganizationId) ?? null;
  const canInviteMembers =
    activeOrganization !== null && canManageOrganizationMembers(activeOrganization);

  const { signingOut, logOut } = useSignOut("/sign-in", (message) => {
    setAccountOpen(true);
    setLogOutError(message);
  });

  const { label: userName, initial: initials } = accountDisplay(user ?? {}, t`You`);
  const hasUnread = bots.some((bot) => bot.unread);
  const targetBot = activeBot ?? bots[0];

  const settingsSection = overlay?.kind === "settings" ? overlay.section : null;
  const onAgents =
    !inspirationOpen &&
    !libraryOpen &&
    !scheduleOpen &&
    !marketplaceOpen &&
    !workflowsOpen &&
    !overlay &&
    !activityMode;
  const onInspiration = inspirationOpen && !overlay;
  const onLibrary = libraryOpen && !overlay;
  const onWorkflows =
    (workflowsOpen ||
      (!inspirationOpen && !libraryOpen && !scheduleOpen && !marketplaceOpen && activityMode)) &&
    !overlay;
  const onRoutines =
    scheduleOpen &&
    !inspirationOpen &&
    !libraryOpen &&
    !marketplaceOpen &&
    !workflowsOpen &&
    !overlay;
  const onUsage = settingsSection === "usage";
  const onProviders = settingsSection === "models";
  const onMarketplace =
    (marketplaceOpen && !overlay) ||
    overlay?.kind === "integrations" ||
    overlay?.kind === "templates" ||
    overlay?.kind === "mcp";

  return (
    <>
      <nav
        data-testid="workspace-page-rail"
        aria-label={t`Navigation`}
        className="relative z-20 hidden h-full w-14 shrink-0 flex-col items-center justify-between border-e border-border/60 bg-card/96 py-3 select-none md:flex"
      >
        {/* Top navigation group */}
        <div className="flex flex-col items-center gap-2">
          <RailIconButton
            testId="rail-agents"
            label={t`Agents & Chats`}
            active={onAgents}
            onClick={() => {
              onCloseInspiration?.();
              onCloseLibrary?.();
              onCloseSchedule?.();
              onCloseMarketplace?.();
              onCloseWorkflows?.();
              setOverlay(null);
              if (activityMode) toggleActivityMode();
            }}
          >
            <BotIcon className={ICON_SIZE} aria-hidden="true" />
          </RailIconButton>

          <RailIconButton
            testId="rail-inspiration"
            label={t`Inspiration`}
            active={onInspiration}
            badge={hasUnread}
            onClick={() => {
              onCloseLibrary?.();
              onCloseSchedule?.();
              onCloseMarketplace?.();
              onCloseWorkflows?.();
              setOverlay(null);
              onToggleInspiration?.();
            }}
          >
            <Sparkles className={ICON_SIZE} aria-hidden="true" />
          </RailIconButton>

          <RailIconButton
            testId="rail-library"
            label={t`Artifacts & Library`}
            active={onLibrary}
            onClick={() => {
              onCloseInspiration?.();
              onCloseSchedule?.();
              onCloseMarketplace?.();
              onCloseWorkflows?.();
              setOverlay(null);
              if (onToggleLibrary) onToggleLibrary();
              else navigate("/app/artifacts");
            }}
          >
            <FolderOpen className={ICON_SIZE} aria-hidden="true" />
          </RailIconButton>

          {!onToggleInspiration ? (
            <RailIconButton
              testId="rail-marketplace"
              label={t`Marketplace`}
              active={onMarketplace}
              onClick={() => {
                onCloseInspiration?.();
                onCloseLibrary?.();
                onCloseSchedule?.();
                onCloseWorkflows?.();
                setOverlay(null);
                if (onToggleMarketplace) onToggleMarketplace();
                else openIntegrations();
              }}
            >
              <Store className={ICON_SIZE} aria-hidden="true" />
            </RailIconButton>
          ) : null}

          <RailIconButton
            testId="rail-routines"
            label={t`Routines & Schedule`}
            active={onRoutines}
            onClick={() => {
              onCloseInspiration?.();
              onCloseLibrary?.();
              onCloseMarketplace?.();
              onCloseWorkflows?.();
              setOverlay(null);
              onToggleSchedule?.();
            }}
          >
            <CalendarClock className={ICON_SIZE} aria-hidden="true" />
          </RailIconButton>

          <RailIconButton
            testId="rail-workflows"
            label={onToggleWorkflows ? t`Workflows` : t`Activity & Runs`}
            active={onWorkflows}
            onClick={() => {
              onCloseInspiration?.();
              onCloseLibrary?.();
              onCloseSchedule?.();
              onCloseMarketplace?.();
              setOverlay(null);
              if (onToggleWorkflows) {
                onToggleWorkflows();
              } else {
                toggleActivityMode();
              }
            }}
          >
            <Waypoints className={ICON_SIZE} aria-hidden="true" />
          </RailIconButton>
        </div>

        {/* Bottom utility group */}
        <div className="flex flex-col items-center gap-4">
          <RailUpdateButton onOpenUpdates={() => openSettings("updates")} />

          <CommunityGuidePopover nudgeBlocked={Boolean(overlay) || composerRunning} />

          <ModelUsageRingButton
            active={onProviders || onUsage}
            targetBot={targetBot}
            onBotSaved={onBotSaved}
            onOpenModels={() => openSettings("models")}
            onOpenUsage={() => openSettings("usage")}
          />

          {/* Bottom workspace / account avatar */}
          <Popover
            open={accountOpen}
            onOpenChange={(open) => {
              setAccountOpen(open);
              if (!open) setLogOutError(null);
            }}
          >
            <IconTooltip label={userName} side="inline-end">
              <PopoverTrigger
                data-testid="rail-account-trigger"
                aria-label={t`Account menu for ${userName}`}
                className="app-no-drag grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-primary text-xs font-semibold text-primary-foreground ring-1 ring-border/80 transition-transform outline-none hover:scale-[1.04] focus-visible:ring-2 focus-visible:ring-ring"
              >
                {user?.image && failedImage !== user.image ? (
                  <img
                    src={user.image}
                    alt=""
                    className="size-full object-cover"
                    onError={() => setFailedImage(user.image ?? null)}
                  />
                ) : initials ? (
                  initials
                ) : (
                  <UserRound size={16} aria-hidden="true" />
                )}
              </PopoverTrigger>
            </IconTooltip>
            {accountOpen ? (
              <PopoverContent
                side="right"
                align="end"
                sideOffset={10}
                className="max-h-(--available-height) w-[280px] gap-0 overflow-y-auto p-1 *:shrink-0 data-closed:animate-none"
              >
                <div className="mb-1 flex min-w-0 items-center gap-2.5 border-b border-border px-2.5 py-2.5">
                  <span
                    aria-hidden="true"
                    className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-secondary text-xs font-semibold text-secondary-foreground ring-1 ring-border/70"
                  >
                    {user?.image && failedImage !== user.image ? (
                      <img
                        src={user.image}
                        alt=""
                        className="size-full object-cover"
                        onError={() => setFailedImage(user.image ?? null)}
                      />
                    ) : initials ? (
                      initials
                    ) : (
                      <UserRound size={15} aria-hidden="true" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body font-medium">{userName}</p>
                    {user?.email && user.email !== userName ? (
                      <p className="truncate text-label text-muted-foreground">{user.email}</p>
                    ) : null}
                  </div>
                </div>
                <RailOrganizationRow
                  organizations={organizations}
                  activeOrganizationId={activeOrganizationId}
                  onSwitch={(organization) => {
                    setAccountOpen(false);
                    if (organization.id !== activeOrganizationId) {
                      void switchOrganization(userId, organization, openSpaceChat);
                    }
                  }}
                  onCreate={() => {
                    setAccountOpen(false);
                    setCreatingOrganization(true);
                  }}
                  onInviteMembers={
                    canInviteMembers
                      ? () => {
                          setAccountOpen(false);
                          setInvitingMembers(true);
                        }
                      : undefined
                  }
                  onJoinTeam={() => {
                    setAccountOpen(false);
                    setJoiningTeam(true);
                  }}
                />
                <Button
                  variant="ghost"
                  size="default"
                  className="w-full justify-start gap-2.5 font-normal"
                  onPointerEnter={preloadSettingsOverlay}
                  onClick={() => {
                    setAccountOpen(false);
                    openSettings("general");
                  }}
                >
                  <Settings className="size-4 text-muted-foreground" />
                  <Trans>Settings</Trans>
                </Button>
                <Button
                  variant="ghost"
                  size="default"
                  data-testid="rail-account-updates"
                  className={`w-full justify-start gap-2.5 font-normal ${
                    desktopUpdate.ready || desktopUpdate.available
                      ? "bg-secondary/70 hover:bg-secondary"
                      : desktopUpdate.downloading
                        ? "bg-secondary/50 hover:bg-secondary/70"
                        : ""
                  }`}
                  disabled={
                    desktopUpdate.checking || desktopUpdate.installing || desktopUpdate.upToDate
                  }
                  onPointerEnter={desktopUpdate.supported ? undefined : preloadSettingsOverlay}
                  onClick={() => {
                    if (desktopUpdate.ready) {
                      setAccountOpen(false);
                      desktopUpdate.install();
                      return;
                    }
                    if (desktopUpdate.available) {
                      desktopUpdate.download();
                      return;
                    }
                    if (
                      desktopUpdate.downloading ||
                      desktopUpdate.checking ||
                      desktopUpdate.upToDate
                    ) {
                      return;
                    }
                    if (desktopUpdate.supported) {
                      desktopUpdate.check();
                      return;
                    }
                    setAccountOpen(false);
                    openSettings("updates");
                  }}
                >
                  {desktopUpdate.ready ? (
                    <>
                      <RotateCw
                        className={`size-4 text-foreground ${desktopUpdate.installing ? "animate-spin" : ""}`}
                      />
                      <span className="font-medium text-foreground">
                        {desktopUpdate.installing ? (
                          <Trans>Installing…</Trans>
                        ) : (
                          <Trans>Restart to install update</Trans>
                        )}
                      </span>
                      {!desktopUpdate.installing ? (
                        <span className="ms-auto flex items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className="size-1.5 rounded-full bg-emerald-500"
                          />
                          <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium leading-none text-primary-foreground">
                            <Trans>Restart now</Trans>
                          </span>
                        </span>
                      ) : null}
                    </>
                  ) : desktopUpdate.available ? (
                    <>
                      <CircleArrowUp className="size-4 text-foreground" />
                      <span className="font-medium text-foreground">
                        <Trans>New version</Trans>
                      </span>
                      {desktopUpdate.availableVersion ? (
                        <span className="ms-auto rounded-full bg-primary px-2 py-0.5 font-mono text-[11px] font-medium leading-none text-primary-foreground">
                          v{desktopUpdate.availableVersion}
                        </span>
                      ) : null}
                    </>
                  ) : desktopUpdate.downloading ? (
                    <>
                      <LoaderCircle className="size-4 animate-spin text-foreground" />
                      <Trans>Downloading update…</Trans>
                      <span className="ms-auto font-mono text-[12px] tabular-nums text-muted-foreground">
                        {Math.round(desktopUpdate.percent ?? 0)}%
                      </span>
                    </>
                  ) : desktopUpdate.checking ? (
                    <>
                      <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
                      <span className="text-muted-foreground">
                        <Trans>Checking for updates…</Trans>
                      </span>
                    </>
                  ) : desktopUpdate.upToDate ? (
                    <>
                      <RefreshCw className="size-4 text-muted-foreground" />
                      <span className="text-muted-foreground">
                        <Trans>No updates available</Trans>
                      </span>
                    </>
                  ) : desktopUpdate.failed ? (
                    <>
                      <RefreshCw className="size-4 text-amber-600 dark:text-amber-400" />
                      <span className="text-amber-700 dark:text-amber-300">
                        <Trans>Update check failed</Trans>
                      </span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="size-4 text-muted-foreground" />
                      <Trans>Check for updates</Trans>
                    </>
                  )}
                </Button>
                <div className="my-1 border-t border-border" />
                <Button
                  variant="ghost"
                  size="default"
                  className="w-full justify-start gap-2.5 font-normal"
                  disabled={signingOut}
                  onClick={() => {
                    setLogOutError(null);
                    void logOut();
                  }}
                >
                  <LogOut className="size-4 text-muted-foreground" />
                  <Trans>Log out</Trans>
                </Button>
                {logOutError ? (
                  <p role="alert" className="px-2.5 pt-1 pb-2 text-body-sm text-destructive">
                    {logOutError}
                  </p>
                ) : null}
              </PopoverContent>
            ) : null}
          </Popover>
        </div>
      </nav>

      <CreateOrganizationDialog
        open={creatingOrganization}
        onOpenChange={setCreatingOrganization}
        openSpaceChat={openSpaceChat}
      />

      <InviteOrganizationMembersDialog
        open={invitingMembers}
        onOpenChange={setInvitingMembers}
        organization={activeOrganization}
        onManageMembers={() => openSettings("members")}
      />

      <JoinTeamDialog open={joiningTeam} onOpenChange={setJoiningTeam} />
    </>
  );
}

function RailUpdateButton({ onOpenUpdates }: { onOpenUpdates: () => void }) {
  const { t } = useLingui();
  const update = useDesktopUpdateMenu();
  if (!update.available && !update.downloading && !update.ready) return null;

  const version = update.availableVersion;
  const percent = Math.max(6, Math.min(100, Math.round(update.percent ?? 0)));
  const label = update.installing
    ? t`Restarting to install…`
    : update.ready
      ? version
        ? t`Restart to update to v${version}`
        : t`Restart to update`
      : update.available
        ? version
          ? t`Download DesignPod v${version}`
          : t`Download update`
        : version
          ? t`Downloading v${version} · ${percent}%`
          : t`Downloading…`;

  return (
    <IconTooltip label={label} side="inline-end">
      <button
        type="button"
        data-testid="rail-update-button"
        aria-label={label}
        disabled={update.busy || update.installing}
        onClick={() => {
          if (update.ready) {
            update.install();
          } else if (update.available) {
            update.download();
          } else {
            onOpenUpdates();
          }
        }}
        className={`app-no-drag relative flex size-9 items-center justify-center rounded-full transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          update.ready || update.available
            ? "border border-border/85 bg-card text-foreground hover:bg-secondary/80"
            : "bg-card text-foreground hover:bg-secondary/60"
        }`}
      >
        {update.downloading ? (
          <svg
            className="absolute inset-0 size-9 -rotate-90"
            viewBox="0 0 36 36"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="18" cy="18" r="16.5" strokeWidth="2" className="stroke-border" />
            <circle
              cx="18"
              cy="18"
              r="16.5"
              strokeWidth="2"
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray={`${percent} 100`}
              className="stroke-primary transition-[stroke-dasharray] duration-300"
            />
          </svg>
        ) : null}
        {update.ready ? (
          <RotateCw
            className={`size-4 ${update.installing ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
        ) : (
          <ArrowDownToLine className="size-4" aria-hidden="true" />
        )}
        {update.ready || update.available ? (
          <span
            aria-hidden="true"
            className={`absolute top-0 right-0 size-2.5 rounded-full ring-2 ring-card ${
              update.ready ? "bg-emerald-500" : "bg-amber-500"
            }`}
          />
        ) : null}
      </button>
    </IconTooltip>
  );
}

function RailOrganizationRow({
  organizations,
  activeOrganizationId,
  onSwitch,
  onCreate,
  onInviteMembers,
  onJoinTeam,
}: {
  organizations: Organization[];
  activeOrganizationId?: string | null;
  onSwitch?: (organization: Organization) => void;
  onCreate?: () => void;
  onInviteMembers?: () => void;
  onJoinTeam?: () => void;
}) {
  const active = organizations.find((organization) => organization.id === activeOrganizationId);
  if (!active) return null;
  return (
    <>
      <Popover>
        <PopoverTrigger
          openOnHover
          delay={100}
          render={
            <Button
              variant="ghost"
              size="default"
              className="w-full justify-start gap-2.5 font-normal"
            />
          }
        >
          <Building2 className="size-4 text-muted-foreground" />
          <span className="min-w-0 truncate">{active.name}</span>
          <ChevronRight className="ms-auto size-4 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent
          side="right"
          align="start"
          sideOffset={4}
          className="max-h-(--available-height) w-60 gap-0 overflow-y-auto p-1 *:shrink-0"
        >
          {organizations.map((organization) => {
            const current = organization.id === active.id;
            return (
              <Button
                key={organization.id}
                variant="ghost"
                aria-current={current ? "true" : undefined}
                size="default"
                className="w-full justify-between gap-2.5 font-normal"
                onClick={() => onSwitch?.(organization)}
              >
                <span className="min-w-0 truncate">{organization.name}</span>
                {current ? <Check className="size-4" aria-hidden="true" /> : null}
              </Button>
            );
          })}
          {onCreate ? (
            <>
              <div className="my-1 border-t border-border" />
              <Button
                variant="ghost"
                size="default"
                className="w-full justify-start gap-2.5 font-normal"
                onClick={onCreate}
              >
                <Plus className="size-4 text-muted-foreground" />
                <Trans>New organization</Trans>
              </Button>
            </>
          ) : null}
        </PopoverContent>
      </Popover>
      {onInviteMembers || onJoinTeam ? (
        <Popover>
          <PopoverTrigger
            openOnHover
            delay={100}
            data-testid="rail-team-collaboration"
            render={
              <Button
                variant="ghost"
                size="default"
                className="w-full justify-start gap-2.5 font-normal"
              />
            }
          >
            <Users className="size-4 text-muted-foreground" />
            <span className="min-w-0 truncate">
              <Trans>Team collaboration</Trans>
            </span>
            <ChevronRight className="ms-auto size-4 text-muted-foreground" />
          </PopoverTrigger>
          <PopoverContent
            side="right"
            align="start"
            sideOffset={4}
            className="w-48 gap-0 p-1 *:shrink-0"
          >
            {onInviteMembers ? (
              <Button
                variant="ghost"
                size="default"
                data-testid="rail-invite-members"
                className="w-full justify-start gap-2.5 font-normal"
                onClick={onInviteMembers}
              >
                <UserPlus className="size-4 text-muted-foreground" />
                <Trans>Invite people</Trans>
              </Button>
            ) : null}
            {onJoinTeam ? (
              <Button
                variant="ghost"
                size="default"
                data-testid="rail-join-team"
                className="w-full justify-start gap-2.5 font-normal"
                onClick={onJoinTeam}
              >
                <LogIn className="size-4 text-muted-foreground" />
                <Trans>Join team</Trans>
              </Button>
            ) : null}
          </PopoverContent>
        </Popover>
      ) : null}
      <div className="my-1 border-t border-border" />
    </>
  );
}
