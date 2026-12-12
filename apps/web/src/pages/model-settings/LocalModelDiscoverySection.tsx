import { useLingui } from "@lingui/react/macro";
import type { LoomLocalModelProbeResponse } from "@designpod/canvas-contracts/ipc";
import { Button, FailureStateCard, SectionHeading, Spinner } from "@designpod/ui-web";
import { Radar, HardDrive as Server } from "lucide-react";
import { useEffect, useState } from "react";
import { loomLocalModelsApi } from "../../lib/loom/loom-api-client";

export function LocalModelDiscoverySection({
  onConnectServer,
  disabled,
  compact = false,
  mode = "default",
}: {
  onConnectServer: (server: { name: string; baseUrl: string }) => void;
  disabled?: boolean;
  compact?: boolean;
  mode?: "default" | "tab";
}) {
  const { t } = useLingui();
  const [probing, setProbing] = useState(mode === "tab");
  const [result, setResult] = useState<LoomLocalModelProbeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runProbe = async () => {
    setProbing(true);
    setError(null);
    try {
      const response = await loomLocalModelsApi.probe();
      setResult(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to scan local model servers`);
    } finally {
      setProbing(false);
    }
  };

  useEffect(() => {
    if (mode !== "tab") return;
    let cancelled = false;
    setProbing(true);
    setError(null);
    void loomLocalModelsApi
      .probe()
      .then((response) => {
        if (!cancelled) setResult(response);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t`Failed to scan local model servers`);
        }
      })
      .finally(() => {
        if (!cancelled) setProbing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, t]);

  if (mode === "tab") {
    const reachableServers = (result?.servers ?? []).filter((server) => server.reachable);

    return (
      <section data-testid="local-model-discovery" className="space-y-3">
        {probing && !result && !error ? (
          <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-border/60 bg-muted/25 px-6 py-10 text-center">
            <Spinner className="size-5 text-muted-foreground" />
            <p className="text-body-sm font-medium text-foreground">
              {t`Scanning local model servers…`}
            </p>
            <p className="text-label text-muted-foreground">
              {t`Auto-detecting local Ollama, LM Studio, vLLM, and other ports`}
            </p>
          </div>
        ) : error ? (
          <FailureStateCard
            variant="bar"
            tone="error"
            reason={error}
            primaryAction={{
              label: probing ? t`Scanning…` : t`Rescan`,
              onClick: () => void runProbe(),
              disabled: disabled || probing,
              testId: "local-model-probe-button",
            }}
          />
        ) : reachableServers.length === 0 ? (
          <div
            data-testid="local-model-empty"
            className="flex flex-col items-center justify-center gap-3 px-6 py-10 text-center"
          >
            <span className="inline-flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <Server className="size-5" aria-hidden />
            </span>
            <div className="space-y-1">
              <p className="text-body-sm font-medium text-foreground">
                {t`No running local servers detected`}
              </p>
              <p className="text-label text-muted-foreground">
                {t`Start Ollama, LM Studio, or vLLM and click Rescan, or click Custom API in the top right to enter an endpoint manually`}
              </p>
            </div>
            <Button
              type="button"
              data-testid="local-model-probe-button"
              variant="secondary"
              size="sm"
              disabled={disabled || probing}
              onClick={() => void runProbe()}
              className="rounded-full"
            >
              {probing ? <Spinner className="size-3.5" /> : <Radar className="size-3.5" />}
              <span>{probing ? t`Scanning…` : t`Rescan`}</span>
            </Button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-label font-medium text-muted-foreground">
                {t`Found ${reachableServers.length} local servers`}
              </span>
              <Button
                type="button"
                data-testid="local-model-probe-button"
                variant="ghost"
                size="sm"
                disabled={disabled || probing}
                onClick={() => void runProbe()}
                className="h-7 rounded-full px-2.5 text-label text-muted-foreground hover:text-foreground"
              >
                {probing ? <Spinner className="size-3.5" /> : <Radar className="size-3.5" />}
                <span>{probing ? t`Scanning…` : t`Rescan`}</span>
              </Button>
            </div>
            <ul className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/60 bg-background/60">
              {reachableServers.map((server) => (
                <li
                  key={server.id}
                  data-testid={`local-model-server-${server.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />
                      <span className="text-body-sm font-semibold text-foreground">
                        {server.name}
                      </span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground">
                        {server.models.length > 0
                          ? t`Running · ${server.models.length} models found`
                          : t`Running`}
                      </span>
                    </div>
                    {server.models.length > 0 ? (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {server.models.slice(0, 3).map((modelId) => (
                          <span
                            key={modelId}
                            className="rounded-full border border-border/60 bg-muted/50 px-2 py-0.5 font-mono text-caption text-foreground/85"
                          >
                            {modelId}
                          </span>
                        ))}
                        {server.models.length > 3 ? (
                          <span className="px-1 text-caption text-muted-foreground">
                            +{server.models.length - 3}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <p className="mt-0.5 font-mono text-caption text-muted-foreground">
                        {server.baseUrl}
                      </p>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="default"
                    disabled={disabled}
                    onClick={() => onConnectServer({ name: server.name, baseUrl: server.baseUrl })}
                    className="shrink-0 rounded-full"
                  >
                    {t`Connect`}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    );
  }

  return (
    <section className={compact ? "mb-3" : "mb-8"} data-testid="local-model-discovery">
      {!result && !error ? (
        <div
          className={`flex items-center justify-between gap-3 rounded-2xl border border-border/60 ${
            compact
              ? "bg-muted/35 px-3.5 py-2.5"
              : "bg-card/95 px-4 py-3 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5 text-body-sm text-muted-foreground">
            <Server className="size-4 shrink-0" aria-hidden />
            <span className="truncate">
              {t`One-click scan for local model servers (Ollama / LM Studio / vLLM)`}
            </span>
          </div>
          <Button
            type="button"
            data-testid="local-model-probe-button"
            variant="secondary"
            size="sm"
            disabled={disabled || probing}
            onClick={() => void runProbe()}
            className="shrink-0 rounded-full"
          >
            {probing ? <Spinner className="size-3.5" /> : <Radar className="size-3.5" />}
            <span>{probing ? t`Scanning…` : t`Scan`}</span>
          </Button>
        </div>
      ) : (
        <>
          <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
            <SectionHeading className="mb-0">
              {compact
                ? t`Local model servers (Ollama / LM Studio / vLLM)`
                : t`Local model server discovery`}
            </SectionHeading>
            <Button
              type="button"
              data-testid="local-model-probe-button"
              variant="secondary"
              size="sm"
              disabled={disabled || probing}
              onClick={() => void runProbe()}
              className="rounded-full"
            >
              {probing ? <Spinner className="size-3.5" /> : <Radar className="size-3.5" />}
              <span>{probing ? t`Scanning…` : t`Rescan`}</span>
            </Button>
          </div>

          <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
            {error ? (
              <p role="alert" className="px-4 py-3 text-body-sm text-destructive">
                {error}
              </p>
            ) : null}

            {result ? (
              <ul className="divide-y divide-border/50">
                {result.servers.map((server) => (
                  <li
                    key={server.id}
                    data-testid={`local-model-server-${server.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={
                            server.reachable
                              ? "size-1.5 shrink-0 rounded-full bg-emerald-500"
                              : "size-1.5 shrink-0 rounded-full bg-muted-foreground/40"
                          }
                          aria-hidden
                        />
                        <span className="text-body-sm font-semibold text-foreground">
                          {server.name}
                        </span>
                        <span className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground">
                          {server.reachable
                            ? server.models.length > 0
                              ? t`Running · ${server.models.length} models found`
                              : t`Running`
                            : server.error || t`No running server detected`}
                        </span>
                      </div>
                      {server.reachable && server.models.length > 0 ? (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {server.models.slice(0, 3).map((modelId) => (
                            <span
                              key={modelId}
                              className="rounded-full border border-border/60 bg-muted/50 px-2 py-0.5 font-mono text-caption text-foreground/85"
                            >
                              {modelId}
                            </span>
                          ))}
                          {server.models.length > 3 ? (
                            <span className="px-1 text-caption text-muted-foreground">
                              +{server.models.length - 3}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <p className="mt-0.5 font-mono text-caption text-muted-foreground">
                          {server.baseUrl}
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={server.reachable ? "default" : "ghost"}
                      disabled={disabled}
                      onClick={() =>
                        onConnectServer({ name: server.name, baseUrl: server.baseUrl })
                      }
                      className="shrink-0 rounded-full"
                    >
                      {server.reachable ? t`Connect` : t`Configure`}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
