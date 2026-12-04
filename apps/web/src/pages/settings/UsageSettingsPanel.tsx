import { Trans, useLingui } from "@lingui/react/macro";
import type {
  ModelCatalogEntry,
  UsageBreakdownBot,
  UsageBreakdownModel,
  UsageDateRange,
} from "@opendesignbot/contracts";
import {
  OptionSelect,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@opendesignbot/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@opendesignbot/ui-web/components/ui/table";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Info, RefreshCw } from "lucide-react";
import type { RefObject } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSpaceQueries } from "../../lib/query/query";
import { usageModelKey, usageModelLabels } from "./usage-model-labels";

type MetricMode = "cost" | "tokens";
type BreakdownTab = "models" | "bots" | "daily" | "routines";

type ShareItem = {
  key: string;
  label: string;
  value: number | null;
  tokens: number | null;
  percent: number;
};

const SHARE_DOT_CLASSES = ["bg-primary", "bg-muted-foreground", "bg-muted-foreground/40"] as const;

function niceCeil(value: number, metric: MetricMode): number {
  if (!Number.isFinite(value) || value <= 0) return metric === "cost" ? 1 : 100;
  const exp = Math.floor(Math.log10(value));
  const base = 10 ** exp;
  const scaled = value / base;
  const step =
    scaled <= 1.2
      ? 1.2
      : scaled <= 1.5
        ? 1.5
        : scaled <= 2
          ? 2
          : scaled <= 3
            ? 3
            : scaled <= 5
              ? 5
              : scaled <= 6
                ? 6
                : 10;
  return step * base;
}

function buildTopShares(
  models: readonly UsageBreakdownModel[],
  metric: MetricMode,
  modelLabels: ReturnType<typeof usageModelLabels>,
): ShareItem[] {
  if (models.length === 0) return [];

  const uniqueProviders = new Set(models.map((row) => row.provider));
  const groupByProvider = uniqueProviders.size > 1;

  const entries: { key: string; label: string; value: number; known: boolean; tokens: number }[] =
    [];

  if (groupByProvider) {
    const byProvider = new Map<
      string,
      { label: string; cost: number; costKnown: boolean; tokens: number; tokensKnown: boolean }
    >();
    for (const row of models) {
      const { providerLabel } = modelLabels.labelsFor(row);
      const existing = byProvider.get(row.provider);
      if (existing) {
        if (row.costUsd != null) existing.cost += row.costUsd;
        else existing.costKnown = false;
        if (row.totalTokens != null) existing.tokens += row.totalTokens;
        else existing.tokensKnown = false;
      } else {
        byProvider.set(row.provider, {
          label: providerLabel ?? row.provider,
          cost: row.costUsd ?? 0,
          costKnown: row.costUsd != null,
          tokens: row.totalTokens ?? 0,
          tokensKnown: row.totalTokens != null,
        });
      }
    }
    for (const [provider, agg] of byProvider) {
      entries.push({
        key: provider,
        label: agg.label,
        value: metric === "cost" ? agg.cost : agg.tokens,
        known: metric === "cost" ? agg.costKnown : agg.tokensKnown,
        tokens: agg.tokens,
      });
    }
  } else {
    for (const row of models) {
      const key = usageModelKey(row);
      const display = modelLabels.byKey.get(key);
      const { modelLabel } = modelLabels.labelsFor(row);
      const rawVal = metric === "cost" ? row.costUsd : row.totalTokens;
      entries.push({
        key,
        label: display?.label ?? modelLabel,
        value: rawVal ?? 0,
        known: rawVal != null,
        tokens: row.totalTokens ?? 0,
      });
    }
  }

  entries.sort((a, b) => b.value - a.value || b.tokens - a.tokens);
  const totalValue = entries.reduce((sum, item) => sum + item.value, 0);

  return entries.slice(0, 3).map((item) => ({
    key: item.key,
    label: item.label,
    value: item.known ? item.value : null,
    tokens: item.tokens,
    percent: totalValue > 0 ? (item.value / totalValue) * 100 : 0,
  }));
}

