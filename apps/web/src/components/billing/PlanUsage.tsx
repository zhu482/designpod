import { useLingui } from "@lingui/react/macro";
import type { PlanLimitWindow } from "@opendesignbot/contracts";
import { modelCreditsUsd, planUsagePercent } from "@opendesignbot/contracts";
import { formatTimeUntil } from "@opendesignbot/core";
import { Progress } from "@opendesignbot/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useSpaceQueries } from "../../lib/query/query";
import { useBilling } from "./SubscriptionGate";

/** Shared by the account menu and Settings > Usage; the server caches provider reads. */
export function usePlanUsage() {
  const queries = useSpaceQueries();
  const { status } = useBilling();
  const { data } = useQuery({ ...queries.usage.limits.queryOptions(), staleTime: 60_000 });
  const plans = data ?? [];
  return { plans, creditsUsd: modelCreditsUsd(status), media: status?.media };
}

function useFormatUsd() {
  const { i18n } = useLingui();
  return (value: number) =>
    new Intl.NumberFormat(i18n.locale, { style: "currency", currency: "USD" }).format(value);
}

/** What the account menu shows beside Usage, or null when there is nothing to watch. */
export function useUsageHint(): string | null {
  const { t } = useLingui();
  const { plans, creditsUsd } = usePlanUsage();
  const usd = useFormatUsd();
  const used = planUsagePercent(plans);
  if (used !== null) return t`${Math.round(used)}% used`;
  if (creditsUsd !== null) return t`${usd(creditsUsd)} left`;
  return null;
}

function WindowUsage({ window, compact = false }: { window: PlanLimitWindow; compact?: boolean }) {
  const { t, i18n } = useLingui();
  const isZh = i18n.locale.startsWith("zh");
  const label = { session: t`Session`, week: t`Weekly`, month: t`Monthly` }[window.period];
  const used = Math.round(window.usedPercent);
  const remaining = Math.max(0, 100 - used);
  const reset = formatTimeUntil(window.resetsAt, i18n.locale);
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[12px]">
        {compact ? (
          <span className="text-muted-foreground">
            {isZh
              ? `已使用 ${used}% · 剩余 ${remaining}% 额度`
              : `${used}% used · ${remaining}% left`}
          </span>
        ) : (
          <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 font-medium text-muted-foreground">
            {label}
          </span>
        )}
        <span className="font-mono text-[12px] tabular-nums text-foreground">{used}%</span>
      </div>
      <Progress
        value={used}
        aria-label={label}
        className="h-1.5 rounded-full bg-secondary [&_[data-slot=progress-indicator]]:bg-primary"
      />
      {reset ? (
        <p className="truncate text-[12px] text-muted-foreground">{t`Resets in ${reset}`}</p>
      ) : null}
    </div>
  );
}

/** Each subscription's allowances and the credit balance; the caller frames them. */
export function PlanUsageRows() {
  const { t } = useLingui();
  const { plans, creditsUsd, media } = usePlanUsage();
  const usd = useFormatUsd();
  return (
    <div className="divide-y divide-border/45">
      {plans.map((plan) => {
        const singleWindow = plan.windows.length === 1 ? plan.windows[0] : null;
        const singleLabel = singleWindow
          ? { session: t`Session`, week: t`Weekly`, month: t`Monthly` }[singleWindow.period]
          : null;
        return (
          <div key={plan.credentialId} data-testid="plan-limits" className="space-y-3 px-6 py-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">
                  {plan.name}
                </span>
                {singleLabel ? (
                  <span className="rounded-full bg-muted px-2.5 py-0.5 text-[12px] font-medium text-muted-foreground">
                    {singleLabel}
                  </span>
                ) : null}
              </div>
              {plan.label !== plan.name ? (
                <span className="min-w-0 truncate font-mono text-[12px] text-muted-foreground">
                  {plan.label}
                </span>
              ) : null}
            </div>
            {singleWindow ? (
              <WindowUsage key={singleWindow.period} window={singleWindow} compact />
            ) : (
              <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
                {plan.windows.map((window) => (
                  <WindowUsage key={window.period} window={window} />
                ))}
              </div>
            )}
          </div>
        );
      })}
      {creditsUsd !== null ? (
        <div
          data-testid="credit-balance"
          className="flex items-baseline justify-between gap-3 px-6 py-4"
        >
          <span className="text-[14px] font-semibold text-foreground">{t`Credits`}</span>
          <span className="font-mono text-[13px] tabular-nums text-foreground">
            {t`${usd(creditsUsd)} left`}
          </span>
        </div>
      ) : null}
      {media ? (
        <div
          data-testid="media-balance"
          className="flex items-baseline justify-between gap-3 px-6 py-4"
        >
          <span className="text-[14px] font-semibold text-foreground">{t`Images and video`}</span>
          <span className="font-mono text-[13px] tabular-nums text-foreground">
            {t`${usd(media.leftCents / 100)} of ${usd(media.limitCents / 100)} left`}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** Settings > Usage; renders nothing for a member with no subscription or credits. */
export function PlanUsage() {
  const { plans, creditsUsd, media } = usePlanUsage();
  if (!plans.length && creditsUsd === null && !media) return null;
  return (
    <div className="mb-4 overflow-hidden rounded-3xl border border-border/60 bg-card shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
      <PlanUsageRows />
    </div>
  );
}
