import type { LoomLocalModelProbeResponse } from "@loom/contracts/ipc";
import { Button, SectionHeading, Spinner } from "@opendesignbot/ui-web";
import { Radar, HardDrive as Server } from "lucide-react";
import { useState } from "react";
import { loomLocalModelsApi } from "../../lib/loom/loom-api-client";

export function LocalModelDiscoverySection({
  onConnectServer,
  disabled,
}: {
  onConnectServer: (server: { name: string; baseUrl: string }) => void;
  disabled?: boolean;
}) {
  const [probing, setProbing] = useState(false);
  const [result, setResult] = useState<LoomLocalModelProbeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runProbe = async () => {
    setProbing(true);
    setError(null);
    try {
      const response = await loomLocalModelsApi.probe();
      setResult(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "扫描本机模型服务失败");
    } finally {
      setProbing(false);
    }
  };

  return (
    <section className="mb-8" data-testid="local-model-discovery">
      {!result && !error ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/60 bg-card/95 px-4 py-3 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
          <div className="flex min-w-0 items-center gap-2.5 text-body-sm text-muted-foreground">
            <Server className="size-4 shrink-0" aria-hidden />
            <span className="truncate">本地模型服务（Ollama / LM Studio / vLLM）一键扫描接入</span>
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
            <span>{probing ? "扫描中…" : "一键扫描"}</span>
          </Button>
        </div>
      ) : (
        <>
          <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
            <SectionHeading className="mb-0">本机模型服务探测</SectionHeading>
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
              <span>{probing ? "扫描中…" : "重新扫描"}</span>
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
                        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                          {server.reachable
                            ? server.models.length > 0
                              ? `已运行 · 发现 ${server.models.length} 个模型`
                              : "已运行"
                            : server.error || "未检测到运行中服务"}
                        </span>
                      </div>
                      {server.reachable && server.models.length > 0 ? (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {server.models.slice(0, 3).map((modelId) => (
                            <span
                              key={modelId}
                              className="rounded-full border border-border/60 bg-muted/50 px-2 py-0.5 font-mono text-[11px] text-foreground/85"
                            >
                              {modelId}
                            </span>
                          ))}
                          {server.models.length > 3 ? (
                            <span className="px-1 text-[11px] text-muted-foreground">
                              +{server.models.length - 3}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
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
                      {server.reachable ? "一键接入" : "手动配置"}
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