export function UsageSettingsPanel({ panelRef }: { panelRef?: RefObject<HTMLDivElement | null> }) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const breakdownRef = useRef<HTMLElement>(null);

  const [range, setRange] = useState<UsageDateRange>("30d");
  const [selectedBot, setSelectedBot] = useState<UsageBreakdownBot | null>(null);
  const [selectedModel, setSelectedModel] = useState<{ key: string; label: string } | null>(null);
  const [metric, setMetric] = useState<MetricMode>("cost");
  const [activeTab, setActiveTab] = useState<BreakdownTab>("models");

  const botId = selectedBot?.id ?? "all";
  const modelKey = selectedModel?.key ?? "all";

  const input = {
    range,
    ...(botId !== "all" ? { botId } : {}),
    ...(modelKey !== "all"
      ? (([provider, model]) => ({ provider, model }))(JSON.parse(modelKey) as [string, string])
      : {}),
  };

  const { data, isError, isPlaceholderData, isFetching, refetch } = useQuery({
    ...queries.usage.breakdown.queryOptions({ input }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  const catalogQuery = useQuery(queries.models.list.queryOptions());
  // Image and video models are not chat models, so their names come from the media lists.
  const { data: media } = useQuery(queries.models.media.queryOptions({ input: {} }));
  const catalog = useMemo(
    () => [
      ...(catalogQuery.data ?? NO_CATALOG),
      ...(media ? [...media.image.options, ...media.video.options] : []).map((option) => ({
        provider: option.provider,
        id: option.modelId,
        label: option.label,
      })),
    ],
    [catalogQuery.data, media],
  );
  const fallbackLabel =
    catalogQuery.data !== undefined
      ? t`Unlisted model`
      : catalogQuery.isError
        ? t`Model name unavailable`
        : t`Loading model name…`;

  const count = new Intl.NumberFormat(i18n.locale);
  const usd = new Intl.NumberFormat(i18n.locale, { style: "currency", currency: "USD" });
  const number = (value: number | null | undefined) => (value == null ? "—" : count.format(value));
  const cost = (value: number | null | undefined) =>
    value == null ? "—" : value > 0 && value < 0.01 ? `<${usd.format(0.01)}` : usd.format(value);

  const ranges: { id: UsageDateRange; label: string }[] = [
    { id: "today", label: t`Today` },
    { id: "7d", label: t`7 days` },
    { id: "30d", label: t`30 days` },
    { id: "all", label: t`All time` },
  ];

  // The lists keep the previous result while the next one loads; the numbers never do, nor after a failed read.
  const fresh = isPlaceholderData || isError ? undefined : data;
  const bots = data?.bots ?? (selectedBot ? [selectedBot] : []);
  const freshBots = fresh?.bots ?? [];
  const models = fresh?.models ?? [];
  const routines = fresh?.routines?.some((row) => row.id) ? fresh.routines : [];
  const overTime = fresh?.overTime ?? [];
  const monthly = fresh?.overTimeUnit === "month";
  const totals = fresh?.totals;
  const modelLabels = usageModelLabels(data?.modelOptions ?? [], catalog, fallbackLabel);
  const modelOptions = data ? modelLabels.options : selectedModel ? [selectedModel] : [];

  // A new date range can drop the selected bot or model from the lists: go back to all.
  useEffect(() => {
    if (!data || isPlaceholderData) return;
    if (botId !== "all" && !data.bots.some((b) => b.id === botId)) setSelectedBot(null);
    if (modelKey !== "all" && !modelOptions.some((m) => m.key === modelKey)) setSelectedModel(null);
  }, [data, isPlaceholderData, botId, modelKey, modelOptions]);

  // If routine usage disappears after narrowing a filter, fall back from the hidden Routines tab.
  useEffect(() => {
    if (activeTab === "routines" && routines.length === 0) {
      setActiveTab("models");
    }
  }, [activeTab, routines.length]);

  const dayLabel = (date: string) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString(
      i18n.locale,
      monthly
        ? { month: "short", year: "numeric", timeZone: "UTC" }
        : { month: "short", day: "numeric", timeZone: "UTC" },
    );
  const every = overTime.length <= 8;
  const axisPoints = every ? overTime : [overTime.at(0), overTime.at(-1)].filter((p) => p != null);

  const rawMax = Math.max(
    0,
    ...overTime.map((p) => (metric === "cost" ? (p.costUsd ?? 0) : (p.totalTokens ?? 0))),
  );
  const chartMax = niceCeil(rawMax, metric);
  const chartData = useMemo(() => {
    if (overTime.length === 0) return null;
    let peakIndex = 0;
    for (let i = 1; i < overTime.length; i++) {
      const currVal =
        metric === "cost" ? (overTime[i]!.costUsd ?? 0) : (overTime[i]!.totalTokens ?? 0);
      const peakVal =
        metric === "cost"
          ? (overTime[peakIndex]!.costUsd ?? 0)
          : (overTime[peakIndex]!.totalTokens ?? 0);
      if (currVal > peakVal) peakIndex = i;
    }
    return { peakIndex, latestIndex: overTime.length - 1 };
  }, [overTime, metric]);

  const shares = useMemo(
    () => buildTopShares(models, metric, modelLabels),
    [models, metric, modelLabels],
  );

  const cachedTokensTotal =
    models.length > 0 && models.every((row) => row.cachedTokens != null)
      ? models.reduce((sum, row) => sum + (row.cachedTokens ?? 0), 0)
      : null;

  const botTotalMetric = freshBots.reduce(
    (sum, bot) => sum + (metric === "cost" ? (bot.costUsd ?? 0) : (bot.totalTokens ?? 0)),
    0,
  );

  const formatBotName = (bot: UsageBreakdownBot) =>
    bot.name == null ? t`Deleted bot` : bot.deleted ? t`${bot.name} (deleted)` : bot.name;

  const heroValue =
    metric === "cost"
      ? cost(totals?.costUsd)
      : `${number(totals?.totalTokens)}${totals?.tokensPartial ? "+" : ""}`;

  const cacheHitRate =
    totals?.totalTokens && cachedTokensTotal != null && cachedTokensTotal > 0
      ? Math.min(100, Math.round((cachedTokensTotal / totals.totalTokens) * 100))
      : null;

  const isZh = i18n.locale.startsWith("zh");

  const chartTitle =
    metric === "cost"
      ? monthly
        ? t`Monthly cost`
        : t`Daily cost`
      : monthly
        ? t`Monthly tokens`
        : t`Daily tokens`;

  const breakdownTabs: { id: BreakdownTab; label: string }[] = [
    { id: "models", label: t`Models` },
    { id: "bots", label: t`Bots` },
    { id: "daily", label: monthly ? t`Monthly` : t`Daily` },
    ...(routines.length > 0 ? [{ id: "routines" as const, label: t`Routines` }] : []),
  ];

  const reversedOverTime = useMemo(() => [...overTime].reverse(), [overTime]);

  const statusMessage = isError
    ? t`Could not load usage.`
    : !fresh
      ? t`Loading usage…`
      : t`No usage for this selection.`;

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      data-testid="usage-settings"
      className="space-y-4 outline-none"
    >
      {/* Compact Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <OptionSelect
            value={botId}
            onValueChange={(id) => setSelectedBot(bots.find((bot) => bot.id === id) ?? null)}
            aria-label={t`Bot`}
            className="w-fit rounded-full border-border/60 bg-card px-3.5 text-[12px] font-medium shadow-none dark:bg-card"
            options={[
              { value: "all", label: t`All bots` },
              ...bots.map((bot) => ({
                value: bot.id,
                label: formatBotName(bot),
              })),
            ]}
          />
          <OptionSelect
            value={modelKey}
            onValueChange={(key) =>
              setSelectedModel(modelOptions.find((model) => model.key === key) ?? null)
            }
            aria-label={t`Model`}
            className="w-fit rounded-full border-border/60 bg-card px-3.5 text-[12px] font-medium shadow-none dark:bg-card"
            options={[
              { value: "all", label: t`All models` },
              ...modelOptions.map((m) => ({ value: m.key, label: m.label })),
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            aria-label={t`Date range`}
            value={[range]}
            onValueChange={([next]) => {
              if (next) setRange(next as UsageDateRange);
            }}
            spacing={0}
            variant="segmented"
            className="inline-flex items-center rounded-full border border-border/60 bg-card p-0.5 shadow-none dark:bg-card"
          >
            {ranges.map((r) => (
              <ToggleGroupItem key={r.id} value={r.id}>
                {r.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          <fieldset
            aria-label={t`Metric`}
            className="inline-flex items-center rounded-full border border-border/60 bg-card p-0.5 shadow-none dark:bg-card"
          >
            {(
              [
                { id: "cost", label: t`Cost` },
                { id: "tokens", label: t`Tokens` },
              ] as const
            ).map((item) => {
              const active = metric === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMetric(item.id)}
                  className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors duration-120 ${
                    active
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </fieldset>

          <button
            type="button"
            aria-label={t`Refresh usage`}
            onClick={() => void refetch()}
            className="flex size-8 items-center justify-center rounded-full border border-border/60 bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground dark:bg-card"
          >
            <RefreshCw className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Quiet Inline Partial-Data Note */}
      {totals?.tokensPartial ? (
        <div className="flex items-center gap-2 rounded-2xl border border-border/60 bg-card px-4 py-2.5 text-[12px] text-muted-foreground">
          <Info className="size-4 shrink-0" />
          <span>
            <Trans>Partial data · some calls in this period did not report token counts.</Trans>
          </span>
        </div>
      ) : null}

      {/* Hero Analytics Card */}
      <section
        aria-label={t`Usage overview`}
        className="grid grid-cols-1 items-center gap-6 rounded-3xl border border-border/60 bg-card p-6 shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none md:grid-cols-12"
      >
        {/* Left 5 Cols: Hero Metric & Compact Share Bars */}
        <div className="flex flex-col justify-between gap-4 md:col-span-5">
          <div className="flex flex-col gap-1.5">
            <p className="text-[34px] leading-[40px] font-semibold tracking-[-0.02em] tabular-nums text-foreground">
              {heroValue}
            </p>
            <p className="font-mono text-[12px] text-muted-foreground tabular-nums">
              {t`${number(totals?.runs)} runs · ${number(totals?.modelCalls)} calls · USD`}
            </p>
            {cacheHitRate !== null ? (
              <span className="text-[12px] font-medium text-success">
                {isZh ? `缓存命中率 ${cacheHitRate}%` : `Cache hit rate ${cacheHitRate}%`}
              </span>
            ) : null}
          </div>

          {shares.length > 0 ? (
            <div className="flex flex-col gap-2.5 border-t border-border/45 pt-3">
              {shares.map((item, idx) => {
                const dotClass = SHARE_DOT_CLASSES[idx] ?? SHARE_DOT_CLASSES[2];
                const barWidth =
                  item.percent <= 0 ? 0 : Math.min(100, Math.max(2, Math.round(item.percent)));
                return (
                  <div key={item.key} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={`size-1.5 shrink-0 rounded-full ${dotClass}`} />
                        <span className="truncate text-[12px] font-medium text-foreground">
                          {item.label}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[12px] tabular-nums text-foreground">
                        {metric === "cost" ? cost(item.value) : number(item.value)}
                      </span>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className={`h-full rounded-full transition-all duration-200 ${dotClass}`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-body-sm text-muted-foreground">{statusMessage}</p>
          )}
        </div>

        {/* Right 7 Cols: Daily Cost / Token Bars */}
        <div className="flex flex-col justify-between gap-2 md:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">
              {chartTitle}
            </h3>
            {overTime.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setActiveTab("daily");
                  breakdownRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                }}
                className="inline-flex items-center gap-1 rounded-full bg-secondary/80 px-2.5 py-0.5 font-mono text-[12px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <span>{monthly ? <Trans>View monthly</Trans> : <Trans>View daily</Trans>}</span>
                <ArrowUpRight className="size-3.5" />
              </button>
            ) : null}
          </div>

          {overTime.length > 0 && chartData ? (
            <div className="flex flex-col gap-1.5">
              <div className="relative h-24 rounded-2xl border border-border/45 bg-secondary/65 px-3 py-2">
                <div data-testid="usage-bars" className="flex h-full items-end gap-1.5">
                  {overTime.map((point, index) => {
                    const value =
                      metric === "cost" ? (point.costUsd ?? 0) : (point.totalTokens ?? 0);
                    const pct =
                      chartMax > 0
                        ? value <= 0
                          ? 6
                          : Math.max(10, Math.min(100, Math.round((value / chartMax) * 100)))
                        : 10;
                    const isLatest = index === chartData.latestIndex;
                    const isPeak = index === chartData.peakIndex;
                    const label = t`${dayLabel(point.date)}: ${number(point.totalTokens)} tokens, ${cost(point.costUsd)}`;
                    return (
                      <Tooltip key={point.date}>
                        <TooltipTrigger
                          aria-label={label}
                          className="group flex h-full min-w-0 flex-1 items-end focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <span
                            style={{ height: `${pct}%` }}
                            className={`w-full rounded-sm transition-colors ${
                              isLatest
                                ? "bg-primary"
                                : isPeak
                                  ? "bg-primary/75 group-hover:bg-primary"
                                  : "bg-primary/35 group-hover:bg-primary/70"
                            }`}
                          />
                        </TooltipTrigger>
                        <TooltipContent>{label}</TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>
              </div>
              <div
                data-testid="usage-axis"
                aria-hidden="true"
                className={`flex px-1 font-mono text-[11px] tabular-nums text-muted-foreground ${
                  every ? "gap-1" : "justify-between"
                }`}
              >
                {axisPoints.map((point, index) => (
                  <span
                    key={point.date}
                    className={
                      every
                        ? "min-w-0 flex-1 truncate text-center"
                        : `whitespace-nowrap ${index === 0 ? "text-start" : "text-end"}`
                    }
                  >
                    {dayLabel(point.date)}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center rounded-2xl border border-dashed border-border/60 py-8 text-body-sm text-muted-foreground">
              {statusMessage}
            </div>
          )}
        </div>
      </section>

      {/* Summary KPI Cards */}
      <section aria-label={t`Usage summary`}>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-6">
          {[
            { label: t`Runs`, value: number(totals?.runs) },
            {
              label: t`Tokens`,
              value: `${number(totals?.totalTokens)}${totals?.tokensPartial ? "+" : ""}`,
            },
            { label: t`Cost`, value: cost(totals?.costUsd) },
            { label: t`Input`, value: number(totals?.inputTokens) },
            { label: t`Cached`, value: number(cachedTokensTotal) },
            { label: t`Output`, value: number(totals?.outputTokens) },
          ].map((stat) => (
            <div
              key={stat.label}
              className="flex flex-col justify-between gap-1 rounded-2xl border border-border/60 bg-card p-3"
            >
              <dt className="text-[12px] font-medium text-muted-foreground">{stat.label}</dt>
              <dd className="text-[14px] leading-[20px] font-semibold tracking-[-0.01em] tabular-nums text-foreground">
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Breakdown Table Card */}
      <section
        ref={breakdownRef}
        aria-label={t`Usage breakdown`}
        className="flex flex-col gap-4 rounded-3xl border border-border/60 bg-card p-6 shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">
            <Trans>Breakdown</Trans>
          </h3>
          <div
            role="tablist"
            aria-label={t`Breakdown dimension`}
            className="inline-flex items-center gap-0.5 rounded-full bg-secondary/80 p-0.5"
          >
            {breakdownTabs.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors duration-120 ${
                    selected
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {activeTab === "models" ? (
          models.length > 0 ? (
            <div className="overflow-x-auto">
              <Table className="text-body">
                <TableHeader>
                  <TableRow className="border-border/50 hover:bg-transparent">
                    <TableHead className="text-muted-foreground">
                      <Trans>Model</Trans>
                    </TableHead>
                    <TableHead className="text-right text-muted-foreground">
                      <Trans>Calls</Trans>
                    </TableHead>
                    <TableHead className="text-right text-muted-foreground">
                      <Trans>Input</Trans>
                    </TableHead>
                    <TableHead className="text-right text-muted-foreground">
                      <Trans>Cached</Trans>
                    </TableHead>
                    <TableHead className="text-right text-muted-foreground">
                      <Trans>Output</Trans>
                    </TableHead>
                    <TableHead className="text-right text-muted-foreground">
                      <Trans>Cost</Trans>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {models.map((row) => {
                    const display = modelLabels.byKey.get(usageModelKey(row));
                    const { modelLabel, providerLabel } = modelLabels.labelsFor(row);
                    return (
                      <TableRow
                        key={`${row.provider}:${row.model}`}
                        className="border-border/40 hover:bg-secondary/40"
                      >
                        <TableCell>
                          <div className="font-medium text-foreground">
                            {display?.label ?? modelLabel}
                          </div>
                          {(display ? display.providerLabel : providerLabel) && (
                            <div className="text-label text-muted-foreground">
                              {display ? display.providerLabel : providerLabel}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono text-caption tabular-nums">
                          {number(row.modelCalls)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-caption tabular-nums">
                          {number(row.inputTokens)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-caption tabular-nums">
                          {number(row.cachedTokens)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-caption tabular-nums">
                          {number(row.outputTokens)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-caption tabular-nums">
                          {cost(row.costUsd)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p className="py-2 text-body-sm text-muted-foreground">{statusMessage}</p>
          )
        ) : null}

        {activeTab === "bots" ? (
          freshBots.length > 0 ? (
            <div className="overflow-x-auto">
              <Table className="text-body">
                <TableHeader>
                  <TableRow className="border-border/50 hover:bg-transparent">
                    <TableHead className="text-muted-foreground">
                      <Trans>Bot</Trans>
                    </TableHead>
                    <TableHead className="text-right text-muted-foreground">
                      <Trans>Runs</Trans>
                    </TableHead>
                    <TableHead className="text-right text-muted-foreground">
                      <Trans>Share</Trans>
                    </TableHead>
                    <TableHead className="text-right text-muted-foreground">
                      <Trans>Tokens</Trans>
                    </TableHead>
                    <TableHead className="text-right text-muted-foreground">
                      <Trans>Cost</Trans>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {freshBots.map((bot) => {
                    const label = formatBotName(bot);
                    const initial = label.trim().charAt(0).toUpperCase() || "?";
                    const val = metric === "cost" ? (bot.costUsd ?? 0) : (bot.totalTokens ?? 0);
                    const pct = botTotalMetric > 0 ? (val / botTotalMetric) * 100 : 0;
                    return (
                      <TableRow key={bot.id} className="border-border/40 hover:bg-secondary/40">
                        <TableCell>
                          <div className="flex items-center gap-2.5">
                            <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-secondary text-caption font-semibold text-foreground">
                              {initial}
                            </span>
                            <span className="font-medium text-foreground">{label}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-caption tabular-nums">
                          {number(bot.runs)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-caption tabular-nums text-muted-foreground">
                          {`${pct.toFixed(1)}%`}
                        </TableCell>
                        <TableCell className="text-right font-mono text-caption tabular-nums">
                          {number(bot.totalTokens)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-caption tabular-nums">
                          {cost(bot.costUsd)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p className="py-2 text-body-sm text-muted-foreground">{statusMessage}</p>
          )
        ) : null}

        {activeTab === "daily" ? (
          reversedOverTime.length > 0 ? (
            <div className="overflow-x-auto">
              <Table className="text-body">
                <TableHeader>
                  <TableRow className="border-border/50 hover:bg-transparent">
                    <TableHead className="text-muted-foreground">
                      <Trans>Date</Trans>
                    </TableHead>
                    <TableHead className="text-right text-muted-foreground">
                      <Trans>Calls</Trans>
                    </TableHead>
                    <TableHead className="text-right text-muted-foreground">
                      <Trans>Tokens</Trans>
                    </TableHead>
                    <TableHead className="text-right text-muted-foreground">
                      <Trans>Cost</Trans>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reversedOverTime.map((point) => (
                    <TableRow key={point.date} className="border-border/40 hover:bg-secondary/40">
                      <TableCell className="font-medium text-foreground">
                        {dayLabel(point.date)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-caption tabular-nums">
                        {number(point.modelCalls)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-caption tabular-nums">
                        {number(point.totalTokens)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-caption tabular-nums">
                        {cost(point.costUsd)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p className="py-2 text-body-sm text-muted-foreground">{statusMessage}</p>
          )
        ) : null}

        {activeTab === "routines" && routines.length > 0 ? (
          <div className="overflow-x-auto">
            <Table className="text-body">
              <TableHeader>
                <TableRow className="border-border/50 hover:bg-transparent">
                  <TableHead className="text-muted-foreground">
                    <Trans>Routine</Trans>
                  </TableHead>
                  <TableHead className="text-right text-muted-foreground">
                    <Trans>Runs</Trans>
                  </TableHead>
                  <TableHead className="text-right text-muted-foreground">
                    <Trans>Tokens</Trans>
                  </TableHead>
                  <TableHead className="text-right text-muted-foreground">
                    <Trans>Cost</Trans>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {routines.map((row) => (
                  <TableRow
                    key={row.id ?? "none"}
                    className="border-border/40 hover:bg-secondary/40"
                  >
                    <TableCell>
                      <div className="font-medium text-foreground">
                        {row.id ? row.name : <Trans>Chats and other work</Trans>}
                      </div>
                      {row.botName ? (
                        <div className="text-label text-muted-foreground">{row.botName}</div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right font-mono text-caption tabular-nums">
                      {number(row.runs)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-caption tabular-nums">
                      {number(row.totalTokens)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-caption tabular-nums">
                      {cost(row.costUsd)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : null}
      </section>
    </div>
  );
}

const NO_CATALOG: ModelCatalogEntry[] = [];
