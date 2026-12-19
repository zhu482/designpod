import type {
  ContextBucketKey,
  ThreadLatestContext,
  ThreadSessionTelemetry,
  ThreadTelemetry,
  ThreadTelemetryStepSample,
} from "@designpod/contracts";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSpaceQueries } from "../../../lib/query/query";

const EMPTY_VALUE = "—";

const BUCKET_STYLES: Record<ContextBucketKey, { dot: string; bar: string }> = {
  messages: { dot: "bg-blue-600", bar: "bg-blue-600" },
  systemPrompt: { dot: "bg-orange-600", bar: "bg-orange-600" },
  builtinTools: { dot: "bg-emerald-600", bar: "bg-emerald-600" },
  skills: { dot: "bg-stone-500", bar: "bg-stone-500" },
  rulesAndMemory: { dot: "bg-slate-400", bar: "bg-slate-400" },
  subagents: { dot: "bg-indigo-500", bar: "bg-indigo-500" },
  mcpTools: { dot: "bg-neutral-400", bar: "bg-neutral-400" },
};

export function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens < 0) return "0";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(Math.round(tokens));
}

export function formatCostUsd(costUsd: number | null): string {
  if (costUsd === null || !Number.isFinite(costUsd)) return EMPTY_VALUE;
  if (costUsd === 0) return "$0.00";
  if (costUsd < 0.01) return `$${costUsd.toFixed(4)}`;
  return `$${costUsd.toFixed(2)}`;
}

export function formatPercent(value: number | null, decimals = 1): string {
  if (value === null || !Number.isFinite(value)) return EMPTY_VALUE;
  return `${value.toFixed(decimals)}%`;
}

export function formatSpeed(tokPerSec: number | null): string {
  if (tokPerSec === null || !Number.isFinite(tokPerSec)) return EMPTY_VALUE;
  return `${tokPerSec.toFixed(1)} tok/s`;
}

function formatDuration(
  ms: number | null,
  labels: { minuteUnit: string; secondUnit: string; msUnit: string },
): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return EMPTY_VALUE;
  if (ms < 1_000) return `${Math.round(ms)}${labels.msUnit}`;
  const totalSeconds = Math.round(ms / 1_000);
  if (totalSeconds < 60) {
    return `${(ms / 1_000).toFixed(ms < 10_000 ? 1 : 0)}${labels.secondUnit}`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}${labels.minuteUnit}${seconds}${labels.secondUnit}`;
}

function formatTtftShort(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return EMPTY_VALUE;
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  return `${(ms / 1_000).toFixed(1)}s`;
}

function smoothPath(points: ReadonlyArray<{ x: number; y: number }>): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`;
  let d = `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(points.length - 1, i + 2)]!;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function ContextProgressRing({ percent }: { percent: number }) {
  const clamped = Math.min(100, Math.max(0, percent));
  const radius = 5.5;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;
  const strokeClass =
    clamped >= 90 ? "stroke-destructive" : clamped >= 75 ? "stroke-amber-500" : "stroke-foreground";

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 14 14"
      className="size-3.5 shrink-0 -rotate-90"
      fill="none"
    >
      <circle cx="7" cy="7" r={radius} strokeWidth="1.75" className="stroke-border" />
      <circle
        cx="7"
        cy="7"
        r={radius}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        className={`${strokeClass} transition-[stroke-dashoffset] duration-300`}
      />
    </svg>
  );
}

function ThroughputCacheSparkline({
  steps,
  avgSpeed,
  latestTtftMs,
  streaming,
}: {
  steps: readonly ThreadTelemetryStepSample[];
  avgSpeed: number | null;
  latestTtftMs: number | null;
  streaming: boolean;
}) {
  const { t } = useLingui();
  const width = 260;
  const height = 56;
  const padX = 4;
  const padTop = 8;
  const baselineY = 48;
  const plotW = width - padX * 2;
  const plotH = baselineY - padTop;

  const speedSamples = steps
    .map((step, index) => ({ index, value: step.tokensPerSec }))
    .filter((entry): entry is { index: number; value: number } => entry.value !== null);
  const cacheSamples = steps
    .map((step, index) => ({ index, value: step.cacheHitPercent }))
    .filter((entry): entry is { index: number; value: number } => entry.value !== null);

  const count = Math.max(1, steps.length - 1);
  const maxSpeed = Math.max(10, ...speedSamples.map((entry) => entry.value));

  const speedPoints = speedSamples.map((entry) => ({
    x: steps.length === 1 ? width / 2 : padX + (entry.index / count) * plotW,
    y: padTop + plotH - (entry.value / maxSpeed) * plotH,
  }));
  const cachePoints = cacheSamples.map((entry) => ({
    x: steps.length === 1 ? width / 2 : padX + (entry.index / count) * plotW,
    y: padTop + plotH - (Math.min(100, Math.max(0, entry.value)) / 100) * plotH,
  }));

  const speedLine = smoothPath(speedPoints);
  const speedArea =
    speedPoints.length >= 2
      ? `${speedLine} L ${speedPoints[speedPoints.length - 1]!.x.toFixed(1)} ${baselineY} L ${speedPoints[0]!.x.toFixed(1)} ${baselineY} Z`
      : "";
  const cacheLine = smoothPath(cachePoints);

  const avgLabel = avgSpeed !== null ? `${Math.round(avgSpeed)} tok/s` : EMPTY_VALUE;

  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-border bg-muted/45 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-caption font-medium text-foreground">
          {t`Recent throughput & cache`}
        </span>
        <span className="font-mono text-caption font-medium text-muted-foreground tabular-nums">
          {t`Avg ${avgLabel}`}
        </span>
      </div>

      <div className="relative h-14 w-full">
        <svg
          aria-label={t`Recent throughput and cache hit chart`}
          viewBox={`0 0 ${width} ${height}`}
          className="h-full w-full overflow-visible"
          fill="none"
        >
          <line
            x1={0}
            y1={baselineY}
            x2={width}
            y2={baselineY}
            strokeWidth="1"
            strokeDasharray="3 3"
            className="stroke-border"
          />
          {speedArea ? (
            <path d={speedArea} className="fill-blue-600/12 dark:fill-blue-400/15" />
          ) : null}
          {cacheLine ? (
            <path
              d={cacheLine}
              strokeWidth="1.75"
              strokeLinecap="round"
              className="stroke-emerald-600 dark:stroke-emerald-400"
            />
          ) : null}
          {cachePoints.length === 1 ? (
            <circle
              cx={cachePoints[0]!.x}
              cy={cachePoints[0]!.y}
              r="2.5"
              className="fill-emerald-600 dark:fill-emerald-400"
            />
          ) : null}
          {speedLine ? (
            <path
              d={speedLine}
              strokeWidth="1.75"
              strokeLinecap="round"
              className="stroke-blue-600 dark:stroke-blue-400"
            />
          ) : null}
          {speedPoints.length === 1 ? (
            <circle
              cx={speedPoints[0]!.x}
              cy={speedPoints[0]!.y}
              r="2.5"
              className="fill-blue-600 dark:fill-blue-400"
            />
          ) : null}
        </svg>
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-caption text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-0.5 w-2.5 rounded-full bg-blue-600"
            />
            <span>{t`Speed`}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-0.5 w-2.5 rounded-full bg-emerald-600"
            />
            <span>{t`Cache hit`}</span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-caption font-medium text-muted-foreground tabular-nums">
            TTFT {formatTtftShort(latestTtftMs)}
          </span>
          <span className="rounded-full border border-border bg-popover px-2 py-0.5 text-caption font-medium text-foreground">
            {streaming ? t`Streaming` : t`Batch`}
          </span>
        </div>
      </div>
    </div>
  );
}

function ContextWindowPanel({ context }: { context: ThreadLatestContext | null }) {
  const { t } = useLingui();
  const bucketLabels: Record<ContextBucketKey, string> = {
    messages: t`Messages`,
    systemPrompt: t`System prompt`,
    builtinTools: t`System tools`,
    skills: t`Skills`,
    rulesAndMemory: t`Rules & memory`,
    subagents: t`Subagents`,
    mcpTools: t`MCP tools`,
  };

  if (!context) {
    return (
      <div className="py-8 text-center text-body-sm text-muted-foreground">
        {t`No context usage recorded yet`}
      </div>
    );
  }

  const reusePct = context.cacheReusePercent !== null ? context.cacheReusePercent.toFixed(1) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <span className="text-[24px] leading-8 font-semibold tracking-[-0.3px] text-foreground tabular-nums">
              {context.usedPercent.toFixed(1)}%
            </span>
            <span className="text-caption text-muted-foreground">{t`Used`}</span>
          </div>
          <span className="rounded-full border border-border bg-muted/45 px-2.5 py-1 font-mono text-caption font-medium text-muted-foreground tabular-nums">
            {formatCompactTokens(context.usedTokens)} / {formatCompactTokens(context.contextWindow)}
          </span>
        </div>

        <div
          role="progressbar"
          aria-label={t`Context window usage`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(context.usedPercent)}
          className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full bg-muted"
        >
          {context.buckets.length > 0 ? (
            context.buckets.map((bucket) =>
              bucket.percent > 0 ? (
                <div
                  key={bucket.key}
                  title={`${bucketLabels[bucket.key]} ${bucket.percent.toFixed(1)}%`}
                  className={`${BUCKET_STYLES[bucket.key].bar} h-full first:rounded-l-full last:rounded-r-full`}
                  style={{ width: `${Math.max(1.2, bucket.percent)}%` }}
                />
              ) : null,
            )
          ) : context.usedPercent > 0 ? (
            <div
              className="h-full rounded-full bg-blue-600"
              style={{ width: `${Math.max(1.5, context.usedPercent)}%` }}
            />
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {context.buckets.map((bucket) => (
          <div key={bucket.key} className="flex items-center justify-between gap-2 text-foreground">
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className={`size-2.5 shrink-0 rounded-[4px] ${BUCKET_STYLES[bucket.key].dot}`}
              />
              <span className="truncate text-caption">{bucketLabels[bucket.key]}</span>
            </div>
            <div className="flex shrink-0 items-center gap-3 font-mono text-caption font-medium tabular-nums">
              <span className="text-muted-foreground">{formatCompactTokens(bucket.tokens)}</span>
              <span className="w-12 text-right text-foreground">
                {formatPercent(bucket.percent)}
              </span>
            </div>
          </div>
        ))}
        <div className="flex items-center justify-between gap-2 text-muted-foreground">
          <div className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-[4px] border border-border bg-muted"
            />
            <span className="truncate text-caption">{t`Remaining`}</span>
          </div>
          <div className="flex shrink-0 items-center gap-3 font-mono text-caption font-medium tabular-nums">
            <span>{formatCompactTokens(context.remainingTokens)}</span>
            <span className="w-12 text-right">{formatPercent(context.remainingPercent)}</span>
          </div>
        </div>
      </div>

      {reusePct !== null && context.newInputPercent !== null ? (
        <div className="flex flex-col gap-2 rounded-2xl border border-border bg-muted/45 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption font-medium text-foreground">
              {t`Current step input`}
            </span>
            <span className="font-mono text-caption font-medium text-muted-foreground tabular-nums">
              {t`${reusePct}% cached`}
            </span>
          </div>

          <div className="flex h-1.5 w-full gap-[2px] overflow-hidden rounded-full bg-muted">
            {context.cacheReusePercent! > 0 ? (
              <div
                className="h-full rounded-l-full bg-blue-600"
                style={{ width: `${context.cacheReusePercent}%` }}
              />
            ) : null}
            {context.newInputPercent > 0 ? (
              <div
                className="h-full rounded-r-full bg-orange-600"
                style={{ width: `${Math.max(1.5, context.newInputPercent)}%` }}
              />
            ) : null}
          </div>

          <div className="flex flex-col gap-1 pt-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-blue-600" />
                <span className="text-caption text-foreground">{t`Cached context`}</span>
              </div>
              <div className="flex items-center gap-3 font-mono text-caption font-medium tabular-nums">
                <span className="text-muted-foreground">
                  {formatCompactTokens(context.cacheReadTokens)}
                </span>
                <span className="w-12 text-right text-foreground">
                  {formatPercent(context.cacheReusePercent)}
                </span>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-orange-600" />
                <span className="text-caption text-foreground">{t`New input this step`}</span>
              </div>
              <div className="flex items-center gap-3 font-mono text-caption font-medium tabular-nums">
                <span className="text-muted-foreground">
                  {formatCompactTokens(context.newInputTokens)}
                </span>
                <span className="w-12 text-right text-foreground">
                  {formatPercent(context.newInputPercent)}
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SessionStatsPanel({ session }: { session: ThreadSessionTelemetry }) {
  const { t } = useLingui();
  const durationLabels = {
    minuteUnit: t`m`,
    secondUnit: t`s`,
    msUnit: t`ms`,
  };

  if (session.steps === 0) {
    return (
      <div className="py-8 text-center text-body-sm text-muted-foreground">
        {t`No session stats recorded yet`}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="shrink-0 text-caption font-medium text-muted-foreground">
          {t`Current model`}
        </span>
        <span
          title={session.actualModel ?? undefined}
          className="inline-flex max-w-[230px] items-center gap-1.5 rounded-full border border-border bg-muted/45 px-2.5 py-1 font-mono text-caption font-medium text-foreground"
        >
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-emerald-600" />
          <span className="truncate">{session.actualModel ?? EMPTY_VALUE}</span>
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1 rounded-2xl border border-border bg-muted/45 p-3">
        <div className="flex flex-col gap-1">
          <span className="text-caption text-muted-foreground">{t`Turns / Steps`}</span>
          <span className="font-mono text-caption font-semibold text-foreground tabular-nums">
            {session.turns} / {session.steps}
          </span>
        </div>
        <div className="flex flex-col gap-1 border-l border-border pl-2.5">
          <span className="text-caption text-muted-foreground">{t`Total tokens`}</span>
          <span className="font-mono text-caption font-semibold text-foreground tabular-nums">
            {formatCompactTokens(session.totalTokens)}
          </span>
        </div>
        <div className="flex flex-col gap-1 border-l border-border pl-2.5">
          <span className="text-caption text-muted-foreground">{t`Est. cost`}</span>
          <span className="font-mono text-caption font-semibold text-foreground tabular-nums">
            {formatCostUsd(session.costUsd)}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 px-1">
        <div className="flex flex-col gap-0.5">
          <span className="text-caption text-muted-foreground">{t`Average speed`}</span>
          <span className="font-mono text-caption font-medium text-foreground tabular-nums">
            {formatSpeed(session.avgTokensPerSec)}
          </span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="text-caption text-muted-foreground">{t`Peak speed`}</span>
          <span className="font-mono text-caption font-medium text-foreground tabular-nums">
            {formatSpeed(session.peakTokensPerSec)}
          </span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="text-caption text-muted-foreground">{t`Latest speed`}</span>
          <span className="font-mono text-caption font-medium text-foreground tabular-nums">
            {formatSpeed(session.latestTokensPerSec)}
          </span>
        </div>
      </div>

      {session.recentSteps.length > 0 ? (
        <ThroughputCacheSparkline
          steps={session.recentSteps}
          avgSpeed={session.avgTokensPerSec}
          latestTtftMs={session.latestTtftMs}
          streaming={session.streaming}
        />
      ) : null}

      <div className="flex flex-col gap-1.5 border-t border-border pt-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-muted-foreground">{t`Cache hit rate`}</span>
          <span className="font-mono text-caption font-semibold text-foreground tabular-nums">
            {session.cacheHitPercent !== null
              ? `${Math.round(session.cacheHitPercent)}%`
              : EMPTY_VALUE}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-muted-foreground">{t`Model time`}</span>
          <span className="font-mono text-caption font-medium text-foreground tabular-nums">
            {session.modelDurationMs > 0
              ? formatDuration(session.modelDurationMs, durationLabels)
              : EMPTY_VALUE}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-muted-foreground">{t`Tool time`}</span>
          <span className="font-mono text-caption font-medium text-foreground tabular-nums">
            {session.toolDurationMs > 0
              ? formatDuration(session.toolDurationMs, durationLabels)
              : EMPTY_VALUE}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-muted-foreground">{t`First token latency`}</span>
          <span className="font-mono text-caption font-medium text-foreground tabular-nums">
            {formatDuration(session.avgTtftMs, durationLabels)}
          </span>
        </div>
      </div>
    </div>
  );
}

export function ComposerTelemetryPopoverView({
  telemetry,
  disabled,
  open,
  onOpenChange,
}: {
  telemetry: ThreadTelemetry | null | undefined;
  disabled?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const usedPercent = telemetry?.latestContext?.usedPercent ?? 0;
  const percentText = telemetry?.latestContext
    ? `${usedPercent >= 10 ? Math.round(usedPercent) : usedPercent.toFixed(1)}%`
    : "0%";

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={disabled}
            data-testid="composer-telemetry-trigger"
            aria-label={t`Context window and session stats`}
            title={t`Context window and session stats`}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2 py-1 text-caption font-medium text-muted-foreground tabular-nums transition-colors hover:bg-muted/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
          />
        }
      >
        <ContextProgressRing percent={usedPercent} />
        <span>{percentText}</span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        data-testid="composer-telemetry-popover"
        className="w-[368px] rounded-[24px] border border-border bg-popover p-4 shadow-lg ring-0"
      >
        <Tabs defaultValue="context" className="gap-3.5">
          <TabsList
            variant="pill"
            className="inline-flex w-fit items-center gap-0.5 rounded-full border border-border bg-muted/45 p-0.5"
          >
            <TabsTrigger
              value="context"
              data-testid="telemetry-tab-context"
              className="h-6! flex-none rounded-full px-2.5 py-0 text-caption font-medium focus-visible:ring-0 focus-visible:outline-none"
            >
              {t`Context window`}
            </TabsTrigger>
            <TabsTrigger
              value="stats"
              data-testid="telemetry-tab-stats"
              className="h-6! flex-none rounded-full px-2.5 py-0 text-caption font-medium focus-visible:ring-0 focus-visible:outline-none"
            >
              {t`Session stats`}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="context">
            <ContextWindowPanel context={telemetry?.latestContext ?? null} />
          </TabsContent>
          <TabsContent value="stats">
            <SessionStatsPanel
              session={
                telemetry?.session ?? {
                  turns: 0,
                  steps: 0,
                  actualModel: null,
                  actualProvider: null,
                  totalTokens: 0,
                  costUsd: null,
                  avgTokensPerSec: null,
                  peakTokensPerSec: null,
                  latestTokensPerSec: null,
                  cacheHitPercent: null,
                  modelDurationMs: 0,
                  toolDurationMs: 0,
                  avgTtftMs: null,
                  latestTtftMs: null,
                  latestOutputTokens: null,
                  streaming: true,
                  recentSteps: [],
                }
              }
            />
          </TabsContent>
        </Tabs>
      </PopoverContent>
    </Popover>
  );
}

export function ComposerTelemetryPopover({
  target,
  disabled,
}: {
  target: { botId: string } | { groupId: string } | null;
  disabled?: boolean;
}) {
  const queries = useSpaceQueries();
  const [open, setOpen] = useState(false);

  const telemetryQuery = useQuery({
    ...(target
      ? queries.threads.telemetry.queryOptions({ input: target })
      : {
          queryKey: ["threads", "telemetry", "none"] as const,
          queryFn: async (): Promise<ThreadTelemetry | null> => null,
        }),
    enabled: Boolean(target),
    staleTime: 15_000,
  });

  if (!target) return null;

  return (
    <ComposerTelemetryPopoverView
      telemetry={telemetryQuery.data}
      disabled={disabled}
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) {
          void telemetryQuery.refetch();
        }
      }}
    />
  );
}
